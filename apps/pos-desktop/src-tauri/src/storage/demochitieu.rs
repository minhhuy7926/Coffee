use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

/// STRICT TARGET GUARD:
/// Only the test copy `demochitieu` may ever be read by BrewPOS.
/// The original `quanLyChiTieu` spreadsheet must NEVER be accessed, edited, or swapped in.
pub const DEMO_SHEET_ID: &str = "12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8";
pub const DEMO_SHEET_URL: &str =
    "https://docs.google.com/spreadsheets/d/12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8/edit";

const DEMO_SHEET_CACHE_KEY: &str = "demochitieu_snapshot_json";
const MAX_DEMO_SHEET_CACHE_BYTES: usize = 3 * 1024 * 1024;

pub const DEMO_SHEET_TABS: &[(&str, &str)] = &[
    ("ingredients", "Sổ mua hàng (Nguyên liệu)"),
    ("supplies", "Mua đồ dùng"),
    ("salary", "Bảng tính lương"),
    ("daily_salary", "Lương theo ngày"),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawDemoSheetCsvBundle {
    pub spreadsheet_id: String,
    pub fetched_at: String,
    pub ingredients_csv: String,
    pub supplies_csv: String,
    pub salary_csv: String,
    pub daily_salary_csv: String,
}

fn build_tab_csv_url(sheet_name: &str) -> Result<reqwest::Url, StorageError> {
    let base = format!("https://docs.google.com/spreadsheets/d/{DEMO_SHEET_ID}/gviz/tq");
    let mut url = reqwest::Url::parse(&base).map_err(|_| {
        StorageError::ValidationFailed("Không thể tạo đường dẫn đọc Sheet demochitieu.".into())
    })?;
    url.query_pairs_mut()
        .append_pair("tqx", "out:csv")
        .append_pair("sheet", sheet_name);
    Ok(url)
}

async fn fetch_single_tab_csv(
    client: &reqwest::Client,
    sheet_name: &str,
) -> Result<String, StorageError> {
    let url = build_tab_csv_url(sheet_name)?;
    let resp = client
        .get(url)
        .header(reqwest::header::ACCEPT, "text/csv, text/plain;q=0.9")
        .send()
        .await
        .map_err(|_| {
            StorageError::QueryFailed(
                "Không thể kết nối Google Sheets. Kiểm tra mạng Internet của máy tính rồi thử lại."
                    .into(),
            )
        })?;

    let status = resp.status();
    if status.is_redirection()
        || status == reqwest::StatusCode::UNAUTHORIZED
        || status == reqwest::StatusCode::FORBIDDEN
    {
        return Err(StorageError::Unauthorized(
            "Sheet thử nghiệm demochitieu đang ở chế độ riêng tư. Hãy bật chia sẻ 'Bất kỳ ai có đường liên kết -> Người xem (chỉ đọc)' cho bản sao demochitieu rồi bấm Đồng bộ lại, hoặc dùng nút 'Nhập file CSV' ngay bên dưới."
                .into(),
        ));
    }
    if !status.is_success() {
        return Err(StorageError::QueryFailed(format!(
            "Google Sheets trả mã HTTP {} khi đọc tab '{sheet_name}'.",
            status.as_u16()
        )));
    }
    let body = resp.text().await.map_err(|_| {
        StorageError::QueryFailed(format!("Không đọc được dữ liệu CSV từ tab '{sheet_name}'."))
    })?;
    let trimmed = body.trim_start();
    if trimmed.starts_with("<!DOCTYPE")
        || trimmed.starts_with("<html")
        || trimmed.starts_with("<HTML")
    {
        return Err(StorageError::Unauthorized(
            "Google yêu cầu đăng nhập để đọc demochitieu. Hãy bật quyền 'Người xem (chỉ đọc)' cho bản sao demochitieu hoặc nhập file CSV đã tải xuống."
                .into(),
        ));
    }
    Ok(body)
}

pub async fn fetch_demo_sheet_csv_bundle() -> Result<RawDemoSheetCsvBundle, StorageError> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| {
            StorageError::QueryFailed("Không khởi tạo được kết nối HTTPS tới Google Sheets.".into())
        })?;

    let ingredients_csv = fetch_single_tab_csv(&client, DEMO_SHEET_TABS[0].1).await?;
    let supplies_csv = fetch_single_tab_csv(&client, DEMO_SHEET_TABS[1].1).await?;
    let salary_csv = fetch_single_tab_csv(&client, DEMO_SHEET_TABS[2].1).await?;
    let daily_salary_csv = fetch_single_tab_csv(&client, DEMO_SHEET_TABS[3].1).await?;

    let fetched_at_epoch = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let fetched_at = format!("epoch:{fetched_at_epoch}");
    Ok(RawDemoSheetCsvBundle {
        spreadsheet_id: DEMO_SHEET_ID.to_string(),
        fetched_at,
        ingredients_csv,
        supplies_csv,
        salary_csv,
        daily_salary_csv,
    })
}

impl StorageManager {
    pub fn get_demo_sheet_snapshot(
        &self,
        session_token: &str,
    ) -> Result<Option<Value>, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
                params![DEMO_SHEET_CACHE_KEY],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Read demochitieu snapshot"))?;
        Ok(raw.and_then(|s| serde_json::from_str::<Value>(&s).ok()))
    }

    pub fn save_demo_sheet_snapshot(
        &self,
        session_token: &str,
        snapshot: Value,
    ) -> Result<Value, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        if !snapshot.is_object() {
            return Err(StorageError::ValidationFailed(
                "Dữ liệu bản sao demochitieu không hợp lệ.".into(),
            ));
        }
        let sid = snapshot
            .get("spreadsheetId")
            .and_then(Value::as_str)
            .unwrap_or("");
        if sid != DEMO_SHEET_ID {
            return Err(StorageError::ValidationFailed(format!(
                "Chỉ được phép lưu dữ liệu từ Sheet thử nghiệm demochitieu ({DEMO_SHEET_ID})."
            )));
        }
        let json = serde_json::to_string(&snapshot).map_err(|err| {
            StorageError::ValidationFailed(format!("Không thể mã hóa dữ liệu demochitieu: {err}"))
        })?;
        if json.len() > MAX_DEMO_SHEET_CACHE_BYTES {
            return Err(StorageError::ValidationFailed(
                "Bản lưu demochitieu vượt quá giới hạn 3 MB.".into(),
            ));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin save demochitieu snapshot"))?;
        tx.execute(
            "INSERT INTO app_metadata (meta_key, meta_value)
             VALUES (?1, ?2)
             ON CONFLICT(meta_key) DO UPDATE SET
               meta_value = excluded.meta_value,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
            params![DEMO_SHEET_CACHE_KEY, json],
        )
        .map_err(|err| map_rusqlite_error(err, "Upsert demochitieu snapshot"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit demochitieu snapshot"))?;
        Ok(snapshot)
    }
}
