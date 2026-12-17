//! POS → Worker end-to-end check for 0 ₫ orders paid with loyalty points (added by Claude, 2026-12-16).
//!
//! Every step calls the real POS storage API (payment, loyalty, offline queue, sync cycle) and talks to a
//! local `wrangler dev` Worker. Nothing here hand-builds sync JSON. The test is `#[ignore]` and only runs
//! when driven by `apps/cloud-api/test/e2e/posZeroTotal.e2e.mjs`, which starts/stops the Worker between
//! phases. Each phase is a separate process: re-opening the same SQLite file is a real POS restart.
//! All data (PIN, phone numbers, tokens) is generated test data.

use brewpos_terminal_lib::storage::cloud_sync_config::ConfigureCloudSyncInput;
use brewpos_terminal_lib::storage::shifts::CloseCashShiftInput;
use brewpos_terminal_lib::storage::{
    BootstrapAdminInput, ConfirmCashPaymentInput, LoginInput, RefundPaymentInput, SaveOrderInput,
    SaveOrderLineInput, StorageConfig, StorageManager,
};
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const PIN: &str = "E2e@Test1234";

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("missing {name}"))
}

fn open(dir: &Path) -> StorageManager {
    StorageManager::open(StorageConfig::new(dir.join("pos.sqlite"))).expect("open POS SQLite")
}

fn login(manager: &StorageManager) -> String {
    manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: PIN.into(),
        })
        .expect("admin login")
        .session_token
}

fn read_only(dir: &Path) -> Connection {
    Connection::open_with_flags(dir.join("pos.sqlite"), OpenFlags::SQLITE_OPEN_READ_ONLY)
        .expect("read-only SQLite")
}

fn rows(conn: &Connection, sql: &str, param: &str) -> Value {
    let mut stmt = conn.prepare(sql).expect("prepare");
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let out: Vec<Value> = stmt
        .query_map([param], |r| {
            let mut obj = serde_json::Map::new();
            for (i, name) in names.iter().enumerate() {
                let v: rusqlite::types::Value = r.get(i)?;
                obj.insert(
                    name.clone(),
                    match v {
                        rusqlite::types::Value::Null => Value::Null,
                        rusqlite::types::Value::Integer(n) => json!(n),
                        rusqlite::types::Value::Real(f) => json!(f),
                        rusqlite::types::Value::Text(t) => json!(t),
                        rusqlite::types::Value::Blob(_) => json!("<blob>"),
                    },
                );
            }
            Ok(Value::Object(obj))
        })
        .expect("query")
        .collect::<Result<_, _>>()
        .expect("collect");
    Value::Array(out)
}

fn line(qty: i64, key: &str) -> SaveOrderLineInput {
    SaveOrderLineInput {
        product_id: "coffee_01".into(),
        product_name_snapshot: "Cà phê đen".into(),
        image_src_snapshot: String::new(),
        base_price_snapshot_vnd: 30000,
        size_id_snapshot: None,
        size_label_snapshot: None,
        size_adjustment_snapshot_vnd: 0,
        quantity: qty,
        note: String::new(),
        configuration_key: key.into(),
        modifiers: vec![],
    }
}

fn new_order(
    manager: &StorageManager,
    key: &str,
    qty: i64,
    discount: i64,
) -> brewpos_terminal_lib::storage::OrderDetail {
    manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some(key.into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: discount,
            service_mode: None,
            table_id: None,
            lines: vec![line(qty, &format!("{key}-line"))],
        })
        .expect("save order")
}

fn sync(manager: &StorageManager) -> Value {
    match tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(false)) {
        Ok(Some(outcome)) => json!({
            "attempted": outcome.run.attempted, "acknowledged": outcome.run.acknowledged,
            "conflicts": outcome.run.conflicts, "retry_scheduled": outcome.run.retry_scheduled,
            "http_status": outcome.run.http_status, "last_error": outcome.status.last_error,
        }),
        Ok(None) => json!({ "skipped": true }),
        Err(e) => json!({ "error": e.to_string() }),
    }
}

/// Prepare a customer with exactly `points` acknowledged by the Cloud, through a real paid order.
fn earn_points(manager: &StorageManager, phone: &str, points: i64, key: &str) -> (String, Value) {
    let customer = manager
        .loyalty_create_customer(phone, Some("Khách thử E2E"))
        .expect("create customer");
    // points × 10.000 ₫, built from 30.000 ₫ cups minus a discount so the paid total is exact.
    let paid = points * 10000;
    let qty = (paid + 29999) / 30000;
    let order = new_order(manager, key, qty, qty * 30000 - paid);
    let attached = manager
        .loyalty_attach_customer(&order.order_id, Some(&customer.customer_id))
        .expect("attach for earn");
    manager
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: order.order_id.clone(),
            expected_revision: attached.order_revision,
            tendered_vnd: paid,
            idempotency_key: format!("{key}-pay"),
        })
        .expect("pay earning order");
    let sync_result = sync(manager);
    (
        customer.customer_id,
        json!({ "earn_order_id": order.order_id, "paid_vnd": paid, "sync": sync_result }),
    )
}

fn balance(manager: &StorageManager, customer_id: &str) -> i64 {
    manager
        .loyalty_member_card(customer_id)
        .expect("member card")
        .customer
        .balance
}

fn emit(value: Value) {
    println!("E2E_JSON:{}", value);
}

#[test]
#[ignore = "driven by apps/cloud-api/test/e2e/posZeroTotal.e2e.mjs"]
fn pos_zero_total_worker_e2e() {
    let phase = env("BREWPOS_E2E_PHASE");
    let dir = PathBuf::from(env("BREWPOS_E2E_DIR"));
    let state_path = dir.join("state.json");
    match phase.as_str() {
        "setup" | "combo_setup" => {
            std::fs::create_dir_all(&dir).expect("dir");
            let manager = open(&dir);
            manager
                .bootstrap_admin(BootstrapAdminInput {
                    staff_id: None,
                    display_name: "Quản lý E2E".into(),
                    pin: PIN.into(),
                })
                .expect("bootstrap admin");
            let admin = login(&manager);
            manager
                .configure_cloud_sync(
                    &admin,
                    ConfigureCloudSyncInput {
                        base_url: env("BREWPOS_E2E_URL"),
                        bearer_token: Some(env("BREWPOS_E2E_DEVICE_TOKEN")),
                        clear_token: false,
                        auto_sync_enabled: Some(false),
                    },
                )
                .expect("configure local Worker");
            let rule = tauri::async_runtime::block_on(manager.loyalty_refresh_rules())
                .expect("refresh rules")
                .expect("Cloud rule must be cached");
            let combo = phase == "combo_setup";
            // Earning shift, then a clean shift with a 100.000 ₫ float for the 0 ₫ order.
            manager
                .open_cash_shift(0, &format!("{phase}-earn-shift"))
                .expect("earn shift");
            let points = if combo { 40 } else { 80 };
            let phone = if combo { "0912000789" } else { "0912000456" };
            let (customer_id, earn) =
                earn_points(&manager, phone, points, &format!("{phase}-earn"));
            let earn_shift = manager
                .get_open_cash_shift()
                .expect("read shift")
                .expect("open shift");
            manager
                .close_cash_shift(CloseCashShiftInput {
                    reviewed_expected_vnd: None,
                    shift_id: earn_shift.shift.shift_id.clone(),
                    counted_cash_vnd: earn_shift.expected_cash_vnd,
                    note: "Ca tích điểm thử".into(),
                    idempotency_key: format!("{phase}-close-earn"),
                })
                .expect("close earning shift");
            let shift = manager
                .open_cash_shift(100000, &format!("{phase}-zero-shift"))
                .expect("zero shift");
            // Main case: one 30.000 ₫ cup, redeem 60 points. Combo case: 10.000 ₫ promotion + 40 points.
            let order = new_order(
                &manager,
                &format!("{phase}-zero"),
                1,
                if combo { 10000 } else { 0 },
            );
            manager
                .loyalty_attach_customer(&order.order_id, Some(&customer_id))
                .expect("attach");
            let redeem = if combo { 40 } else { 60 };
            let selection = manager.loyalty_set_redeem(&order.order_id, redeem);
            let selection_json = match &selection {
                Ok(s) => {
                    json!({ "ok": true, "redeem_value_vnd": s.redeem_value_vnd, "total_vnd": s.total_vnd, "revision": s.order_revision })
                }
                Err(e) => json!({ "ok": false, "error": e.to_string() }),
            };
            let state = json!({
                "customer_id": customer_id, "order_id": order.order_id, "shift_id": shift.shift_id,
                "revision": manager.get_order_detail(&order.order_id).expect("read revision").expect("order").revision,
            });
            std::fs::write(&state_path, state.to_string()).expect("state");
            emit(json!({
                "phase": phase, "rule": { "version": rule.rule_version, "point_value_vnd": rule.point_value_vnd,
                    "min_redeem_points": rule.min_redeem_points, "max_redeem_percent": rule.max_redeem_percent },
                "earn": earn, "balance_before": balance(&manager, &customer_id),
                "redeem_selection": selection_json, "state": state,
                "shift_expected_cash_vnd": manager.get_cash_shift_summary(&shift.shift_id).expect("summary").expected_cash_vnd,
                "sales": serde_json::to_value(manager.get_sales_history_summary().expect("sales")).map(|v| json!({
                    "today_gross_sales_vnd": v["today_gross_sales_vnd"], "today_order_count": v["today_order_count"]})).unwrap(),
            }));
        }
        "offline_pay" | "combo_pay" => {
            let state: Value =
                serde_json::from_str(&std::fs::read_to_string(&state_path).expect("state"))
                    .expect("state json");
            let manager = open(&dir);
            let order_id = state["order_id"].as_str().unwrap();
            let pay = manager.confirm_cash_payment(ConfirmCashPaymentInput {
                order_id: order_id.into(),
                expected_revision: state["revision"].as_i64().unwrap(),
                tendered_vnd: 0,
                idempotency_key: format!("{phase}-zero-pay"),
            });
            let pay_json = match &pay {
                Ok(p) => {
                    json!({ "ok": true, "amount_vnd": p.amount_vnd, "change_vnd": p.change_vnd, "event_id": p.ledger_event_id, "outbox_status": p.outbox_status })
                }
                Err(e) => json!({ "ok": false, "error": e.to_string() }),
            };
            // The Worker is stopped during offline_pay: this cycle must keep everything queued.
            let sync_result = sync(&manager);
            let conn = read_only(&dir);
            emit(json!({
                "phase": phase, "pay": pay_json, "sync": sync_result,
                "balance": balance(&manager, state["customer_id"].as_str().unwrap()),
                "loyalty_rows": rows(&conn, "SELECT kind,points FROM loyalty_ledger WHERE order_id=?1", order_id),
                "zero_total_sales": rows(&conn, "SELECT event_id,idempotency_key,status,attempt_count,next_retry_at_ms,last_error FROM zero_total_sales WHERE order_id=?1", order_id),
                "order": rows(&conn, "SELECT status,subtotal_vnd,discount_vnd,total_vnd FROM orders WHERE order_id=?1", order_id),
            }));
        }
        "reconnect" => {
            let state: Value =
                serde_json::from_str(&std::fs::read_to_string(&state_path).expect("state"))
                    .expect("state json");
            let order_id = state["order_id"].as_str().unwrap().to_string();
            let customer_id = state["customer_id"].as_str().unwrap().to_string();
            // Wait out the retry back-off that the offline attempt scheduled.
            let next_retry: i64 = read_only(&dir)
                .query_row(
                    "SELECT MAX(next_retry_at_ms) FROM zero_total_sales",
                    [],
                    |r| r.get(0),
                )
                .expect("retry time");
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis() as i64;
            if next_retry > now {
                std::thread::sleep(std::time::Duration::from_millis(
                    (next_retry - now + 500) as u64,
                ));
            }
            let manager = open(&dir);
            let first = sync(&manager);
            let second = sync(&manager);
            let admin = login(&manager);
            let refund = manager.refund_payment(
                &admin,
                RefundPaymentInput {
                    order_id: order_id.clone(),
                    amount_vnd: 1000,
                    reason: "Thử hoàn tiền đơn 0 ₫".into(),
                    idempotency_key: "e2e-zero-refund".into(),
                },
            );
            let conn = read_only(&dir);
            emit(json!({
                "phase": phase, "sync_first": first, "sync_second": second,
                "refund_attempt": match refund { Ok(_) => json!({ "ok": true }), Err(e) => json!({ "ok": false, "error": e.to_string() }) },
                "zero_total_sales": rows(&conn, "SELECT event_id,idempotency_key,status,payload_hash,payload_json,ack_payload_hash,attempt_count,date(created_at,'+7 hours') AS business_date FROM zero_total_sales WHERE order_id=?1", &order_id),
                "order": rows(&conn, "SELECT order_code,status,subtotal_vnd,discount_vnd,total_vnd FROM orders WHERE order_id=?1", &order_id),
                "order_loyalty": rows(&conn, "SELECT customer_id,redeem_points,redeem_value_vnd,base_discount_vnd FROM order_loyalty WHERE order_id=?1", &order_id),
                "loyalty_ledger": rows(&conn, "SELECT l.entry_id,l.kind,l.points,l.idempotency_key,o.status AS outbox_status,o.last_code,o.payload_json FROM loyalty_ledger l LEFT JOIN loyalty_outbox o ON o.item_id=l.entry_id WHERE l.order_id=?1 ORDER BY l.rowid", &order_id),
                "confirmed_payments": rows(&conn, "SELECT payment_id,amount_vnd,status FROM confirmed_payments WHERE order_id=?1", &order_id),
                "financial_ledger_entries": rows(&conn, "SELECT event_id,event_type,amount_vnd FROM financial_ledger_entries WHERE order_id=?1", &order_id),
                "sync_outbox_for_order": rows(&conn, "SELECT s.event_id,s.status FROM sync_outbox s JOIN financial_ledger_entries f ON f.event_id=s.event_id WHERE f.order_id=?1", &order_id),
                "refund_actions": rows(&conn, "SELECT COUNT(*) AS n FROM refund_actions WHERE order_id=?1", &order_id),
                "balance_after": balance(&manager, &customer_id),
                "shift_expected_cash_vnd": manager.get_cash_shift_summary(state["shift_id"].as_str().unwrap()).expect("summary").expected_cash_vnd,
                "sales": serde_json::to_value(manager.get_sales_history_summary().expect("sales")).map(|v| json!({
                    "today_gross_sales_vnd": v["today_gross_sales_vnd"], "today_order_count": v["today_order_count"]})).unwrap(),
            }));
        }
        "cancel" => {
            let state: Value =
                serde_json::from_str(&std::fs::read_to_string(&state_path).expect("state"))
                    .expect("state json");
            let order_id = state["order_id"].as_str().unwrap().to_string();
            let customer_id = state["customer_id"].as_str().unwrap().to_string();
            let manager = open(&dir);
            let admin = login(&manager);
            let first = manager.loyalty_cancel_zero_total_order(
                &admin,
                &order_id,
                "Khách đổi ý, hủy đơn thử",
            );
            let second = manager.loyalty_cancel_zero_total_order(
                &admin,
                &order_id,
                "Khách đổi ý, hủy đơn thử",
            );
            let sync_first = sync(&manager);
            let sync_second = sync(&manager);
            let conn = read_only(&dir);
            emit(json!({
                "phase": phase,
                "cancel_first": first.as_ref().map(|s| json!(s)).unwrap_or_else(|e| json!({ "error": e.to_string() })),
                "cancel_second": second.as_ref().map(|s| json!(s)).unwrap_or_else(|e| json!({ "error": e.to_string() })),
                "sync_first": sync_first, "sync_second": sync_second,
                "loyalty_ledger": rows(&conn, "SELECT l.entry_id,l.kind,l.points,l.idempotency_key,o.status AS outbox_status,o.last_code FROM loyalty_ledger l LEFT JOIN loyalty_outbox o ON o.item_id=l.entry_id WHERE l.order_id=?1 ORDER BY l.rowid", &order_id),
                "refund_actions": rows(&conn, "SELECT COUNT(*) AS n FROM refund_actions WHERE order_id=?1", &order_id),
                "confirmed_payments": rows(&conn, "SELECT COUNT(*) AS n FROM confirmed_payments WHERE order_id=?1", &order_id),
                "order": rows(&conn, "SELECT status,total_vnd FROM orders WHERE order_id=?1", &order_id),
                "balance_after_cancel": balance(&manager, &customer_id),
                "shift_expected_cash_vnd": manager.get_cash_shift_summary(state["shift_id"].as_str().unwrap()).expect("summary").expected_cash_vnd,
            }));
        }
        "combo_sync" => {
            let state: Value =
                serde_json::from_str(&std::fs::read_to_string(&state_path).expect("state"))
                    .expect("state json");
            let order_id = state["order_id"].as_str().unwrap().to_string();
            let manager = open(&dir);
            let first = sync(&manager);
            let second = sync(&manager);
            let conn = read_only(&dir);
            emit(json!({
                "phase": phase, "sync_first": first, "sync_second": second,
                "zero_total_sales": rows(&conn, "SELECT status,payload_json FROM zero_total_sales WHERE order_id=?1", &order_id),
                "order_loyalty": rows(&conn, "SELECT redeem_points,redeem_value_vnd,base_discount_vnd FROM order_loyalty WHERE order_id=?1", &order_id),
                "loyalty_ledger": rows(&conn, "SELECT l.kind,l.points,o.status AS outbox_status,o.last_code FROM loyalty_ledger l LEFT JOIN loyalty_outbox o ON o.item_id=l.entry_id WHERE l.order_id=?1", &order_id),
            }));
        }
        other => panic!("unknown phase {other}"),
    }
}
