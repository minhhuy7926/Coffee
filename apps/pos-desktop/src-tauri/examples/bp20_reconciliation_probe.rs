use brewpos_terminal_lib::storage::{
    ConfirmCashPaymentInput, SaveOrderInput, SaveOrderLineInput, StorageConfig, StorageManager,
};
use rusqlite::Connection;
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        return Err(
            "usage: bp20_reconciliation_probe seed|sync|status db [endpoint token now_ms batches]"
                .into(),
        );
    }
    let path = PathBuf::from(&args[2]);
    let manager = StorageManager::open(StorageConfig::new(path.clone()))?;
    match args[1].as_str() {
        "seed" => {
            manager.open_cash_shift(0, "bp20-shift")?;
            for index in 0..1000 {
                let order = manager.save_draft_or_open_order(SaveOrderInput {
                    order_id: None,
                    expected_revision: None,
                    client_save_key: Some(format!("bp20-order-{index}")),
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
                        configuration_key: "bp20-line".into(),
                        modifiers: vec![],
                    }],
                })?;
                manager.confirm_cash_payment(ConfirmCashPaymentInput {
                    order_id: order.order_id,
                    expected_revision: 1,
                    tendered_vnd: 30000,
                    idempotency_key: format!("bp20-payment-{index}"),
                })?;
            }
            println!("BP20_SEEDED count=1000 expected_vnd=30000000");
        }
        "sync" => {
            if args.len() != 7 {
                return Err("sync needs endpoint token now_ms batches".into());
            }
            let now_ms = args[5].parse::<i64>()?;
            let batches = args[6].parse::<usize>()?;
            if !(1..=51).contains(&batches) {
                return Err("batches must be 1..51".into());
            }
            let mut attempted = 0;
            let mut acknowledged = 0;
            let mut retry = 0;
            let mut conflicts = 0;
            let mut last_status = None;
            for _ in 0..batches {
                let result =
                    tauri::async_runtime::block_on(manager.sync_once(&args[3], &args[4], now_ms))?;
                attempted += result.attempted;
                acknowledged += result.acknowledged;
                retry += result.retry_scheduled;
                conflicts += result.conflicts;
                last_status = result.http_status;
                if result.attempted == 0 || result.retry_scheduled > 0 || result.conflicts > 0 {
                    break;
                }
            }
            println!(
                "BP20_SYNC {}",
                serde_json::json!({
                    "attempted": attempted, "acknowledged": acknowledged,
                    "retry": retry, "conflicts": conflicts, "last_http_status": last_status,
                })
            );
        }
        "status" => {
            let raw = Connection::open(path)?;
            let counts: (i64, i64, i64, i64, i64, i64) = raw.query_row(
                "SELECT (SELECT COUNT(*) FROM financial_ledger_entries),
                    (SELECT COALESCE(SUM(amount_vnd),0) FROM financial_ledger_entries),
                    (SELECT COUNT(*) FROM sync_outbox),
                    (SELECT COUNT(*) FROM sync_outbox WHERE status='CLOUD_ACKNOWLEDGED'),
                    (SELECT COUNT(*) FROM sync_outbox WHERE status='FAILED_SYNC'),
                    (SELECT COUNT(*) FROM sync_outbox WHERE status='PENDING_SYNC')",
                [],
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
            )?;
            println!(
                "BP20_STATUS {}",
                serde_json::json!({
                    "ledger": counts.0, "total_vnd": counts.1, "outbox": counts.2,
                    "acknowledged": counts.3, "failed": counts.4, "pending": counts.5,
                })
            );
        }
        _ => return Err("unknown action".into()),
    }
    Ok(())
}
