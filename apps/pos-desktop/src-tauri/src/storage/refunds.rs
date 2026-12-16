use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::orders::MAX_ORDER_MONEY_VND;
use crate::storage::payments::sha256_hex;
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RefundPaymentInput {
    pub order_id: String,
    pub amount_vnd: i64,
    pub reason: String,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct RefundPaymentResult {
    pub event_id: String,
    pub order_id: String,
    pub amount_vnd: i64,
    pub remaining_vnd: i64,
    pub outbox_status: String,
}

impl StorageManager {
    pub fn refund_payment(
        &self,
        session_token: &str,
        input: RefundPaymentInput,
    ) -> Result<RefundPaymentResult, StorageError> {
        let actor_id = self.require_role(session_token, "ADMIN")?;
        let order_id = input.order_id.trim();
        let reason = input.reason.trim();
        let key = input.idempotency_key.trim();
        if order_id.is_empty()
            || order_id.len() > 128
            || reason.is_empty()
            || reason.len() > 256
            || key.is_empty()
            || key.len() > 128
        {
            return Err(StorageError::ValidationFailed(
                "Invalid refund request".into(),
            ));
        }
        let request_hash = sha256_hex(
            serde_json::to_string(&(order_id, input.amount_vnd, reason, key, &actor_id))
                .map_err(|err| StorageError::ValidationFailed(err.to_string()))?
                .as_bytes(),
        );
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin refund"))?;
        let points_only_sale: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM zero_total_sales WHERE order_id=?1)",
                [order_id],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Check zero-total refund"))?;
        if points_only_sale {
            return Err(StorageError::ValidationFailed(
                "Đơn 0 ₫ không hoàn tiền; dùng Hủy đơn để trả điểm".into(),
            ));
        }
        if !(1..=MAX_ORDER_MONEY_VND).contains(&input.amount_vnd) {
            return Err(StorageError::ValidationFailed(
                "Invalid refund request".into(),
            ));
        }
        let prior: Option<(String, String, i64, String)> = tx
            .query_row(
                "SELECT r.request_hash,r.event_id,r.amount_vnd,x.status FROM refund_actions r
             JOIN sync_outbox x ON x.event_id=r.event_id WHERE r.idempotency_key=?1",
                [key],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find prior refund"))?;
        let sale: Option<(String, i64, String, String)> = tx.query_row(
            "SELECT l.event_id,l.amount_vnd,l.event_type,o.status FROM financial_ledger_entries l
             JOIN orders o ON o.order_id=l.order_id
             WHERE l.order_id=?1 AND l.event_type IN ('CASH_SALE','QR_SALE')",
            [order_id], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?)),
        ).optional().map_err(|err| map_rusqlite_error(err, "Find sale to refund"))?;
        let Some((sale_event_id, sale_amount, sale_type, order_status)) = sale else {
            return Err(StorageError::NotFound(order_id.into()));
        };
        let refunded: i64 = tx
            .query_row(
                "SELECT COALESCE(SUM(amount_vnd),0) FROM financial_ledger_entries
             WHERE order_id=?1 AND event_type IN ('CASH_REFUND','QR_REFUND')",
                [order_id],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Sum existing refunds"))?;
        let remaining = sale_amount
            .checked_sub(refunded)
            .ok_or_else(|| StorageError::ValidationFailed("Refund ledger exceeds sale".into()))?;
        if let Some((stored_hash, event_id, amount, outbox_status)) = prior {
            if stored_hash != request_hash || amount != input.amount_vnd {
                return Err(StorageError::ValidationFailed(
                    "Refund idempotency key belongs to another request".into(),
                ));
            }
            return Ok(RefundPaymentResult {
                event_id,
                order_id: order_id.into(),
                amount_vnd: amount,
                remaining_vnd: remaining,
                outbox_status,
            });
        }
        if order_status != "PAID" || input.amount_vnd > remaining || remaining <= 0 {
            return Err(StorageError::ValidationFailed(
                "Refund exceeds remaining paid amount or order is not paid".into(),
            ));
        }
        let refund_type = if sale_type == "CASH_SALE" {
            "CASH_REFUND"
        } else {
            "QR_REFUND"
        };
        let shift_id: Option<String> = tx
            .query_row(
                "SELECT shift_id FROM cash_shifts WHERE status='SHIFT_OPEN'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find shift for refund"))?;
        if refund_type == "CASH_REFUND" && shift_id.is_none() {
            return Err(StorageError::ValidationFailed(
                "Open a cash shift before cash refund".into(),
            ));
        }
        let event_id = Uuid::new_v4().to_string();
        let payload_json = serde_json::json!({
            "event_id": event_id, "order_id": order_id, "reference_event_id": sale_event_id,
            "event_type": refund_type, "amount_vnd": input.amount_vnd, "currency": "VND",
            "actor_id": actor_id, "reason": reason, "shift_id": shift_id,
        })
        .to_string();
        let payload_hash = sha256_hex(payload_json.as_bytes());
        tx.execute(
            "INSERT INTO financial_ledger_entries (event_id,order_id,shift_id,reference_event_id,
             actor_id,reason,event_type,amount_vnd,idempotency_key,payload_hash)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![
                event_id,
                order_id,
                shift_id,
                sale_event_id,
                actor_id,
                reason,
                refund_type,
                input.amount_vnd,
                key,
                payload_hash
            ],
        )
        .map_err(|err| map_rusqlite_error(err, "Insert refund ledger"))?;
        tx.execute(
            "INSERT INTO sync_outbox (event_id,idempotency_key,payload_hash,payload_json)
             VALUES (?1,?2,?3,?4)",
            params![event_id, key, payload_hash, payload_json],
        )
        .map_err(|err| map_rusqlite_error(err, "Insert refund outbox"))?;
        tx.execute(
            "INSERT INTO refund_actions (event_id,order_id,idempotency_key,request_hash,actor_id,reason,amount_vnd)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![event_id,order_id,key,request_hash,actor_id,reason,input.amount_vnd],
        ).map_err(|err| map_rusqlite_error(err, "Audit refund"))?;
        let remaining_after = remaining - input.amount_vnd;
        if remaining_after == 0 {
            tx.execute(
                "UPDATE orders SET status='REFUNDED',revision=revision+1,
                 updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id=?1 AND status='PAID'",
                [order_id],
            ).map_err(|err| map_rusqlite_error(err, "Mark order fully refunded"))?;
        }
        crate::storage::loyalty::record_refund_loyalty(&tx, order_id, &event_id, remaining_after)?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit refund"))?;
        Ok(RefundPaymentResult {
            event_id,
            order_id: order_id.into(),
            amount_vnd: input.amount_vnd,
            remaining_vnd: remaining_after,
            outbox_status: "PENDING_SYNC".into(),
        })
    }
}
