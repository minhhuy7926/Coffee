//! POS "Quản trị → Quản lý bàn" → Worker → D1 end-to-end check (Claude, 2026-12-16).
//!
//! Drives the real `cloud_admin_tables` layer (the same code the Tauri commands call) against a local
//! `wrangler dev` Worker, then checks the counter screen sees the tables through the normal table pull.
//! `#[ignore]`: run only by `apps/cloud-api/test/e2e/posTablesAdmin.e2e.mjs`. All accounts are generated test data.

use brewpos_terminal_lib::cloud_admin_tables::{
    CloudAdminSessions, CloudLoyaltyRuleInput, CloudTableInput,
};
use brewpos_terminal_lib::storage::cloud_sync_config::ConfigureCloudSyncInput;
use brewpos_terminal_lib::storage::{
    BootstrapAdminInput, ConfirmCashPaymentInput, LoginInput, SaveOrderInput, SaveOrderLineInput,
    StorageConfig, StorageManager,
};
use serde_json::{json, Value};
use std::path::PathBuf;

const PIN: &str = "E2e@Test1234";

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("missing {name}"))
}

fn outcome<T: serde::Serialize, E: serde::Serialize>(result: Result<T, E>) -> Value {
    match result {
        Ok(v) => json!({ "ok": true, "value": v }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

fn rt<F: std::future::Future>(f: F) -> F::Output {
    tauri::async_runtime::block_on(f)
}

fn table(code: &str, name: &str, order: i64, active: bool) -> CloudTableInput {
    serde_json::from_value(
        json!({ "table_code": code, "name": name, "sort_order": order, "is_active": active }),
    )
    .expect("table input")
}

#[test]
#[ignore = "driven by apps/cloud-api/test/e2e/posTablesAdmin.e2e.mjs"]
fn pos_tables_admin_worker_e2e() {
    let dir = PathBuf::from(env("BREWPOS_E2E_DIR"));
    std::fs::create_dir_all(&dir).expect("dir");
    let manager =
        StorageManager::open(StorageConfig::new(dir.join("pos.sqlite"))).expect("open POS SQLite");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý E2E".into(),
            pin: PIN.into(),
        })
        .expect("bootstrap admin");
    let local = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: PIN.into(),
        })
        .expect("admin login")
        .session_token;
    let sessions = CloudAdminSessions::default();
    let user = env("BREWPOS_E2E_ADMIN_USER");
    let pass = env("BREWPOS_E2E_ADMIN_PASS");

    // Before the POS is linked to the Cloud.
    let not_configured = outcome(rt(sessions.login(&manager, &local, &user, &pass)));
    manager
        .configure_cloud_sync(
            &local,
            ConfigureCloudSyncInput {
                base_url: env("BREWPOS_E2E_URL"),
                bearer_token: Some(env("BREWPOS_E2E_DEVICE_TOKEN")),
                clear_token: false,
                auto_sync_enabled: Some(false),
            },
        )
        .expect("configure local Worker");

    let not_local_admin = outcome(rt(sessions.login(
        &manager,
        "not-a-pos-session",
        &user,
        &pass,
    )));
    let list_before_login = outcome(rt(sessions.list_tables(&manager, &local)));
    let wrong_password = outcome(rt(sessions.login(&manager, &local, &user, "Sai@Mat9khau")));
    let login = outcome(rt(sessions.login(&manager, &local, &user, &pass)));
    let empty_list = outcome(rt(sessions.list_tables(&manager, &local)));
    let b01 = outcome(rt(sessions.save_table(
        &manager,
        &local,
        None,
        &table(" b01 ", "Bàn 01", 1, true),
    )));
    let b02 = outcome(rt(sessions.save_table(
        &manager,
        &local,
        None,
        &table("B02", "Bàn 02", 2, true),
    )));
    let duplicate = outcome(rt(sessions.save_table(
        &manager,
        &local,
        None,
        &table("B01", "Bàn trùng", 3, true),
    )));
    let invalid = outcome(rt(sessions.save_table(
        &manager,
        &local,
        None,
        &table("Bàn 3", "Bàn 3", 3, true),
    )));
    let b02_id = b02["value"]["table_id"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    let renamed = outcome(rt(sessions.save_table(
        &manager,
        &local,
        Some(&b02_id),
        &table("B02", "Bàn sân thượng", 2, false),
    )));
    let list_after = outcome(rt(sessions.list_tables(&manager, &local)));

    // The counter screen gets the tables through the normal device pull.
    let pulled = rt(manager.run_table_pull_cycle())
        .map(|o| o.is_some())
        .unwrap_or(false);
    let cache =
        serde_json::to_value(manager.table_cache_status().expect("cache")).expect("cache json");
    let b01_id = b01["value"]["table_id"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    let line = SaveOrderLineInput {
        product_id: "coffee_01".into(),
        product_name_snapshot: "Cà phê đen".into(),
        image_src_snapshot: String::new(),
        base_price_snapshot_vnd: 30000,
        size_id_snapshot: None,
        size_label_snapshot: None,
        size_adjustment_snapshot_vnd: 0,
        quantity: 1,
        note: String::new(),
        configuration_key: "k".into(),
        modifiers: vec![],
    };
    let order = |key: &str, table_id: &str| {
        outcome(manager.save_draft_or_open_order(SaveOrderInput {
        order_id: None, expected_revision: None, client_save_key: Some(key.into()), target_status: "OPEN".into(),
        note: String::new(), discount_vnd: 0, service_mode: Some("DINE_IN".into()), table_id: Some(table_id.into()),
        lines: vec![line.clone()],
    }).map(|o| json!({ "order_id": o.order_id, "table_name_snapshot": o.table_name_snapshot })))
    };
    let order_b01 = order("e2e-b01", &b01_id);
    let order_b02_off = order("e2e-b02", &b02_id);

    // Loyalty rule set from the POS admin screen, then picked up by the counter's rule refresh.
    let rule_before = outcome(rt(sessions.get_loyalty_rule(&manager, &local)));
    let rule_bad = outcome(rt(sessions.save_loyalty_rule(
        &manager,
        &local,
        &CloudLoyaltyRuleInput {
            earn_unit_vnd: 10_000,
            point_value_vnd: 500,
            min_redeem_points: 20,
            max_redeem_percent: 150,
            expiry_months: 12,
        },
    )));
    let rule_saved = outcome(rt(sessions.save_loyalty_rule(
        &manager,
        &local,
        &CloudLoyaltyRuleInput {
            earn_unit_vnd: 10_000,
            point_value_vnd: 500,
            min_redeem_points: 20,
            max_redeem_percent: 100,
            expiry_months: 12,
        },
    )));
    let rule_after = outcome(rt(sessions.get_loyalty_rule(&manager, &local)));
    let counter_rule = outcome(rt(manager.loyalty_refresh_rules_status()));

    // A customer created at the counter is synced first. Admin adds points in Cloud, then the
    // counter refreshes the authoritative balance and spends those very points on a 0 ₫ order.
    let points_customer = manager
        .loyalty_create_customer(&env("BREWPOS_E2E_POINTS_PHONE"), Some("Khách điểm thử"))
        .expect("create counter customer");
    let worker_url = env("BREWPOS_E2E_URL");
    let device_token = env("BREWPOS_E2E_DEVICE_TOKEN");
    rt(manager.sync_loyalty_after_finance(&worker_url, &device_token))
        .expect("sync customer to Cloud");
    let adjustment = outcome(rt(sessions.adjust_loyalty_points(
        &manager,
        &local,
        &brewpos_terminal_lib::cloud_admin_tables::PointAdjustment {
            customer_id: points_customer.customer_id.clone(),
            points: 80,
            reason: "Điểm thử từ quản trị".into(),
            idempotency_key: "admin-to-counter-80".into(),
        },
    )));
    let balance_before_pull = manager
        .loyalty_member_card(&points_customer.customer_id)
        .expect("member before pull")
        .customer
        .balance;
    rt(manager.sync_loyalty_after_finance(&worker_url, &device_token))
        .expect("pull admin adjustment");
    let updated_member = manager
        .loyalty_member_card(&points_customer.customer_id)
        .expect("member after pull");
    manager
        .open_cash_shift(100_000, "admin-points-shift")
        .expect("open points shift");
    let points_order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("admin-points-order".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: Some("TAKEAWAY".into()),
            table_id: None,
            lines: vec![line.clone()],
        })
        .expect("save points order");
    manager
        .loyalty_attach_customer(&points_order.order_id, Some(&points_customer.customer_id))
        .expect("attach points customer");
    let selected = manager
        .loyalty_set_redeem(&points_order.order_id, 60)
        .expect("redeem points added in Cloud Admin");
    let paid_points = manager
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: points_order.order_id.clone(),
            expected_revision: selected.order_revision,
            tendered_vnd: 0,
            idempotency_key: "admin-points-payment".into(),
        })
        .expect("close 0 VND points order");
    let finance_sync = outcome(rt(manager.run_cloud_sync_cycle(false)));
    rt(manager.sync_loyalty_after_finance(&worker_url, &device_token))
        .expect("sync point redemption");
    let balance_after_spend = manager
        .loyalty_member_card(&points_customer.customer_id)
        .expect("member after spend")
        .customer
        .balance;
    let admin_points = json!({
        "customer_id": points_customer.customer_id,
        "order_id": points_order.order_id,
        "adjustment": adjustment,
        "balance_before_pull": balance_before_pull,
        "balance_after_pull": updated_member.customer.balance,
        "cloud_confirmed": updated_member.customer.cloud_confirmed,
        "redeem_points": selected.redeem_points,
        "order_total_vnd": selected.total_vnd,
        "payment_vnd": paid_points.amount_vnd,
        "finance_sync": finance_sync,
        "balance_after_spend": balance_after_spend,
    });

    // Keep phone values inside the test process. Only booleans and counts reach stdout.
    let id = "member-e2e";
    let phone = env("BREWPOS_FIXTURE_PHONE");
    let search = |q: &str| {
        rt(sessions.list_loyalty_customers(&manager, &local, q)).is_ok_and(|rows| {
            rows.len() == 1
                && rows[0].customer.customer_id == id
                && rows[0].customer.phone_masked.contains('•')
                && rows[0].balance == 0
        })
    };
    let by_phone = search(&phone);
    let by_name = search("Mẫu & A");
    let reveal = rt(sessions.reveal_loyalty_phone(&manager, &local, id)).is_ok_and(|v| v == phone);
    let adjust = |points: i64, reason: &str, key: &str| {
        outcome(rt(sessions.adjust_loyalty_points(
            &manager,
            &local,
            &brewpos_terminal_lib::cloud_admin_tables::PointAdjustment {
                customer_id: id.into(),
                points,
                reason: reason.into(),
                idempotency_key: key.into(),
            },
        )))
    };
    let plus = adjust(30, "Cộng thử", "test-plus");
    let retry = adjust(30, "Cộng thử", "test-plus");
    let missing_reason = adjust(7, "  ", "no-reason");
    let minus = adjust(-10, "Trừ thử", "test-minus");
    let overdraw = adjust(-21, "Vượt số dư", "overdraw");
    let history = rt(sessions.get_loyalty_customer(&manager, &local, id)).is_ok_and(|v| {
        v.balance == 20
            && v.ledger.len() == 2
            && v.ledger.iter().all(|e| e.kind == "ADJUST")
            && v.ledger
                .iter()
                .any(|e| e.points == -10 && e.reason.as_deref() == Some("Trừ thử"))
            && v.ledger
                .iter()
                .any(|e| e.points == 30 && e.reason.as_deref() == Some("Cộng thử"))
    });
    let refused = matches!(rt(sessions.get_loyalty_customer(&manager, "invalid", id)),
        Err(e) if e.kind == "LOCAL_ADMIN_REQUIRED");
    let members = json!({
        "phone": by_phone, "name": by_name, "reveal": reveal, "plus": plus, "retry": retry,
        "missing": missing_reason, "minus": minus, "overdraw": overdraw, "history": history,
        "refused": refused,
    });

    let status_in = outcome(sessions.status(&manager, &local));
    let logout = outcome(rt(sessions.logout(&manager, &local)));
    let list_after_logout = outcome(rt(sessions.list_tables(&manager, &local)));

    let member_logout = matches!(rt(sessions.list_loyalty_customers(&manager, &local, "")),
        Err(e) if e.kind == "LOGIN_REQUIRED");

    println!(
        "E2E_JSON:{}",
        json!({
            "members": members, "member_logout": member_logout,
            "admin_points": admin_points,
            "not_configured": not_configured, "not_local_admin": not_local_admin, "list_before_login": list_before_login,
            "wrong_password": wrong_password, "login": login, "empty_list": empty_list, "b01": b01, "b02": b02,
            "duplicate": duplicate, "invalid": invalid, "renamed": renamed, "list_after": list_after,
            "pulled": pulled, "cache_tables": cache["tables"], "order_b01": order_b01, "order_b02_off": order_b02_off,
            "rule_before": rule_before, "rule_bad": rule_bad, "rule_saved": rule_saved, "rule_after": rule_after,
            "counter_rule": counter_rule, "status_in": status_in, "logout": logout, "list_after_logout": list_after_logout,
        })
    );
}
