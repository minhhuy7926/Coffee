use brewpos_terminal_lib::storage::{
    ConfirmCashPaymentInput, SaveOrderInput, SaveOrderLineInput, StorageConfig, StorageManager,
};
use rusqlite::Connection;
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        return Err("usage: bp18_sync_probe seed|sync|status /absolute/test-db.sqlite [endpoint token now_ms]".into());
    }
    let path = PathBuf::from(&args[2]);
    let manager = StorageManager::open(StorageConfig::new(path.clone()))?;
    match args[1].as_str() {
        "seed" => {
            manager.open_cash_shift(0, "bp18-shift")?;
            let order = manager.save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some("bp18-order".into()),
                target_status: "OPEN".into(),
                note: String::new(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![SaveOrderLineInput {
                    product_id: "coffee_01".into(),
                    product_name_snapshot: "Đen đá".into(),
                    image_src_snapshot: String::new(),
                    base_price_snapshot_vnd: 30000,
                    size_id_snapshot: None,
                    size_label_snapshot: None,
                    size_adjustment_snapshot_vnd: 0,
                    quantity: 1,
                    note: String::new(),
                    configuration_key: "bp18-line".into(),
                    modifiers: vec![],
                }],
            })?;
            let payment = manager.confirm_cash_payment(ConfirmCashPaymentInput {
                order_id: order.order_id,
                expected_revision: 1,
                tendered_vnd: 50000,
                idempotency_key: "bp18-payment".into(),
            })?;
            println!("BP18_SEEDED event_id={}", payment.ledger_event_id);
        }
        "sync" => {
            if args.len() != 6 {
                return Err("sync needs endpoint token now_ms".into());
            }
            let now_ms = args[5].parse::<i64>()?;
            let outcome =
                tauri::async_runtime::block_on(manager.sync_once(&args[3], &args[4], now_ms))?;
            println!("BP18_SYNC {}", serde_json::to_string(&outcome)?);
        }
        "status" => {
            let raw = Connection::open(path)?;
            let counts: (i64, i64, i64, String, i64) = raw.query_row(
                "SELECT (SELECT COUNT(*) FROM confirmed_payments),
                        (SELECT COUNT(*) FROM financial_ledger_entries),
                        (SELECT COUNT(*) FROM sync_outbox),
                        (SELECT status FROM sync_outbox LIMIT 1),
                        (SELECT COUNT(*) FROM sync_reconciliation_alerts)",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )?;
            println!(
                "BP18_STATUS {}",
                serde_json::json!({
                    "payments": counts.0, "ledger": counts.1, "outbox": counts.2,
                "sync_status": counts.3, "conflict_alerts": counts.4,
                })
            );
        }
        _ => return Err("unknown action".into()),
    }
    Ok(())
}
