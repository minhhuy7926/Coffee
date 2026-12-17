use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::payments::sha256_hex;
use crate::storage::repository::StorageManager;
use crate::storage::sepay::mask_token;
use crate::storage::shifts::ShiftSummary;
use crate::storage::sync::SyncRunResult;
use crate::storage::workspace::{parse_optional_json, WORKSPACE_INVENTORY_KEY, WORKSPACE_RECIPES_KEY};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const CLOUD_SYNC_URL_KEY: &str = "cloud_sync_base_url";
const CLOUD_SYNC_TOKEN_KEY: &str = "cloud_sync_bearer_token";
const CLOUD_SYNC_AUTO_ENABLED_KEY: &str = "cloud_sync_auto_enabled";
const CLOUD_SYNC_LAST_AT_KEY: &str = "cloud_sync_last_at";
const CLOUD_SYNC_LAST_SHIFT_AT_KEY: &str = "cloud_sync_last_shift_at";
const CLOUD_SYNC_LAST_ERROR_KEY: &str = "cloud_sync_last_error";
const CLOUD_SYNC_SHIFT_DIGESTS_KEY: &str = "cloud_sync_shift_digests_json";
const CLOUD_SYNC_SHIFT_WATERMARK_KEY: &str = "cloud_sync_shift_closed_watermark_rowid";
const CLOUD_SYNC_INVENTORY_HASH_KEY: &str = "cloud_sync_inventory_last_hash";

const SHIFT_SYNC_BATCH_SIZE: usize = 20;
const SHIFT_SYNC_MAX_BATCHES_PER_PASS: usize = 10;
const MAX_SHIFT_PAYLOAD_BYTES: usize = 131_072;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConfigureCloudSyncInput {
    pub base_url: String,
    pub bearer_token: Option<String>,
    #[serde(default)]
    pub clear_token: bool,
    #[serde(default)]
    pub auto_sync_enabled: Option<bool>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudSyncStatus {
    pub configured: bool,
    pub auto_sync_enabled: bool,
    pub in_flight: bool,
    pub base_url: String,
    pub token_hint: String,
    pub pending_count: i64,
    pub pending_shift_count: i64,
    pub synced_count: i64,
    pub failed_count: i64,
    pub conflict_count: i64,
    pub last_sync_at: Option<String>,
    pub last_shift_sync_at: Option<String>,
    pub last_error: String,
}

/// Non-sensitive cloud sync indicator safe for STAFF+ POS header display
/// (never exposes worker URL or device token hint).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudSyncIndicator {
    pub configured: bool,
    pub auto_sync_enabled: bool,
    pub in_flight: bool,
    pub pending_count: i64,
    pub pending_shift_count: i64,
    pub synced_count: i64,
    pub failed_count: i64,
    pub conflict_count: i64,
    pub last_sync_at: Option<String>,
    pub last_shift_sync_at: Option<String>,
    pub last_error: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShiftSyncSummaryResult {
    pub attempted: usize,
    pub synced: usize,
    pub failed: usize,
    pub http_status: Option<u16>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudSyncNowOutcome {
    pub run: SyncRunResult,
    pub shifts: ShiftSyncSummaryResult,
    pub status: CloudSyncStatus,
}

#[derive(Serialize)]
struct ShiftHandoverCloudPayload<'a> {
    handover_id: &'a str,
    from_staff_id: Option<&'a str>,
    from_staff_name_snapshot: &'a str,
    to_staff_id: &'a str,
    to_staff_name_snapshot: &'a str,
    expected_cash_vnd: i64,
    counted_cash_vnd: i64,
    variance_vnd: i64,
    note: &'a str,
    needs_admin_review: bool,
    handed_over_at: &'a str,
}

#[derive(Serialize)]
struct ShiftSummaryCloudPayload<'a> {
    shift_id: &'a str,
    shift_code: &'a str,
    shift_type: &'a str,
    planned_start_hm: Option<&'a str>,
    planned_end_hm: Option<&'a str>,
    crosses_midnight: bool,
    status: &'a str,
    opened_by_staff_id: Option<&'a str>,
    opened_by_name_snapshot: Option<&'a str>,
    current_staff_id: Option<&'a str>,
    current_staff_name_snapshot: Option<&'a str>,
    closed_by_staff_id: Option<&'a str>,
    closed_by_name_snapshot: Option<&'a str>,
    opening_float_vnd: i64,
    reference_shift_id: Option<&'a str>,
    reference_handover_vnd: Option<i64>,
    opening_variance_vnd: i64,
    opening_note: &'a str,
    expected_cash_vnd: i64,
    counted_cash_vnd: Option<i64>,
    closing_variance_vnd: Option<i64>,
    closing_note: &'a str,
    confirmed_qr_vnd: i64,
    needs_admin_review: bool,
    handovers: Vec<ShiftHandoverCloudPayload<'a>>,
    opened_at: &'a str,
    closed_at: Option<&'a str>,
}

#[derive(Deserialize)]
struct ShiftSyncServerResponse {
    status: String,
    shift_id: String,
    #[serde(default)]
    handover_count: Option<usize>,
    #[serde(default)]
    ignored_stale_open: bool,
}

#[derive(Deserialize)]
struct ShiftSyncErrorBody {
    error: Option<String>,
}

struct SyncFlightGuard<'a>(&'a AtomicBool);

impl Drop for SyncFlightGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn non_empty_str(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn build_shift_payload(summary: &ShiftSummary) -> ShiftSummaryCloudPayload<'_> {
    // Never silently slice/drop handovers: timekeeping depends on every handover from shift start to close.
    let handovers = summary
        .handovers
        .iter()
        .map(|h| ShiftHandoverCloudPayload {
            handover_id: &h.handover_id,
            from_staff_id: h.from_staff_id.as_deref(),
            from_staff_name_snapshot: &h.from_staff_name_snapshot,
            to_staff_id: &h.to_staff_id,
            to_staff_name_snapshot: &h.to_staff_name_snapshot,
            expected_cash_vnd: h.expected_cash_vnd,
            counted_cash_vnd: h.counted_cash_vnd,
            variance_vnd: h.variance_vnd,
            note: &h.note,
            needs_admin_review: h.needs_admin_review,
            handed_over_at: &h.created_at,
        })
        .collect();

    ShiftSummaryCloudPayload {
        shift_id: &summary.shift.shift_id,
        shift_code: &summary.shift.shift_code,
        shift_type: &summary.shift.shift_type,
        planned_start_hm: non_empty_str(&summary.shift.planned_start_hm),
        planned_end_hm: non_empty_str(&summary.shift.planned_end_hm),
        crosses_midnight: summary.shift.crosses_midnight,
        status: &summary.shift.status,
        opened_by_staff_id: summary.shift.opened_by_staff_id.as_deref(),
        opened_by_name_snapshot: non_empty_str(&summary.shift.opened_by_name_snapshot),
        current_staff_id: summary.shift.current_staff_id.as_deref(),
        current_staff_name_snapshot: non_empty_str(&summary.shift.current_staff_name_snapshot),
        closed_by_staff_id: summary.shift.closed_by_staff_id.as_deref(),
        closed_by_name_snapshot: non_empty_str(&summary.shift.closed_by_name_snapshot),
        opening_float_vnd: summary.shift.opening_float_vnd,
        reference_shift_id: summary.shift.reference_shift_id.as_deref(),
        reference_handover_vnd: summary.shift.reference_handover_vnd,
        opening_variance_vnd: summary.shift.opening_variance_vnd,
        opening_note: &summary.shift.opening_note,
        expected_cash_vnd: summary
            .shift
            .expected_cash_vnd
            .unwrap_or(summary.expected_cash_vnd),
        counted_cash_vnd: summary.shift.counted_cash_vnd,
        closing_variance_vnd: summary.shift.variance_vnd,
        closing_note: &summary.shift.close_note,
        confirmed_qr_vnd: summary.confirmed_qr_vnd,
        needs_admin_review: summary.shift.needs_admin_review,
        handovers,
        opened_at: &summary.shift.opened_at,
        closed_at: summary.shift.closed_at.as_deref(),
    }
}

fn read_meta(conn: &rusqlite::Connection, key: &str) -> Result<Option<String>, StorageError> {
    conn.query_row(
        "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|err| map_rusqlite_error(err, "Read app_metadata for cloud sync"))
}

fn upsert_meta(tx: &rusqlite::Transaction<'_>, key: &str, value: &str) -> Result<(), StorageError> {
    tx.execute(
        "INSERT INTO app_metadata (meta_key, meta_value)
         VALUES (?1, ?2)
         ON CONFLICT(meta_key) DO UPDATE SET
           meta_value = excluded.meta_value,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![key, value],
    )
    .map_err(|err| map_rusqlite_error(err, "Write app_metadata for cloud sync"))?;
    Ok(())
}

fn parse_auto_enabled(raw: Option<&str>) -> bool {
    !matches!(
        raw.map(str::trim),
        Some("0") | Some("false") | Some("FALSE")
    )
}

fn normalize_cloud_base_url(raw: &str) -> Result<String, StorageError> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| {
        StorageError::ValidationFailed(
            "Địa chỉ Cloudflare Worker không hợp lệ. Ví dụ: https://brewpos-api.tenban.workers.dev"
                .into(),
        )
    })?;
    let local_http =
        parsed.scheme() == "http" && matches!(parsed.host_str(), Some("127.0.0.1" | "localhost"));
    if !(parsed.scheme() == "https" || local_http)
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err(StorageError::ValidationFailed(
            "Địa chỉ Cloudflare Worker bắt buộc dùng HTTPS hợp lệ (không chứa query/user).".into(),
        ));
    }
    let mut base = format!("{}://{}", parsed.scheme(), parsed.host_str().unwrap_or(""));
    if let Some(port) = parsed.port() {
        base.push_str(&format!(":{port}"));
    }
    Ok(base)
}

fn validate_device_token(token: &str) -> Result<(), StorageError> {
    if token.len() != 43
        || !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(StorageError::ValidationFailed(
            "Device Token đồng bộ Cloudflare phải đúng 43 ký tự (chữ, số, '-' hoặc '_').".into(),
        ));
    }
    Ok(())
}

fn validate_device_endpoint(endpoint: &str, expected_path: &str, label: &str) -> Result<reqwest::Url, StorageError> {
    let url = reqwest::Url::parse(endpoint)
        .map_err(|_| StorageError::ValidationFailed(format!("Invalid {label} sync endpoint")))?;
    let local_http =
        url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
    if !(url.scheme() == "https" || local_http)
        || url.path() != expected_path
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(StorageError::ValidationFailed(format!(
            "Unsafe {label} sync endpoint"
        )));
    }
    Ok(url)
}

fn validate_shift_endpoint(endpoint: &str) -> Result<reqwest::Url, StorageError> {
    validate_device_endpoint(endpoint, "/api/v1/devices/self/shifts", "shift")
}

fn validate_inventory_endpoint(endpoint: &str) -> Result<reqwest::Url, StorageError> {
    validate_device_endpoint(endpoint, "/api/v1/devices/self/inventory", "inventory")
}

impl StorageManager {
    pub(crate) fn cloud_sync_credentials(&self) -> Result<Option<(String, String)>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let base_url = read_meta(&conn, CLOUD_SYNC_URL_KEY)?.unwrap_or_default();
        let token = read_meta(&conn, CLOUD_SYNC_TOKEN_KEY)?.unwrap_or_default();
        let trimmed_url = base_url.trim().trim_end_matches('/').to_string();
        let trimmed_token = token.trim().to_string();
        if trimmed_url.is_empty() || trimmed_token.len() != 43 {
            return Ok(None);
        }
        Ok(Some((trimmed_url, trimmed_token)))
    }

    fn compute_pending_shift_count_locked(
        conn: &rusqlite::Connection,
    ) -> Result<i64, StorageError> {
        let watermark = read_meta(conn, CLOUD_SYNC_SHIFT_WATERMARK_KEY)?
            .and_then(|raw| raw.trim().parse::<i64>().ok())
            .filter(|v| *v >= 0)
            .unwrap_or(0);
        let mut pending = Self::count_closed_shifts_after_watermark(conn, watermark)?;
        if let Some(open_summary) = Self::load_open_shift_summary_locked(conn)? {
            let known_digests: HashMap<String, String> =
                read_meta(conn, CLOUD_SYNC_SHIFT_DIGESTS_KEY)?
                    .and_then(|raw| serde_json::from_str(&raw).ok())
                    .unwrap_or_default();
            let payload = build_shift_payload(&open_summary);
            let payload_json = serde_json::to_string(&payload).map_err(|err| {
                StorageError::QueryFailed(format!("Serialize open shift for pending count: {err}"))
            })?;
            let digest = sha256_hex(payload_json.as_bytes());
            if known_digests.get(&open_summary.shift.shift_id) != Some(&digest) {
                pending += 1;
            }
        }
        Ok(pending)
    }

    fn read_cloud_sync_status_locked(
        &self,
        conn: &rusqlite::Connection,
    ) -> Result<CloudSyncStatus, StorageError> {
        let base_url = read_meta(conn, CLOUD_SYNC_URL_KEY)?.unwrap_or_default();
        let token = read_meta(conn, CLOUD_SYNC_TOKEN_KEY)?.unwrap_or_default();
        let auto_sync_enabled =
            parse_auto_enabled(read_meta(conn, CLOUD_SYNC_AUTO_ENABLED_KEY)?.as_deref());
        let last_sync_at = read_meta(conn, CLOUD_SYNC_LAST_AT_KEY)?
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let last_shift_sync_at = read_meta(conn, CLOUD_SYNC_LAST_SHIFT_AT_KEY)?
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let last_error = read_meta(conn, CLOUD_SYNC_LAST_ERROR_KEY)?.unwrap_or_default();

        let (pending_count, synced_count, failed_count, conflict_count): (i64, i64, i64, i64) =
            conn.query_row(
                "SELECT
                    COUNT(*) FILTER (WHERE status IN ('PENDING_SYNC', 'FAILED_SYNC') AND manual_resolution_required = 0),
                    COUNT(*) FILTER (WHERE status = 'CLOUD_ACKNOWLEDGED'),
                    COUNT(*) FILTER (WHERE status = 'FAILED_SYNC' AND manual_resolution_required = 0),
                    COUNT(*) FILTER (WHERE manual_resolution_required = 1)
                 FROM sync_outbox",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(|err| map_rusqlite_error(err, "Read sync_outbox counts"))?;
        let zero_counts: (i64, i64, i64, i64) = conn
            .query_row(
                "SELECT COUNT(*) FILTER(WHERE status IN ('PENDING_SYNC','FAILED_SYNC')),
                    COUNT(*) FILTER(WHERE status='CLOUD_ACKNOWLEDGED'),
                    COUNT(*) FILTER(WHERE status='FAILED_SYNC'),
                    COUNT(*) FILTER(WHERE status='NEEDS_RECONCILIATION') FROM zero_total_sales",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|err| map_rusqlite_error(err, "Read zero-total sync counts"))?;

        let pending_shift_count = Self::compute_pending_shift_count_locked(conn)?;

        let configured = !base_url.trim().is_empty() && token.trim().len() == 43;
        Ok(CloudSyncStatus {
            configured,
            auto_sync_enabled,
            in_flight: self.sync_in_flight.load(Ordering::Acquire),
            base_url,
            token_hint: mask_token(&token),
            pending_count: pending_count + zero_counts.0,
            pending_shift_count,
            synced_count: synced_count + zero_counts.1,
            failed_count: failed_count + zero_counts.2,
            conflict_count: conflict_count + zero_counts.3,
            last_sync_at,
            last_shift_sync_at,
            last_error,
        })
    }

    pub fn get_cloud_sync_status(
        &self,
        session_token: &str,
    ) -> Result<CloudSyncStatus, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        self.read_cloud_sync_status_locked(&conn)
    }

    pub fn get_cloud_sync_indicator(
        &self,
        session_token: &str,
    ) -> Result<CloudSyncIndicator, StorageError> {
        self.require_role(session_token, "STAFF")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let status = self.read_cloud_sync_status_locked(&conn)?;
        Ok(CloudSyncIndicator {
            configured: status.configured,
            auto_sync_enabled: status.auto_sync_enabled,
            in_flight: status.in_flight,
            pending_count: status.pending_count,
            pending_shift_count: status.pending_shift_count,
            synced_count: status.synced_count,
            failed_count: status.failed_count,
            conflict_count: status.conflict_count,
            last_sync_at: status.last_sync_at,
            last_shift_sync_at: status.last_shift_sync_at,
            last_error: status.last_error,
        })
    }

    pub fn configure_cloud_sync(
        &self,
        session_token: &str,
        input: ConfigureCloudSyncInput,
    ) -> Result<CloudSyncStatus, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let base_url = normalize_cloud_base_url(&input.base_url)?;
        let incoming_token = input
            .bearer_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if let Some(tok) = incoming_token {
            validate_device_token(tok)?;
        }

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let previous_url = read_meta(&conn, CLOUD_SYNC_URL_KEY)?.unwrap_or_default();
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin configure cloud sync"))?;
        upsert_meta(&tx, CLOUD_SYNC_URL_KEY, &base_url)?;
        if previous_url.trim() != base_url.trim() {
            // Worker target changed: reset shift watermark & digest cache so all shifts backfill to the new D1 DB.
            upsert_meta(&tx, CLOUD_SYNC_SHIFT_WATERMARK_KEY, "0")?;
            upsert_meta(&tx, CLOUD_SYNC_SHIFT_DIGESTS_KEY, "{}")?;
        }
        if input.clear_token {
            tx.execute(
                "DELETE FROM app_metadata WHERE meta_key = ?1",
                params![CLOUD_SYNC_TOKEN_KEY],
            )
            .map_err(|err| map_rusqlite_error(err, "Clear cloud sync token"))?;
        } else if let Some(tok) = incoming_token {
            upsert_meta(&tx, CLOUD_SYNC_TOKEN_KEY, tok)?;
        }
        if let Some(auto_enabled) = input.auto_sync_enabled {
            upsert_meta(
                &tx,
                CLOUD_SYNC_AUTO_ENABLED_KEY,
                if auto_enabled { "1" } else { "0" },
            )?;
        }
        upsert_meta(&tx, CLOUD_SYNC_LAST_ERROR_KEY, "")?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit cloud sync config"))?;

        self.read_cloud_sync_status_locked(&conn)
    }

    fn persist_shift_sync_checkpoint(
        &self,
        closed_watermark_rowid: i64,
        known_digests: &HashMap<String, String>,
        stamp_last_shift_at: bool,
    ) -> Result<(), StorageError> {
        let encoded = serde_json::to_string(known_digests).unwrap_or_else(|_| "{}".into());
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin save shift sync checkpoint"))?;
        upsert_meta(
            &tx,
            CLOUD_SYNC_SHIFT_WATERMARK_KEY,
            &closed_watermark_rowid.to_string(),
        )?;
        upsert_meta(&tx, CLOUD_SYNC_SHIFT_DIGESTS_KEY, &encoded)?;
        if stamp_last_shift_at {
            let now_iso: String = tx
                .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |r| {
                    r.get(0)
                })
                .unwrap_or_default();
            upsert_meta(&tx, CLOUD_SYNC_LAST_SHIFT_AT_KEY, &now_iso)?;
        }
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit shift sync checkpoint"))?;
        Ok(())
    }

    async fn push_shift_summaries(
        &self,
        shifts_endpoint: &str,
        bearer_token: &str,
    ) -> Result<(ShiftSyncSummaryResult, Option<String>), StorageError> {
        let url = validate_shift_endpoint(shifts_endpoint)?;
        validate_device_token(bearer_token)?;

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| StorageError::QueryFailed("Create shift sync HTTP client".into()))?;

        let mut result = ShiftSyncSummaryResult {
            attempted: 0,
            synced: 0,
            failed: 0,
            http_status: None,
        };
        let mut shift_error: Option<String> = None;

        for _batch in 0..SHIFT_SYNC_MAX_BATCHES_PER_PASS {
            let (mut watermark, mut known_digests, min_open_rowid): (
                i64,
                HashMap<String, String>,
                Option<i64>,
            ) = {
                let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
                let wm = read_meta(&conn, CLOUD_SYNC_SHIFT_WATERMARK_KEY)?
                    .and_then(|raw| raw.trim().parse::<i64>().ok())
                    .filter(|v| *v >= 0)
                    .unwrap_or(0);
                let digests = read_meta(&conn, CLOUD_SYNC_SHIFT_DIGESTS_KEY)?
                    .and_then(|raw| serde_json::from_str(&raw).ok())
                    .unwrap_or_default();
                let open_rowid = Self::min_open_shift_rowid(&conn)?;
                (wm, digests, open_rowid)
            };

            let items =
                self.load_unacked_shift_summaries_for_cloud_sync(watermark, SHIFT_SYNC_BATCH_SIZE)?;
            if items.is_empty() {
                break;
            }

            let initial_watermark = watermark;
            let mut hit_error = false;
            let mut watermark_advanced_without_http = false;

            for item in &items {
                let summary = &item.summary;
                let payload = build_shift_payload(summary);
                let payload_json = serde_json::to_string(&payload).map_err(|err| {
                    StorageError::QueryFailed(format!("Serialize shift summary for sync: {err}"))
                })?;
                let digest = sha256_hex(payload_json.as_bytes());
                let already_acked = known_digests.get(&summary.shift.shift_id) == Some(&digest);
                let can_advance_watermark = summary.shift.status == "SHIFT_CLOSED"
                    && min_open_rowid.is_none_or(|open_r| item.rowid < open_r);

                if already_acked {
                    if can_advance_watermark && item.rowid > watermark {
                        watermark = item.rowid;
                        known_digests.remove(&summary.shift.shift_id);
                        watermark_advanced_without_http = true;
                    }
                    continue;
                }

                result.attempted += 1;
                if payload_json.len() > MAX_SHIFT_PAYLOAD_BYTES {
                    result.failed += 1;
                    shift_error = Some(format!(
                        "Dữ liệu ca {} vượt giới hạn đồng bộ ({} > {} byte); chưa xác nhận ACK để tránh mất dữ liệu bàn giao.",
                        summary.shift.shift_code,
                        payload_json.len(),
                        MAX_SHIFT_PAYLOAD_BYTES
                    ));
                    hit_error = true;
                    break;
                }
                let expected_handover_count = summary.handovers.len();
                let response = client
                    .post(url.clone())
                    .bearer_auth(bearer_token)
                    .header(reqwest::header::CONTENT_TYPE, "application/json")
                    .body(payload_json)
                    .send()
                    .await;

                match response {
                    Ok(resp) => {
                        let status_code = resp.status().as_u16();
                        result.http_status = Some(status_code);
                        if resp.status() == reqwest::StatusCode::OK {
                            match resp.json::<ShiftSyncServerResponse>().await {
                                Ok(parsed)
                                    if parsed.status == "recorded"
                                        && parsed.shift_id == summary.shift.shift_id
                                        && (parsed.ignored_stale_open
                                            || parsed
                                                .handover_count
                                                .is_none_or(|c| c == expected_handover_count)) =>
                                {
                                    result.synced += 1;
                                    if can_advance_watermark && item.rowid > watermark {
                                        watermark = item.rowid;
                                        known_digests.remove(&summary.shift.shift_id);
                                    } else {
                                        known_digests
                                            .insert(summary.shift.shift_id.clone(), digest);
                                    }
                                    // Persist durable checkpoint immediately after every verified ACK
                                    // so crashes/restarts mid-backfill resume cleanly without data loss.
                                    self.persist_shift_sync_checkpoint(
                                        watermark,
                                        &known_digests,
                                        true,
                                    )?;
                                    watermark_advanced_without_http = false;
                                }
                                Ok(parsed)
                                    if parsed.status == "recorded"
                                        && parsed.shift_id == summary.shift.shift_id =>
                                {
                                    result.failed += 1;
                                    shift_error = Some(format!(
                                        "Cloudflare xác nhận thiếu bàn giao cho ca {} ({:?}/{}); chưa ghi nhận ACK.",
                                        summary.shift.shift_code,
                                        parsed.handover_count,
                                        expected_handover_count
                                    ));
                                    hit_error = true;
                                    break;
                                }
                                _ => {
                                    result.failed += 1;
                                    shift_error = Some(
                                        "Phản hồi đồng bộ ca từ Cloudflare không hợp lệ; sẽ tự thử lại."
                                            .into(),
                                    );
                                    hit_error = true;
                                    break;
                                }
                            }
                        } else {
                            let server_code = resp
                                .json::<ShiftSyncErrorBody>()
                                .await
                                .ok()
                                .and_then(|b| b.error)
                                .filter(|s| !s.trim().is_empty());
                            result.failed += 1;
                            shift_error = Some(match server_code {
                                Some(code) => format!(
                                    "Cloudflare trả mã HTTP {status_code} ({code}) khi đồng bộ ca tiền mặt."
                                ),
                                None => format!(
                                    "Cloudflare trả mã HTTP {status_code} khi đồng bộ ca tiền mặt."
                                ),
                            });
                            hit_error = true;
                            break;
                        }
                    }
                    Err(_) => {
                        result.failed += 1;
                        shift_error = Some(
                            "Không kết nối được tới Cloudflare khi đồng bộ ca tiền mặt; dữ liệu vẫn an toàn trên máy."
                                .into(),
                        );
                        hit_error = true;
                        break;
                    }
                }
            }

            if watermark_advanced_without_http {
                self.persist_shift_sync_checkpoint(watermark, &known_digests, false)?;
            }

            if hit_error || items.len() < SHIFT_SYNC_BATCH_SIZE || watermark <= initial_watermark {
                break;
            }
        }

        Ok((result, shift_error))
    }

    /// Single-flight cloud sync cycle shared by:
    /// - manual ADMIN trigger (`only_if_auto_enabled = false`),
    /// - post-COMMIT payment & shift triggers (`only_if_auto_enabled = true`),
    /// - 60-second periodic background task (`only_if_auto_enabled = true`).
    ///
    /// Guarantees no two sync passes execute concurrently. If another trigger arrives
    /// while a sync is in flight, it sets `sync_rerun_requested` and returns `Ok(None)`
    /// immediately; the active pass coalesces into at most one clean follow-up pass.
    pub async fn run_cloud_sync_cycle(
        &self,
        only_if_auto_enabled: bool,
    ) -> Result<Option<CloudSyncNowOutcome>, StorageError> {
        let (initial_url, initial_token, auto_enabled) = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let url = read_meta(&conn, CLOUD_SYNC_URL_KEY)?.unwrap_or_default();
            let tok = read_meta(&conn, CLOUD_SYNC_TOKEN_KEY)?.unwrap_or_default();
            let auto =
                parse_auto_enabled(read_meta(&conn, CLOUD_SYNC_AUTO_ENABLED_KEY)?.as_deref());
            (url, tok, auto)
        };

        if initial_url.trim().is_empty() || initial_token.trim().len() != 43 {
            if only_if_auto_enabled {
                return Ok(None);
            }
            return Err(StorageError::ValidationFailed(
                "Chưa cấu hình URL Cloudflare Worker hoặc Device Token (43 ký tự). Hãy lưu cấu hình trước khi đồng bộ."
                    .into(),
            ));
        }

        if only_if_auto_enabled && !auto_enabled {
            return Ok(None);
        }

        if self
            .sync_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            self.sync_rerun_requested.store(true, Ordering::Release);
            return Ok(None);
        }

        let flight_guard = SyncFlightGuard(&self.sync_in_flight);
        self.sync_rerun_requested.store(false, Ordering::Release);

        let mut combined_run = SyncRunResult {
            attempted: 0,
            acknowledged: 0,
            conflicts: 0,
            retry_scheduled: 0,
            http_status: None,
        };
        let mut combined_shifts = ShiftSyncSummaryResult {
            attempted: 0,
            synced: 0,
            failed: 0,
            http_status: None,
        };

        for _pass in 0..2 {
            let (base_url, token) = {
                let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
                let url = read_meta(&conn, CLOUD_SYNC_URL_KEY)?.unwrap_or_default();
                let tok = read_meta(&conn, CLOUD_SYNC_TOKEN_KEY)?.unwrap_or_default();
                (url, tok)
            };
            if base_url.trim().is_empty() || token.trim().len() != 43 {
                break;
            }

            let trimmed_base = base_url.trim_end_matches('/');
            let events_endpoint = format!("{trimmed_base}/api/v1/sync/events");
            let shifts_endpoint = format!("{trimmed_base}/api/v1/devices/self/shifts");
            let now_ms = i64::try_from(
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0),
            )
            .unwrap_or(0);

            // Drain up to 5 batches (100 events) per pass using the unchanged sync_once protocol
            let mut pass_run = SyncRunResult {
                attempted: 0,
                acknowledged: 0,
                conflicts: 0,
                retry_scheduled: 0,
                http_status: None,
            };
            for _ in 0..5 {
                let step = self
                    .sync_once(&events_endpoint, token.trim(), now_ms)
                    .await?;
                pass_run.attempted += step.attempted;
                pass_run.acknowledged += step.acknowledged;
                pass_run.conflicts += step.conflicts;
                pass_run.retry_scheduled += step.retry_scheduled;
                if step.http_status.is_some() {
                    pass_run.http_status = step.http_status;
                }
                if step.attempted < 20 || step.retry_scheduled > 0 {
                    break;
                }
            }
            let zero_step = self
                .sync_zero_total_once(&events_endpoint, token.trim(), now_ms)
                .await?;
            pass_run.attempted += zero_step.attempted;
            pass_run.acknowledged += zero_step.acknowledged;
            pass_run.conflicts += zero_step.conflicts;
            pass_run.retry_scheduled += zero_step.retry_scheduled;
            if zero_step.http_status.is_some() {
                pass_run.http_status = zero_step.http_status;
            }

            let (pass_shifts, shift_err) = self
                .push_shift_summaries(&shifts_endpoint, token.trim())
                .await?;
            // Loyalty events follow financial ACKs; unresolved items stay in their own durable queue.
            if let Err(err) = self
                .sync_loyalty_after_finance(trimmed_base, token.trim())
                .await
            {
                eprintln!("[BrewPOS] Loyalty sync deferred: {err}");
            }
            let (inventory_synced, inventory_err) = match self
                .push_workspace_inventory_and_recipes(trimmed_base, token.trim(), !only_if_auto_enabled)
                .await
            {
                Ok(changed) => (changed, None),
                Err(err) => {
                    eprintln!("[BrewPOS] Workspace inventory/recipe sync deferred: {err}");
                    (false, Some(err.to_string()))
                }
            };

            combined_run.attempted += pass_run.attempted;
            combined_run.acknowledged += pass_run.acknowledged;
            combined_run.conflicts += pass_run.conflicts;
            combined_run.retry_scheduled += pass_run.retry_scheduled;
            if pass_run.http_status.is_some() {
                combined_run.http_status = pass_run.http_status;
            }

            combined_shifts.attempted += pass_shifts.attempted;
            combined_shifts.synced += pass_shifts.synced;
            combined_shifts.failed += pass_shifts.failed;
            if pass_shifts.http_status.is_some() {
                combined_shifts.http_status = pass_shifts.http_status;
            }

            let mut err_parts: Vec<String> = Vec::new();
            if pass_run.conflicts > 0 {
                err_parts.push(format!(
                    "Phát hiện {} xung đột cần đối soát thủ công.",
                    pass_run.conflicts
                ));
            } else if pass_run.retry_scheduled > 0 {
                let msg = match pass_run.http_status {
                    Some(code) => format!(
                        "Cloudflare trả mã HTTP {code}; {} sự kiện đang chờ thử lại.",
                        pass_run.retry_scheduled
                    ),
                    None => format!(
                        "Không kết nối được tới Cloudflare; {} sự kiện vẫn an toàn trên máy để thử lại.",
                        pass_run.retry_scheduled
                    ),
                };
                err_parts.push(msg);
            }
            if let Some(s_err) = shift_err {
                err_parts.push(s_err);
            }
            if let Some(inv_err) = inventory_err.as_ref() {
                err_parts.push(inv_err.clone());
            }
            let err_note = err_parts.join(" ");

            {
                let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
                let (remaining_failed, remaining_conflicts): (i64, i64) = conn
                    .query_row(
                        "SELECT
                            COUNT(*) FILTER (WHERE status = 'FAILED_SYNC' AND manual_resolution_required = 0),
                            COUNT(*) FILTER (WHERE manual_resolution_required = 1)
                         FROM sync_outbox",
                        [],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .map_err(|err| map_rusqlite_error(err, "Check remaining sync failures"))?;
                let (zero_failed,zero_conflicts):(i64,i64)=conn.query_row(
                    "SELECT COUNT(*) FILTER(WHERE status='FAILED_SYNC'),COUNT(*) FILTER(WHERE status='NEEDS_RECONCILIATION') FROM zero_total_sales",
                    [],|r|Ok((r.get(0)?,r.get(1)?)),
                ).map_err(|err|map_rusqlite_error(err,"Check zero-total sync failures"))?;
                let remaining_failed = remaining_failed + zero_failed;
                let remaining_conflicts = remaining_conflicts + zero_conflicts;

                let did_verified_sync = pass_run.acknowledged > 0 || pass_shifts.synced > 0 || inventory_synced;
                let has_new_error = !err_note.is_empty();
                let should_clear_error =
                    !has_new_error && remaining_failed == 0 && remaining_conflicts == 0;
                let should_stamp_sync_at = did_verified_sync
                    && pass_run.retry_scheduled == 0
                    && pass_run.conflicts == 0
                    && pass_shifts.failed == 0
                    && remaining_failed == 0
                    && remaining_conflicts == 0;

                if has_new_error || should_stamp_sync_at || should_clear_error {
                    let prev_error =
                        read_meta(&conn, CLOUD_SYNC_LAST_ERROR_KEY)?.unwrap_or_default();
                    let error_needs_write =
                        has_new_error || (should_clear_error && !prev_error.is_empty());
                    if should_stamp_sync_at || error_needs_write {
                        let tx = conn
                            .transaction_with_behavior(TransactionBehavior::Immediate)
                            .map_err(|err| map_rusqlite_error(err, "Record cloud sync outcome"))?;
                        if should_stamp_sync_at {
                            let now_iso: String = tx
                                .query_row(
                                    "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
                                    [],
                                    |r| r.get(0),
                                )
                                .unwrap_or_default();
                            upsert_meta(&tx, CLOUD_SYNC_LAST_AT_KEY, &now_iso)?;
                        }
                        if has_new_error {
                            upsert_meta(&tx, CLOUD_SYNC_LAST_ERROR_KEY, &err_note)?;
                        } else if should_clear_error {
                            upsert_meta(&tx, CLOUD_SYNC_LAST_ERROR_KEY, "")?;
                        }
                        tx.commit()
                            .map_err(|err| map_rusqlite_error(err, "Commit cloud sync outcome"))?;
                    }
                }
            }

            let rerun = self.sync_rerun_requested.swap(false, Ordering::AcqRel);
            if !rerun
                || pass_run.retry_scheduled > 0
                || pass_shifts.failed > 0
                || inventory_err.is_some()
            {
                break;
            }
        }

        // Release in-flight guard before reading final status so in_flight accurately reads false.
        drop(flight_guard);

        let status = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            self.read_cloud_sync_status_locked(&conn)?
        };

        Ok(Some(CloudSyncNowOutcome {
            run: combined_run,
            shifts: combined_shifts,
            status,
        }))
    }

    pub async fn run_cloud_sync_now(
        &self,
        session_token: &str,
    ) -> Result<CloudSyncNowOutcome, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        match self.run_cloud_sync_cycle(false).await? {
            Some(outcome) => Ok(outcome),
            None => Err(StorageError::ValidationFailed(
                "Đang có phiên đồng bộ nền chạy. Hệ thống đã ghi nhận chạy nối tiếp ngay khi hoàn tất."
                    .into(),
            )),
        }
    }

    pub async fn refresh_loyalty_balance_now(
        &self,
        session_token: &str,
    ) -> Result<(), StorageError> {
        self.require_role(session_token, "STAFF")?;
        let (base_url, token) = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            (
                read_meta(&conn, CLOUD_SYNC_URL_KEY)?.unwrap_or_default(),
                read_meta(&conn, CLOUD_SYNC_TOKEN_KEY)?.unwrap_or_default(),
            )
        };
        if base_url.trim().is_empty() || token.trim().len() != 43 {
            return Err(StorageError::ValidationFailed(
                "Máy chưa kết nối Cloud để cập nhật điểm.".into(),
            ));
        }
        self.sync_loyalty_after_finance(base_url.trim(), token.trim())
            .await
    }

    pub(crate) async fn push_workspace_inventory_and_recipes(
        &self,
        base_url: &str,
        token: &str,
        force: bool,
    ) -> Result<bool, StorageError> {
        let (inv_raw, rec_raw, last_hash) = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            (
                read_meta(&conn, WORKSPACE_INVENTORY_KEY)?,
                read_meta(&conn, WORKSPACE_RECIPES_KEY)?,
                read_meta(&conn, CLOUD_SYNC_INVENTORY_HASH_KEY)?,
            )
        };
        if inv_raw.is_none() && rec_raw.is_none() {
            return Ok(false);
        }

        let inv_val = parse_optional_json(inv_raw)
            .filter(|v| v.is_array())
            .unwrap_or_else(|| serde_json::json!([]));
        let rec_val = parse_optional_json(rec_raw)
            .filter(|v| v.is_array())
            .unwrap_or_else(|| serde_json::json!([]));

        let payload = serde_json::json!({
            "inventory": inv_val,
            "recipes": rec_val,
        });
        let encoded = serde_json::to_string(&payload).map_err(|err| {
            StorageError::ValidationFailed(format!("Không thể mã hóa kho/công thức để đồng bộ: {err}"))
        })?;
        let digest = sha256_hex(encoded.as_bytes());
        if !force && last_hash.as_deref() == Some(digest.as_str()) {
            return Ok(false);
        }

        let endpoint = format!("{}/api/v1/devices/self/inventory", base_url.trim_end_matches('/'));
        let url = validate_inventory_endpoint(&endpoint)?;
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|err| StorageError::QueryFailed(format!("Inventory sync HTTP setup: {err}")))?;

        let response = client
            .post(url)
            .bearer_auth(token)
            .header("content-type", "application/json")
            .body(encoded)
            .send()
            .await
            .map_err(|err| StorageError::QueryFailed(format!("Inventory sync failed: {err}")))?;

        if !response.status().is_success() {
            let status = response.status().as_u16();
            let snippet = response
                .text()
                .await
                .unwrap_or_default()
                .chars()
                .take(240)
                .collect::<String>();
            return Err(StorageError::QueryFailed(if snippet.trim().is_empty() {
                format!("Kho/công thức lỗi HTTP {status}")
            } else {
                format!("Kho/công thức lỗi HTTP {status}: {snippet}")
            }));
        }

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin save inventory sync hash"))?;
        upsert_meta(&tx, CLOUD_SYNC_INVENTORY_HASH_KEY, &digest)?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit inventory sync hash"))?;
        Ok(true)
    }
}
