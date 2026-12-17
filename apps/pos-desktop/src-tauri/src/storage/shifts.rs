use crate::storage::auth::SessionIdentity;
use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::orders::MAX_ORDER_MONEY_VND;
use crate::storage::payments::sha256_hex;
use crate::storage::repository::StorageManager;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

const SHIFT_CODE_SEQ_KEY: &str = "shift_code_seq";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CashShift {
    pub shift_id: String,
    pub shift_code: String,
    pub status: String,
    pub shift_type: String,
    pub planned_start_hm: String,
    pub planned_end_hm: String,
    pub crosses_midnight: bool,
    pub opened_by_staff_id: Option<String>,
    pub opened_by_name_snapshot: String,
    pub current_staff_id: Option<String>,
    pub current_staff_name_snapshot: String,
    pub reference_shift_id: Option<String>,
    pub reference_handover_vnd: Option<i64>,
    pub opening_float_vnd: i64,
    pub opening_variance_vnd: i64,
    pub opening_note: String,
    pub needs_admin_review: bool,
    pub expected_cash_vnd: Option<i64>,
    pub counted_cash_vnd: Option<i64>,
    pub variance_vnd: Option<i64>,
    pub close_note: String,
    pub closed_by_staff_id: Option<String>,
    pub closed_by_name_snapshot: String,
    pub opened_at: String,
    pub closed_at: Option<String>,
    /// Set once an ADMIN has reviewed the variance (stored in app_metadata, the shift row stays immutable).
    pub reviewed_at: Option<String>,
    pub reviewed_by_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CashShiftHandover {
    pub handover_id: String,
    pub shift_id: String,
    pub from_staff_id: Option<String>,
    pub from_staff_name_snapshot: String,
    pub to_staff_id: String,
    pub to_staff_name_snapshot: String,
    pub expected_cash_vnd: i64,
    pub counted_cash_vnd: i64,
    pub variance_vnd: i64,
    pub note: String,
    pub needs_admin_review: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ShiftSummary {
    pub shift: CashShift,
    pub cash_sales_vnd: i64,
    pub cash_in_vnd: i64,
    pub cash_out_vnd: i64,
    pub cash_refunds_vnd: i64,
    pub confirmed_qr_vnd: i64,
    pub expected_cash_vnd: i64,
    pub handovers: Vec<CashShiftHandover>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LastClosedShiftReference {
    pub close_note: String,
    pub shift_id: String,
    pub shift_code: String,
    pub shift_type: String,
    pub closed_at: String,
    pub closed_by_name_snapshot: String,
    pub counted_cash_vnd: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ShiftOpeningContext {
    pub current_staff: SessionIdentity,
    pub active_shift: Option<ShiftSummary>,
    pub last_closed_shift: Option<LastClosedShiftReference>,
    pub recent_shifts: Vec<CashShift>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct OpeningHandoverInput {
    pub previous_shift_id: String,
    pub withdrawn_vnd: i64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct OpenCashShiftInput {
    #[serde(default)]
    pub handover: Option<OpeningHandoverInput>,
    pub opening_float_vnd: i64,
    pub idempotency_key: String,
    #[serde(default)]
    pub shift_type: Option<String>,
    #[serde(default)]
    pub planned_start_hm: Option<String>,
    #[serde(default)]
    pub planned_end_hm: Option<String>,
    #[serde(default)]
    pub opening_note: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct HandoverCashShiftInput {
    pub shift_id: String,
    pub counted_cash_vnd: i64,
    pub note: String,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RecordCashMovementInput {
    pub shift_id: String,
    pub kind: String,
    pub amount_vnd: i64,
    #[serde(default)]
    pub actor_id: String,
    pub reason: String,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct CloseCashShiftInput {
    #[serde(default)]
    pub reviewed_expected_vnd: Option<i64>,
    pub shift_id: String,
    pub counted_cash_vnd: i64,
    pub note: String,
    pub idempotency_key: String,
}

fn checked_add(current: i64, amount: i64) -> Result<i64, StorageError> {
    current
        .checked_add(amount)
        .ok_or_else(|| StorageError::ValidationFailed("Cash reconciliation overflow".to_string()))
}

fn parse_hm_minutes(raw: &str) -> Option<u16> {
    let trimmed = raw.trim();
    let (hh, mm) = trimmed.split_once(':')?;
    if hh.len() != 2 || mm.len() != 2 {
        return None;
    }
    let h: u16 = hh.parse().ok()?;
    let m: u16 = mm.parse().ok()?;
    if h <= 23 && m <= 59 {
        Some(h * 60 + m)
    } else {
        None
    }
}

fn resolve_shift_schedule(
    raw_type: Option<&str>,
    raw_start: Option<&str>,
    raw_end: Option<&str>,
) -> Result<(String, String, String, bool), StorageError> {
    let shift_type = raw_type
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("KHAC")
        .to_ascii_uppercase();

    let (default_start, default_end) = match shift_type.as_str() {
        "SANG" => ("06:30", "14:00"),
        "CHIEU" => ("14:00", "21:30"),
        "TOI" => ("21:30", "02:00"),
        "KHAC" => ("", ""),
        _ => {
            return Err(StorageError::ValidationFailed(
                "Loại ca phải là SANG, CHIEU, TOI hoặc KHAC.".into(),
            ));
        }
    };

    let start = raw_start
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_start)
        .to_string();
    let end = raw_end
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_end)
        .to_string();

    if start.is_empty() && end.is_empty() {
        return Ok((shift_type, start, end, false));
    }

    let Some(start_min) = parse_hm_minutes(&start) else {
        return Err(StorageError::ValidationFailed(
            "Giờ bắt đầu dự kiến không hợp lệ (định dạng HH:MM).".into(),
        ));
    };
    let Some(end_min) = parse_hm_minutes(&end) else {
        return Err(StorageError::ValidationFailed(
            "Giờ kết thúc dự kiến không hợp lệ (định dạng HH:MM).".into(),
        ));
    };
    if start_min == end_min {
        return Err(StorageError::ValidationFailed(
            "Giờ kết thúc dự kiến phải khác giờ bắt đầu.".into(),
        ));
    }
    let crosses_midnight = end_min < start_min;
    Ok((shift_type, start, end, crosses_midnight))
}

fn next_shift_code(tx: &rusqlite::Transaction<'_>) -> Result<String, StorageError> {
    let existing: Option<String> = tx
        .query_row(
            "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
            params![SHIFT_CODE_SEQ_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Read shift_code_seq"))?;
    let next_seq = match existing {
        Some(raw) => raw.trim().parse::<i64>().unwrap_or(0) + 1,
        None => {
            let count: i64 = tx
                .query_row("SELECT COUNT(*) FROM cash_shifts", [], |r| r.get(0))
                .unwrap_or(0);
            count + 1
        }
    };
    tx.execute(
        "INSERT INTO app_metadata (meta_key, meta_value)
         VALUES (?1, ?2)
         ON CONFLICT(meta_key) DO UPDATE SET
           meta_value = excluded.meta_value,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![SHIFT_CODE_SEQ_KEY, next_seq.to_string()],
    )
    .map_err(|err| map_rusqlite_error(err, "Update shift_code_seq"))?;
    Ok(format!("CA-{next_seq:04}"))
}

const SHIFT_SELECT_COLS: &str = "
    shift_id, shift_code, status, shift_type, planned_start_hm, planned_end_hm, crosses_midnight,
    opened_by_staff_id, opened_by_name_snapshot, current_staff_id, current_staff_name_snapshot,
    reference_shift_id, reference_handover_vnd, opening_float_vnd, opening_variance_vnd,
    opening_note, needs_admin_review, expected_cash_vnd, counted_cash_vnd, variance_vnd,
    close_note, closed_by_staff_id, closed_by_name_snapshot, opened_at, closed_at
";

fn decode_shift_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CashShift> {
    Ok(CashShift {
        shift_id: row.get(0)?,
        shift_code: row.get(1)?,
        status: row.get(2)?,
        shift_type: row.get(3)?,
        planned_start_hm: row.get(4)?,
        planned_end_hm: row.get(5)?,
        crosses_midnight: row.get::<_, i64>(6)? != 0,
        opened_by_staff_id: row.get(7)?,
        opened_by_name_snapshot: row.get(8)?,
        current_staff_id: row.get(9)?,
        current_staff_name_snapshot: row.get(10)?,
        reference_shift_id: row.get(11)?,
        reference_handover_vnd: row.get(12)?,
        opening_float_vnd: row.get(13)?,
        opening_variance_vnd: row.get(14)?,
        opening_note: row.get(15)?,
        needs_admin_review: row.get::<_, i64>(16)? != 0,
        expected_cash_vnd: row.get(17)?,
        counted_cash_vnd: row.get(18)?,
        variance_vnd: row.get(19)?,
        close_note: row.get(20)?,
        closed_by_staff_id: row.get(21)?,
        closed_by_name_snapshot: row.get(22)?,
        opened_at: row.get(23)?,
        closed_at: row.get(24)?,
        reviewed_at: None,
        reviewed_by_name: None,
    })
}

fn load_shift(conn: &Connection, shift_id: &str) -> Result<Option<CashShift>, StorageError> {
    let sql = format!("SELECT {SHIFT_SELECT_COLS} FROM cash_shifts WHERE shift_id = ?1");
    let shift = conn
        .query_row(&sql, params![shift_id], decode_shift_row)
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Read cash shift"))?;
    shift.map(|s| apply_shift_review(conn, s)).transpose()
}

const SHIFT_REVIEW_KEY_PREFIX: &str = "shift_review_";

#[derive(Debug, Clone, Deserialize, Serialize)]
struct ShiftReviewRecord {
    staff_id: String,
    staff_name: String,
    reviewed_at: String,
}

/// Overlay an ADMIN review (if any) on a shift read from cash_shifts.
fn apply_shift_review(conn: &Connection, mut shift: CashShift) -> Result<CashShift, StorageError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
            [format!("{SHIFT_REVIEW_KEY_PREFIX}{}", shift.shift_id)],
            |row| row.get(0),
        )
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Read shift review"))?;
    if let Some(record) = raw.and_then(|v| serde_json::from_str::<ShiftReviewRecord>(&v).ok()) {
        shift.needs_admin_review = false;
        shift.reviewed_at = Some(record.reviewed_at);
        shift.reviewed_by_name = Some(record.staff_name);
    }
    Ok(shift)
}

fn load_handovers_for_shift(
    conn: &Connection,
    shift_id: &str,
) -> Result<Vec<CashShiftHandover>, StorageError> {
    let mut stmt = conn
        .prepare(
            "SELECT handover_id, shift_id, from_staff_id, from_staff_name_snapshot,
                    to_staff_id, to_staff_name_snapshot, expected_cash_vnd, counted_cash_vnd,
                    variance_vnd, note, needs_admin_review, created_at
             FROM cash_shift_handovers
             WHERE shift_id = ?1
             ORDER BY created_at ASC, rowid ASC",
        )
        .map_err(|err| map_rusqlite_error(err, "Prepare shift handovers query"))?;
    let rows = stmt
        .query_map(params![shift_id], |r| {
            Ok(CashShiftHandover {
                handover_id: r.get(0)?,
                shift_id: r.get(1)?,
                from_staff_id: r.get(2)?,
                from_staff_name_snapshot: r.get(3)?,
                to_staff_id: r.get(4)?,
                to_staff_name_snapshot: r.get(5)?,
                expected_cash_vnd: r.get(6)?,
                counted_cash_vnd: r.get(7)?,
                variance_vnd: r.get(8)?,
                note: r.get(9)?,
                needs_admin_review: r.get::<_, i64>(10)? != 0,
                created_at: r.get(11)?,
            })
        })
        .map_err(|err| map_rusqlite_error(err, "Query shift handovers"))?;
    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|err| map_rusqlite_error(err, "Decode shift handover"))?);
    }
    Ok(out)
}

fn load_last_closed_shift_ref(
    conn: &Connection,
) -> Result<Option<LastClosedShiftReference>, StorageError> {
    conn.query_row(
        "SELECT shift_id, shift_code, shift_type, closed_at, closed_by_name_snapshot, counted_cash_vnd, close_note
         FROM cash_shifts
         WHERE status = 'SHIFT_CLOSED' AND counted_cash_vnd IS NOT NULL AND closed_at IS NOT NULL
         ORDER BY closed_at DESC, rowid DESC
         LIMIT 1",
        [],
        |r| {
            Ok(LastClosedShiftReference {
                shift_id: r.get(0)?,
                shift_code: r.get(1)?,
                shift_type: r.get(2)?,
                closed_at: r.get(3)?,
                closed_by_name_snapshot: r.get(4)?,
                counted_cash_vnd: r.get(5)?,
                close_note: r.get(6)?,
            })
        },
    )
    .optional()
    .map_err(|err| map_rusqlite_error(err, "Load last closed shift reference"))
}

fn calculate_shift_summary(
    conn: &Connection,
    shift: CashShift,
) -> Result<ShiftSummary, StorageError> {
    let shift_id = shift.shift_id.clone();
    let handovers = load_handovers_for_shift(conn, &shift_id)?;
    let mut summary = ShiftSummary {
        expected_cash_vnd: shift.opening_float_vnd,
        shift,
        cash_sales_vnd: 0,
        cash_in_vnd: 0,
        cash_out_vnd: 0,
        cash_refunds_vnd: 0,
        confirmed_qr_vnd: 0,
        handovers,
    };
    let mut stmt = conn
        .prepare("SELECT event_type, amount_vnd FROM financial_ledger_entries WHERE shift_id = ?1")
        .map_err(|err| map_rusqlite_error(err, "Prepare shift ledger summary"))?;
    let rows = stmt
        .query_map(params![summary.shift.shift_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(|err| map_rusqlite_error(err, "Read shift ledger events"))?;
    for row in rows {
        let (kind, amount) =
            row.map_err(|err| map_rusqlite_error(err, "Decode shift ledger event"))?;
        match kind.as_str() {
            "CASH_SALE" => summary.cash_sales_vnd = checked_add(summary.cash_sales_vnd, amount)?,
            "CASH_IN" => summary.cash_in_vnd = checked_add(summary.cash_in_vnd, amount)?,
            "CASH_OUT" => summary.cash_out_vnd = checked_add(summary.cash_out_vnd, amount)?,
            "CASH_REFUND" => {
                summary.cash_refunds_vnd = checked_add(summary.cash_refunds_vnd, amount)?
            }
            "QR_SALE" => summary.confirmed_qr_vnd = checked_add(summary.confirmed_qr_vnd, amount)?,
            _ => {}
        }
    }
    summary.expected_cash_vnd = summary
        .expected_cash_vnd
        .checked_add(summary.cash_sales_vnd)
        .and_then(|v| v.checked_add(summary.cash_in_vnd))
        .and_then(|v| v.checked_sub(summary.cash_out_vnd))
        .and_then(|v| v.checked_sub(summary.cash_refunds_vnd))
        .ok_or_else(|| {
            StorageError::ValidationFailed("Cash reconciliation overflow".to_string())
        })?;
    if summary.expected_cash_vnd < 0 {
        return Err(StorageError::ValidationFailed(
            "Expected cash cannot be negative".to_string(),
        ));
    }
    Ok(summary)
}

pub(crate) struct CloudSyncShiftBatchItem {
    pub rowid: i64,
    pub summary: ShiftSummary,
}

#[derive(Serialize)]
struct CashMovementPayload<'a> {
    event_id: &'a str,
    shift_id: &'a str,
    event_type: &'a str,
    amount_vnd: i64,
    actor_id: &'a str,
    reason: &'a str,
    currency: &'static str,
}

impl StorageManager {
    /// Legacy helper preserved for internal/unit-test callers that open a shift without session metadata.
    pub fn open_cash_shift(
        &self,
        opening_float_vnd: i64,
        idempotency_key: &str,
    ) -> Result<CashShift, StorageError> {
        self.open_cash_shift_inner(
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd,
                idempotency_key: idempotency_key.to_string(),
                shift_type: None,
                planned_start_hm: None,
                planned_end_hm: None,
                opening_note: None,
            },
            None,
        )
    }

    /// Authenticated P0 shift opening: derives `staff_id` and `display_name` snapshot strictly
    /// from `session_token` (never trusting frontend actor fields), records planned shift schedule
    /// (including cross-midnight shifts), compares against prior closed shift reference, enforces
    /// mandatory variance explanation, and flags `needs_admin_review` when variance != 0.
    pub fn open_cash_shift_for_session(
        &self,
        session_token: &str,
        input: OpenCashShiftInput,
    ) -> Result<CashShift, StorageError> {
        let identity = self.require_role_identity(session_token, "STAFF")?;
        self.open_cash_shift_inner(input, Some(&identity))
    }

    fn open_cash_shift_inner(
        &self,
        input: OpenCashShiftInput,
        identity: Option<&SessionIdentity>,
    ) -> Result<CashShift, StorageError> {
        let withdrawn = input.handover.as_ref().map_or(0, |h| h.withdrawn_vnd);
        let key = input.idempotency_key.trim();
        let opening_note = input.opening_note.as_deref().unwrap_or("").trim();
        if key.is_empty()
            || key.len() > 128
            || !(0..=MAX_ORDER_MONEY_VND).contains(&input.opening_float_vnd)
            || !(0..=MAX_ORDER_MONEY_VND).contains(&withdrawn)
            || opening_note.chars().count() > 240
        {
            return Err(StorageError::ValidationFailed(
                "Invalid opening float or shift key".to_string(),
            ));
        }

        let (shift_type, planned_start_hm, planned_end_hm, crosses_midnight) =
            resolve_shift_schedule(
                input.shift_type.as_deref(),
                input.planned_start_hm.as_deref(),
                input.planned_end_hm.as_deref(),
            )?;

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin open shift"))?;

        let prior_id: Option<String> = tx
            .query_row(
                "SELECT shift_id FROM cash_shifts WHERE open_key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find shift open key"))?;
        if let Some(id) = prior_id {
            let prior = load_shift(&tx, &id)?.ok_or_else(|| StorageError::NotFound(id.clone()))?;
            let previous_count: Option<i64> = tx
                .query_row(
                    "SELECT counted_cash_vnd FROM cash_shifts WHERE shift_id = ?1",
                    params![prior.reference_shift_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|err| map_rusqlite_error(err, "Read original handover count"))?;
            if input
                .handover
                .as_ref()
                .is_some_and(|h| Some(&h.previous_shift_id) != prior.reference_shift_id.as_ref())
                || previous_count.map(|count| count - withdrawn) != prior.reference_handover_vnd
                || prior.opening_float_vnd != input.opening_float_vnd
                || prior.shift_type != shift_type
                || prior.opening_note != opening_note
            {
                return Err(StorageError::ValidationFailed(
                    "Shift key has different opening float".to_string(),
                ));
            }
            return Ok(prior);
        }

        let open_exists: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM cash_shifts WHERE status = 'SHIFT_OPEN'",
                [],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Check open shift"))?;
        if open_exists != 0 {
            return Err(StorageError::ValidationFailed(
                "Close the current cash shift before opening another".to_string(),
            ));
        }

        let last_closed = load_last_closed_shift_ref(&tx)?;
        if let Some(handover) = &input.handover {
            if !last_closed.as_ref().is_some_and(|prev| {
                prev.shift_id == handover.previous_shift_id && withdrawn <= prev.counted_cash_vnd
            }) {
                return Err(StorageError::ValidationFailed(
                    "Kiểm tra lại ca bàn giao và số tiền đã rút.".into(),
                ));
            }
        }
        let (reference_shift_id, reference_handover_vnd, opening_variance_vnd) = match last_closed {
            Some(ref prev) => {
                let remaining = prev.counted_cash_vnd - withdrawn;
                let variance = input
                    .opening_float_vnd
                    .checked_sub(remaining)
                    .ok_or_else(|| {
                        StorageError::ValidationFailed("Opening variance overflow".into())
                    })?;
                (Some(prev.shift_id.clone()), Some(remaining), variance)
            }
            None => (None, None, 0),
        };

        let needs_admin_review = reference_handover_vnd.is_some() && opening_variance_vnd != 0;
        if identity.is_some() && needs_admin_review && opening_note.is_empty() {
            return Err(StorageError::ValidationFailed(
                "Tiền đếm đầu ca khác mốc chốt ca trước. Vui lòng ghi rõ lý do chênh lệch trước khi mở ca."
                    .into(),
            ));
        }

        let id = Uuid::new_v4().to_string();
        let shift_code = next_shift_code(&tx)?;
        let opened_by_id = identity.map(|i| i.staff_id.as_str());
        let opened_by_name = identity.map(|i| i.display_name.as_str()).unwrap_or("");

        tx.execute(
            "INSERT INTO cash_shifts (
                shift_id, shift_code, open_key, status, shift_type,
                planned_start_hm, planned_end_hm, crosses_midnight,
                opened_by_staff_id, opened_by_name_snapshot,
                current_staff_id, current_staff_name_snapshot,
                reference_shift_id, reference_handover_vnd,
                opening_float_vnd, opening_variance_vnd, opening_note, needs_admin_review
             ) VALUES (
                ?1, ?2, ?3, 'SHIFT_OPEN', ?4,
                ?5, ?6, ?7,
                ?8, ?9,
                ?8, ?9,
                ?10, ?11,
                ?12, ?13, ?14, ?15
             )",
            params![
                id,
                shift_code,
                key,
                shift_type,
                planned_start_hm,
                planned_end_hm,
                if crosses_midnight { 1i64 } else { 0i64 },
                opened_by_id,
                opened_by_name,
                reference_shift_id,
                reference_handover_vnd,
                input.opening_float_vnd,
                opening_variance_vnd,
                opening_note,
                if needs_admin_review { 1i64 } else { 0i64 },
            ],
        )
        .map_err(|err| map_rusqlite_error(err, "Insert cash shift"))?;

        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit open cash shift"))?;
        load_shift(&conn, &id)?.ok_or(StorageError::NotFound(id))
    }

    /// Handover an existing open cash shift to the authenticated staff member without creating
    /// a second open shift and without mutating opening identity or prior closed shifts.
    pub fn handover_cash_shift_for_session(
        &self,
        session_token: &str,
        input: HandoverCashShiftInput,
    ) -> Result<CashShiftHandover, StorageError> {
        let identity = self.require_role_identity(session_token, "STAFF")?;
        let shift_id = input.shift_id.trim();
        let key = input.idempotency_key.trim();
        let note = input.note.trim();
        if shift_id.is_empty()
            || key.is_empty()
            || key.len() > 128
            || !(0..=MAX_ORDER_MONEY_VND).contains(&input.counted_cash_vnd)
            || note.chars().count() > 240
        {
            return Err(StorageError::ValidationFailed(
                "Dữ liệu bàn giao ca không hợp lệ.".into(),
            ));
        }

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin cash shift handover"))?;

        let existing: Option<CashShiftHandover> = tx
            .query_row(
                "SELECT handover_id, shift_id, from_staff_id, from_staff_name_snapshot,
                        to_staff_id, to_staff_name_snapshot, expected_cash_vnd, counted_cash_vnd,
                        variance_vnd, note, needs_admin_review, created_at
                 FROM cash_shift_handovers
                 WHERE idempotency_key = ?1",
                params![key],
                |r| {
                    Ok(CashShiftHandover {
                        handover_id: r.get(0)?,
                        shift_id: r.get(1)?,
                        from_staff_id: r.get(2)?,
                        from_staff_name_snapshot: r.get(3)?,
                        to_staff_id: r.get(4)?,
                        to_staff_name_snapshot: r.get(5)?,
                        expected_cash_vnd: r.get(6)?,
                        counted_cash_vnd: r.get(7)?,
                        variance_vnd: r.get(8)?,
                        note: r.get(9)?,
                        needs_admin_review: r.get::<_, i64>(10)? != 0,
                        created_at: r.get(11)?,
                    })
                },
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Lookup prior handover"))?;
        if let Some(prior) = existing {
            if prior.shift_id != shift_id
                || prior.to_staff_id != identity.staff_id
                || prior.counted_cash_vnd != input.counted_cash_vnd
                || prior.note != note
            {
                return Err(StorageError::ValidationFailed(
                    "Khóa bàn giao ca đã thuộc về một yêu cầu khác.".into(),
                ));
            }
            return Ok(prior);
        }

        let shift = load_shift(&tx, shift_id)?
            .ok_or_else(|| StorageError::NotFound(shift_id.to_string()))?;
        if shift.status != "SHIFT_OPEN" {
            return Err(StorageError::ValidationFailed(
                "Ca tiền mặt đã đóng, không thể bàn giao.".into(),
            ));
        }

        let from_staff_id = shift.current_staff_id.clone();
        let from_staff_name = shift.current_staff_name_snapshot.clone();
        let summary = calculate_shift_summary(&tx, shift)?;
        let variance = input
            .counted_cash_vnd
            .checked_sub(summary.expected_cash_vnd)
            .ok_or_else(|| StorageError::ValidationFailed("Handover variance overflow".into()))?;
        let needs_review = variance != 0;
        if needs_review && note.is_empty() {
            return Err(StorageError::ValidationFailed(
                "Tiền bàn giao khác tiền kỳ vọng trong két. Vui lòng ghi rõ lý do chênh lệch."
                    .into(),
            ));
        }

        let handover_id = Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO cash_shift_handovers (
                handover_id, shift_id, idempotency_key,
                from_staff_id, from_staff_name_snapshot,
                to_staff_id, to_staff_name_snapshot,
                expected_cash_vnd, counted_cash_vnd, variance_vnd, note, needs_admin_review
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                handover_id,
                shift_id,
                key,
                from_staff_id,
                from_staff_name,
                identity.staff_id,
                identity.display_name,
                summary.expected_cash_vnd,
                input.counted_cash_vnd,
                variance,
                note,
                if needs_review { 1i64 } else { 0i64 },
            ],
        )
        .map_err(|err| map_rusqlite_error(err, "Insert cash shift handover"))?;

        tx.execute(
            "UPDATE cash_shifts
             SET current_staff_id = ?2,
                 current_staff_name_snapshot = ?3,
                 needs_admin_review = CASE WHEN needs_admin_review = 1 OR ?4 = 1 THEN 1 ELSE 0 END
             WHERE shift_id = ?1 AND status = 'SHIFT_OPEN'",
            params![
                shift_id,
                identity.staff_id,
                identity.display_name,
                if needs_review { 1i64 } else { 0i64 },
            ],
        )
        .map_err(|err| map_rusqlite_error(err, "Update open shift current staff"))?;

        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit cash shift handover"))?;

        conn.query_row(
            "SELECT handover_id, shift_id, from_staff_id, from_staff_name_snapshot,
                    to_staff_id, to_staff_name_snapshot, expected_cash_vnd, counted_cash_vnd,
                    variance_vnd, note, needs_admin_review, created_at
             FROM cash_shift_handovers WHERE handover_id = ?1",
            params![handover_id],
            |r| {
                Ok(CashShiftHandover {
                    handover_id: r.get(0)?,
                    shift_id: r.get(1)?,
                    from_staff_id: r.get(2)?,
                    from_staff_name_snapshot: r.get(3)?,
                    to_staff_id: r.get(4)?,
                    to_staff_name_snapshot: r.get(5)?,
                    expected_cash_vnd: r.get(6)?,
                    counted_cash_vnd: r.get(7)?,
                    variance_vnd: r.get(8)?,
                    note: r.get(9)?,
                    needs_admin_review: r.get::<_, i64>(10)? != 0,
                    created_at: r.get(11)?,
                })
            },
        )
        .map_err(|err| map_rusqlite_error(err, "Read committed handover"))
    }

    pub fn get_shift_opening_context(
        &self,
        session_token: &str,
    ) -> Result<ShiftOpeningContext, StorageError> {
        let current_staff = self.require_role_identity(session_token, "STAFF")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;

        let open_id: Option<String> = conn
            .query_row(
                "SELECT shift_id FROM cash_shifts WHERE status = 'SHIFT_OPEN'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find open shift for context"))?;

        let active_shift = open_id
            .map(|id| {
                let shift = load_shift(&conn, &id)?.ok_or(StorageError::NotFound(id))?;
                calculate_shift_summary(&conn, shift)
            })
            .transpose()?;

        let last_closed_shift = load_last_closed_shift_ref(&conn)?;

        let recent_shifts = if current_staff.role == "ADMIN" {
            let sql = format!(
                "SELECT {SHIFT_SELECT_COLS} FROM cash_shifts ORDER BY opened_at DESC, rowid DESC LIMIT 20"
            );
            let mut stmt = conn
                .prepare(&sql)
                .map_err(|err| map_rusqlite_error(err, "Prepare recent shifts"))?;
            let rows = stmt
                .query_map([], decode_shift_row)
                .map_err(|err| map_rusqlite_error(err, "Query recent shifts"))?;
            let mut decoded = Vec::new();
            for item in rows {
                decoded.push(item.map_err(|err| map_rusqlite_error(err, "Decode recent shift"))?);
            }
            drop(stmt);
            let mut list = Vec::with_capacity(decoded.len());
            for shift in decoded {
                list.push(apply_shift_review(&conn, shift)?);
            }
            list
        } else {
            Vec::new()
        };

        Ok(ShiftOpeningContext {
            current_staff,
            active_shift,
            last_closed_shift,
            recent_shifts,
        })
    }

    /// ADMIN marks a shift's variance as reviewed. Recorded once (first review wins) in
    /// app_metadata because closed cash_shifts rows are immutable by trigger.
    pub fn approve_shift_review(
        &self,
        session_token: &str,
        shift_id: &str,
    ) -> Result<CashShift, StorageError> {
        let admin = self.require_role_identity(session_token, "ADMIN")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let shift = load_shift(&conn, shift_id)?
            .ok_or_else(|| StorageError::NotFound(shift_id.to_string()))?;
        if shift.reviewed_at.is_some() {
            return Ok(shift);
        }
        if !shift.needs_admin_review {
            return Err(StorageError::ValidationFailed(
                "Ca này không có chênh lệch cần duyệt.".into(),
            ));
        }
        let reviewed_at: String = conn
            .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |row| {
                row.get(0)
            })
            .map_err(|err| map_rusqlite_error(err, "Read review time"))?;
        let record = ShiftReviewRecord {
            staff_id: admin.staff_id.clone(),
            staff_name: admin.display_name.clone(),
            reviewed_at,
        };
        let value = serde_json::to_string(&record)
            .map_err(|err| StorageError::ValidationFailed(err.to_string()))?;
        conn.execute(
            "INSERT INTO app_metadata (meta_key, meta_value) VALUES (?1, ?2)
             ON CONFLICT(meta_key) DO NOTHING",
            params![format!("{SHIFT_REVIEW_KEY_PREFIX}{shift_id}"), value],
        )
        .map_err(|err| map_rusqlite_error(err, "Record shift review"))?;
        load_shift(&conn, shift_id)?.ok_or_else(|| StorageError::NotFound(shift_id.to_string()))
    }

    pub fn get_open_cash_shift(&self) -> Result<Option<ShiftSummary>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let id: Option<String> = conn
            .query_row(
                "SELECT shift_id FROM cash_shifts WHERE status = 'SHIFT_OPEN'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find open shift"))?;
        id.map(|id| {
            let shift = load_shift(&conn, &id)?.ok_or(StorageError::NotFound(id))?;
            calculate_shift_summary(&conn, shift)
        })
        .transpose()
    }

    pub fn get_cash_shift_summary(&self, shift_id: &str) -> Result<ShiftSummary, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let shift = load_shift(&conn, shift_id.trim())?
            .ok_or_else(|| StorageError::NotFound(shift_id.to_string()))?;
        calculate_shift_summary(&conn, shift)
    }

    pub(crate) fn load_unacked_shift_summaries_for_cloud_sync(
        &self,
        closed_watermark_rowid: i64,
        batch_limit: usize,
    ) -> Result<Vec<CloudSyncShiftBatchItem>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let limit = i64::try_from(batch_limit).unwrap_or(20).max(1);
        let sql = format!(
            "SELECT {SHIFT_SELECT_COLS}, rowid
             FROM cash_shifts
             WHERE status = 'SHIFT_OPEN'
                OR (status = 'SHIFT_CLOSED' AND rowid > ?1)
             ORDER BY rowid ASC
             LIMIT ?2"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|err| map_rusqlite_error(err, "Prepare unacked shifts for cloud sync"))?;
        let rows = stmt
            .query_map(params![closed_watermark_rowid, limit], |row| {
                let shift = decode_shift_row(row)?;
                let rowid: i64 = row.get(25)?;
                Ok((rowid, shift))
            })
            .map_err(|err| map_rusqlite_error(err, "Query unacked shifts for cloud sync"))?;

        let mut items = Vec::new();
        for row in rows {
            let (rowid, shift) =
                row.map_err(|err| map_rusqlite_error(err, "Decode unacked shift for sync"))?;
            let summary = calculate_shift_summary(&conn, shift)?;
            items.push(CloudSyncShiftBatchItem { rowid, summary });
        }
        Ok(items)
    }

    pub(crate) fn min_open_shift_rowid(conn: &Connection) -> Result<Option<i64>, StorageError> {
        conn.query_row(
            "SELECT MIN(rowid) FROM cash_shifts WHERE status = 'SHIFT_OPEN'",
            [],
            |row| row.get(0),
        )
        .map_err(|err| map_rusqlite_error(err, "Read min open shift rowid"))
    }

    pub(crate) fn count_closed_shifts_after_watermark(
        conn: &Connection,
        closed_watermark_rowid: i64,
    ) -> Result<i64, StorageError> {
        conn.query_row(
            "SELECT COUNT(*) FROM cash_shifts WHERE status = 'SHIFT_CLOSED' AND rowid > ?1",
            params![closed_watermark_rowid],
            |row| row.get(0),
        )
        .map_err(|err| map_rusqlite_error(err, "Count unacked closed shifts"))
    }

    pub(crate) fn load_open_shift_summary_locked(
        conn: &Connection,
    ) -> Result<Option<ShiftSummary>, StorageError> {
        let open_sql =
            format!("SELECT {SHIFT_SELECT_COLS} FROM cash_shifts WHERE status = 'SHIFT_OPEN'");
        let open_shift = conn
            .query_row(&open_sql, [], decode_shift_row)
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Read open shift summary"))?;
        open_shift
            .map(|shift| calculate_shift_summary(conn, shift))
            .transpose()
    }

    pub fn record_cash_movement(
        &self,
        input: RecordCashMovementInput,
    ) -> Result<String, StorageError> {
        let id = input.shift_id.trim();
        let key = input.idempotency_key.trim();
        let actor = input.actor_id.trim();
        let reason = input.reason.trim();
        let kind = input.kind.trim();
        if !matches!(kind, "CASH_IN" | "CASH_OUT")
            || id.is_empty()
            || key.is_empty()
            || key.len() > 128
            || actor.is_empty()
            || reason.is_empty()
            || !(1..=MAX_ORDER_MONEY_VND).contains(&input.amount_vnd)
        {
            return Err(StorageError::ValidationFailed(
                "Invalid cash movement request".to_string(),
            ));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin cash movement"))?;
        let prior: Option<(String, String, String, i64, String, String)> = tx
            .query_row(
                "SELECT event_id, shift_id, event_type, amount_vnd, actor_id, reason FROM financial_ledger_entries WHERE idempotency_key = ?1",
                params![key],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find cash movement key"))?;
        if let Some(prior) = prior {
            if prior.1 != id
                || prior.2 != kind
                || prior.3 != input.amount_vnd
                || prior.4 != actor
                || prior.5 != reason
            {
                return Err(StorageError::ValidationFailed(
                    "Cash movement key has different payload".to_string(),
                ));
            }
            return Ok(prior.0);
        }
        let shift = load_shift(&tx, id)?.ok_or_else(|| StorageError::NotFound(id.to_string()))?;
        if shift.status != "SHIFT_OPEN" {
            return Err(StorageError::ValidationFailed(
                "Cash shift is closed".to_string(),
            ));
        }
        let event_id = Uuid::new_v4().to_string();
        let payload = CashMovementPayload {
            event_id: &event_id,
            shift_id: id,
            event_type: kind,
            amount_vnd: input.amount_vnd,
            actor_id: actor,
            reason,
            currency: "VND",
        };
        let payload_json = serde_json::to_string(&payload)
            .map_err(|err| StorageError::QueryFailed(format!("Serialize cash movement: {err}")))?;
        let hash = sha256_hex(payload_json.as_bytes());
        tx.execute(
            "INSERT INTO financial_ledger_entries (event_id, shift_id, event_type, amount_vnd, actor_id, reason, idempotency_key, payload_hash) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![event_id, id, kind, input.amount_vnd, actor, reason, key, hash],
        )
        .map_err(|err| map_rusqlite_error(err, "Insert immutable cash movement"))?;
        tx.execute(
            "INSERT INTO sync_outbox (event_id, idempotency_key, payload_hash, payload_json) VALUES (?1, ?2, ?3, ?4)",
            params![event_id, key, hash, payload_json],
        )
        .map_err(|err| map_rusqlite_error(err, "Queue cash movement"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit cash movement"))?;
        Ok(event_id)
    }

    pub fn close_cash_shift(&self, input: CloseCashShiftInput) -> Result<CashShift, StorageError> {
        self.close_cash_shift_inner(input, None)
    }

    pub fn close_cash_shift_for_session(
        &self,
        session_token: &str,
        input: CloseCashShiftInput,
    ) -> Result<CashShift, StorageError> {
        let identity = self.require_role_identity(session_token, "STAFF")?;
        self.close_cash_shift_inner(input, Some(&identity))
    }

    fn close_cash_shift_inner(
        &self,
        input: CloseCashShiftInput,
        identity: Option<&SessionIdentity>,
    ) -> Result<CashShift, StorageError> {
        let id = input.shift_id.trim();
        let key = input.idempotency_key.trim();
        if id.is_empty()
            || key.is_empty()
            || key.len() > 128
            || !(0..=MAX_ORDER_MONEY_VND).contains(&input.counted_cash_vnd)
        {
            return Err(StorageError::ValidationFailed(
                "Invalid close shift request".to_string(),
            ));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin close shift"))?;
        let shift = load_shift(&tx, id)?.ok_or_else(|| StorageError::NotFound(id.to_string()))?;
        if shift.status == "SHIFT_CLOSED" {
            if tx
                .query_row(
                    "SELECT close_key FROM cash_shifts WHERE shift_id = ?1",
                    params![id],
                    |row| row.get::<_, String>(0),
                )
                .map_err(|err| map_rusqlite_error(err, "Read close key"))?
                == key
                && shift.counted_cash_vnd == Some(input.counted_cash_vnd)
                && shift.close_note == input.note.trim()
            {
                return Ok(shift);
            }
            return Err(StorageError::ValidationFailed(
                "Cash shift is already closed".to_string(),
            ));
        }
        if let Some(id_info) = identity {
            if id_info.role != "ADMIN" {
                if let Some(ref owner_id) = shift.current_staff_id {
                    if owner_id != &id_info.staff_id {
                        let owner_label = if shift.current_staff_name_snapshot.is_empty() {
                            owner_id.as_str()
                        } else {
                            shift.current_staff_name_snapshot.as_str()
                        };
                        return Err(StorageError::Unauthorized(format!(
                            "Ca hiện do {owner_label} phụ trách. Hãy bàn giao ca hoặc nhờ Quản trị viên chốt ca."
                        )));
                    }
                }
            }
        }
        let summary = calculate_shift_summary(&tx, shift)?;
        if input
            .reviewed_expected_vnd
            .is_some_and(|expected| expected != summary.expected_cash_vnd)
        {
            return Err(StorageError::ValidationFailed(
                "Tiền kỳ vọng đã thay đổi. Làm mới và kiểm đếm lại trước khi kết ca.".into(),
            ));
        }
        let variance = input
            .counted_cash_vnd
            .checked_sub(summary.expected_cash_vnd)
            .ok_or_else(|| StorageError::ValidationFailed("Cash variance overflow".to_string()))?;
        let note = input.note.trim();
        if variance != 0 && note.is_empty() {
            return Err(StorageError::ValidationFailed(
                "A note is required for a cash variance".to_string(),
            ));
        }
        let closed_by_id = identity.map(|i| i.staff_id.as_str());
        let closed_by_name = identity.map(|i| i.display_name.as_str()).unwrap_or("");
        let flag_review = if variance != 0 { 1i64 } else { 0i64 };

        tx.execute(
            "UPDATE cash_shifts
             SET status = 'SHIFT_CLOSED',
                 close_key = ?2,
                 expected_cash_vnd = ?3,
                 counted_cash_vnd = ?4,
                 variance_vnd = ?5,
                 close_note = ?6,
                 closed_by_staff_id = ?7,
                 closed_by_name_snapshot = ?8,
                 needs_admin_review = CASE WHEN needs_admin_review = 1 OR ?9 = 1 THEN 1 ELSE 0 END,
                 closed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE shift_id = ?1 AND status = 'SHIFT_OPEN'",
            params![
                id,
                key,
                summary.expected_cash_vnd,
                input.counted_cash_vnd,
                variance,
                note,
                closed_by_id,
                closed_by_name,
                flag_review,
            ],
        )
        .map_err(|err| map_rusqlite_error(err, "Close cash shift"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit close cash shift"))?;
        load_shift(&conn, id)?.ok_or(StorageError::NotFound(id.to_string()))
    }
}
