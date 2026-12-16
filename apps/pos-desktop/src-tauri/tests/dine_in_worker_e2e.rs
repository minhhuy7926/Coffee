//! POS → Worker end-to-end check for dine-in orders with tables managed in Admin Web (Claude, 2026-12-16).
//!
//! Every step calls the real POS storage API (table pull from the Cloud, order save, cash payment, sync).
//! The test is `#[ignore]` and only runs when driven by `apps/cloud-api/test/e2e/posDineIn.e2e.mjs`, which
//! creates the tables through the Admin API between phases. Each phase is a separate process, so re-opening
//! the same SQLite file is a real POS restart. All data (PIN, tokens) is generated test data.

use brewpos_terminal_lib::storage::cloud_sync_config::ConfigureCloudSyncInput;
use brewpos_terminal_lib::storage::{
    BootstrapAdminInput, ConfirmCashPaymentInput, LoginInput, SaveOrderInput, SaveOrderLineInput,
    StorageConfig, StorageManager,
};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const PIN: &str = "E2e@Test1234";

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("missing {name}"))
}

fn open(dir: &Path) -> StorageManager {
    StorageManager::open(StorageConfig::new(dir.join("pos.sqlite"))).expect("open POS SQLite")
}

fn line(key: &str) -> SaveOrderLineInput {
    SaveOrderLineInput {
        product_id: "coffee_01".into(),
        product_name_snapshot: "Cà phê đen".into(),
        image_src_snapshot: String::new(),
        base_price_snapshot_vnd: 30000,
        size_id_snapshot: None,
        size_label_snapshot: None,
        size_adjustment_snapshot_vnd: 0,
        quantity: 1,
        note: String::new(),
        configuration_key: key.into(),
        modifiers: vec![],
    }
}

fn save(manager: &StorageManager, key: &str, mode: &str, table_id: Option<&str>) -> Value {
    match manager.save_draft_or_open_order(SaveOrderInput {
        order_id: None,
        expected_revision: None,
        client_save_key: Some(key.into()),
        target_status: "OPEN".into(),
        note: String::new(),
        discount_vnd: 0,
        service_mode: Some(mode.into()),
        table_id: table_id.map(ToString::to_string),
        lines: vec![line(&format!("{key}-line"))],
    }) {
        Ok(o) => json!({ "ok": true, "order_id": o.order_id, "revision": o.revision }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

fn pull_tables(manager: &StorageManager) -> Value {
    let pulled = match tauri::async_runtime::block_on(manager.run_table_pull_cycle()) {
        Ok(Some(_)) => json!("pulled"),
        Ok(None) => json!("skipped"),
        Err(e) => json!({ "error": e.to_string() }),
    };
    let status = manager.table_cache_status().expect("table cache status");
    json!({ "pull": pulled, "status": serde_json::to_value(&status).expect("status json") })
}

fn sync(manager: &StorageManager) -> Value {
    match tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(false)) {
        Ok(Some(outcome)) => json!({
            "attempted": outcome.run.attempted, "acknowledged": outcome.run.acknowledged,
            "conflicts": outcome.run.conflicts, "http_status": outcome.run.http_status,
            "last_error": outcome.status.last_error,
        }),
        Ok(None) => json!({ "skipped": true }),
        Err(e) => json!({ "error": e.to_string() }),
    }
}

fn table_id_by_code(status: &Value, code: &str) -> Option<String> {
    status["status"]["tables"]
        .as_array()?
        .iter()
        .find(|t| t["table_code"] == code)
        .and_then(|t| t["table_id"].as_str().map(ToString::to_string))
}

#[test]
#[ignore = "driven by apps/cloud-api/test/e2e/posDineIn.e2e.mjs"]
fn pos_dine_in_worker_e2e() {
    let phase = env("BREWPOS_E2E_PHASE");
    let dir = PathBuf::from(env("BREWPOS_E2E_DIR"));
    let state_path = dir.join("state.json");
    match phase.as_str() {
        // The shop has not created any table in Admin Web yet: this is what the installed POS sees today.
        "empty" => {
            std::fs::create_dir_all(&dir).expect("dir");
            let manager = open(&dir);
            manager
                .bootstrap_admin(BootstrapAdminInput {
                    staff_id: None,
                    display_name: "Quản lý E2E".into(),
                    pin: PIN.into(),
                })
                .expect("bootstrap admin");
            let admin = manager
                .login_staff(LoginInput {
                    staff_id: "admin".into(),
                    pin: PIN.into(),
                })
                .expect("admin login")
                .session_token;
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
            manager
                .open_cash_shift(100000, "dine-shift")
                .expect("open shift");
            let tables = pull_tables(&manager);
            let without_table = save(&manager, "dine-empty", "DINE_IN", None);
            emit(
                json!({ "phase": phase, "tables": tables, "dine_in_without_table": without_table }),
            );
        }
        // The owner created tables in Admin Web: the POS pulls them and opens a dine-in order on one.
        "open" => {
            let manager = open(&dir);
            let tables = pull_tables(&manager);
            let t1 = table_id_by_code(&tables, "B01").expect("B01 pulled from the Cloud");
            let t3 = table_id_by_code(&tables, "B03");
            let opened = save(&manager, "dine-b01", "DINE_IN", Some(&t1));
            let disabled = t3
                .as_deref()
                .map(|id| save(&manager, "dine-b03", "DINE_IN", Some(id)));
            let unknown = save(
                &manager,
                "dine-unknown",
                "DINE_IN",
                Some("table-not-in-cache"),
            );
            let takeaway_with_table = save(&manager, "takeaway-b01", "TAKEAWAY", Some(&t1));
            let state = json!({ "order_id": opened["order_id"], "table_id": t1 });
            std::fs::write(&state_path, state.to_string()).expect("state");
            emit(
                json!({ "phase": phase, "tables": tables, "opened": opened, "disabled_table": disabled,
                "unknown_table": unknown, "takeaway_with_table": takeaway_with_table }),
            );
        }
        // POS restart: the held table order is still there, then the guest pays cash and the POS syncs.
        "pay" => {
            let state: Value =
                serde_json::from_str(&std::fs::read_to_string(&state_path).expect("state"))
                    .expect("state json");
            let manager = open(&dir);
            let order_id = state["order_id"].as_str().unwrap().to_string();
            let held = manager
                .get_order_detail(&order_id)
                .expect("read order")
                .expect("held order");
            let pay = manager.confirm_cash_payment(ConfirmCashPaymentInput {
                order_id: order_id.clone(),
                expected_revision: held.revision,
                tendered_vnd: 50000,
                idempotency_key: "dine-b01-pay".into(),
            });
            let pay_json = match &pay {
                Ok(p) => {
                    json!({ "ok": true, "amount_vnd": p.amount_vnd, "change_vnd": p.change_vnd, "event_id": p.ledger_event_id })
                }
                Err(e) => json!({ "ok": false, "error": e.to_string() }),
            };
            let first = sync(&manager);
            let second = sync(&manager);
            let after = manager
                .get_order_detail(&order_id)
                .expect("read order")
                .expect("order");
            let held_json = serde_json::to_value(&held).expect("held json");
            let after_json = serde_json::to_value(&after).expect("after json");
            emit(json!({ "phase": phase,
                "held": { "status": held_json["status"], "service_mode": held_json["service_mode"],
                    "table_id": held_json["table_id"], "table_name_snapshot": held_json["table_name_snapshot"],
                    "total_vnd": held_json["total_vnd"] },
                "pay": pay_json, "sync_first": first, "sync_second": second,
                "after": { "status": after_json["status"], "service_mode": after_json["service_mode"],
                    "table_id": after_json["table_id"], "table_name_snapshot": after_json["table_name_snapshot"] } }));
        }
        other => panic!("unknown phase {other}"),
    }
}

fn emit(value: Value) {
    println!("E2E_JSON:{}", value);
}
