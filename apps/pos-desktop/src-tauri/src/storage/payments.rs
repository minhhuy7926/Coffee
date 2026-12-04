use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::orders::{
    load_order_detail_in_conn, OrderDetail, OrderStatus, MAX_ORDER_MONEY_VND,
};
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct ConfirmCashPaymentInput {
    pub order_id: String,
    pub expected_revision: i64,
    pub tendered_vnd: i64,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ConfirmCashPaymentResult {
    pub payment_id: String,
    pub order_id: String,
    pub order_revision: i64,
    pub amount_vnd: i64,
    pub tendered_vnd: i64,
    pub change_vnd: i64,
    pub ledger_event_id: String,
    pub outbox_status: String,
    pub auto_print_status: Option<String>,
    pub auto_print_error: Option<String>,
    pub label_count: Option<usize>,
    pub label_queue_error: Option<String>,
}

#[derive(Serialize)]
struct CashSalePayload<'a> {
    event_id: &'a str,
    order_id: &'a str,
    payment_id: &'a str,
    shift_id: &'a str,
    event_type: &'static str,
    amount_vnd: i64,
    currency: &'static str,
    service_mode: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    table_id: Option<&'a str>,
    table_name_snapshot: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    order_snapshot: Option<&'a OrderDetail>,
}

struct PriorPayment {
    result: ConfirmCashPaymentResult,
    request_hash: String,
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[cfg(test)]
#[derive(Debug, Clone, Copy)]
pub(crate) enum PaymentFailpoint {
    Ledger,
    Outbox,
    Commit,
    CommitFailure,
    AfterCommitBeforeLabelEnqueue,
}

impl StorageManager {
    pub fn confirm_cash_payment(
        &self,
        input: ConfirmCashPaymentInput,
    ) -> Result<ConfirmCashPaymentResult, StorageError> {
        self.confirm_cash_payment_inner(input, "CASH", "CASH_SALE", None, None)
    }

    pub fn confirm_qr_payment(
        &self,
        session_token: &str,
        input: ConfirmCashPaymentInput,
        bank_reference: &str,
    ) -> Result<ConfirmCashPaymentResult, StorageError> {
        let actor_id = self.require_role(session_token, "ADMIN")?;
        let bank_reference = bank_reference.trim();
        if !(4..=128).contains(&bank_reference.len()) {
            return Err(StorageError::ValidationFailed(
                "Mã giao dịch trên sao kê phải có 4–128 ký tự.".into(),
            ));
        }
        self.confirm_cash_payment_inner(
            input,
            "BANK_TRANSFER_QR",
            "QR_SALE",
            None,
            Some((&actor_id, bank_reference)),
        )
    }

    pub(crate) fn confirm_verified_qr_payment(
        &self,
        session_token: &str,
        input: ConfirmCashPaymentInput,
        bank_reference: &str,
    ) -> Result<ConfirmCashPaymentResult, StorageError> {
        let actor_id = self.require_role(session_token, "STAFF")?;
        let bank_reference = bank_reference.trim();
        let valid_prefix =
            bank_reference.starts_with("SEPAY:") || bank_reference.starts_with("PAYOS:");
        if !valid_prefix || !(8..=128).contains(&bank_reference.len()) {
            return Err(StorageError::ValidationFailed(
                "Mã xác thực giao dịch ngân hàng không hợp lệ.".into(),
            ));
        }
        self.confirm_cash_payment_inner(
            input,
            "BANK_TRANSFER_QR",
            "QR_SALE",
            None,
            Some((&actor_id, bank_reference)),
        )
    }

    #[cfg(test)]
    pub(crate) fn confirm_cash_payment_with_failpoint(
        &self,
        input: ConfirmCashPaymentInput,
        failpoint: PaymentFailpoint,
    ) -> Result<ConfirmCashPaymentResult, StorageError> {
        self.confirm_cash_payment_inner(input, "CASH", "CASH_SALE", Some(failpoint), None)
    }

    fn confirm_cash_payment_inner(
        &self,
        input: ConfirmCashPaymentInput,
        payment_method: &'static str,
        ledger_event_type: &'static str,
        #[cfg(test)] failpoint: Option<PaymentFailpoint>,
        #[cfg(not(test))] _failpoint: Option<()>,
        manual_qr_confirmation: Option<(&str, &str)>,
    ) -> Result<ConfirmCashPaymentResult, StorageError> {
        let order_id = input.order_id.trim();
        let key = input.idempotency_key.trim();
        if order_id.is_empty() || key.is_empty() || key.len() > 128 {
            return Err(StorageError::ValidationFailed(
                "order_id and idempotency_key (1..128 bytes) are required".to_string(),
            ));
        }
        if !(1..=MAX_ORDER_MONEY_VND).contains(&input.tendered_vnd) {
            return Err(StorageError::ValidationFailed(
                "tendered_vnd must be a positive integer VND within limit".to_string(),
            ));
        }
        let request_hash = sha256_hex(
            serde_json::to_string(&(
                order_id,
                input.expected_revision,
                input.tendered_vnd,
                key,
                payment_method,
                manual_qr_confirmation.map(|(_, reference)| reference),
            ))
            .map_err(|err| StorageError::ValidationFailed(err.to_string()))?
            .as_bytes(),
        );

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin cash payment transaction"))?;

        let prior: Option<PriorPayment> = tx
            .query_row(
                "SELECT p.payment_id, p.order_id, p.request_hash, p.amount_vnd,
                        p.tendered_vnd, p.change_vnd, o.revision, l.event_id, x.status
                 FROM confirmed_payments p
                 JOIN orders o ON o.order_id = p.order_id
                 JOIN financial_ledger_entries l ON l.payment_id = p.payment_id
                 JOIN sync_outbox x ON x.event_id = l.event_id
                 WHERE p.idempotency_key = ?1",
                params![key],
                |row| {
                    Ok(PriorPayment {
                        result: ConfirmCashPaymentResult {
                            payment_id: row.get(0)?,
                            order_id: row.get(1)?,
                            order_revision: row.get(6)?,
                            amount_vnd: row.get(3)?,
                            tendered_vnd: row.get(4)?,
                            change_vnd: row.get(5)?,
                            ledger_event_id: row.get(7)?,
                            outbox_status: row.get(8)?,
                            auto_print_status: None,
                            auto_print_error: None,
                            label_count: None,
                            label_queue_error: None,
                        },
                        request_hash: row.get(2)?,
                    })
                },
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Lookup prior cash payment"))?;
        if let Some(mut prior) = prior {
            if prior.result.order_id != order_id || prior.request_hash != request_hash {
                return Err(StorageError::ValidationFailed(
                    "idempotency_key already belongs to a different payment request".to_string(),
                ));
            }
            drop(tx);
            drop(conn);
            match self.enqueue_label_jobs_for_payment(&prior.result.payment_id) {
                Ok(labels) => {
                    prior.result.label_count = Some(labels.len());
                }
                Err(err) => {
                    eprintln!(
                        "[BrewPOS] Non-fatal label queue error on payment retry {}: {err}",
                        prior.result.payment_id
                    );
                    prior.result.label_queue_error = Some(err.to_string());
                }
            }
            return Ok(prior.result);
        }

        let current: Option<(String, i64, i64)> = tx
            .query_row(
                "SELECT status, revision, total_vnd FROM orders WHERE order_id = ?1",
                params![order_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Lookup order for cash payment"))?;
        let Some((status_raw, revision, total_vnd)) = current else {
            return Err(StorageError::NotFound(format!(
                "Order '{order_id}' does not exist"
            )));
        };
        let status = OrderStatus::parse(&status_raw)?;
        if !matches!(status, OrderStatus::Draft | OrderStatus::Open) {
            return Err(StorageError::InvalidStateTransition {
                from: status_raw,
                to: "PAID".to_string(),
            });
        }
        if revision != input.expected_revision {
            return Err(StorageError::RevisionConflict {
                expected: input.expected_revision,
                actual: revision,
            });
        }
        if total_vnd <= 0 || input.tendered_vnd < total_vnd {
            return Err(StorageError::ValidationFailed(
                "Cash tender must cover the positive order total".to_string(),
            ));
        }
        if payment_method == "BANK_TRANSFER_QR" && input.tendered_vnd != total_vnd {
            return Err(StorageError::ValidationFailed(
                "Số tiền trên sao kê phải khớp chính xác tổng đơn hàng.".into(),
            ));
        }
        let shift_id: Option<String> = tx
            .query_row(
                "SELECT shift_id FROM cash_shifts WHERE status = 'SHIFT_OPEN'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find open shift for cash payment"))?;
        let shift_id = shift_id.ok_or_else(|| {
            StorageError::ValidationFailed("Open a cash shift before taking payment".to_string())
        })?;
        let change_vnd = input.tendered_vnd - total_vnd;
        let payment_id = Uuid::new_v4().to_string();
        let event_id = Uuid::new_v4().to_string();
        let mut snapshot = load_order_detail_in_conn(&tx, order_id)?
            .ok_or_else(|| StorageError::NotFound(order_id.into()))?;
        snapshot.status = OrderStatus::Paid;
        snapshot.revision += 1;
        let mut payload = CashSalePayload {
            event_id: &event_id,
            order_id,
            payment_id: &payment_id,
            shift_id: &shift_id,
            event_type: ledger_event_type,
            amount_vnd: total_vnd,
            currency: "VND",
            service_mode: &snapshot.service_mode,
            table_id: snapshot.table_id.as_deref(),
            table_name_snapshot: &snapshot.table_name_snapshot,
            order_snapshot: Some(&snapshot),
        };
        let mut payload_json = serde_json::to_string(&payload)
            .map_err(|err| StorageError::QueryFailed(format!("Serialize cash sale: {err}")))?;
        // A very large order must still be payable; preserve the financial event and mark
        // its Cloud detail unavailable instead of making checkout fail on a transport limit.
        if payload_json.len() > 16_384 {
            payload.order_snapshot = None;
            payload_json = serde_json::to_string(&payload)
                .map_err(|err| StorageError::QueryFailed(format!("Serialize cash sale: {err}")))?;
        }
        let payload_hash = sha256_hex(payload_json.as_bytes());

        tx.execute(
            "INSERT INTO confirmed_payments (payment_id, order_id, idempotency_key, request_hash,
              method, amount_vnd, tendered_vnd, change_vnd, status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'CONFIRMED')",
            params![
                payment_id,
                order_id,
                key,
                request_hash,
                payment_method,
                total_vnd,
                input.tendered_vnd,
                change_vnd
            ],
        )
        .map_err(|err| map_rusqlite_error(err, "Insert confirmed cash payment"))?;
        #[cfg(test)]
        if matches!(failpoint, Some(PaymentFailpoint::Ledger)) {
            return Err(StorageError::QueryFailed(
                "Injected failure before ledger".to_string(),
            ));
        }

        tx.execute(
            "INSERT INTO financial_ledger_entries (event_id, payment_id, order_id, shift_id, event_type,
              amount_vnd, idempotency_key, payload_hash)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![event_id, payment_id, order_id, shift_id, ledger_event_type, total_vnd, key, payload_hash],
        )
        .map_err(|err| map_rusqlite_error(err, "Insert immutable cash sale ledger event"))?;
        #[cfg(test)]
        if matches!(failpoint, Some(PaymentFailpoint::Outbox)) {
            return Err(StorageError::QueryFailed(
                "Injected failure before outbox".to_string(),
            ));
        }

        tx.execute(
            "INSERT INTO sync_outbox (event_id, idempotency_key, payload_hash, payload_json)
             VALUES (?1, ?2, ?3, ?4)",
            params![event_id, key, payload_hash, payload_json],
        )
        .map_err(|err| map_rusqlite_error(err, "Insert durable cash sale outbox event"))?;

        let changed = tx
            .execute(
                "UPDATE orders SET status = 'PAID', revision = revision + 1,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE order_id = ?1 AND revision = ?2 AND status IN ('DRAFT', 'OPEN')",
                params![order_id, revision],
            )
            .map_err(|err| map_rusqlite_error(err, "Mark paid order after financial records"))?;
        if changed != 1 {
            return Err(StorageError::QueryFailed(
                "Cash payment lost order state race".to_string(),
            ));
        }
        tx.execute(
            "INSERT INTO print_jobs (print_job_id, order_id, payment_id, job_type, copy_number,
             paper_width_mm, idempotency_key) VALUES (?1, ?2, ?3, 'AUTO_RECEIPT', 0, 80, ?4)",
            params![
                Uuid::new_v4().to_string(),
                order_id,
                payment_id,
                format!("auto_receipt:{payment_id}")
            ],
        )
        .map_err(|err| map_rusqlite_error(err, "Queue automatic receipt in payment transaction"))?;
        if let Some((actor_id, bank_reference)) = manual_qr_confirmation {
            tx.execute(
                "INSERT INTO manual_qr_confirmations (payment_id, order_id, actor_id, bank_reference)
                 VALUES (?1, ?2, ?3, ?4)",
                params![payment_id, order_id, actor_id, bank_reference],
            )
            .map_err(|err| map_rusqlite_error(err, "Audit manual QR confirmation"))?;
        }
        #[cfg(test)]
        if matches!(failpoint, Some(PaymentFailpoint::Commit)) {
            return Err(StorageError::QueryFailed(
                "Injected failure before commit".to_string(),
            ));
        }
        #[cfg(test)]
        if matches!(failpoint, Some(PaymentFailpoint::CommitFailure)) {
            tx.execute_batch("PRAGMA defer_foreign_keys = ON;")
                .map_err(|err| map_rusqlite_error(err, "Enable deferred FK test"))?;
            tx.execute(
                "INSERT INTO storage_probe_events (event_id, probe_id, sequence_no, amount_vnd, status)
                 VALUES ('bp11-commit-failure', 'missing-parent', 1, 0, 'RECORDED')",
                [],
            )
            .map_err(|err| map_rusqlite_error(err, "Inject deferred FK violation"))?;
        }
        #[cfg(all(debug_assertions, not(test)))]
        if std::env::var("BREWPOS_BP15_PAUSE_BEFORE_COMMIT").as_deref() == Ok("1")
            && std::env::var(crate::storage::TEST_DB_PATH_ENV)
                .ok()
                .as_deref()
                == Some(self.db_path().to_string_lossy().as_ref())
        {
            use std::io::Write;
            println!("BP15_BEFORE_PAYMENT_COMMIT");
            let _ = std::io::stdout().flush();
            std::thread::sleep(std::time::Duration::from_secs(30));
        }
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit cash payment transaction"))?;
        drop(conn);

        #[cfg(test)]
        if matches!(
            failpoint,
            Some(PaymentFailpoint::AfterCommitBeforeLabelEnqueue)
        ) {
            return Ok(ConfirmCashPaymentResult {
                payment_id,
                order_id: order_id.to_string(),
                order_revision: revision + 1,
                amount_vnd: total_vnd,
                tendered_vnd: input.tendered_vnd,
                change_vnd,
                ledger_event_id: event_id,
                outbox_status: "PENDING_SYNC".to_string(),
                auto_print_status: None,
                auto_print_error: None,
                label_count: None,
                label_queue_error: Some("Simulated crash before label enqueue".to_string()),
            });
        }

        let (label_count, label_queue_error) = match self
            .enqueue_label_jobs_for_payment(&payment_id)
        {
            Ok(labels) => (Some(labels.len()), None),
            Err(err) => {
                eprintln!(
                    "[BrewPOS] Non-fatal label queue error after committed payment {payment_id}: {err}"
                );
                (None, Some(err.to_string()))
            }
        };

        Ok(ConfirmCashPaymentResult {
            payment_id,
            order_id: order_id.to_string(),
            order_revision: revision + 1,
            amount_vnd: total_vnd,
            tendered_vnd: input.tendered_vnd,
            change_vnd,
            ledger_event_id: event_id,
            outbox_status: "PENDING_SYNC".to_string(),
            auto_print_status: None,
            auto_print_error: None,
            label_count,
            label_queue_error,
        })
    }
}
