//! Tự trừ kho nguyên liệu theo công thức món sau khi đơn đã thanh toán.
//!
//! Ranh giới an toàn:
//! - KHÔNG đọc/ghi bảng tài chính, không đổi trạng thái đơn, không thêm migration.
//! - Chỉ ĐỌC `confirmed_payments` / `zero_total_sales` / `order_lines` / `order_line_modifiers`
//!   (đều bất biến sau khi thanh toán) và GHI các khóa JSON của kho trong `app_metadata`.
//! - Chống trừ trùng: mốc thời gian thanh toán (bất biến) + danh sách đơn đã trừ.
//!   Lần chạy đầu chỉ đặt mốc "bây giờ", không trừ ngược các đơn cũ.
//!
//! Phải khớp logic với `src/domain/inventory/recipes.ts`.

use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use crate::storage::workspace::{
    parse_optional_json, read_meta_text, serialize_checked_array, upsert_meta_text,
    WORKSPACE_INVENTORY_KEY, WORKSPACE_MOVEMENTS_KEY, WORKSPACE_RECIPES_KEY,
};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

pub(crate) const RECIPE_CONSUMPTION_STATE_KEY: &str = "workspace_recipe_consumption_json";
pub(crate) const TOPPING_MODIFIER_PREFIX: &str = "demo-topping-";
const MAX_MOVEMENTS: usize = 200;
const MAX_ORDERS_PER_RUN: i64 = 500;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConsumptionState {
    /// Chỉ xét đơn có thời điểm thanh toán >= mốc này (ISO-8601 UTC, cùng định dạng SQLite).
    pub watermark: String,
    /// order_id -> thời điểm thanh toán, các đơn đã trừ kho (chỉ giữ đơn >= mốc).
    pub processed: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LowStockAlert {
    pub id: String,
    pub name: String,
    pub unit: String,
    pub current_stock: f64,
    pub min_stock: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecipeConsumptionResult {
    pub recipes_configured: bool,
    pub processed_orders: u32,
    pub missing_recipe_products: Vec<String>,
    pub low_stock: Vec<LowStockAlert>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct SoldLine {
    pub product_id: String,
    pub quantity: f64,
    /// (modifier_id, số lượng modifier trên 1 phần)
    pub modifiers: Vec<(String, f64)>,
}

pub(crate) fn round_stock(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

/// Hệ số quy đổi định lượng công thức (g/ml/…) sang đơn vị kho.
pub(crate) fn recipe_to_stock_factor(stock_unit: &str) -> f64 {
    match stock_unit.trim().to_lowercase().as_str() {
        "kg" | "kí" | "ký" | "kilogram" => 0.001,
        "lít" | "lit" | "l" | "liter" | "litre" => 0.001,
        _ => 1.0,
    }
}

fn str_field<'a>(obj: &'a Value, key: &str) -> &'a str {
    obj.get(key).and_then(Value::as_str).unwrap_or("")
}

fn num_field(obj: &Value, key: &str) -> f64 {
    obj.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

/// Tính lượng dùng theo đơn vị kho, gom theo nguyên liệu. Trả thêm các món chưa có công thức.
pub(crate) fn compute_usage(
    sold: &[SoldLine],
    recipes: &Value,
    inventory: &Value,
) -> (BTreeMap<String, f64>, BTreeSet<String>) {
    let mut recipe_by_product: BTreeMap<&str, &Vec<Value>> = BTreeMap::new();
    for recipe in recipes.as_array().into_iter().flatten() {
        if let Some(lines) = recipe.get("lines").and_then(Value::as_array) {
            let pid = str_field(recipe, "productId");
            if !pid.is_empty() && !lines.is_empty() {
                recipe_by_product.insert(pid, lines);
            }
        }
    }
    let mut unit_by_item: BTreeMap<&str, &str> = BTreeMap::new();
    for item in inventory.as_array().into_iter().flatten() {
        let id = str_field(item, "id");
        if !id.is_empty() {
            unit_by_item.insert(id, str_field(item, "unit"));
        }
    }

    let mut usage: BTreeMap<String, f64> = BTreeMap::new();
    let mut missing: BTreeSet<String> = BTreeSet::new();
    let mut add_recipe = |product_id: &str, portions: f64| {
        let Some(lines) = recipe_by_product.get(product_id) else {
            missing.insert(product_id.to_string());
            return;
        };
        for line in lines.iter() {
            let item_id = str_field(line, "itemId");
            let qty = num_field(line, "quantity");
            let Some(unit) = unit_by_item.get(item_id) else {
                continue;
            };
            if qty.is_nan() || qty <= 0.0 || !qty.is_finite() {
                continue;
            }
            let delta = qty * recipe_to_stock_factor(unit) * portions;
            let entry = usage.entry(item_id.to_string()).or_insert(0.0);
            *entry = round_stock(*entry + delta);
        }
    };

    for line in sold {
        if line.quantity.is_nan() || line.quantity <= 0.0 {
            continue;
        }
        add_recipe(&line.product_id, line.quantity);
        for (modifier_id, modifier_qty) in &line.modifiers {
            if let Some(topping_id) = modifier_id.strip_prefix(TOPPING_MODIFIER_PREFIX) {
                add_recipe(topping_id, line.quantity * modifier_qty.max(1.0));
            }
        }
    }
    (usage, missing)
}

/// Trừ tồn (không cho âm). Trả về danh sách nguyên liệu đã đổi: (id, tên, đơn vị, đơn giá, lượng).
pub(crate) fn apply_usage(
    inventory: &mut Value,
    usage: &BTreeMap<String, f64>,
    today: &str,
) -> Vec<(String, String, String, f64, f64)> {
    let mut changed = Vec::new();
    let Some(items) = inventory.as_array_mut() else {
        return changed;
    };
    for item in items.iter_mut() {
        let id = str_field(item, "id").to_string();
        let Some(used) = usage.get(&id).copied() else {
            continue;
        };
        if used <= 0.0 {
            continue;
        }
        let current = num_field(item, "currentStock");
        let next = round_stock((current - used).max(0.0));
        let name = str_field(item, "name").to_string();
        let unit = str_field(item, "unit").to_string();
        let cost = num_field(item, "lastUnitCostVnd");
        if let Some(obj) = item.as_object_mut() {
            obj.insert("currentStock".into(), json!(next));
            obj.insert("updatedAt".into(), json!(today));
        }
        changed.push((id, name, unit, cost, used));
    }
    changed
}

/// Gộp lượng dùng vào phiếu "Xuất dùng" tự động, một phiếu / nguyên liệu / ngày.
pub(crate) fn merge_auto_movements(
    movements: &mut Vec<Value>,
    changed: &[(String, String, String, f64, f64)],
    day_key: &str,
    stamp: &str,
    order_count: u32,
) {
    for (item_id, name, unit, cost, used) in changed {
        let mov_id = format!("auto-usage-{day_key}-{item_id}");
        if let Some(existing) = movements
            .iter_mut()
            .find(|m| m.get("id").and_then(Value::as_str) == Some(mov_id.as_str()))
        {
            let qty = round_stock(num_field(existing, "quantity") + used);
            let orders = num_field(existing, "autoOrderCount") as u64 + u64::from(order_count);
            if let Some(obj) = existing.as_object_mut() {
                obj.insert("quantity".into(), json!(qty));
                obj.insert("unitCostVnd".into(), json!(cost.round()));
                obj.insert("totalVnd".into(), json!((qty * cost).round()));
                obj.insert("autoOrderCount".into(), json!(orders));
                obj.insert(
                    "note".into(),
                    json!(format!(
                        "Tự trừ theo công thức món trong ngày ({orders} lượt đơn)"
                    )),
                );
                obj.insert("createdAt".into(), json!(stamp));
            }
            continue;
        }
        let mut obj = Map::new();
        obj.insert("id".into(), json!(mov_id));
        obj.insert("itemId".into(), json!(item_id));
        obj.insert("itemName".into(), json!(name));
        obj.insert("kind".into(), json!("USAGE"));
        obj.insert("quantity".into(), json!(round_stock(*used)));
        obj.insert("unit".into(), json!(unit));
        obj.insert("unitCostVnd".into(), json!(cost.round()));
        obj.insert("totalVnd".into(), json!((used * cost).round()));
        obj.insert("autoOrderCount".into(), json!(order_count));
        obj.insert(
            "note".into(),
            json!(format!(
                "Tự trừ theo công thức món trong ngày ({order_count} lượt đơn)"
            )),
        );
        obj.insert("createdAt".into(), json!(stamp));
        movements.insert(0, Value::Object(obj));
    }
    movements.truncate(MAX_MOVEMENTS);
}

pub(crate) fn low_stock_alerts(inventory: &Value) -> Vec<LowStockAlert> {
    let mut alerts: Vec<LowStockAlert> = inventory
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let current = num_field(item, "currentStock");
            let max = num_field(item, "maxStock");
            let threshold = round_stock(max * 0.2);
            (current.is_finite()
                && max.is_finite()
                && max > 0.0
                && (current * 1000.0).round() * 5.0 < (max * 1000.0).round())
            .then(|| LowStockAlert {
                id: str_field(item, "id").to_string(),
                name: str_field(item, "name").to_string(),
                unit: str_field(item, "unit").to_string(),
                current_stock: current,
                min_stock: threshold,
            })
        })
        .collect();
    alerts.sort_by(|a, b| {
        let ra = if a.min_stock > 0.0 {
            a.current_stock / a.min_stock
        } else {
            0.0
        };
        let rb = if b.min_stock > 0.0 {
            b.current_stock / b.min_stock
        } else {
            0.0
        };
        ra.partial_cmp(&rb).unwrap_or(std::cmp::Ordering::Equal)
    });
    alerts
}

fn sql_text(conn: &Connection, sql: &str) -> Result<String, StorageError> {
    conn.query_row(sql, [], |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Read clock for recipe stock"))
}

fn load_sold_lines(conn: &Connection, order_id: &str) -> Result<Vec<SoldLine>, StorageError> {
    let mut line_stmt = conn
        .prepare("SELECT order_line_id, product_id, quantity FROM order_lines WHERE order_id = ?1 ORDER BY line_seq")
        .map_err(|err| map_rusqlite_error(err, "Prepare order lines for recipe stock"))?;
    let mut mod_stmt = conn
        .prepare("SELECT modifier_id, quantity FROM order_line_modifiers WHERE order_line_id = ?1 ORDER BY modifier_seq")
        .map_err(|err| map_rusqlite_error(err, "Prepare modifiers for recipe stock"))?;
    let rows: Vec<(String, String, i64)> = line_stmt
        .query_map(params![order_id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .and_then(|mapped| mapped.collect())
        .map_err(|err| map_rusqlite_error(err, "Read order lines for recipe stock"))?;
    let mut sold = Vec::with_capacity(rows.len());
    for (line_id, product_id, quantity) in rows {
        let modifiers: Vec<(String, f64)> = mod_stmt
            .query_map(params![line_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? as f64))
            })
            .and_then(|mapped| mapped.collect())
            .map_err(|err| map_rusqlite_error(err, "Read modifiers for recipe stock"))?;
        sold.push(SoldLine {
            product_id,
            quantity: quantity as f64,
            modifiers,
        });
    }
    Ok(sold)
}

/// Phần lõi chạy trong 1 transaction; tách riêng để test bằng SQLite trong bộ nhớ.
pub(crate) fn run_recipe_consumption(
    conn: &mut Connection,
) -> Result<RecipeConsumptionResult, StorageError> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|err| map_rusqlite_error(err, "Begin recipe stock transaction"))?;

    let recipes = parse_optional_json(read_meta_text(&tx, WORKSPACE_RECIPES_KEY)?)
        .unwrap_or_else(|| Value::Array(vec![]));
    let mut inventory = parse_optional_json(read_meta_text(&tx, WORKSPACE_INVENTORY_KEY)?)
        .unwrap_or_else(|| Value::Array(vec![]));
    let recipes_configured = recipes.as_array().is_some_and(|list| !list.is_empty());

    let now = sql_text(&tx, "SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')")?;
    let state_raw = read_meta_text(&tx, RECIPE_CONSUMPTION_STATE_KEY)?;
    let mut state: ConsumptionState = state_raw
        .as_deref()
        .and_then(|text| serde_json::from_str(text).ok())
        .unwrap_or_default();

    if state.watermark.is_empty() || !recipes_configured {
        // Lần đầu (hoặc chưa có công thức): chỉ đặt mốc, không trừ ngược đơn cũ.
        if state.watermark.is_empty() {
            state.watermark = now.clone();
            let text = serde_json::to_string(&state)
                .map_err(|err| StorageError::ValidationFailed(err.to_string()))?;
            upsert_meta_text(&tx, RECIPE_CONSUMPTION_STATE_KEY, &text)?;
        }
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit recipe stock init"))?;
        return Ok(RecipeConsumptionResult {
            recipes_configured,
            processed_orders: 0,
            missing_recipe_products: vec![],
            low_stock: low_stock_alerts(&inventory),
        });
    }

    let paid: Vec<(String, String)> = {
        let mut stmt = tx
            .prepare(
                "SELECT order_id, paid_at FROM (
                   SELECT order_id, created_at AS paid_at FROM confirmed_payments
                   UNION ALL
                   SELECT order_id, created_at AS paid_at FROM zero_total_sales
                 ) WHERE paid_at >= ?1 ORDER BY paid_at, order_id LIMIT ?2",
            )
            .map_err(|err| map_rusqlite_error(err, "Prepare paid orders for recipe stock"))?;
        let rows = stmt
            .query_map(params![state.watermark, MAX_ORDERS_PER_RUN], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .and_then(|mapped| mapped.collect::<Result<Vec<(String, String)>, _>>())
            .map_err(|err| map_rusqlite_error(err, "Read paid orders for recipe stock"))?;
        rows
    };

    let mut sold: Vec<SoldLine> = Vec::new();
    let mut processed_now: u32 = 0;
    for (order_id, paid_at) in paid {
        if state.processed.contains_key(&order_id) {
            continue;
        }
        sold.extend(load_sold_lines(&tx, &order_id)?);
        state.processed.insert(order_id, paid_at);
        processed_now += 1;
    }

    let (usage, missing) = compute_usage(&sold, &recipes, &inventory);
    if processed_now > 0 && !usage.is_empty() {
        let today = sql_text(&tx, "SELECT strftime('%Y-%m-%d','now','+7 hours')")?;
        let day_key = today.replace('-', "");
        let stamp = sql_text(&tx, "SELECT strftime('%d/%m/%Y %H:%M','now','+7 hours')")?;
        let changed = apply_usage(&mut inventory, &usage, &today);

        let mut movements = parse_optional_json(read_meta_text(&tx, WORKSPACE_MOVEMENTS_KEY)?)
            .and_then(|value| value.as_array().cloned())
            .unwrap_or_default();
        merge_auto_movements(&mut movements, &changed, &day_key, &stamp, processed_now);

        let inventory_json = serialize_checked_array(&inventory, "kho nguyên liệu")?;
        let movements_json =
            serialize_checked_array(&Value::Array(movements), "lịch sử nhập xuất kho")?;
        upsert_meta_text(&tx, WORKSPACE_INVENTORY_KEY, &inventory_json)?;
        upsert_meta_text(&tx, WORKSPACE_MOVEMENTS_KEY, &movements_json)?;
    }

    // Dời mốc về tối đa 2 ngày trước (thời điểm thanh toán là bất biến nên không thể trừ trùng).
    let floor = sql_text(&tx, "SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 days')")?;
    if floor > state.watermark {
        state.watermark = floor;
    }
    let watermark = state.watermark.clone();
    state.processed.retain(|_, paid_at| *paid_at >= watermark);
    let text = serde_json::to_string(&state)
        .map_err(|err| StorageError::ValidationFailed(err.to_string()))?;
    upsert_meta_text(&tx, RECIPE_CONSUMPTION_STATE_KEY, &text)?;
    tx.commit()
        .map_err(|err| map_rusqlite_error(err, "Commit recipe stock consumption"))?;

    Ok(RecipeConsumptionResult {
        recipes_configured,
        processed_orders: processed_now,
        missing_recipe_products: missing.into_iter().collect(),
        low_stock: low_stock_alerts(&inventory),
    })
}

impl StorageManager {
    /// Gọi sau mỗi lần thanh toán và khi mở app. STAFF được phép vì chỉ trừ theo đơn đã
    /// thanh toán đọc từ SQLite (không nhận số lượng từ giao diện).
    pub fn apply_recipe_stock_consumption(
        &self,
        session_token: &str,
    ) -> Result<RecipeConsumptionResult, StorageError> {
        self.require_role(session_token, "STAFF")?;
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        run_recipe_consumption(&mut conn)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warns_only_below_twenty_percent_including_zero() {
        let inventory = json!([
            {"id": "exact", "name": "Exact", "currentStock": 2.0, "maxStock": 10.0},
            {"id": "below", "name": "Below", "currentStock": 1.999, "maxStock": 10.0},
            {"id": "empty", "name": "Empty", "currentStock": 0.0, "maxStock": 10.0},
            {"id": "unknown", "name": "Unknown", "currentStock": 0.0}
        ]);
        let alerts = low_stock_alerts(&inventory);
        assert_eq!(
            alerts
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            vec!["empty", "below"]
        );
        assert_eq!(alerts[0].min_stock, 2.0);
    }

    fn setup() -> Connection {
        let conn = Connection::open_in_memory().expect("open");
        conn.execute_batch(
            "CREATE TABLE app_metadata (meta_key TEXT PRIMARY KEY NOT NULL, meta_value TEXT NOT NULL,
               updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
             CREATE TABLE confirmed_payments (payment_id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE,
               created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
             CREATE TABLE zero_total_sales (event_id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE,
               created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
             CREATE TABLE order_lines (order_line_id TEXT PRIMARY KEY, order_id TEXT NOT NULL,
               line_seq INTEGER NOT NULL, product_id TEXT NOT NULL, quantity INTEGER NOT NULL);
             CREATE TABLE order_line_modifiers (order_line_modifier_id TEXT PRIMARY KEY,
               order_line_id TEXT NOT NULL, modifier_seq INTEGER NOT NULL, modifier_id TEXT NOT NULL,
               quantity INTEGER NOT NULL DEFAULT 1);",
        )
        .expect("schema");
        let inventory = json!([
            {"id": "ing-ca-phe", "name": "Cà phê", "unit": "kg", "currentStock": 1.0, "minStock": 0.5, "lastUnitCostVnd": 200000},
            {"id": "ing-sua-dac", "name": "Sữa đặc", "unit": "kg", "currentStock": 2, "minStock": 1, "lastUnitCostVnd": 60000},
            {"id": "ing-ly", "name": "Ly", "unit": "cái", "currentStock": 10, "minStock": 5, "lastUnitCostVnd": 900},
            {"id": "ing-tc", "name": "Trân châu", "unit": "kg", "currentStock": 0.1, "minStock": 0.5, "maxStock": 1.0, "lastUnitCostVnd": 45000}
        ]);
        let recipes = json!([
            {"productId": "coffee_02", "lines": [
                {"itemId": "ing-ca-phe", "quantity": 20}, {"itemId": "ing-sua-dac", "quantity": 35}, {"itemId": "ing-ly", "quantity": 1}]},
            {"productId": "topping_02", "lines": [{"itemId": "ing-tc", "quantity": 25}]}
        ]);
        for (key, value) in [
            (WORKSPACE_INVENTORY_KEY, inventory),
            (WORKSPACE_RECIPES_KEY, recipes),
        ] {
            conn.execute(
                "INSERT INTO app_metadata (meta_key, meta_value) VALUES (?1, ?2)",
                params![key, value.to_string()],
            )
            .expect("seed meta");
        }
        conn
    }

    fn sell(conn: &Connection, order_id: &str, product: &str, qty: i64, topping: Option<&str>) {
        conn.execute(
            "INSERT INTO order_lines VALUES (?1, ?2, 1, ?3, ?4)",
            params![format!("{order_id}-l1"), order_id, product, qty],
        )
        .unwrap();
        if let Some(modifier) = topping {
            conn.execute(
                "INSERT INTO order_line_modifiers VALUES (?1, ?2, 1, ?3, 1)",
                params![format!("{order_id}-m1"), format!("{order_id}-l1"), modifier],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO confirmed_payments (payment_id, order_id) VALUES (?1, ?2)",
            params![format!("pay-{order_id}"), order_id],
        )
        .unwrap();
    }

    fn stock(conn: &Connection, id: &str) -> f64 {
        let inv =
            parse_optional_json(read_meta_text(conn, WORKSPACE_INVENTORY_KEY).unwrap()).unwrap();
        inv.as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == id)
            .unwrap()["currentStock"]
            .as_f64()
            .unwrap()
    }

    #[test]
    fn unit_factor_converts_kg_and_litre() {
        assert_eq!(recipe_to_stock_factor("kg"), 0.001);
        assert_eq!(recipe_to_stock_factor("Lít"), 0.001);
        assert_eq!(recipe_to_stock_factor("quả"), 1.0);
    }

    #[test]
    fn first_run_sets_watermark_without_deducting_history() {
        let mut conn = setup();
        sell(&conn, "old-1", "coffee_02", 3, None);
        let result = run_recipe_consumption(&mut conn).unwrap();
        assert_eq!(result.processed_orders, 0);
        assert_eq!(stock(&conn, "ing-ca-phe"), 1.0);
    }

    #[test]
    fn deducts_once_per_paid_order_including_toppings() {
        let mut conn = setup();
        run_recipe_consumption(&mut conn).unwrap(); // đặt mốc
        std::thread::sleep(std::time::Duration::from_millis(5));
        sell(
            &conn,
            "o-1",
            "coffee_02",
            2,
            Some("demo-topping-topping_02"),
        );

        let first = run_recipe_consumption(&mut conn).unwrap();
        assert_eq!(first.processed_orders, 1);
        assert_eq!(stock(&conn, "ing-ca-phe"), 0.96); // 1 - 2×20g
        assert_eq!(stock(&conn, "ing-sua-dac"), 1.93); // 2 - 2×35g
        assert_eq!(stock(&conn, "ing-ly"), 8.0);
        assert_eq!(stock(&conn, "ing-tc"), 0.05); // 0.1 - 2×25g
        assert!(first.low_stock.iter().any(|a| a.id == "ing-tc"));

        // Gọi lại (vd. sau thanh toán khác / mở lại app) không trừ trùng.
        let again = run_recipe_consumption(&mut conn).unwrap();
        assert_eq!(again.processed_orders, 0);
        assert_eq!(stock(&conn, "ing-ca-phe"), 0.96);

        let movements =
            parse_optional_json(read_meta_text(&conn, WORKSPACE_MOVEMENTS_KEY).unwrap()).unwrap();
        let rows = movements.as_array().unwrap();
        assert_eq!(rows.len(), 4);
        assert!(rows.iter().all(|m| m["kind"] == "USAGE"));
    }

    #[test]
    fn same_day_usage_is_merged_into_one_movement_per_item() {
        let mut conn = setup();
        run_recipe_consumption(&mut conn).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        sell(&conn, "o-1", "coffee_02", 1, None);
        run_recipe_consumption(&mut conn).unwrap();
        sell(&conn, "o-2", "coffee_02", 1, None);
        run_recipe_consumption(&mut conn).unwrap();
        let movements =
            parse_optional_json(read_meta_text(&conn, WORKSPACE_MOVEMENTS_KEY).unwrap()).unwrap();
        let coffee: Vec<&Value> = movements
            .as_array()
            .unwrap()
            .iter()
            .filter(|m| m["itemId"] == "ing-ca-phe")
            .collect();
        assert_eq!(coffee.len(), 1);
        assert_eq!(coffee[0]["quantity"].as_f64().unwrap(), 0.04);
        assert_eq!(coffee[0]["autoOrderCount"].as_u64().unwrap(), 2);
    }

    #[test]
    fn missing_recipe_is_reported_and_stock_never_negative() {
        let mut conn = setup();
        run_recipe_consumption(&mut conn).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        sell(&conn, "o-1", "matcha_01", 1, None);
        sell(&conn, "o-2", "topping_02", 10, None);
        let result = run_recipe_consumption(&mut conn).unwrap();
        assert_eq!(
            result.missing_recipe_products,
            vec!["matcha_01".to_string()]
        );
        assert_eq!(stock(&conn, "ing-tc"), 0.0);
    }
}
