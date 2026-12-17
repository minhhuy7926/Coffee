use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::orders::load_order_detail_in_conn;
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const LABEL_WIDTH_MM: i64 = 50;
pub const LABEL_HEIGHT_MM: i64 = 30;
pub const LABEL_STATUS_PENDING_PREVIEW: &str = "LABEL_PENDING_PREVIEW";
pub const LABEL_STATUS_PREVIEWED: &str = "LABEL_PREVIEWED";
pub const LABEL_STATUS_ERROR: &str = "LABEL_ERROR";

/// Immutable 50x30 mm cup sticker snapshot captured strictly from committed order snapshots.
/// Later edits to products, variants, or dining tables NEVER alter this payload.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LabelSnapshotPayload {
    pub order_code: String,
    pub paid_at: String,
    pub service_mode: String,
    pub table_name_snapshot: String,
    pub service_label: String,
    pub product_name_snapshot: String,
    pub size_label_snapshot: Option<String>,
    pub sugar_label: Option<String>,
    pub ice_label: Option<String>,
    pub toppings: Vec<String>,
    pub note: String,
    pub unit_index: i64,
    pub unit_total: i64,
    pub order_unit_index: i64,
    pub order_unit_total: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LabelPrintJob {
    pub label_job_id: String,
    pub payment_id: String,
    pub order_id: String,
    pub order_line_id: String,
    pub unit_index: i64,
    pub unit_total: i64,
    pub idempotency_key: String,
    pub status: String,
    pub label_width_mm: i64,
    pub label_height_mm: i64,
    pub payload: LabelSnapshotPayload,
    pub dispatch_status: String,
    pub dispatch_attempt: i64,
    pub last_error: String,
    pub previewed_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

fn decode_label_job_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<LabelPrintJob> {
    let payload_json: String = row.get(10)?;
    let payload: LabelSnapshotPayload = serde_json::from_str(&payload_json).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(10, rusqlite::types::Type::Text, Box::new(err))
    })?;
    Ok(LabelPrintJob {
        label_job_id: row.get(0)?,
        payment_id: row.get(1)?,
        order_id: row.get(2)?,
        order_line_id: row.get(3)?,
        unit_index: row.get(4)?,
        unit_total: row.get(5)?,
        idempotency_key: row.get(6)?,
        status: row.get(7)?,
        label_width_mm: row.get(8)?,
        label_height_mm: row.get(9)?,
        payload,
        dispatch_status: row.get(15)?,
        dispatch_attempt: row.get(16)?,
        last_error: row.get(11)?,
        previewed_at: row.get(12)?,
        created_at: row.get(13)?,
        updated_at: row.get(14)?,
    })
}

const LABEL_SELECT_SQL: &str = "
    SELECT label_job_id, COALESCE(payment_id,zero_event_id), order_id, order_line_id, unit_index, unit_total,
           idempotency_key, status, label_width_mm, label_height_mm, payload_json,
           last_error, previewed_at, created_at, updated_at, dispatch_status, dispatch_attempt
    FROM label_print_jobs
";

impl StorageManager {
    /// Generates immutable 50x30 mm cup labels strictly AFTER payment has committed.
    /// Creates 1 label per unit according to `line.quantity`, idempotently keyed by
    /// `label:<payment_id>:<order_line_id>:<unit_index>`.
    /// Never marks labels as PRINTED and never dispatches to the receipt printer.
    pub fn enqueue_label_jobs_for_payment(
        &self,
        payment_id: &str,
    ) -> Result<Vec<LabelPrintJob>, StorageError> {
        let payment_id = payment_id.trim();
        if payment_id.is_empty() {
            return Err(StorageError::ValidationFailed(
                "payment_id is required to generate cup labels".into(),
            ));
        }

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin enqueue label print jobs"))?;

        let payment_meta: Option<(String, String, bool)> = tx
            .query_row(
                "SELECT order_id, created_at, 0
                 FROM confirmed_payments
                 WHERE payment_id = ?1 AND status = 'CONFIRMED'
                 UNION ALL
                 SELECT z.order_id, z.created_at, 1 FROM zero_total_sales z
                 JOIN orders o ON o.order_id=z.order_id
                 WHERE z.event_id=?1 AND o.status='PAID'
                   AND z.rowid > (SELECT CAST(meta_value AS INTEGER) FROM app_metadata WHERE meta_key='label_zero_cutoff')",
                params![payment_id],
                |row| Ok((row.get(0)?, row.get(1)?,row.get(2)?)),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Lookup confirmed payment for labels"))?;

        let Some((order_id, paid_at, zero_total)) = payment_meta else {
            return Err(StorageError::NotFound(format!(
                "Confirmed payment '{payment_id}' not found"
            )));
        };

        let order = load_order_detail_in_conn(&tx, &order_id)?
            .ok_or_else(|| StorageError::NotFound(format!("Order '{order_id}' not found")))?;

        let order_unit_total: i64 = order.lines.iter().map(|line| line.quantity.max(0)).sum();
        let service_label =
            if order.service_mode == "DINE_IN" && !order.table_name_snapshot.trim().is_empty() {
                format!("Tại quán · {}", order.table_name_snapshot.trim())
            } else if order.service_mode == "TAKEAWAY" {
                "Mang đi".to_string()
            } else {
                "Chưa rõ (đơn cũ)".to_string()
            };

        let mut running_unit = 0i64;
        for line in &order.lines {
            let mut sugar_label: Option<String> = None;
            let mut ice_label: Option<String> = None;
            let mut toppings: Vec<String> = Vec::new();

            for modifier in &line.modifiers {
                match modifier.group_id.as_str() {
                    "sugar_level" => sugar_label = Some(modifier.name_snapshot.clone()),
                    "ice_level" => ice_label = Some(modifier.name_snapshot.clone()),
                    _ => {
                        if modifier.quantity > 1 {
                            toppings
                                .push(format!("{} x{}", modifier.name_snapshot, modifier.quantity));
                        } else {
                            toppings.push(modifier.name_snapshot.clone());
                        }
                    }
                }
            }

            let unit_total = line.quantity.max(1);
            for unit_index in 1..=unit_total {
                running_unit += 1;
                let idempotency_key =
                    format!("label:{payment_id}:{}:{unit_index}", line.order_line_id);
                let snapshot = LabelSnapshotPayload {
                    order_code: format!("{} · {}", order.order_day, order.display_code),
                    paid_at: paid_at.clone(),
                    service_mode: order.service_mode.clone(),
                    table_name_snapshot: order.table_name_snapshot.clone(),
                    service_label: service_label.clone(),
                    product_name_snapshot: line.product_name_snapshot.clone(),
                    size_label_snapshot: line.size_label_snapshot.clone(),
                    sugar_label: sugar_label.clone(),
                    ice_label: ice_label.clone(),
                    toppings: toppings.clone(),
                    note: line.note.clone(),
                    unit_index,
                    unit_total,
                    order_unit_index: running_unit,
                    order_unit_total: order_unit_total.max(running_unit),
                };
                let payload_json = serde_json::to_string(&snapshot).map_err(|err| {
                    StorageError::QueryFailed(format!("Serialize label snapshot: {err}"))
                })?;

                tx.execute(
                    "INSERT INTO label_print_jobs (
                        label_job_id, payment_id, order_id, order_line_id, unit_index, unit_total,
                        idempotency_key, status, label_width_mm, label_height_mm, payload_json, zero_event_id
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                     ON CONFLICT(idempotency_key) DO NOTHING",
                    params![
                        Uuid::new_v4().to_string(),
                        (!zero_total).then_some(payment_id),
                        order_id,
                        line.order_line_id,
                        unit_index,
                        unit_total,
                        idempotency_key,
                        LABEL_STATUS_PENDING_PREVIEW,
                        LABEL_WIDTH_MM,
                        LABEL_HEIGHT_MM,
                        payload_json,
                        zero_total.then_some(payment_id),
                    ],
                )
                .map_err(|err| map_rusqlite_error(err, "Insert label print job"))?;
            }
        }

        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit label print jobs"))?;
        drop(conn);
        self.list_label_print_jobs_for_payment(payment_id)
    }

    /// Recovers cup labels for post-v14 confirmed payments if the app crashed
    /// between payment COMMIT and `enqueue_label_jobs_for_payment`.
    /// Pre-v14 confirmed payments (`rowid <= label_queue_cutoff_payment_rowid`)
    /// are strictly excluded so legacy already-served orders never generate labels.
    pub fn recover_missing_label_print_jobs(&self) -> Result<usize, StorageError> {
        let missing_payment_ids: Vec<String> = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let cutoff_raw: Option<String> = conn
                .query_row(
                    "SELECT meta_value FROM app_metadata WHERE meta_key = 'label_queue_cutoff_payment_rowid'",
                    [],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|err| map_rusqlite_error(err, "Read label_queue_cutoff_payment_rowid"))?;
            let Some(cutoff_raw) = cutoff_raw else {
                return Ok(0);
            };
            let cutoff_rowid = cutoff_raw.trim().parse::<i64>().map_err(|_| {
                StorageError::QueryFailed(format!(
                    "Corrupt label_queue_cutoff_payment_rowid value '{cutoff_raw}'"
                ))
            })?;

            let mut stmt = conn
                .prepare(
                    "SELECT p.payment_id
                     FROM confirmed_payments p
                     JOIN orders o ON o.order_id = p.order_id
                     WHERE p.status = 'CONFIRMED'
                       AND p.rowid > ?1
                       AND (
                         SELECT COUNT(*)
                         FROM label_print_jobs l
                         WHERE l.payment_id = p.payment_id
                       ) < (
                         SELECT COALESCE(SUM(CASE WHEN ol.quantity > 0 THEN ol.quantity ELSE 0 END), 0)
                         FROM order_lines ol
                         WHERE ol.order_id = p.order_id
                       )
                     UNION ALL
                     SELECT z.event_id FROM zero_total_sales z JOIN orders o ON o.order_id=z.order_id
                     WHERE o.status='PAID' AND z.rowid > (SELECT CAST(meta_value AS INTEGER) FROM app_metadata WHERE meta_key='label_zero_cutoff')
                       AND NOT EXISTS(SELECT 1 FROM label_print_jobs l WHERE l.zero_event_id=z.event_id)",
                )
                .map_err(|err| map_rusqlite_error(err, "Prepare label recovery scan"))?;
            let rows = stmt
                .query_map(params![cutoff_rowid], |row| row.get(0))
                .map_err(|err| map_rusqlite_error(err, "Query payments missing labels"))?
                .collect::<Result<Vec<String>, _>>()
                .map_err(|err| map_rusqlite_error(err, "Collect payments missing labels"))?;
            rows
        };

        let mut recovered_payments = 0usize;
        for payment_id in missing_payment_ids {
            match self.enqueue_label_jobs_for_payment(&payment_id) {
                Ok(_) => {
                    recovered_payments += 1;
                }
                Err(err) => {
                    eprintln!(
                        "[BrewPOS] Non-fatal error recovering cup labels for payment {payment_id}: {err}"
                    );
                }
            }
        }
        Ok(recovered_payments)
    }

    pub fn list_label_print_jobs_for_payment(
        &self,
        payment_id: &str,
    ) -> Result<Vec<LabelPrintJob>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let sql = format!(
            "{LABEL_SELECT_SQL} WHERE payment_id = ?1 OR zero_event_id = ?1 ORDER BY rowid ASC"
        );
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|err| map_rusqlite_error(err, "Prepare list_label_print_jobs_for_payment"))?;
        let rows = stmt
            .query_map(params![payment_id.trim()], decode_label_job_row)
            .map_err(|err| map_rusqlite_error(err, "Query label jobs for payment"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Decode label jobs for payment"))?;
        Ok(rows)
    }

    pub fn label_print_job(&self, id: &str) -> Result<LabelPrintJob, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let sql = format!("{LABEL_SELECT_SQL} WHERE label_job_id = ?1");
        conn.query_row(&sql, [id], decode_label_job_row)
            .map_err(|err| map_rusqlite_error(err, "Read cup label"))
    }

    pub fn list_label_print_jobs(&self, limit: usize) -> Result<Vec<LabelPrintJob>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let clamped = i64::try_from(limit.clamp(1, 200)).unwrap_or(100);
        let sql = format!("{LABEL_SELECT_SQL} ORDER BY created_at DESC, rowid DESC LIMIT ?1");
        let mut stmt = conn
            .prepare(&sql)
            .map_err(|err| map_rusqlite_error(err, "Prepare list_label_print_jobs"))?;
        let rows = stmt
            .query_map(params![clamped], decode_label_job_row)
            .map_err(|err| map_rusqlite_error(err, "Query label print jobs"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Decode label print jobs"))?;
        Ok(rows)
    }

    /// Marks a label job as previewed in UI (`LABEL_PREVIEWED`).
    /// Never sets PRINTED status because the shop does not have a dedicated label printer yet.
    pub fn mark_label_job_previewed(
        &self,
        label_job_id: &str,
    ) -> Result<LabelPrintJob, StorageError> {
        let id = label_job_id.trim();
        if id.is_empty() {
            return Err(StorageError::ValidationFailed(
                "label_job_id is required".into(),
            ));
        }
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let changed = conn
            .execute(
                "UPDATE label_print_jobs
                 SET status = ?2,
                     previewed_at = COALESCE(previewed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                 WHERE label_job_id = ?1",
                params![id, LABEL_STATUS_PREVIEWED],
            )
            .map_err(|err| map_rusqlite_error(err, "Mark label job previewed"))?;
        if changed == 0 {
            return Err(StorageError::NotFound(format!(
                "Label job '{id}' not found"
            )));
        }
        let sql = format!("{LABEL_SELECT_SQL} WHERE label_job_id = ?1");
        conn.query_row(&sql, params![id], decode_label_job_row)
            .map_err(|err| map_rusqlite_error(err, "Read previewed label job"))
    }
}
