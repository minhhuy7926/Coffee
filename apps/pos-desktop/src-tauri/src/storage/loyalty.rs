use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LoyaltyRule {
    pub rule_version: i64,
    pub earn_unit_vnd: i64,
    pub point_value_vnd: i64,
    pub min_redeem_points: i64,
    pub max_redeem_percent: i64,
    pub expiry_months: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LoyaltyRuleStatus {
    Active,
    NotConfigured,
    Unsupported,
    Offline,
    NotConnected,
    Unavailable,
}

#[derive(Debug, Serialize)]
pub struct LoyaltyRuleRefresh {
    pub status: LoyaltyRuleStatus,
    pub rule: Option<LoyaltyRule>,
}

impl LoyaltyRuleRefresh {
    fn empty(status: LoyaltyRuleStatus) -> Self {
        Self { status, rule: None }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct LoyaltyCustomer {
    pub customer_id: String,
    pub display_name: Option<String>,
    pub phone_masked: String,
    pub balance: i64,
    pub cloud_confirmed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoyaltyOrderSelection {
    pub order_id: String,
    pub customer_id: Option<String>,
    pub redeem_points: i64,
    pub redeem_value_vnd: i64,
    pub discount_label: Option<&'static str>,
    pub order_revision: i64,
    pub total_vnd: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoyaltyEntryView {
    pub kind: String,
    pub points: i64,
    pub order_id: String,
    pub occurred_at_epoch: i64,
    pub sync_status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoyaltyMemberCard {
    pub customer: LoyaltyCustomer,
    pub entries: Vec<LoyaltyEntryView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoyaltySyncStatus {
    pub pending: i64,
    pub acknowledged: i64,
    pub rejected: i64,
    pub needs_reconciliation: i64,
    pub rules_configured: bool,
}

pub(crate) fn normalize_phone(raw: &str) -> Result<String, StorageError> {
    if raw.len() > 20 {
        return Err(StorageError::ValidationFailed(
            "Số điện thoại không hợp lệ".into(),
        ));
    }
    let compact: String = raw
        .chars()
        .filter(|c| !matches!(c, ' ' | '.' | '(' | ')' | '-'))
        .collect();
    let local = if compact.starts_with("+84") && compact.len() == 12 {
        format!("0{}", &compact[3..])
    } else if compact.starts_with("84") && compact.len() == 11 {
        format!("0{}", &compact[2..])
    } else {
        compact
    };
    let bytes = local.as_bytes();
    if bytes.len() != 10
        || bytes[0] != b'0'
        || !b"35789".contains(&bytes[1])
        || !bytes.iter().all(u8::is_ascii_digit)
    {
        return Err(StorageError::ValidationFailed(
            "Số di động Việt Nam phải có 10 chữ số".into(),
        ));
    }
    Ok(format!("+84{}", &local[1..]))
}

fn masked(phone: &str) -> String {
    format!("0{}•• ••• {}", &phone[3..4], &phone[phone.len() - 3..])
}

fn active_rule(conn: &rusqlite::Connection) -> Result<Option<LoyaltyRule>, StorageError> {
    conn.query_row("SELECT rule_version,earn_unit_vnd,point_value_vnd,min_redeem_points,max_redeem_percent,expiry_months FROM loyalty_rule_cache WHERE is_active=1", [], |r| Ok(LoyaltyRule {
        rule_version: r.get(0)?, earn_unit_vnd: r.get(1)?, point_value_vnd: r.get(2)?,
        min_redeem_points: r.get(3)?, max_redeem_percent: r.get(4)?, expiry_months: r.get(5)?,
    })).optional().map_err(|e| map_rusqlite_error(e, "Read loyalty rule"))
}

fn local_balance(conn: &rusqlite::Connection, customer_id: &str) -> Result<i64, StorageError> {
    conn.query_row(
        "SELECT COALESCE(c.cloud_offset,0) + (SELECT COALESCE(SUM(l.points),0)
         FROM loyalty_ledger l JOIN loyalty_outbox q ON q.item_id=l.entry_id
         WHERE l.customer_id=c.customer_id AND q.status IN ('ACKNOWLEDGED','PENDING'))
         FROM loyalty_customers c WHERE c.customer_id=?1",
        [customer_id],
        |r| r.get(0),
    )
    .map_err(|e| map_rusqlite_error(e, "Read loyalty balance"))
}

fn customer_in_conn(
    conn: &rusqlite::Connection,
    customer_id: &str,
) -> Result<Option<LoyaltyCustomer>, StorageError> {
    let row: Option<(String, Option<String>, String)> = conn.query_row(
        "SELECT customer_id,display_name,phone_e164 FROM loyalty_customers WHERE customer_id=?1", [customer_id],
        |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
    ).optional().map_err(|e| map_rusqlite_error(e, "Read loyalty customer"))?;
    row.map(|(id,name,phone)| Ok(LoyaltyCustomer {
        balance: local_balance(conn, &id)?,
        cloud_confirmed: conn.query_row("SELECT balance_sync_state='CURRENT' AND balance_checked_epoch BETWEEN unixepoch()-300 AND unixepoch() FROM loyalty_customers WHERE customer_id=?1", [id.as_str()], |r| r.get::<_,i64>(0)).unwrap_or(0) == 1,
        customer_id: id, display_name: name, phone_masked: masked(&phone),
    })).transpose()
}

#[allow(clippy::too_many_arguments)]
fn add_entry(
    tx: &Transaction<'_>,
    customer_id: &str,
    kind: &str,
    points: i64,
    order_id: &str,
    reference_id: Option<&str>,
    rule_version: Option<i64>,
    actor: &str,
) -> Result<(), StorageError> {
    if points == 0 {
        return Ok(());
    }
    let key = format!("{}:{}", kind, reference_id.unwrap_or(order_id));
    let entry_id = Uuid::new_v4().to_string();
    tx.execute("INSERT INTO loyalty_ledger(entry_id,customer_id,kind,points,order_id,reference_id,idempotency_key,rule_version,actor_principal) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        params![entry_id,customer_id,kind,points,order_id,reference_id,key,rule_version,actor])
        .map_err(|e| map_rusqlite_error(e, "Insert loyalty ledger"))?;
    let occurred_at_epoch: i64 = tx
        .query_row(
            "SELECT occurred_at_epoch FROM loyalty_ledger WHERE entry_id=?1",
            [entry_id.as_str()],
            |r| r.get(0),
        )
        .map_err(|e| map_rusqlite_error(e, "Read loyalty event time"))?;
    let payload = json!({"entry_id":entry_id,"customer_id":customer_id,"kind":kind,"points":points,
        "order_id":order_id,"reference_id":reference_id,"idempotency_key":key,"rule_version":rule_version,
        "occurred_at_epoch":occurred_at_epoch}).to_string();
    tx.execute(
        "INSERT INTO loyalty_outbox(item_id,item_kind,payload_json) VALUES(?1,'ENTRY',?2)",
        params![entry_id, payload],
    )
    .map_err(|e| map_rusqlite_error(e, "Queue loyalty entry"))?;
    Ok(())
}

pub(crate) fn record_paid_loyalty(
    tx: &Transaction<'_>,
    order_id: &str,
    paid_vnd: i64,
) -> Result<(), StorageError> {
    let selection: Option<(String, i64, Option<i64>)> = tx
        .query_row(
            "SELECT customer_id,redeem_points,rule_version FROM order_loyalty WHERE order_id=?1",
            [order_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| map_rusqlite_error(e, "Read order loyalty"))?;
    let Some((customer_id, redeem_points, selected_version)) = selection else {
        return Ok(());
    };
    let Some(rule) = active_rule(tx)? else {
        if redeem_points > 0 {
            return Err(StorageError::ValidationFailed(
                "Quy tắc tích điểm đã đổi; hãy bỏ điểm đã đổi".into(),
            ));
        }
        return Ok(());
    };
    if redeem_points > 0 {
        if selected_version != Some(rule.rule_version) {
            return Err(StorageError::ValidationFailed(
                "Quy tắc tích điểm đã đổi; hãy chọn lại điểm".into(),
            ));
        }
        if redeem_points > local_balance(tx, &customer_id)? {
            return Err(StorageError::ValidationFailed(
                "Số dư điểm đã thay đổi. Hãy chọn lại số điểm đổi.".into(),
            ));
        }
        add_entry(
            tx,
            &customer_id,
            "REDEEM",
            -redeem_points,
            order_id,
            None,
            Some(rule.rule_version),
            "POS_DEVICE",
        )?;
    }
    let points = paid_vnd / rule.earn_unit_vnd;
    if points > 0 {
        add_entry(
            tx,
            &customer_id,
            "EARN",
            points,
            order_id,
            None,
            Some(rule.rule_version),
            "POS_DEVICE",
        )?;
    }
    Ok(())
}

pub(crate) fn record_refund_loyalty(
    tx: &Transaction<'_>,
    order_id: &str,
    refund_event_id: &str,
    remaining_paid_vnd: i64,
) -> Result<(), StorageError> {
    let earned: Option<(String,i64,i64)> = tx.query_row(
        "SELECT customer_id,points,rule_version FROM loyalty_ledger WHERE order_id=?1 AND kind='EARN'", [order_id],
        |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
    ).optional().map_err(|e| map_rusqlite_error(e, "Read earned points"))?;
    if let Some((customer_id, earned_points, rule_version)) = earned {
        let earn_unit: i64 = tx
            .query_row(
                "SELECT earn_unit_vnd FROM loyalty_rule_cache WHERE rule_version=?1",
                [rule_version],
                |r| r.get(0),
            )
            .map_err(|e| map_rusqlite_error(e, "Read earning rule"))?;
        let reversed: i64 = tx.query_row("SELECT COALESCE(-SUM(points),0) FROM loyalty_ledger WHERE order_id=?1 AND kind='REVERSE'", [order_id], |r| r.get(0))
            .map_err(|e| map_rusqlite_error(e, "Read reversed points"))?;
        let delta = earned_points - (remaining_paid_vnd / earn_unit) - reversed;
        if delta > 0 {
            add_entry(
                tx,
                &customer_id,
                "REVERSE",
                -delta,
                order_id,
                Some(refund_event_id),
                Some(rule_version),
                "POS_DEVICE",
            )?;
        }
    }
    if remaining_paid_vnd == 0 {
        let redeemed: Option<(String,i64,i64)> = tx.query_row(
            "SELECT customer_id,-points,rule_version FROM loyalty_ledger WHERE order_id=?1 AND kind='REDEEM'", [order_id],
            |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
        ).optional().map_err(|e| map_rusqlite_error(e, "Read redeemed points"))?;
        if let Some((customer_id, points, rule_version)) = redeemed {
            add_entry(
                tx,
                &customer_id,
                "REDEEM_REVERSE",
                points,
                order_id,
                Some(refund_event_id),
                Some(rule_version),
                "POS_DEVICE",
            )?;
        }
    }
    Ok(())
}

impl StorageManager {
    pub fn loyalty_get_rules(&self) -> Result<Option<LoyaltyRule>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        active_rule(&conn)
    }

    pub fn loyalty_lookup_customer(
        &self,
        phone: &str,
    ) -> Result<Option<LoyaltyCustomer>, StorageError> {
        let phone = normalize_phone(phone)?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let id: Option<String> = conn
            .query_row(
                "SELECT customer_id FROM loyalty_customers WHERE phone_e164=?1",
                [phone],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| map_rusqlite_error(e, "Lookup loyalty phone"))?;
        id.map(|id| customer_in_conn(&conn, &id))
            .transpose()
            .map(Option::flatten)
    }

    pub fn loyalty_create_customer(
        &self,
        phone: &str,
        display_name: Option<&str>,
    ) -> Result<LoyaltyCustomer, StorageError> {
        let phone = normalize_phone(phone)?;
        let name = display_name.map(str::trim).filter(|s| !s.is_empty());
        if name.is_some_and(|s| s.chars().count() > 60) {
            return Err(StorageError::ValidationFailed("Tên khách quá dài".into()));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| map_rusqlite_error(e, "Begin customer create"))?;
        let prior: Option<String> = tx
            .query_row(
                "SELECT customer_id FROM loyalty_customers WHERE phone_e164=?1",
                [&phone],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| map_rusqlite_error(e, "Check customer phone"))?;
        let id = if let Some(id) = prior {
            id
        } else {
            let id = Uuid::new_v4().to_string();
            tx.execute("INSERT INTO loyalty_customers(customer_id,phone_e164,display_name,created_by) VALUES(?1,?2,?3,'POS_DEVICE')",params![id,phone,name])
                .map_err(|e| map_rusqlite_error(e,"Create loyalty customer"))?;
            tx.execute("INSERT INTO loyalty_outbox(item_id,item_kind,payload_json) VALUES(?1,'CUSTOMER',?2)",
                params![id,json!({"customer_id":id,"phone":phone,"display_name":name}).to_string()])
                .map_err(|e| map_rusqlite_error(e,"Queue loyalty customer"))?;
            id
        };
        tx.commit()
            .map_err(|e| map_rusqlite_error(e, "Commit loyalty customer"))?;
        customer_in_conn(&conn, &id)?
            .ok_or_else(|| StorageError::NotFound("Loyalty customer".into()))
    }

    pub fn loyalty_attach_customer(
        &self,
        order_id: &str,
        customer_id: Option<&str>,
    ) -> Result<LoyaltyOrderSelection, StorageError> {
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| map_rusqlite_error(e, "Begin attach customer"))?;
        let (status, revision, discount, total): (String, i64, i64, i64) = tx
            .query_row(
                "SELECT status,revision,discount_vnd,total_vnd FROM orders WHERE order_id=?1",
                [order_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|e| map_rusqlite_error(e, "Read order for loyalty"))?;
        if status != "DRAFT" && status != "OPEN" {
            return Err(StorageError::ValidationFailed(
                "Chỉ sửa tích điểm cho đơn chưa thanh toán".into(),
            ));
        }
        let previous: Option<(String,i64,i64)> = tx.query_row("SELECT customer_id,redeem_points,redeem_value_vnd FROM order_loyalty WHERE order_id=?1",[order_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))
            .optional().map_err(|e|map_rusqlite_error(e,"Read prior loyalty selection"))?;
        if previous.as_ref().is_some_and(|(_, points, _)| *points > 0) {
            return Err(StorageError::ValidationFailed(
                "Hãy bỏ điểm đã đổi trước khi đổi khách".into(),
            ));
        }
        let target = customer_id.map(str::trim).filter(|id| !id.is_empty());
        if let Some(id) = target {
            if customer_in_conn(&tx, id)?.is_none() {
                return Err(StorageError::NotFound("Khách tích điểm".into()));
            }
            tx.execute("INSERT INTO order_loyalty(order_id,customer_id,base_discount_vnd) VALUES(?1,?2,?3) ON CONFLICT(order_id) DO UPDATE SET customer_id=excluded.customer_id,base_discount_vnd=excluded.base_discount_vnd",
                params![order_id,id,discount]).map_err(|e|map_rusqlite_error(e,"Attach loyalty customer"))?;
        } else {
            tx.execute("DELETE FROM order_loyalty WHERE order_id=?1", [order_id])
                .map_err(|e| map_rusqlite_error(e, "Decline loyalty"))?;
        }
        tx.commit()
            .map_err(|e| map_rusqlite_error(e, "Commit loyalty selection"))?;
        Ok(LoyaltyOrderSelection {
            order_id: order_id.into(),
            customer_id: target.map(str::to_string),
            redeem_points: 0,
            redeem_value_vnd: 0,
            discount_label: None,
            order_revision: revision,
            total_vnd: total,
        })
    }

    pub fn loyalty_set_redeem(
        &self,
        order_id: &str,
        points: i64,
    ) -> Result<LoyaltyOrderSelection, StorageError> {
        if points < 0 {
            return Err(StorageError::ValidationFailed(
                "Điểm đổi không hợp lệ".into(),
            ));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| map_rusqlite_error(e, "Begin redeem"))?;
        // Clearing a previous redemption must also work after deactivation.
        let rule = if points == 0 {
            None
        } else {
            Some(active_rule(&tx)?.ok_or_else(|| {
                StorageError::ValidationFailed("Chưa cấu hình quy tắc tích điểm".into())
            })?)
        };
        let (status, revision, subtotal): (String, i64, i64) = tx
            .query_row(
                "SELECT status,revision,subtotal_vnd FROM orders WHERE order_id=?1",
                [order_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(|e| map_rusqlite_error(e, "Read redeem order"))?;
        if status != "DRAFT" && status != "OPEN" {
            return Err(StorageError::ValidationFailed("Đơn đã thanh toán".into()));
        }
        let (customer_id, base_discount): (String, i64) = tx
            .query_row(
                "SELECT customer_id,base_discount_vnd FROM order_loyalty WHERE order_id=?1",
                [order_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|e| map_rusqlite_error(e, "Attach customer before redeem"))?;
        if rule.as_ref().is_some_and(|r| points < r.min_redeem_points) {
            return Err(StorageError::ValidationFailed(
                "Chưa đủ số điểm đổi tối thiểu".into(),
            ));
        }
        if points > 0 {
            let (state, current): (String, bool) = tx.query_row(
                "SELECT balance_sync_state, COALESCE(balance_checked_epoch BETWEEN unixepoch()-300 AND unixepoch(),0)
                 FROM loyalty_customers WHERE customer_id=?1", [&customer_id], |r| Ok((r.get(0)?,r.get(1)?))
            ).map_err(|e| map_rusqlite_error(e, "Verify loyalty balance freshness"))?;
            if state == "OFFLINE" {
                return Err(StorageError::ValidationFailed(
                    "Mất kết nối Cloud. Hãy kết nối lại để đổi điểm.".into(),
                ));
            }
            if state != "CURRENT" || !current {
                return Err(StorageError::ValidationFailed(
                    "Số dư điểm chưa cập nhật. Hãy đồng bộ trước khi đổi điểm.".into(),
                ));
            }
        }
        if points > 0 && points > local_balance(&tx, &customer_id)? {
            return Err(StorageError::ValidationFailed("Số điểm không đủ".into()));
        }
        let value = points
            .checked_mul(rule.as_ref().map_or(0, |r| r.point_value_vnd))
            .ok_or_else(|| StorageError::ValidationFailed("Giá trị điểm quá lớn".into()))?;
        let max_value = subtotal
            .checked_mul(rule.as_ref().map_or(0, |r| r.max_redeem_percent))
            .ok_or_else(|| StorageError::ValidationFailed("Giá trị giảm quá lớn".into()))?
            / 100;
        if value > max_value || value > subtotal - base_discount {
            return Err(StorageError::ValidationFailed(
                "Điểm vượt giới hạn giảm giá".into(),
            ));
        }
        let total = subtotal - base_discount - value;
        if points > 0 && total == 0 && base_discount > 0 {
            return Err(StorageError::ValidationFailed(
                "Đơn 0 ₫ phải được trả toàn bộ bằng điểm. Hãy bỏ khuyến mãi hoặc giảm số điểm đổi."
                    .into(),
            ));
        }
        tx.execute("UPDATE order_loyalty SET redeem_points=?2,redeem_value_vnd=?3,rule_version=?4 WHERE order_id=?1",params![order_id,points,value,rule.map(|r| r.rule_version)])
            .map_err(|e|map_rusqlite_error(e,"Set redeem points"))?;
        tx.execute("UPDATE orders SET discount_vnd=?2,total_vnd=?3,revision=revision+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id=?1",params![order_id,base_discount+value,total])
            .map_err(|e|map_rusqlite_error(e,"Add point discount to order"))?;
        tx.commit()
            .map_err(|e| map_rusqlite_error(e, "Commit redeem"))?;
        Ok(LoyaltyOrderSelection {
            order_id: order_id.into(),
            customer_id: Some(customer_id),
            redeem_points: points,
            redeem_value_vnd: value,
            discount_label: if points > 0 {
                Some("Đổi điểm")
            } else {
                None
            },
            order_revision: revision + 1,
            total_vnd: total,
        })
    }

    pub fn loyalty_member_card(
        &self,
        customer_id: &str,
    ) -> Result<LoyaltyMemberCard, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let customer = customer_in_conn(&conn, customer_id)?
            .ok_or_else(|| StorageError::NotFound("Khách tích điểm".into()))?;
        let mut stmt=conn.prepare("SELECT l.kind,l.points,l.order_id,l.occurred_at_epoch,o.status FROM loyalty_ledger l JOIN loyalty_outbox o ON o.item_id=l.entry_id WHERE l.customer_id=?1 ORDER BY l.occurred_at_epoch DESC,l.entry_id DESC LIMIT 20")
            .map_err(|e|map_rusqlite_error(e,"Read member history"))?;
        let entries = stmt
            .query_map([customer_id], |r| {
                Ok(LoyaltyEntryView {
                    kind: r.get(0)?,
                    points: r.get(1)?,
                    order_id: r.get(2)?,
                    occurred_at_epoch: r.get(3)?,
                    sync_status: r.get(4)?,
                })
            })
            .map_err(|e| map_rusqlite_error(e, "Query member history"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| map_rusqlite_error(e, "Collect member history"))?;
        Ok(LoyaltyMemberCard { customer, entries })
    }

    pub fn loyalty_cancel_zero_total_order(
        &self,
        session_token: &str,
        order_id: &str,
        reason: &str,
    ) -> Result<String, StorageError> {
        let actor = self.require_role(session_token, "ADMIN")?;
        let reason = reason.trim();
        if reason.chars().count() < 5 || reason.chars().count() > 256 {
            return Err(StorageError::ValidationFailed(
                "Cần lý do hủy từ 5–256 ký tự".into(),
            ));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| map_rusqlite_error(e, "Begin zero-total cancellation"))?;
        let prior: Option<String> = tx
            .query_row(
                "SELECT cancel_id FROM zero_total_cancellations WHERE order_id=?1",
                [order_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| map_rusqlite_error(e, "Read prior zero-total cancellation"))?;
        if let Some(cancel_id) = prior {
            return Ok(cancel_id);
        }
        let valid:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM zero_total_sales z JOIN orders o ON o.order_id=z.order_id WHERE z.order_id=?1 AND o.status='PAID' AND o.total_vnd=0)",[order_id],|r|r.get(0))
            .map_err(|e|map_rusqlite_error(e,"Validate zero-total cancellation"))?;
        if !valid {
            return Err(StorageError::ValidationFailed(
                "Chỉ hủy được đơn 0 ₫ đã chốt bằng điểm".into(),
            ));
        }
        let (customer_id,points,rule_version):(String,i64,i64)=tx.query_row("SELECT customer_id,-points,rule_version FROM loyalty_ledger WHERE order_id=?1 AND kind='REDEEM'",[order_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))
            .map_err(|e|map_rusqlite_error(e,"Read redeemed points for cancellation"))?;
        let cancel_id = Uuid::new_v4().to_string();
        tx.execute("INSERT INTO zero_total_cancellations(cancel_id,order_id,actor_id,reason) VALUES(?1,?2,?3,?4)",params![cancel_id,order_id,actor,reason])
            .map_err(|e|map_rusqlite_error(e,"Audit zero-total cancellation"))?;
        add_entry(
            &tx,
            &customer_id,
            "REDEEM_REVERSE",
            points,
            order_id,
            Some(&cancel_id),
            Some(rule_version),
            &actor,
        )?;
        tx.commit()
            .map_err(|e| map_rusqlite_error(e, "Commit zero-total cancellation"))?;
        Ok(cancel_id)
    }

    pub fn loyalty_sync_status(&self) -> Result<LoyaltySyncStatus, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let (pending,acknowledged,rejected,needs_reconciliation)=conn.query_row("SELECT COUNT(*) FILTER(WHERE status='PENDING'),COUNT(*) FILTER(WHERE status='ACKNOWLEDGED'),COUNT(*) FILTER(WHERE status='REJECTED'),COUNT(*) FILTER(WHERE status='NEEDS_RECONCILIATION') FROM loyalty_outbox",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))
            .map_err(|e|map_rusqlite_error(e,"Read loyalty sync status"))?;
        Ok(LoyaltySyncStatus {
            pending,
            acknowledged,
            rejected,
            needs_reconciliation,
            rules_configured: active_rule(&conn)?.is_some(),
        })
    }

    pub async fn loyalty_refresh_rules(&self) -> Result<Option<LoyaltyRule>, StorageError> {
        Ok(self.loyalty_refresh_rules_status().await?.rule)
    }

    pub async fn loyalty_refresh_rules_status(&self) -> Result<LoyaltyRuleRefresh, StorageError> {
        let Some((base_url, token)) = self.cloud_sync_credentials()? else {
            return Ok(LoyaltyRuleRefresh::empty(LoyaltyRuleStatus::NotConnected));
        };
        let Ok(client) = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::none())
            .build()
        else {
            return Ok(LoyaltyRuleRefresh::empty(LoyaltyRuleStatus::Unavailable));
        };
        self.refresh_rules_with_client(&client, &base_url, &token)
            .await
    }

    async fn refresh_rules_with_client(
        &self,
        client: &reqwest::Client,
        base_url: &str,
        token: &str,
    ) -> Result<LoyaltyRuleRefresh, StorageError> {
        use LoyaltyRuleStatus::*;
        let _refresh = self.loyalty_refresh_lock.lock().await;
        let url = format!(
            "{}/api/v1/devices/self/loyalty/rules",
            base_url.trim_end_matches('/')
        );
        let response = match client.get(url).bearer_auth(token).send().await {
            Ok(response) => response,
            Err(e) if e.is_connect() || e.is_timeout() => {
                return Ok(LoyaltyRuleRefresh {
                    status: Offline,
                    rule: self.loyalty_get_rules()?,
                });
            }
            Err(_) => return Ok(LoyaltyRuleRefresh::empty(Unavailable)),
        };
        let result = match response.status() {
            reqwest::StatusCode::NOT_FOUND => LoyaltyRuleRefresh::empty(Unsupported),
            reqwest::StatusCode::OK => {
                let body = match response.bytes().await {
                    Ok(bytes) => bytes,
                    Err(e) if e.is_timeout() => {
                        return Ok(LoyaltyRuleRefresh {
                            status: Offline,
                            rule: self.loyalty_get_rules()?,
                        });
                    }
                    Err(_) => return Ok(LoyaltyRuleRefresh::empty(Unavailable)),
                };
                let Ok(mut body) = serde_json::from_slice::<serde_json::Map<String, Value>>(&body)
                else {
                    return Ok(LoyaltyRuleRefresh::empty(Unavailable));
                };
                let Some(active) = body.remove("active") else {
                    return Ok(LoyaltyRuleRefresh::empty(Unavailable));
                };
                if active.is_null() {
                    LoyaltyRuleRefresh::empty(NotConfigured)
                } else if !active.is_object() {
                    return Ok(LoyaltyRuleRefresh::empty(Unavailable));
                } else {
                    let Ok(rule) = serde_json::from_value::<LoyaltyRule>(active) else {
                        return Ok(LoyaltyRuleRefresh::empty(Unavailable));
                    };
                    if rule.rule_version < 1
                        || !(1000..=1000000).contains(&rule.earn_unit_vnd)
                        || !(1..=100000).contains(&rule.point_value_vnd)
                        || !(1..=100000).contains(&rule.min_redeem_points)
                        || !(0..=100).contains(&rule.max_redeem_percent)
                        || !(0..=60).contains(&rule.expiry_months)
                    {
                        return Ok(LoyaltyRuleRefresh::empty(Unavailable));
                    }
                    LoyaltyRuleRefresh {
                        status: Active,
                        rule: Some(rule),
                    }
                }
            }
            _ => return Ok(LoyaltyRuleRefresh::empty(Unavailable)),
        };

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| map_rusqlite_error(e, "Begin rule cache"))?;
        tx.execute(
            "UPDATE loyalty_rule_cache SET is_active=0 WHERE is_active=1",
            [],
        )
        .map_err(|e| map_rusqlite_error(e, "Clear active loyalty rule"))?;
        if let Some(rule) = &result.rule {
            tx.execute("INSERT INTO loyalty_rule_cache(rule_version,earn_unit_vnd,point_value_vnd,min_redeem_points,max_redeem_percent,expiry_months,is_active) VALUES(?1,?2,?3,?4,?5,?6,1) ON CONFLICT(rule_version) DO UPDATE SET is_active=1,fetched_at_epoch=unixepoch()",
                params![rule.rule_version,rule.earn_unit_vnd,rule.point_value_vnd,rule.min_redeem_points,rule.max_redeem_percent,rule.expiry_months])
                .map_err(|e| map_rusqlite_error(e, "Cache loyalty rule"))?;
            // A version already used by sales cannot acquire different terms.
            if active_rule(&tx)?.as_ref() != Some(rule) {
                return Ok(LoyaltyRuleRefresh::empty(Unavailable));
            }
        }
        tx.commit()
            .map_err(|e| map_rusqlite_error(e, "Commit loyalty rule"))?;
        Ok(result)
    }

    pub async fn sync_loyalty_after_finance(
        &self,
        base_url: &str,
        token: &str,
    ) -> Result<(), StorageError> {
        let has_pending = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM loyalty_outbox WHERE status='PENDING')",
                [],
                |r| r.get::<_, bool>(0),
            )
            .map_err(|e| map_rusqlite_error(e, "Check pending loyalty"))?
        };
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(12))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| StorageError::QueryFailed(format!("Loyalty HTTP setup: {e}")))?;
        if has_pending {
            self.refresh_rules_with_client(&client, base_url, token)
                .await?;
        }
        let _sync = self.loyalty_refresh_lock.lock().await;
        let url = format!(
            "{}/api/v1/devices/self/loyalty/sync",
            base_url.trim_end_matches('/')
        );
        if has_pending {
            self.push_loyalty_items(&client, &url, token).await?;
        }
        self.pull_loyalty_balances(&client, &url, token).await
    }

    async fn pull_loyalty_balances(
        &self,
        client: &reqwest::Client,
        url: &str,
        token: &str,
    ) -> Result<(), StorageError> {
        let ids = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let mut stmt = conn.prepare("SELECT item_id FROM loyalty_outbox WHERE item_kind='CUSTOMER' AND status='ACKNOWLEDGED' ORDER BY item_id")
                .map_err(|e| map_rusqlite_error(e, "List synced loyalty customers"))?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| map_rusqlite_error(e, "Query synced loyalty customers"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| map_rusqlite_error(e, "Read synced loyalty customers"))?
        };
        for batch in ids.chunks(50) {
            let response = client
                .post(url)
                .bearer_auth(token)
                .json(&json!({"balance_customer_ids":batch}))
                .send()
                .await;
            let (balances, failure) = match response {
                Ok(r) if r.status().is_success() => (r.json::<Value>().await.ok(), "STALE"),
                Err(e) if e.is_timeout() || e.is_connect() => (None, "OFFLINE"),
                _ => (None, "STALE"),
            };
            let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(|e| map_rusqlite_error(e, "Begin balance sync"))?;
            for id in batch {
                let balance = balances
                    .as_ref()
                    .and_then(|b| b["balances"].as_array())
                    .and_then(|rows| {
                        rows.iter()
                            .find(|r| r["customer_id"].as_str() == Some(id.as_str()))
                    })
                    .and_then(|r| r["balance"].as_i64());
                // A pending entry might already be in the cloud after a lost ACK. Only anchor a
                // snapshot when all local entries have a final disposition.
                let changed = if let Some(balance) = balance {
                    tx.execute("UPDATE loyalty_customers SET cloud_offset=?2 - (
                          SELECT COALESCE(SUM(l.points),0) FROM loyalty_ledger l JOIN loyalty_outbox q ON q.item_id=l.entry_id
                          WHERE l.customer_id=?1 AND q.status='ACKNOWLEDGED'
                        ),balance_sync_state='CURRENT',balance_checked_epoch=unixepoch()
                        WHERE customer_id=?1 AND NOT EXISTS (
                          SELECT 1 FROM loyalty_ledger l JOIN loyalty_outbox q ON q.item_id=l.entry_id
                          WHERE l.customer_id=?1 AND q.status IN ('PENDING','NEEDS_RECONCILIATION')
                        )", params![id,balance]).map_err(|e| map_rusqlite_error(e, "Cache cloud loyalty balance"))?
                } else {
                    0
                };
                if changed > 0 {
                    if let Some(row) = balances
                        .as_ref()
                        .and_then(|b| b["balances"].as_array())
                        .and_then(|rows| {
                            rows.iter()
                                .find(|r| r["customer_id"].as_str() == Some(id.as_str()))
                        })
                    {
                        if let Some(phone) = row["phone_e164"]
                            .as_str()
                            .filter(|p| p.starts_with("+84") && p.len() == 12)
                        {
                            let name = row["display_name"].as_str();
                            tx.execute("UPDATE OR IGNORE loyalty_customers SET phone_e164=?2, display_name=?3 WHERE customer_id=?1",
                                params![id, phone, name]).map_err(|e| map_rusqlite_error(e, "Refresh loyalty customer profile"))?;
                        }
                    }
                }
                if changed == 0 {
                    tx.execute(
                        "UPDATE loyalty_customers SET balance_sync_state=?2 WHERE customer_id=?1",
                        params![id, failure],
                    )
                    .map_err(|e| map_rusqlite_error(e, "Mark loyalty balance unconfirmed"))?;
                }
            }
            tx.commit()
                .map_err(|e| map_rusqlite_error(e, "Commit balance sync"))?;
        }
        Ok(())
    }

    async fn push_loyalty_items(
        &self,
        client: &reqwest::Client,
        url: &str,
        token: &str,
    ) -> Result<(), StorageError> {
        let items: Vec<(String, String, String)> = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let mut stmt=conn.prepare("SELECT item_id,item_kind,payload_json FROM loyalty_outbox AS q WHERE status='PENDING' AND (
                item_kind='CUSTOMER' OR EXISTS (
                    SELECT 1 FROM loyalty_ledger l WHERE l.entry_id=q.item_id AND (
                        (l.kind IN ('EARN','REDEEM') AND (
                            EXISTS (SELECT 1 FROM financial_ledger_entries f JOIN sync_outbox s ON s.event_id=f.event_id
                                WHERE f.order_id=l.order_id AND f.event_type IN ('CASH_SALE','QR_SALE') AND s.status='CLOUD_ACKNOWLEDGED')
                            OR EXISTS (SELECT 1 FROM zero_total_sales z WHERE z.order_id=l.order_id AND z.status='CLOUD_ACKNOWLEDGED')
                        )) OR (l.kind IN ('REVERSE','REDEEM_REVERSE') AND EXISTS (
                            SELECT 1 FROM sync_outbox s WHERE s.event_id=l.reference_id AND s.status='CLOUD_ACKNOWLEDGED'
                        ) OR (l.kind='REDEEM_REVERSE' AND EXISTS (
                            SELECT 1 FROM zero_total_cancellations c JOIN zero_total_sales z ON z.order_id=c.order_id
                            WHERE c.cancel_id=l.reference_id AND c.order_id=l.order_id AND z.status='CLOUD_ACKNOWLEDGED'
                        )))
                    )
                )
            ) ORDER BY CASE item_kind WHEN 'CUSTOMER' THEN 0 ELSE 1 END,q.rowid LIMIT 50")
                .map_err(|e|map_rusqlite_error(e,"Read loyalty outbox"))?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .map_err(|e| map_rusqlite_error(e, "Query loyalty outbox"))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| map_rusqlite_error(e, "Collect loyalty outbox"))?;
            rows
        };
        if items.is_empty() {
            return Ok(());
        }
        let mut customers = Vec::new();
        let mut entries = Vec::new();
        for (_, kind, payload) in &items {
            let value: Value = serde_json::from_str(payload).map_err(|e| {
                StorageError::QueryFailed(format!("Invalid loyalty outbox JSON: {e}"))
            })?;
            if kind == "CUSTOMER" {
                customers.push(value)
            } else {
                entries.push(value)
            }
        }
        let response = match client
            .post(url)
            .bearer_auth(token)
            .json(&json!({"customers":customers,"entries":entries}))
            .send()
            .await
        {
            Ok(response) => response,
            Err(_) => return Ok(()),
        };
        if !(response.status().is_success() || response.status() == reqwest::StatusCode::CONFLICT) {
            return Ok(());
        }
        let body: Value = match response.json().await {
            Ok(body) => body,
            Err(_) => return Ok(()),
        };
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| map_rusqlite_error(e, "Begin loyalty ACK"))?;
        for result in body
            .get("customers")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .chain(
                body.get("entries")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten(),
            )
        {
            let Some(id) = result.get("id").and_then(Value::as_str) else {
                continue;
            };
            let Some(status) = result.get("status").and_then(Value::as_str) else {
                continue;
            };
            let state = match status {
                "ACK_NEW" | "ACK_DUPLICATE" => "ACKNOWLEDGED",
                "REJECTED" => "REJECTED",
                "NEEDS_RECONCILIATION" => "NEEDS_RECONCILIATION",
                _ => "PENDING",
            };
            let code = result.get("code").and_then(Value::as_str).unwrap_or("");
            tx.execute("UPDATE loyalty_outbox SET status=?2,last_code=?3,attempt_count=attempt_count+1,updated_at_epoch=unixepoch() WHERE item_id=?1 AND status='PENDING'",params![id,state,code])
                .map_err(|e|map_rusqlite_error(e,"Update loyalty ACK"))?;
        }
        tx.commit()
            .map_err(|e| map_rusqlite_error(e, "Commit loyalty ACK"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{
        BootstrapAdminInput, ConfirmCashPaymentInput, LoginInput, OrderStatus, RefundPaymentInput,
        SaveOrderInput, SaveOrderLineInput, StorageConfig,
    };
    use tempfile::TempDir;

    fn setup() -> (TempDir, StorageManager, String) {
        let dir = TempDir::new().expect("temp dir");
        let manager = StorageManager::open(StorageConfig::new(dir.path().join("loyalty.sqlite")))
            .expect("open db");
        manager
            .bootstrap_admin(BootstrapAdminInput {
                staff_id: None,
                display_name: "Quản lý".into(),
                pin: "Test@1234".into(),
            })
            .expect("admin");
        let token = manager
            .login_staff(LoginInput {
                staff_id: "admin".into(),
                pin: "Test@1234".into(),
            })
            .expect("login")
            .session_token;
        manager.open_cash_shift(0, "loyalty-shift").expect("shift");
        {
            let conn = manager.conn.lock().expect("db lock");
            conn.execute("INSERT INTO loyalty_rule_cache(rule_version,earn_unit_vnd,point_value_vnd,min_redeem_points,max_redeem_percent,expiry_months,is_active) VALUES(1,10000,500,20,100,12,1)",[]).expect("rule");
        }
        (dir, manager, token)
    }

    fn mock_http(replies: Vec<(&'static str, String)>) -> (String, std::thread::JoinHandle<()>) {
        use std::io::{BufRead, BufReader, Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (status, body) in replies {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                    if line == "\r\n" {
                        break;
                    }
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = value.trim().parse().unwrap();
                    }
                }
                reader.read_exact(&mut vec![0; length]).unwrap();
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        (url, server)
    }

    fn connect(manager: &StorageManager, url: &str) {
        manager.conn.lock().unwrap().execute("INSERT OR REPLACE INTO app_metadata(meta_key,meta_value) VALUES ('cloud_sync_base_url',?1),('cloud_sync_bearer_token',?2)",params![url,"T".repeat(43)]).unwrap();
    }

    fn refresh(manager: &StorageManager) -> Value {
        serde_json::to_value(
            tauri::async_runtime::block_on(manager.loyalty_refresh_rules_status()).unwrap(),
        )
        .unwrap()
    }

    #[test]
    fn refresh_classifies_http_and_uses_cache_only_offline() {
        let (_dir, manager, _) = setup();
        assert_eq!(
            refresh(&manager),
            json!({"status":"not_connected","rule":null})
        );
        let mut rule = manager.loyalty_get_rules().unwrap().unwrap();
        rule.rule_version = 2;
        let current = json!({"active":rule}).to_string();
        for (code, body, status) in [
            ("200 OK", current.clone(), "active"),
            ("401 Unauthorized", "private response".into(), "unavailable"),
            ("500 Error", current.clone(), "unavailable"),
            ("200 OK", "{".into(), "unavailable"),
            ("200 OK", "{}".into(), "unavailable"),
            ("200 OK", "[null]".into(), "unavailable"),
            (
                "200 OK",
                r#"{"active":[3,10000,500,20,100,12]}"#.into(),
                "unavailable",
            ),
            (
                "206 Partial Content",
                r#"{"active":null}"#.into(),
                "unavailable",
            ),
            ("200 OK", r#"{"active":{}}"#.into(), "unavailable"),
            ("404 Not Found", String::new(), "unsupported"),
            ("200 OK", current, "active"),
            ("200 OK", r#"{"active":null}"#.into(), "not_configured"),
        ] {
            let (url, server) = mock_http(vec![(code, body)]);
            connect(&manager, &url);
            let result = refresh(&manager);
            server.join().unwrap();
            assert_eq!(
                result,
                json!({"status":status,"rule":(status=="active").then_some(&rule)})
            );
            let cached = matches!(status, "active" | "unavailable").then_some(&rule);
            assert_eq!(refresh(&manager), json!({"status":"offline","rule":cached}));
        }
        let count: i64 = manager
            .conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM loyalty_rule_cache WHERE is_active=0",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 2);
    }

    #[test]
    fn deactivation_blocks_stale_redemption_and_new_earn() {
        let (_dir, manager, _) = setup();
        let customer = manager.loyalty_create_customer("0912345678", None).unwrap();
        let sale = order(&manager, "earn-before-disable", 20);
        manager
            .loyalty_attach_customer(&sale.order_id, Some(&customer.customer_id))
            .unwrap();
        pay(&manager, &sale, "earn-before-disable-pay");
        let next = order(&manager, "redeem-before-disable", 1);
        manager
            .loyalty_attach_customer(&next.order_id, Some(&customer.customer_id))
            .unwrap();
        confirm_test_balance(&manager, &customer.customer_id, 60);
        let selected = manager.loyalty_set_redeem(&next.order_id, 20).unwrap();
        let (url, server) = mock_http(vec![("404 Not Found", String::new())]);
        connect(&manager, &url);
        assert_eq!(refresh(&manager)["status"], "unsupported");
        server.join().unwrap();
        assert!(manager
            .confirm_cash_payment(ConfirmCashPaymentInput {
                order_id: next.order_id.clone(),
                expected_revision: selected.order_revision,
                tendered_vnd: selected.total_vnd,
                idempotency_key: "stale-pay".into(),
            })
            .is_err());
        assert!(manager.loyalty_set_redeem(&next.order_id, 20).is_err());
        let cleared = manager.loyalty_set_redeem(&next.order_id, 0).unwrap();
        manager
            .confirm_cash_payment(ConfirmCashPaymentInput {
                order_id: next.order_id,
                expected_revision: cleared.order_revision,
                tendered_vnd: cleared.total_vnd,
                idempotency_key: "cleared-pay".into(),
            })
            .unwrap();
        assert_eq!(
            manager
                .loyalty_member_card(&customer.customer_id)
                .unwrap()
                .customer
                .balance,
            60
        );
    }

    #[test]
    fn failed_rule_fetch_still_syncs_pending_customer() {
        let (_dir, manager, _) = setup();
        let customer = manager.loyalty_create_customer("0912345678", None).unwrap();
        let ack = json!({"customers":[{"id":customer.customer_id,"status":"ACK_NEW"}]});
        let (url, server) = mock_http(vec![
            ("503 Unavailable", String::new()),
            ("200 OK", ack.to_string()),
        ]);
        tauri::async_runtime::block_on(manager.sync_loyalty_after_finance(&url, &"T".repeat(43)))
            .unwrap();
        let status = manager.loyalty_sync_status().unwrap();
        assert_eq!((status.pending, status.acknowledged), (0, 1));
        server.join().unwrap();
    }

    fn confirm_test_balance(manager: &StorageManager, id: &str, balance: i64) {
        manager
            .conn
            .lock()
            .unwrap()
            .execute("UPDATE loyalty_outbox SET status='ACKNOWLEDGED'", [])
            .unwrap();
        let response = json!({"balances":[{"customer_id":id,"balance":balance}]});
        let (url, server) = mock_http(vec![("200 OK", response.to_string())]);
        tauri::async_runtime::block_on(manager.sync_loyalty_after_finance(&url, &"T".repeat(43)))
            .unwrap();
        server.join().unwrap();
    }

    fn order(manager: &StorageManager, key: &str, qty: i64) -> crate::storage::OrderDetail {
        manager
            .save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some(key.into()),
                target_status: "OPEN".into(),
                note: String::new(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![SaveOrderLineInput {
                    product_id: "coffee_01".into(),
                    product_name_snapshot: "Cà phê".into(),
                    image_src_snapshot: String::new(),
                    base_price_snapshot_vnd: 30000,
                    size_id_snapshot: None,
                    size_label_snapshot: None,
                    size_adjustment_snapshot_vnd: 0,
                    quantity: qty,
                    note: String::new(),
                    configuration_key: format!("coffee_01_{qty}"),
                    modifiers: vec![],
                }],
            })
            .expect("order")
    }

    fn pay(manager: &StorageManager, order: &crate::storage::OrderDetail, key: &str) {
        manager
            .confirm_cash_payment(ConfirmCashPaymentInput {
                order_id: order.order_id.clone(),
                expected_revision: order.revision,
                tendered_vnd: order.total_vnd,
                idempotency_key: key.into(),
            })
            .expect("payment");
    }

    #[test]
    fn phone_validation_decline_and_multiple_orders_are_idempotent() {
        let (_dir, manager, _admin) = setup();
        assert!(manager.loyalty_create_customer("123", None).is_err());
        assert!(manager.loyalty_lookup_customer("0123456789").is_err());
        let customer = manager
            .loyalty_create_customer("0912345678", Some("Khách thử"))
            .expect("customer");
        let duplicate = manager
            .loyalty_create_customer("+84912345678", None)
            .expect("same customer");
        assert_eq!(customer.customer_id, duplicate.customer_id);
        let declined = order(&manager, "declined", 1);
        manager
            .loyalty_attach_customer(&declined.order_id, None)
            .expect("decline");
        pay(&manager, &declined, "declined-pay");
        assert_eq!(
            manager
                .loyalty_member_card(&customer.customer_id)
                .expect("card")
                .customer
                .balance,
            0
        );
        for index in 0..2 {
            let sale = order(&manager, &format!("loyalty-{index}"), 1);
            manager
                .loyalty_attach_customer(&sale.order_id, Some(&customer.customer_id))
                .expect("attach");
            pay(&manager, &sale, &format!("pay-{index}"));
        }
        let card = manager
            .loyalty_member_card(&customer.customer_id)
            .expect("card");
        assert_eq!(card.customer.balance, 6);
        assert_eq!(card.entries.len(), 2);
        assert_eq!(manager.loyalty_sync_status().expect("status").pending, 3);
    }

    #[test]
    fn refund_reverses_only_lost_earn_and_replay_is_single_effect() {
        let (_dir, manager, admin) = setup();
        let customer = manager
            .loyalty_create_customer("0912345678", None)
            .expect("customer");
        let sale = order(&manager, "refundable", 2);
        manager
            .loyalty_attach_customer(&sale.order_id, Some(&customer.customer_id))
            .expect("attach");
        pay(&manager, &sale, "refund-sale");
        let first = RefundPaymentInput {
            order_id: sale.order_id.clone(),
            amount_vnd: 20000,
            reason: "Trả bớt hàng".into(),
            idempotency_key: "refund-first".into(),
        };
        manager
            .refund_payment(&admin, first.clone())
            .expect("partial");
        manager.refund_payment(&admin, first).expect("retry");
        assert_eq!(
            manager
                .loyalty_member_card(&customer.customer_id)
                .expect("card")
                .customer
                .balance,
            4
        );
        manager
            .refund_payment(
                &admin,
                RefundPaymentInput {
                    order_id: sale.order_id.clone(),
                    amount_vnd: 40000,
                    reason: "Trả hết hàng".into(),
                    idempotency_key: "refund-full".into(),
                },
            )
            .expect("full");
        let card = manager
            .loyalty_member_card(&customer.customer_id)
            .expect("card");
        assert_eq!(card.customer.balance, 0);
        assert_eq!(card.entries.len(), 3);
        assert_eq!(
            manager
                .get_order_detail(&sale.order_id)
                .expect("read")
                .expect("order")
                .status,
            OrderStatus::Refunded
        );
    }

    #[test]
    fn redeem_checks_balance_and_zero_total_creates_no_money_ledger() {
        let (_dir, manager, admin) = setup();
        let customer = manager
            .loyalty_create_customer("0912345678", None)
            .expect("customer");
        let sale = order(&manager, "earn-60", 20);
        manager
            .loyalty_attach_customer(&sale.order_id, Some(&customer.customer_id))
            .expect("attach");
        pay(&manager, &sale, "earn-60-pay");
        let next = order(&manager, "redeem", 1);
        manager
            .loyalty_attach_customer(&next.order_id, Some(&customer.customer_id))
            .expect("attach next");
        confirm_test_balance(&manager, &customer.customer_id, 60);
        assert!(manager.loyalty_set_redeem(&next.order_id, 61).is_err());
        let selection = manager
            .loyalty_set_redeem(&next.order_id, 20)
            .expect("redeem 20");
        assert_eq!(selection.redeem_value_vnd, 10000);
        assert_eq!(selection.total_vnd, 20000);
        assert_eq!(selection.discount_label, Some("Đổi điểm"));
        let restored = manager
            .loyalty_set_redeem(&next.order_id, 0)
            .expect("remove redeem");
        assert_eq!(restored.total_vnd, 30000);
        let fully_redeemed = manager
            .loyalty_set_redeem(&next.order_id, 60)
            .expect("redeem all");
        assert_eq!(fully_redeemed.total_vnd, 0);
        let request = ConfirmCashPaymentInput {
            order_id: next.order_id.clone(),
            expected_revision: fully_redeemed.order_revision,
            tendered_vnd: 0,
            idempotency_key: "zero-point-sale".into(),
        };
        assert!(manager
            .confirm_qr_payment(&admin, request.clone(), "SEPAY:zero-test")
            .is_err());
        let paid = manager
            .confirm_cash_payment(request.clone())
            .expect("close zero-total order");
        assert_eq!(paid.amount_vnd, 0);
        assert_eq!(
            manager
                .confirm_cash_payment(request)
                .expect("zero retry")
                .ledger_event_id,
            paid.ledger_event_id
        );
        let conn = manager.conn.lock().expect("db");
        let financial_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM financial_ledger_entries", [], |r| {
                r.get(0)
            })
            .expect("ledger count");
        assert_eq!(
            financial_count, 1,
            "only the 600000 VND earning sale moves cash"
        );
        let zero_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM zero_total_sales", [], |r| r.get(0))
            .expect("zero count");
        assert_eq!(zero_count, 1);
        let zero_event: (String, String) = conn
            .query_row(
                "SELECT event_id,payload_hash FROM zero_total_sales",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("zero event");
        let earned_zero: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM loyalty_ledger WHERE order_id=?1 AND kind='EARN'",
                [next.order_id.as_str()],
                |r| r.get(0),
            )
            .expect("zero earn");
        assert_eq!(earned_zero, 0);
        drop(conn);
        let offline = tauri::async_runtime::block_on(manager.sync_zero_total_once(
            "http://127.0.0.1:1/api/v1/sync/events",
            &"A".repeat(43),
            0,
        ))
        .expect("offline queue");
        assert_eq!(offline.retry_scheduled, 1);
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("mock sync listener");
        let address = listener.local_addr().expect("mock address");
        let event = zero_event.clone();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("mock accept");
            let mut buffer = [0u8; 8192];
            let _ = stream.read(&mut buffer);
            let body =
                json!({"results":[{"event_id":event.0,"status":"ACK_NEW","payload_hash":event.1}]})
                    .to_string();
            let response=format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body);
            stream.write_all(response.as_bytes()).expect("mock ACK");
        });
        let endpoint = format!("http://{address}/api/v1/sync/events");
        let first = tauri::async_runtime::block_on(manager.sync_zero_total_once(
            &endpoint,
            &"A".repeat(43),
            1_000_000,
        ))
        .expect("sync zero sale");
        assert_eq!(first.acknowledged, 1);
        server.join().expect("mock worker join");
        let replay = tauri::async_runtime::block_on(manager.sync_zero_total_once(
            &endpoint,
            &"A".repeat(43),
            1_000_001,
        ))
        .expect("zero replay");
        assert_eq!(replay.attempted, 0);
        tauri::async_runtime::block_on(
            manager.sync_loyalty_after_finance("http://127.0.0.1:1", &"A".repeat(43)),
        )
        .expect("loyalty outbox query after zero ACK");
        assert!(manager
            .refund_payment(
                &admin,
                RefundPaymentInput {
                    order_id: next.order_id.clone(),
                    amount_vnd: 1,
                    reason: "Không hoàn tiền đơn 0".into(),
                    idempotency_key: "zero-refund".into()
                }
            )
            .is_err());
        assert!(manager
            .loyalty_cancel_zero_total_order("not-an-admin", &next.order_id, "Khách đổi ý")
            .is_err());
        let cancel_id = manager
            .loyalty_cancel_zero_total_order(&admin, &next.order_id, "Khách đổi ý")
            .expect("cancel zero-total order");
        assert_eq!(
            manager
                .loyalty_cancel_zero_total_order(&admin, &next.order_id, "Khách đổi ý")
                .expect("cancel retry"),
            cancel_id
        );
        assert_eq!(
            manager
                .loyalty_member_card(&customer.customer_id)
                .expect("restored card")
                .customer
                .balance,
            60
        );
        let sales = manager
            .get_sales_history_summary()
            .expect("sales after point-only order");
        assert_eq!(sales.today_order_count, 1);
        let zero_row = sales
            .recent_orders
            .iter()
            .find(|row| row.order_id == next.order_id)
            .expect("zero order in history");
        assert_eq!(zero_row.payment_method, "LOYALTY_POINTS");
        assert!(zero_row.loyalty_cancelled);
        tauri::async_runtime::block_on(
            manager.sync_loyalty_after_finance("http://127.0.0.1:1", &"A".repeat(43)),
        )
        .expect("zero cancellation loyalty outbox query");
        let plain_zero = manager
            .save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some("plain-zero".into()),
                target_status: "OPEN".into(),
                note: String::new(),
                discount_vnd: 30000,
                service_mode: None,
                table_id: None,
                lines: vec![SaveOrderLineInput {
                    product_id: "coffee_01".into(),
                    product_name_snapshot: "Cà phê".into(),
                    image_src_snapshot: String::new(),
                    base_price_snapshot_vnd: 30000,
                    size_id_snapshot: None,
                    size_label_snapshot: None,
                    size_adjustment_snapshot_vnd: 0,
                    quantity: 1,
                    note: String::new(),
                    configuration_key: "plain-zero-item".into(),
                    modifiers: vec![],
                }],
            })
            .expect("ordinary 100 percent discount");
        assert!(manager
            .confirm_cash_payment(ConfirmCashPaymentInput {
                order_id: plain_zero.order_id,
                expected_revision: plain_zero.revision,
                tendered_vnd: 0,
                idempotency_key: "plain-zero-pay".into()
            })
            .is_err());
    }
}
