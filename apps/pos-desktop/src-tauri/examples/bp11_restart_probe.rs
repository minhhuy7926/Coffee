use brewpos_terminal_lib::storage::{
    ConfirmCashPaymentInput, SaveOrderInput, SaveOrderLineInput, StorageConfig, StorageManager,
};
use rusqlite::Connection;
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 3 {
        return Err("usage: bp11_restart_probe pay|pay_before_commit|verify|verify_rolled_back /absolute/test-db.sqlite".into());
    }
    let path = PathBuf::from(&args[2]);
    let manager = StorageManager::open(StorageConfig::new(path.clone()))?;
    let payment_input = |order_id: String| ConfirmCashPaymentInput {
        order_id,
        expected_revision: 1,
        tendered_vnd: 50000,
        idempotency_key: "bp11-process-restart-payment".to_string(),
    };
    match args[1].as_str() {
        "pay" | "pay_before_commit" => {
            manager.open_cash_shift(0, "bp11-process-restart-shift")?;
            let saved = manager.save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some("bp11-process-restart-order".to_string()),
                target_status: "OPEN".to_string(),
                note: "Process restart probe".to_string(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![SaveOrderLineInput {
                    product_id: "coffee_01".to_string(),
                    product_name_snapshot: "Đen đá".to_string(),
                    image_src_snapshot: String::new(),
                    base_price_snapshot_vnd: 30000,
                    size_id_snapshot: None,
                    size_label_snapshot: None,
                    size_adjustment_snapshot_vnd: 0,
                    quantity: 1,
                    note: String::new(),
                    configuration_key: "bp11-process-line".to_string(),
                    modifiers: vec![],
                }],
            })?;
            let payment = manager.confirm_cash_payment(payment_input(saved.order_id))?;
            println!("PAY_COMMITTED {}", serde_json::to_string(&payment)?);
            std::thread::sleep(std::time::Duration::from_secs(60));
        }
        "verify" => {
            let order = manager
                .get_order_detail_by_client_save_key("bp11-process-restart-order")?
                .ok_or("order missing after process restart")?;
            let replay = manager.confirm_cash_payment(payment_input(order.order_id.clone()))?;
            let raw = Connection::open(path)?;
            let payment_count: i64 =
                raw.query_row("SELECT COUNT(*) FROM confirmed_payments", [], |r| r.get(0))?;
            let ledger_count: i64 =
                raw.query_row("SELECT COUNT(*) FROM financial_ledger_entries", [], |r| {
                    r.get(0)
                })?;
            let outbox_count: i64 = raw.query_row(
                "SELECT COUNT(*) FROM sync_outbox WHERE status = 'PENDING_SYNC'",
                [],
                |r| r.get(0),
            )?;
            let print_count: i64 = raw.query_row(
                "SELECT COUNT(*) FROM print_jobs WHERE job_type = 'AUTO_RECEIPT' AND status = 'PRINT_PENDING'",
                [],
                |r| r.get(0),
            )?;
            println!(
                "RESTART_VERIFIED {}",
                serde_json::json!({
                    "order_status": order.status,
                    "order_revision": order.revision,
                    "payment_count": payment_count,
                    "ledger_count": ledger_count,
                    "pending_outbox_count": outbox_count,
                    "pending_auto_print_count": print_count,
                    "replay": replay,
                })
            );
            if payment_count != 1 || ledger_count != 1 || outbox_count != 1 || print_count != 1 {
                return Err("financial records did not survive restart exactly once".into());
            }
        }
        "verify_rolled_back" => {
            let order = manager
                .get_order_detail_by_client_save_key("bp11-process-restart-order")?
                .ok_or("order missing after interrupted payment")?;
            let raw = Connection::open(path)?;
            let counts: (i64, i64, i64, i64) = raw.query_row(
                "SELECT (SELECT COUNT(*) FROM confirmed_payments),
                        (SELECT COUNT(*) FROM financial_ledger_entries),
                        (SELECT COUNT(*) FROM sync_outbox),
                        (SELECT COUNT(*) FROM print_jobs)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )?;
            println!(
                "ROLLBACK_VERIFIED {}",
                serde_json::json!({
                    "order_status": order.status, "order_revision": order.revision,
                    "payments": counts.0, "ledger": counts.1, "outbox": counts.2, "print_jobs": counts.3,
                })
            );
            if order.status.as_str() != "OPEN" || order.revision != 1 || counts != (0, 0, 0, 0) {
                return Err("interrupted payment left partial financial records".into());
            }
        }
        _ => return Err("action must be pay or verify".into()),
    }
    Ok(())
}
