use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use rand_core::{OsRng, RngCore};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct OutboxEvent {
    pub event_id: String,
    pub idempotency_key: String,
    pub payload_hash: String,
    pub payload_json: String,
    pub business_date: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SyncRunResult {
    pub attempted: usize,
    pub acknowledged: usize,
    pub conflicts: usize,
    pub retry_scheduled: usize,
    pub http_status: Option<u16>,
}

#[derive(Deserialize)]
struct ServerSyncResponse {
    results: Vec<ServerSyncResult>,
}

#[derive(Deserialize)]
struct ServerSyncResult {
    event_id: String,
    status: String,
    payload_hash: Option<String>,
}

const RETRY_DELAYS_MS: [i64; 5] = [5_000, 15_000, 45_000, 120_000, 300_000];

impl StorageManager {
    pub async fn sync_zero_total_once(
        &self,
        endpoint: &str,
        bearer_token: &str,
        now_ms: i64,
    ) -> Result<SyncRunResult, StorageError> {
        let url = reqwest::Url::parse(endpoint)
            .map_err(|_| StorageError::ValidationFailed("Invalid sync endpoint".into()))?;
        let local_http =
            url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
        if !(url.scheme() == "https" || local_http)
            || url.path() != "/api/v1/sync/events"
            || url.username() != ""
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || bearer_token.len() != 43
            || !bearer_token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(StorageError::ValidationFailed(
                "Unsafe zero-total sync endpoint or token".into(),
            ));
        }
        let events: Vec<OutboxEvent> = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let mut stmt=conn.prepare("SELECT event_id,idempotency_key,payload_hash,payload_json,date(created_at,'+7 hours') FROM zero_total_sales WHERE status IN ('PENDING_SYNC','FAILED_SYNC') AND next_retry_at_ms<=?1 ORDER BY created_at,event_id LIMIT 20")
                .map_err(|e|map_rusqlite_error(e,"Read zero-total queue"))?;
            let rows = stmt
                .query_map([now_ms], |r| {
                    Ok(OutboxEvent {
                        event_id: r.get(0)?,
                        idempotency_key: r.get(1)?,
                        payload_hash: r.get(2)?,
                        payload_json: r.get(3)?,
                        business_date: r.get(4)?,
                    })
                })
                .map_err(|e| map_rusqlite_error(e, "Query zero-total queue"))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| map_rusqlite_error(e, "Collect zero-total queue"))?;
            rows
        };
        let mut outcome = SyncRunResult {
            attempted: events.len(),
            acknowledged: 0,
            conflicts: 0,
            retry_scheduled: 0,
            http_status: None,
        };
        if events.is_empty() {
            return Ok(outcome);
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| StorageError::QueryFailed(format!("Zero-total HTTP client: {e}")))?;
        let response = client
            .post(url)
            .bearer_auth(bearer_token)
            .json(&serde_json::json!({"events":events}))
            .send()
            .await;
        let response = match response {
            Ok(value) => value,
            Err(_) => {
                for event in &events {
                    self.mark_zero_total_failure(&event.event_id, "NETWORK_ERROR", now_ms)?;
                    outcome.retry_scheduled += 1;
                }
                return Ok(outcome);
            }
        };
        outcome.http_status = Some(response.status().as_u16());
        if response.status() != reqwest::StatusCode::OK
            && response.status() != reqwest::StatusCode::CONFLICT
        {
            let reason = format!("HTTP_{}", response.status().as_u16());
            for event in &events {
                self.mark_zero_total_failure(&event.event_id, &reason, now_ms)?;
                outcome.retry_scheduled += 1;
            }
            return Ok(outcome);
        }
        let mut results = response
            .json::<ServerSyncResponse>()
            .await
            .map(|v| v.results)
            .unwrap_or_default();
        for event in &events {
            let matching: Vec<_> = results
                .iter()
                .enumerate()
                .filter(|(_, r)| r.event_id == event.event_id)
                .map(|(i, _)| i)
                .collect();
            if matching.len() != 1 {
                self.mark_zero_total_failure(&event.event_id, "INVALID_ACK_SET", now_ms)?;
                outcome.retry_scheduled += 1;
                continue;
            }
            let result = results.remove(matching[0]);
            match result.status.as_str() {
                "ACK_NEW" | "ACK_DUPLICATE"
                    if result.payload_hash.as_deref() == Some(&event.payload_hash) =>
                {
                    let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
                    conn.execute("UPDATE zero_total_sales SET status='CLOUD_ACKNOWLEDGED',ack_payload_hash=?2,last_error='',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE event_id=?1 AND payload_hash=?2 AND status IN ('PENDING_SYNC','FAILED_SYNC')",params![event.event_id,event.payload_hash])
                        .map_err(|e|map_rusqlite_error(e,"ACK zero-total sale"))?;
                    outcome.acknowledged += 1;
                }
                "NEEDS_RECONCILIATION" => {
                    let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
                    conn.execute("UPDATE zero_total_sales SET status='NEEDS_RECONCILIATION',last_error='REMOTE_CONFLICT',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE event_id=?1",[event.event_id.as_str()])
                        .map_err(|e|map_rusqlite_error(e,"Flag zero-total conflict"))?;
                    outcome.conflicts += 1;
                }
                _ => {
                    self.mark_zero_total_failure(&event.event_id, "INVALID_ACK", now_ms)?;
                    outcome.retry_scheduled += 1;
                }
            }
        }
        Ok(outcome)
    }

    fn mark_zero_total_failure(
        &self,
        event_id: &str,
        reason: &str,
        now_ms: i64,
    ) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute("UPDATE zero_total_sales SET status='FAILED_SYNC',attempt_count=attempt_count+1,next_retry_at_ms=?2+MIN(300000,5000*(1<<MIN(attempt_count,6))),last_error=?3,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE event_id=?1 AND status IN ('PENDING_SYNC','FAILED_SYNC')",
            params![event_id,now_ms,reason]).map_err(|e|map_rusqlite_error(e,"Retry zero-total sale"))?;
        Ok(())
    }

    pub async fn sync_once(
        &self,
        endpoint: &str,
        bearer_token: &str,
        now_ms: i64,
    ) -> Result<SyncRunResult, StorageError> {
        let url = reqwest::Url::parse(endpoint)
            .map_err(|_| StorageError::ValidationFailed("Invalid sync endpoint".into()))?;
        let local_http =
            url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
        if !(url.scheme() == "https" || local_http)
            || url.path() != "/api/v1/sync/events"
            || url.username() != ""
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || bearer_token.len() != 43
            || !bearer_token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(StorageError::ValidationFailed(
                "Unsafe sync endpoint or invalid bearer token".into(),
            ));
        }
        let events = self.pending_sync_batch(now_ms, 20)?;
        let mut outcome = SyncRunResult {
            attempted: events.len(),
            acknowledged: 0,
            conflicts: 0,
            retry_scheduled: 0,
            http_status: None,
        };
        let mut status_url = url.clone();
        status_url.set_path("/api/v1/devices/self/sync-status");
        if events.is_empty() {
            self.report_sync_status(&status_url, bearer_token).await;
            return Ok(outcome);
        }
        self.report_sync_status(&status_url, bearer_token).await;
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| StorageError::QueryFailed("Create sync HTTP client".into()))?;
        let request = client
            .post(url)
            .bearer_auth(bearer_token)
            .json(&serde_json::json!({ "events": events }));
        #[cfg(debug_assertions)]
        let request = if std::env::var("BREWPOS_BP18_DROP_ACK").as_deref() == Ok("1")
            && std::env::var(crate::storage::TEST_DB_PATH_ENV)
                .ok()
                .as_deref()
                == Some(self.db_path().to_string_lossy().as_ref())
        {
            request.header("x-brewpos-test-drop-ack", "1")
        } else {
            request
        };
        let response = request.send().await;
        let response = match response {
            Ok(response) => response,
            Err(_) => {
                for event in &events {
                    self.mark_sync_failure(&event.event_id, "NETWORK_ERROR", now_ms)?;
                    outcome.retry_scheduled += 1;
                }
                return Ok(outcome);
            }
        };
        outcome.http_status = Some(response.status().as_u16());
        if response.status() != reqwest::StatusCode::OK
            && response.status() != reqwest::StatusCode::CONFLICT
        {
            let reason = format!("HTTP_{}", response.status().as_u16());
            for event in &events {
                self.mark_sync_failure(&event.event_id, &reason, now_ms)?;
                outcome.retry_scheduled += 1;
            }
            return Ok(outcome);
        }
        let parsed = response.json::<ServerSyncResponse>().await.ok();
        let mut remaining = parsed.map(|value| value.results).unwrap_or_default();
        for event in &events {
            let matches: Vec<_> = remaining
                .iter()
                .enumerate()
                .filter(|(_, result)| result.event_id == event.event_id)
                .map(|(index, _)| index)
                .collect();
            if matches.len() != 1 {
                self.mark_sync_failure(&event.event_id, "INVALID_ACK_SET", now_ms)?;
                outcome.retry_scheduled += 1;
                continue;
            }
            let result = remaining.remove(matches[0]);
            match result.status.as_str() {
                "ACK_NEW" | "ACK_DUPLICATE"
                    if result.payload_hash.as_deref() == Some(&event.payload_hash) =>
                {
                    self.acknowledge_sync_event(&event.event_id, &event.payload_hash)?;
                    outcome.acknowledged += 1;
                }
                "NEEDS_RECONCILIATION" => {
                    self.mark_sync_conflict(&event.event_id, "REMOTE_CONFLICT")?;
                    outcome.conflicts += 1;
                }
                _ => {
                    self.mark_sync_failure(&event.event_id, "INVALID_ACK", now_ms)?;
                    outcome.retry_scheduled += 1;
                }
            }
        }
        self.report_sync_status(&status_url, bearer_token).await;
        Ok(outcome)
    }

    async fn report_sync_status(&self, url: &reqwest::Url, bearer_token: &str) {
        let counts = {
            let Ok(conn) = self.conn.lock() else { return };
            conn.query_row(
                "SELECT
                    (SELECT COUNT(*) FROM sync_outbox WHERE status IN ('PENDING_SYNC','FAILED_SYNC') AND manual_resolution_required=0)
                    +(SELECT COUNT(*) FROM zero_total_sales WHERE status IN ('PENDING_SYNC','FAILED_SYNC')),
                    (SELECT COUNT(*) FROM sync_outbox WHERE status='FAILED_SYNC' AND manual_resolution_required=0)
                    +(SELECT COUNT(*) FROM zero_total_sales WHERE status='FAILED_SYNC'),
                    (SELECT COUNT(*) FROM sync_outbox WHERE manual_resolution_required=1)
                    +(SELECT COUNT(*) FROM zero_total_sales WHERE status='NEEDS_RECONCILIATION')",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, i64>(2)?)),
            ).ok()
        };
        let Some((pending, failed, conflicts)) = counts else {
            return;
        };
        let backup = self.backup_health().ok();
        let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(3))
            .redirect(reqwest::redirect::Policy::none())
            .build()
        else {
            return;
        };
        let _ = client
            .post(url.clone())
            .bearer_auth(bearer_token)
            .json(
                &serde_json::json!({ "pending_count": pending, "failed_count": failed,
                "conflict_count": conflicts,
                "backup_status": backup.as_ref().map(|value| value.status.as_str()).unwrap_or("UNKNOWN"),
                "backup_last_at_epoch": backup.as_ref().and_then(|value| value.last_backup_at_epoch),
                "backup_same_volume": backup.as_ref().and_then(|value| value.same_volume) }),
            )
            .send()
            .await;
    }

    pub fn pending_sync_batch(
        &self,
        now_ms: i64,
        limit: usize,
    ) -> Result<Vec<OutboxEvent>, StorageError> {
        if now_ms < 0 || !(1..=20).contains(&limit) {
            return Err(StorageError::ValidationFailed(
                "Sync batch requires nonnegative time and limit 1..20".into(),
            ));
        }
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn
            .prepare(
                "SELECT event_id, idempotency_key, payload_hash, payload_json,
                    date(created_at, '+7 hours') AS business_date
               FROM sync_outbox AS x
              WHERE status IN ('PENDING_SYNC', 'FAILED_SYNC')
                AND manual_resolution_required = 0 AND next_retry_at_ms <= ?1
                AND (json_extract(payload_json, '$.reference_event_id') IS NULL
                  OR EXISTS (SELECT 1 FROM sync_outbox AS predecessor
                             WHERE predecessor.event_id=json_extract(x.payload_json, '$.reference_event_id')
                               AND predecessor.status='CLOUD_ACKNOWLEDGED'))
              ORDER BY created_at, event_id LIMIT ?2",
            )
            .map_err(|err| map_rusqlite_error(err, "Prepare pending sync batch"))?;
        let rows = stmt
            .query_map(params![now_ms, limit as i64], |row| {
                Ok(OutboxEvent {
                    event_id: row.get(0)?,
                    idempotency_key: row.get(1)?,
                    payload_hash: row.get(2)?,
                    payload_json: row.get(3)?,
                    business_date: row.get(4)?,
                })
            })
            .map_err(|err| map_rusqlite_error(err, "Query pending sync batch"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Collect pending sync batch"))
    }

    pub fn acknowledge_sync_event(
        &self,
        event_id: &str,
        remote_payload_hash: &str,
    ) -> Result<(), StorageError> {
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin sync ACK"))?;
        let stored: Option<(String, String, i64)> = tx.query_row(
            "SELECT payload_hash, status, manual_resolution_required FROM sync_outbox WHERE event_id = ?1",
            [event_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).optional().map_err(|err| map_rusqlite_error(err, "Read sync event before ACK"))?;
        let Some((local_hash, status, manual_required)) = stored else {
            return Err(StorageError::NotFound(event_id.into()));
        };
        if local_hash != remote_payload_hash || manual_required != 0 {
            return Err(StorageError::ValidationFailed(
                "Sync ACK hash mismatch or event needs reconciliation".into(),
            ));
        }
        if status != "CLOUD_ACKNOWLEDGED" {
            tx.execute(
                "UPDATE sync_outbox SET status = 'CLOUD_ACKNOWLEDGED', ack_payload_hash = ?2,
                    ack_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), last_error = '',
                    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE event_id = ?1",
                params![event_id, remote_payload_hash],
            )
            .map_err(|err| map_rusqlite_error(err, "Persist sync ACK"))?;
        }
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit sync ACK"))
    }

    pub fn mark_sync_failure(
        &self,
        event_id: &str,
        reason: &str,
        now_ms: i64,
    ) -> Result<i64, StorageError> {
        if now_ms < 0 || reason.trim().is_empty() {
            return Err(StorageError::ValidationFailed(
                "Invalid sync failure details".into(),
            ));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin sync retry update"))?;
        let attempts: i64 = tx.query_row(
            "SELECT attempt_count FROM sync_outbox WHERE event_id = ?1 AND status IN ('PENDING_SYNC', 'FAILED_SYNC') AND manual_resolution_required = 0",
            [event_id], |row| row.get(0),
        ).optional().map_err(|err| map_rusqlite_error(err, "Read sync attempt count"))?
            .ok_or_else(|| StorageError::NotFound(event_id.into()))?;
        let index = usize::try_from(attempts)
            .unwrap_or(usize::MAX)
            .min(RETRY_DELAYS_MS.len() - 1);
        let base = RETRY_DELAYS_MS[index];
        let jitter = i64::from(OsRng.next_u32()) % (base / 5 + 1);
        let next = now_ms.saturating_add(base).saturating_add(jitter);
        tx.execute(
            "UPDATE sync_outbox SET status = 'FAILED_SYNC', attempt_count = attempt_count + 1,
                next_retry_at_ms = ?2, last_error = ?3,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE event_id = ?1",
            params![event_id, next, reason.chars().take(256).collect::<String>()],
        )
        .map_err(|err| map_rusqlite_error(err, "Persist sync retry"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit sync retry"))?;
        Ok(next)
    }

    pub fn mark_sync_conflict(&self, event_id: &str, reason: &str) -> Result<(), StorageError> {
        if reason.trim().is_empty() {
            return Err(StorageError::ValidationFailed(
                "Empty sync conflict reason".into(),
            ));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin sync conflict"))?;
        let changed = tx
            .execute(
                "UPDATE sync_outbox SET status = 'FAILED_SYNC', manual_resolution_required = 1,
                last_error = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
              WHERE event_id = ?1 AND status != 'CLOUD_ACKNOWLEDGED'",
                params![event_id, reason.chars().take(256).collect::<String>()],
            )
            .map_err(|err| map_rusqlite_error(err, "Flag sync conflict"))?;
        if changed != 1 {
            return Err(StorageError::NotFound(event_id.into()));
        }
        tx.execute(
            "INSERT OR IGNORE INTO sync_reconciliation_alerts (event_id, reason) VALUES (?1, ?2)",
            params![event_id, reason],
        )
        .map_err(|err| map_rusqlite_error(err, "Record sync conflict alert"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit sync conflict"))
    }
}
