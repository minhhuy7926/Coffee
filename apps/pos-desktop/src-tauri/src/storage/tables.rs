use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DiningTable {
    pub table_id: String,
    pub table_code: String,
    pub name: String,
    pub sort_order: i64,
    pub is_active: bool,
    pub updated_at_epoch: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TableCacheStatus {
    pub tables: Vec<DiningTable>,
    pub last_checked_at: Option<String>,
    pub last_synced_at: Option<String>,
    pub last_error: String,
    pub stale: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TablePullCycleOutcome {
    pub table_count: usize,
    pub status: TableCacheStatus,
}

#[derive(Deserialize)]
struct RemoteTableItem {
    table_id: String,
    table_code: String,
    name: String,
    sort_order: i64,
    is_active: bool,
    updated_at_epoch: i64,
}

#[derive(Deserialize)]
struct RemoteTablesResponse {
    tables: Vec<RemoteTableItem>,
}

struct TablePullFlightGuard<'a>(&'a AtomicBool);

impl Drop for TablePullFlightGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn valid_table_id(value: &str) -> bool {
    let trimmed = value.trim();
    !trimmed.is_empty()
        && trimmed.len() <= 64
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn valid_table_code(value: &str) -> bool {
    let trimmed = value.trim();
    !trimmed.is_empty()
        && trimmed.len() <= 32
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

impl StorageManager {
    pub fn list_cached_tables(
        &self,
        include_inactive: bool,
    ) -> Result<Vec<DiningTable>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        Self::list_cached_tables_locked(&conn, include_inactive)
    }

    pub(crate) fn list_cached_tables_locked(
        conn: &rusqlite::Connection,
        include_inactive: bool,
    ) -> Result<Vec<DiningTable>, StorageError> {
        let filter = if include_inactive {
            ""
        } else {
            "WHERE is_active = 1"
        };
        let sql = format!(
            "SELECT table_id, table_code, name, sort_order, is_active, updated_at_epoch
             FROM dining_tables_cache
             {filter}
             ORDER BY sort_order ASC, table_code ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|err| map_rusqlite_error(err, "Prepare list_cached_tables"))?;
        let rows = stmt
            .query_map([], |row| {
                let active_int: i64 = row.get(4)?;
                Ok(DiningTable {
                    table_id: row.get(0)?,
                    table_code: row.get(1)?,
                    name: row.get(2)?,
                    sort_order: row.get(3)?,
                    is_active: active_int != 0,
                    updated_at_epoch: row.get(5)?,
                })
            })
            .map_err(|err| map_rusqlite_error(err, "Query list_cached_tables"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Collect list_cached_tables"))?;
        Ok(rows)
    }

    pub fn get_cached_table_by_id(
        &self,
        table_id: &str,
    ) -> Result<Option<DiningTable>, StorageError> {
        let trimmed = table_id.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.query_row(
            "SELECT table_id, table_code, name, sort_order, is_active, updated_at_epoch
             FROM dining_tables_cache
             WHERE table_id = ?1",
            params![trimmed],
            |row| {
                let active_int: i64 = row.get(4)?;
                Ok(DiningTable {
                    table_id: row.get(0)?,
                    table_code: row.get(1)?,
                    name: row.get(2)?,
                    sort_order: row.get(3)?,
                    is_active: active_int != 0,
                    updated_at_epoch: row.get(5)?,
                })
            },
        )
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Read cached dining table by id"))
    }

    pub fn table_cache_status(&self) -> Result<TableCacheStatus, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tables = Self::list_cached_tables_locked(&conn, true)?;
        let (last_checked_at, last_synced_at, last_error): (
            Option<String>,
            Option<String>,
            String,
        ) = conn
            .query_row(
                "SELECT last_checked_at, last_synced_at, last_error
                 FROM table_cache_state
                 WHERE singleton_id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|err| map_rusqlite_error(err, "Read table_cache_state"))?;
        let stale = !last_error.is_empty();
        Ok(TableCacheStatus {
            tables,
            last_checked_at,
            last_synced_at,
            last_error,
            stale,
        })
    }

    pub fn apply_dining_tables_snapshot(
        &self,
        tables: &[DiningTable],
    ) -> Result<TableCacheStatus, StorageError> {
        let mut seen_ids = HashSet::new();
        let mut seen_codes = HashSet::new();
        for table in tables {
            let id = table.table_id.trim();
            let code = table.table_code.trim().to_ascii_uppercase();
            let name = table.name.trim();
            if !valid_table_id(id)
                || !valid_table_code(&code)
                || name.is_empty()
                || name.chars().count() > 60
                || table.sort_order < 0
                || table.updated_at_epoch < 0
                || !seen_ids.insert(id.to_string())
                || !seen_codes.insert(code)
            {
                return Err(StorageError::ValidationFailed(
                    "Invalid dining table snapshot".into(),
                ));
            }
        }

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin dining table cache sync"))?;

        // Upsert every table from Cloud snapshot; mark any previously cached table missing from snapshot as inactive
        // so old order references stay traceable while preventing selection for new orders.
        let active_id_set: HashSet<&str> = tables.iter().map(|t| t.table_id.trim()).collect();
        let existing_ids: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT table_id FROM dining_tables_cache")
                .map_err(|err| map_rusqlite_error(err, "List existing cached tables"))?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|err| map_rusqlite_error(err, "Query existing cached tables"))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|err| map_rusqlite_error(err, "Collect existing cached tables"))?;
            rows
        };
        for existing_id in existing_ids {
            if !active_id_set.contains(existing_id.as_str()) {
                tx.execute(
                    "UPDATE dining_tables_cache SET is_active = 0 WHERE table_id = ?1",
                    params![existing_id],
                )
                .map_err(|err| map_rusqlite_error(err, "Deactivate removed cached table"))?;
            }
        }

        for table in tables {
            let code = table.table_code.trim().to_ascii_uppercase();
            tx.execute(
                "INSERT INTO dining_tables_cache (
                    table_id, table_code, name, sort_order, is_active, updated_at_epoch, synced_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                 ON CONFLICT(table_id) DO UPDATE SET
                    table_code = excluded.table_code,
                    name = excluded.name,
                    sort_order = excluded.sort_order,
                    is_active = excluded.is_active,
                    updated_at_epoch = excluded.updated_at_epoch,
                    synced_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
                params![
                    table.table_id.trim(),
                    code,
                    table.name.trim(),
                    table.sort_order,
                    i64::from(table.is_active),
                    table.updated_at_epoch,
                ],
            )
            .map_err(|err| map_rusqlite_error(err, "Upsert dining_tables_cache"))?;
        }

        tx.execute(
            "UPDATE table_cache_state
             SET last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                 last_synced_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                 last_error = ''
             WHERE singleton_id = 1",
            [],
        )
        .map_err(|err| map_rusqlite_error(err, "Record table cache sync success"))?;

        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit dining tables cache"))?;
        drop(conn);
        self.table_cache_status()
    }

    pub fn mark_table_pull_failed(&self, reason: &str) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "UPDATE table_cache_state
             SET last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                 last_error = ?1
             WHERE singleton_id = 1",
            [reason.chars().take(160).collect::<String>()],
        )
        .map_err(|err| map_rusqlite_error(err, "Record table pull error"))?;
        Ok(())
    }

    pub async fn pull_dining_tables(
        &self,
        endpoint: &str,
        bearer_token: &str,
    ) -> Result<TableCacheStatus, StorageError> {
        let url = reqwest::Url::parse(endpoint)
            .map_err(|_| StorageError::ValidationFailed("Invalid tables endpoint".into()))?;
        let local_http =
            url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
        if !(url.scheme() == "https" || local_http)
            || url.path() != "/api/v1/tables"
            || url.query().is_some()
            || url.fragment().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
            || bearer_token.len() != 43
            || !bearer_token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(StorageError::ValidationFailed(
                "Unsafe tables endpoint or invalid bearer token".into(),
            ));
        }

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| StorageError::QueryFailed("Create tables HTTP client".into()))?;

        let response = client.get(url).bearer_auth(bearer_token).send().await;
        let payload = match response {
            Ok(resp) if resp.status().is_success() => match resp.json::<RemoteTablesResponse>().await {
                Ok(parsed) => Ok(parsed),
                Err(_) => {
                    Err("Phản hồi danh sách bàn từ Cloud không hợp lệ. Đang dùng danh sách bàn đã lưu trên máy.")
                }
            },
            Ok(resp)
                if resp.status() == reqwest::StatusCode::UNAUTHORIZED
                    || resp.status() == reqwest::StatusCode::FORBIDDEN =>
            {
                Err("Token đồng bộ không hợp lệ hoặc đã bị thu hồi (HTTP 401/403). Đang dùng bàn đã lưu trên máy.")
            }
            _ => Err("Không thể tải danh sách bàn từ Cloud. Đang dùng danh sách bàn đã lưu trên máy."),
        };

        let payload = match payload {
            Ok(parsed) => parsed,
            Err(reason) => {
                self.mark_table_pull_failed(reason)?;
                return self.table_cache_status();
            }
        };

        let tables: Vec<DiningTable> = payload
            .tables
            .into_iter()
            .map(|t| DiningTable {
                table_id: t.table_id,
                table_code: t.table_code,
                name: t.name,
                sort_order: t.sort_order,
                is_active: t.is_active,
                updated_at_epoch: t.updated_at_epoch,
            })
            .collect();

        if self.apply_dining_tables_snapshot(&tables).is_err() {
            self.mark_table_pull_failed(
                "Dữ liệu danh sách bàn từ Cloud không hợp lệ. Đang dùng bàn đã lưu trên máy.",
            )?;
        }
        self.table_cache_status()
    }

    pub async fn run_table_pull_cycle(
        &self,
    ) -> Result<Option<TablePullCycleOutcome>, StorageError> {
        let Some((initial_base_url, initial_token)) = self.cloud_sync_credentials()? else {
            return Ok(None);
        };
        if initial_base_url.is_empty() || initial_token.len() != 43 {
            return Ok(None);
        }

        if self
            .table_pull_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            self.table_pull_rerun_requested
                .store(true, Ordering::Release);
            return Ok(None);
        }

        let _flight_guard = TablePullFlightGuard(&self.table_pull_in_flight);
        self.table_pull_rerun_requested
            .store(false, Ordering::Release);

        let mut latest_status = self.table_cache_status()?;
        for _pass in 0..2 {
            let Some((base_url, token)) = self.cloud_sync_credentials()? else {
                break;
            };
            let endpoint = format!("{base_url}/api/v1/tables");
            latest_status = self.pull_dining_tables(&endpoint, &token).await?;
            let hit_error = !latest_status.last_error.is_empty();
            let rerun = self
                .table_pull_rerun_requested
                .swap(false, Ordering::AcqRel);
            if !rerun || hit_error {
                break;
            }
        }

        let table_count = latest_status.tables.len();
        Ok(Some(TablePullCycleOutcome {
            table_count,
            status: latest_status,
        }))
    }
}
