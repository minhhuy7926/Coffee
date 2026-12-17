use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const STORE_SETTINGS_KEY: &str = "store_settings_json";
pub(crate) const WORKSPACE_INVENTORY_KEY: &str = "workspace_inventory_json";
pub(crate) const WORKSPACE_MOVEMENTS_KEY: &str = "workspace_stock_movements_json";
const WORKSPACE_EXPENSES_KEY: &str = "workspace_expenses_json";
pub(crate) const WORKSPACE_RECIPES_KEY: &str = "workspace_recipes_json";
pub(crate) const MAX_WORKSPACE_JSON_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StoreSettingsRecord {
    pub store_name: String,
    #[serde(default)]
    pub store_address: String,
    #[serde(default)]
    pub store_phone: String,
    #[serde(default)]
    pub wifi_password: String,
    #[serde(default)]
    pub bank_code: String,
    #[serde(default)]
    pub bank_account_number: String,
    #[serde(default)]
    pub bank_account_name: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceOpsSnapshot {
    pub inventory: Option<Value>,
    pub movements: Option<Value>,
    pub expenses: Option<Value>,
    pub recipes: Option<Value>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveWorkspaceOpsInput {
    pub expected: Option<WorkspaceOpsSnapshot>,
    pub inventory: Option<Value>,
    pub movements: Option<Value>,
    pub expenses: Option<Value>,
    #[serde(default)]
    pub recipes: Option<Value>,
}

pub(crate) fn read_meta_text(
    conn: &rusqlite::Connection,
    key: &str,
) -> Result<Option<String>, StorageError> {
    conn.query_row(
        "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|err| map_rusqlite_error(err, "Read app_metadata for workspace"))
}

pub(crate) fn upsert_meta_text(
    tx: &rusqlite::Transaction<'_>,
    key: &str,
    value: &str,
) -> Result<(), StorageError> {
    tx.execute(
        "INSERT INTO app_metadata (meta_key, meta_value)
         VALUES (?1, ?2)
         ON CONFLICT(meta_key) DO UPDATE SET
           meta_value = excluded.meta_value,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![key, value],
    )
    .map_err(|err| map_rusqlite_error(err, "Write app_metadata for workspace"))?;
    Ok(())
}

pub(crate) fn serialize_checked_array(
    value: &Value,
    field_label: &str,
) -> Result<String, StorageError> {
    if !value.is_array() {
        return Err(StorageError::ValidationFailed(format!(
            "Dữ liệu {field_label} phải ở dạng danh sách JSON hợp lệ."
        )));
    }
    let json = serde_json::to_string(value).map_err(|err| {
        StorageError::ValidationFailed(format!("Không thể mã hóa dữ liệu {field_label}: {err}"))
    })?;
    if json.len() > MAX_WORKSPACE_JSON_BYTES {
        return Err(StorageError::ValidationFailed(format!(
            "Dữ liệu {field_label} vượt quá giới hạn lưu trữ 2 MB."
        )));
    }
    Ok(json)
}

pub(crate) fn parse_optional_json(raw: Option<String>) -> Option<Value> {
    raw.and_then(|text| serde_json::from_str::<Value>(&text).ok())
}

impl StorageManager {
    pub fn get_store_settings(
        &self,
        session_token: &str,
    ) -> Result<Option<StoreSettingsRecord>, StorageError> {
        self.require_role(session_token, "STAFF")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let raw = read_meta_text(&conn, STORE_SETTINGS_KEY)?;
        let Some(text) = raw else {
            return Ok(None);
        };
        let parsed: StoreSettingsRecord = serde_json::from_str(&text).map_err(|err| {
            StorageError::QueryFailed(format!(
                "Cài đặt cửa hàng trong SQLite bị lỗi định dạng: {err}"
            ))
        })?;
        Ok(Some(parsed))
    }

    pub fn save_store_settings(
        &self,
        session_token: &str,
        input: StoreSettingsRecord,
    ) -> Result<StoreSettingsRecord, StorageError> {
        self.require_role(session_token, "ADMIN")?;

        let cleaned = StoreSettingsRecord {
            store_name: if input.store_name.trim().is_empty() {
                "BrewPOS Coffee".to_string()
            } else {
                input.store_name.trim().chars().take(120).collect()
            },
            store_address: input.store_address.trim().chars().take(240).collect(),
            store_phone: input.store_phone.trim().chars().take(40).collect(),
            wifi_password: input.wifi_password.trim().chars().take(80).collect(),
            bank_code: if input.bank_code.trim().is_empty() {
                "MB".to_string()
            } else {
                input
                    .bank_code
                    .trim()
                    .to_ascii_uppercase()
                    .chars()
                    .take(20)
                    .collect()
            },
            bank_account_number: input
                .bank_account_number
                .chars()
                .filter(|ch| !ch.is_whitespace())
                .take(32)
                .collect(),
            bank_account_name: input
                .bank_account_name
                .trim()
                .to_uppercase()
                .chars()
                .take(120)
                .collect(),
        };

        let json = serde_json::to_string(&cleaned).map_err(|err| {
            StorageError::ValidationFailed(format!("Không thể mã hóa cài đặt cửa hàng: {err}"))
        })?;

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin save store settings transaction"))?;
        upsert_meta_text(&tx, STORE_SETTINGS_KEY, &json)?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit store settings"))?;
        Ok(cleaned)
    }

    pub fn get_workspace_ops_data(
        &self,
        session_token: &str,
    ) -> Result<WorkspaceOpsSnapshot, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        Ok(WorkspaceOpsSnapshot {
            inventory: parse_optional_json(read_meta_text(&conn, WORKSPACE_INVENTORY_KEY)?),
            movements: parse_optional_json(read_meta_text(&conn, WORKSPACE_MOVEMENTS_KEY)?),
            expenses: parse_optional_json(read_meta_text(&conn, WORKSPACE_EXPENSES_KEY)?),
            recipes: parse_optional_json(read_meta_text(&conn, WORKSPACE_RECIPES_KEY)?),
        })
    }

    pub fn save_workspace_ops_data(
        &self,
        session_token: &str,
        input: SaveWorkspaceOpsInput,
    ) -> Result<WorkspaceOpsSnapshot, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let inventory_json = input
            .inventory
            .as_ref()
            .map(|v| serialize_checked_array(v, "kho nguyên liệu"))
            .transpose()?;
        let movements_json = input
            .movements
            .as_ref()
            .map(|v| serialize_checked_array(v, "lịch sử nhập xuất kho"))
            .transpose()?;
        let expenses_json = input
            .expenses
            .as_ref()
            .map(|v| serialize_checked_array(v, "chi phí vận hành"))
            .transpose()?;
        let recipes_json = input
            .recipes
            .as_ref()
            .map(|v| serialize_checked_array(v, "công thức món"))
            .transpose()?;

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin save workspace ops transaction"))?;
        if let Some(expected) = input.expected {
            // The sample cleanup only sends inventory, movements and expenses: recipes are not part of
            // this stale check, so saved recipes never make a cleanup look outdated.
            let current = WorkspaceOpsSnapshot {
                inventory: parse_optional_json(read_meta_text(&tx, WORKSPACE_INVENTORY_KEY)?),
                movements: parse_optional_json(read_meta_text(&tx, WORKSPACE_MOVEMENTS_KEY)?),
                expenses: parse_optional_json(read_meta_text(&tx, WORKSPACE_EXPENSES_KEY)?),
                recipes: expected.recipes.clone(),
            };
            if current != expected {
                return Err(StorageError::ValidationFailed(
                    "Dữ liệu vừa thay đổi. Hãy tải lại trước khi dọn.".into(),
                ));
            }
        }
        if let Some(ref json) = inventory_json {
            upsert_meta_text(&tx, WORKSPACE_INVENTORY_KEY, json)?;
        }
        if let Some(ref json) = movements_json {
            upsert_meta_text(&tx, WORKSPACE_MOVEMENTS_KEY, json)?;
        }
        if let Some(ref json) = expenses_json {
            upsert_meta_text(&tx, WORKSPACE_EXPENSES_KEY, json)?;
        }
        if let Some(ref json) = recipes_json {
            upsert_meta_text(&tx, WORKSPACE_RECIPES_KEY, json)?;
        }
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit workspace ops data"))?;

        Ok(WorkspaceOpsSnapshot {
            inventory: parse_optional_json(read_meta_text(&conn, WORKSPACE_INVENTORY_KEY)?),
            movements: parse_optional_json(read_meta_text(&conn, WORKSPACE_MOVEMENTS_KEY)?),
            expenses: parse_optional_json(read_meta_text(&conn, WORKSPACE_EXPENSES_KEY)?),
            recipes: parse_optional_json(read_meta_text(&conn, WORKSPACE_RECIPES_KEY)?),
        })
    }
}
