use brewpos_terminal_lib::storage::{
    ConfirmCashPaymentInput, SaveOrderInput, SaveOrderLineInput, StorageConfig, StorageManager,
};
use rusqlite::Connection;
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        return Err(
            "usage: bp19_menu_probe seed|pull|offline_sale|status db [endpoint token]".into(),
        );
    }
    let path = PathBuf::from(&args[2]);
    let manager = StorageManager::open(StorageConfig::new(path.clone()))?;
    match args[1].as_str() {
        "seed" => {
            manager.open_cash_shift(0, "bp19-shift")?;
            let order = manager.save_authorized_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some("bp19-old-order".into()),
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
                    configuration_key: "bp19-line".into(),
                    modifiers: vec![],
                }],
            })?;
            println!("BP19_SEEDED old_order_vnd={}", order.total_vnd);
        }
        "pull" | "offline_sale" => {
            if args.len() != 5 {
                return Err("pull/offline_sale need endpoint and token".into());
            }
            let status =
                tauri::async_runtime::block_on(manager.pull_menu_revisions(&args[3], &args[4]))?;
            println!("BP19_PULL {}", serde_json::to_string(&status)?);
            if args[1] == "offline_sale" {
                let old = manager
                    .get_order_detail_by_client_save_key("bp19-old-order")?
                    .ok_or("old order missing")?;
                let payment = manager.confirm_cash_payment(ConfirmCashPaymentInput {
                    order_id: old.order_id,
                    expected_revision: 1,
                    tendered_vnd: 50000,
                    idempotency_key: "bp19-offline-payment".into(),
                })?;
                println!("BP19_OFFLINE_SALE amount_vnd={}", payment.amount_vnd);
            }
        }
        "status" => {
            let status = manager.menu_cache_status()?;
            let catalog_price = manager
                .get_product_by_id("coffee_01")?
                .ok_or("product missing")?
                .base_price_vnd;
            let old_order = manager
                .get_order_detail_by_client_save_key("bp19-old-order")?
                .ok_or("old order missing")?;
            let raw = Connection::open(path)?;
            let ledger_count: i64 =
                raw.query_row("SELECT COUNT(*) FROM financial_ledger_entries", [], |row| {
                    row.get(0)
                })?;
            println!(
                "BP19_STATUS {}",
                serde_json::json!({
                    "revision": status.applied_revision, "stale": status.stale,
                    "catalog_price_vnd": catalog_price, "old_order_vnd": old_order.total_vnd,
                    "ledger_count": ledger_count,
                })
            );
        }
        _ => return Err("unknown action".into()),
    }
    Ok(())
}
