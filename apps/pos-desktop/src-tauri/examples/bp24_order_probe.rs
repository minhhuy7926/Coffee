use brewpos_terminal_lib::storage::{
    BootstrapAdminInput, ConfirmCashPaymentInput, LoginInput, RefundPaymentInput, SaveOrderInput,
    SaveOrderLineInput, SaveOrderModifierInput, StorageConfig, StorageManager,
};
use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        return Err(
            "usage: bp24_order_probe seed|sync|status|refund db [endpoint token | amount key]"
                .into(),
        );
    }
    let manager = StorageManager::open(StorageConfig::new(PathBuf::from(&args[2])))?;
    match args[1].as_str() {
        "seed" => {
            manager.bootstrap_admin(BootstrapAdminInput {
                staff_id: None,
                display_name: "Test Admin".into(),
                pin: "Admin@123".into(),
            })?;
            manager.open_cash_shift(0, "bp24-shift")?;
            let order = manager.save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some("bp24-snapshot-order".into()),
                target_status: "OPEN".into(),
                note: "Bàn 03".into(),
                discount_vnd: 10000,
                service_mode: None,
                table_id: None,
                lines: vec![
                    SaveOrderLineInput {
                        product_id: "coffee_01".into(),
                        product_name_snapshot: "Đen đá".into(),
                        image_src_snapshot: "/photodata/images/coffee/den_da.jpg".into(),
                        base_price_snapshot_vnd: 30000,
                        size_id_snapshot: None,
                        size_label_snapshot: None,
                        size_adjustment_snapshot_vnd: 0,
                        quantity: 1,
                        note: "Ít ngọt".into(),
                        configuration_key: "coffee_01__no-size____Ít ngọt".into(),
                        modifiers: vec![],
                    },
                    SaveOrderLineInput {
                        product_id: "milk_tea_02".into(),
                        product_name_snapshot: "Trà sữa trân châu đường đen".into(),
                        image_src_snapshot:
                            "/photodata/images/milk_tea/tra_sua_tran_chau_duong_den.jpg".into(),
                        base_price_snapshot_vnd: 40000,
                        size_id_snapshot: Some("size_l".into()),
                        size_label_snapshot: Some("Lớn".into()),
                        size_adjustment_snapshot_vnd: 5000,
                        quantity: 1,
                        note: "Ít đá".into(),
                        configuration_key: "milk_tea_02__size_l__topping_01:1:5000__Ít đá".into(),
                        modifiers: vec![SaveOrderModifierInput {
                            modifier_id: "topping_01".into(),
                            group_id: "topping".into(),
                            name_snapshot: "Trân châu đen".into(),
                            price_snapshot_vnd: 5000,
                            quantity: 1,
                            origin: "SOURCE_DATA".into(),
                        }],
                    },
                ],
            })?;
            manager.confirm_cash_payment(ConfirmCashPaymentInput {
                order_id: order.order_id,
                expected_revision: 1,
                tendered_vnd: 70000,
                idempotency_key: "bp24-payment".into(),
            })?;
        }
        "sync" => {
            if args.len() != 5 {
                return Err("sync needs endpoint and token".into());
            }
            let result =
                tauri::async_runtime::block_on(manager.sync_once(&args[3], &args[4], i64::MAX))?;
            println!("{}", serde_json::to_string(&result)?);
        }
        "refund" => {
            if args.len() != 5 {
                return Err("refund needs amount and key".into());
            }
            let admin = manager.login_staff(LoginInput {
                staff_id: "admin".into(),
                pin: "Admin@123".into(),
            })?;
            let order = manager
                .get_order_detail_by_client_save_key("bp24-snapshot-order")?
                .ok_or("order missing")?;
            let refund = manager.refund_payment(
                &admin.session_token,
                RefundPaymentInput {
                    order_id: order.order_id,
                    amount_vnd: args[3].parse()?,
                    reason: "Kiểm thử hoàn tiền".into(),
                    idempotency_key: args[4].clone(),
                },
            )?;
            println!("{}", serde_json::to_string(&refund)?);
        }
        "status" => {
            let order = manager
                .get_order_detail_by_client_save_key("bp24-snapshot-order")?
                .ok_or("order missing")?;
            println!("{}", serde_json::to_string(&order)?);
        }
        _ => return Err("unknown action".into()),
    }
    Ok(())
}
