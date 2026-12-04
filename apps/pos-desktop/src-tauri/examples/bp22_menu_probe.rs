use brewpos_terminal_lib::storage::{
    ConfirmCashPaymentInput, SaveOrderInput, SaveOrderLineInput, StorageConfig, StorageManager,
};
use rusqlite::Connection;
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        return Err("usage: bp22_menu_probe seed|pull|status db [endpoint token]".into());
    }
    let path = PathBuf::from(&args[2]);
    let manager = StorageManager::open(StorageConfig::new(path.clone()))?;
    match args[1].as_str() {
        "seed" => {
            manager.open_cash_shift(0, "bp22-shift")?;
            let order = manager.save_authorized_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some("bp22-old-order".into()),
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
                    configuration_key: "bp22-line".into(),
                    modifiers: vec![],
                }],
            })?;
            manager.confirm_cash_payment(ConfirmCashPaymentInput {
                order_id: order.order_id,
                expected_revision: 1,
                tendered_vnd: 30000,
                idempotency_key: "bp22-payment".into(),
            })?;
            println!("BP22_SEEDED old_paid_vnd=30000");
        }
        "pull" => {
            if args.len() != 5 {
                return Err("pull needs endpoint token".into());
            }
            let result =
                tauri::async_runtime::block_on(manager.pull_menu_revisions(&args[3], &args[4]))?;
            println!("BP22_PULL {}", serde_json::to_string(&result)?);
        }
        "status" => {
            let status = manager.menu_cache_status()?;
            let coffee = manager
                .get_product_by_id("coffee_01")?
                .ok_or("coffee missing")?;
            let special = manager.get_product_by_id("special_01")?;
            let visible_special = manager
                .list_products(false)?
                .iter()
                .any(|item| item.id == "special_01");
            let old = manager
                .get_order_detail_by_client_save_key("bp22-old-order")?
                .ok_or("old order missing")?;
            let raw = Connection::open(path)?;
            let (variants, ledger_count, ledger_vnd): (i64, i64, i64) = raw.query_row(
                "SELECT (SELECT COUNT(*) FROM product_variants WHERE variant_id='special_01_large'),
                    (SELECT COUNT(*) FROM financial_ledger_entries),
                    (SELECT COALESCE(SUM(amount_vnd),0) FROM financial_ledger_entries)", [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )?;
            println!(
                "BP22_STATUS {}",
                serde_json::json!({
                    "revision": status.applied_revision, "coffee_price_vnd": coffee.base_price_vnd,
                    "special_price_vnd": special.as_ref().map(|item| item.base_price_vnd),
                    "visible_special": visible_special, "variant_count": variants,
                    "old_order_vnd": old.total_vnd, "ledger_count": ledger_count, "ledger_vnd": ledger_vnd,
                })
            );
        }
        _ => return Err("unknown action".into()),
    }
    Ok(())
}
