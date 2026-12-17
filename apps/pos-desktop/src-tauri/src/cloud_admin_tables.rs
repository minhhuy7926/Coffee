//! Table management from inside the POS "Quản trị" screen (Claude, 2026-12-16).
//!
//! Tables live in the Cloud (D1 `dining_tables`), and the Cloud only lets an Admin Web account change them.
//! The POS device token can only read them. So the owner signs in to the Cloud once from the POS with the
//! Admin Web username and password; the POS then calls the same Admin API the Admin Web "Quản lý bàn" page uses.
//!
//! Safety rules:
//! - Every call also requires a local POS session with the ADMIN role.
//! - The Cloud admin token is kept in memory only, bound to that local session, and dropped on expiry,
//!   on sign-out, when the local session changes, or when the app closes. It is never written to SQLite,
//!   logs or events. The password is used once for the login request and not kept.
//! - No RBAC change on the Cloud: the Worker still checks the Admin role on every request.

use crate::storage::{StorageError, StorageManager};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const HTTP_TIMEOUT: Duration = Duration::from_secs(10);
/// Re-ask for the password a little before the Cloud session ends.
const EXPIRY_MARGIN: Duration = Duration::from_secs(60);
/// Local cap even if the Cloud grants a longer session.
const MAX_SESSION: Duration = Duration::from_secs(8 * 3600);

struct Session {
    local_session: String,
    username: String,
    token: String,
    expires_at: Instant,
}

/// Tauri-managed holder of the (single) Cloud admin session.
#[derive(Default)]
pub struct CloudAdminSessions(Mutex<Option<Session>>);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CloudAdminError {
    /// LOCAL_ADMIN_REQUIRED, CLOUD_NOT_CONFIGURED, LOGIN_REQUIRED, INVALID_CREDENTIALS, RATE_LIMITED,
    /// NETWORK, INVALID_INPUT, DUPLICATE_CODE, NOT_FOUND, SERVER
    pub kind: String,
    pub message: String,
}

fn err(kind: &str, message: impl Into<String>) -> CloudAdminError {
    CloudAdminError {
        kind: kind.into(),
        message: message.into(),
    }
}

impl From<StorageError> for CloudAdminError {
    fn from(error: StorageError) -> Self {
        match error {
            StorageError::Unauthorized(_) => err(
                "LOCAL_ADMIN_REQUIRED",
                "Cần đăng nhập POS bằng tài khoản Quản trị viên để quản lý bàn.",
            ),
            other => err("SERVER", format!("Lỗi lưu trữ trên máy: {other}")),
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CloudAdminStatus {
    pub signed_in: bool,
    pub username: Option<String>,
    pub expires_in_seconds: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CloudTable {
    pub table_id: String,
    pub table_code: String,
    pub name: String,
    pub sort_order: i64,
    pub is_active: bool,
    pub updated_at_epoch: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CloudTableInput {
    pub table_code: String,
    pub name: String,
    pub sort_order: i64,
    pub is_active: bool,
}

/// Same rules as the Worker (`tables.ts`), checked first so the cashier gets the message without a round trip.
/// Loyalty rule as the owner edits it (same ranges as the Worker's `postRules`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CloudLoyaltyRuleInput {
    pub earn_unit_vnd: i64,
    pub point_value_vnd: i64,
    pub min_redeem_points: i64,
    pub max_redeem_percent: i64,
    pub expiry_months: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CloudLoyaltyRule {
    pub rule_version: i64,
    pub earn_unit_vnd: i64,
    pub point_value_vnd: i64,
    pub min_redeem_points: i64,
    pub max_redeem_percent: i64,
    pub expiry_months: i64,
}

pub fn validate_loyalty_rule(input: &CloudLoyaltyRuleInput) -> Result<(), CloudAdminError> {
    let check = |v: i64, lo: i64, hi: i64, msg: &str| {
        if (lo..=hi).contains(&v) {
            Ok(())
        } else {
            Err(err("INVALID_INPUT", msg))
        }
    };
    check(
        input.earn_unit_vnd,
        1_000,
        1_000_000,
        "Số tiền cho 1 điểm phải từ 1.000 ₫ đến 1.000.000 ₫.",
    )?;
    check(
        input.point_value_vnd,
        1,
        100_000,
        "Giá trị 1 điểm phải từ 1 ₫ đến 100.000 ₫.",
    )?;
    check(
        input.min_redeem_points,
        1,
        100_000,
        "Số điểm tối thiểu để đổi phải từ 1 đến 100.000.",
    )?;
    check(
        input.max_redeem_percent,
        0,
        100,
        "Tỷ lệ đổi tối đa phải từ 0% đến 100%.",
    )?;
    check(
        input.expiry_months,
        0,
        60,
        "Thời hạn điểm phải từ 0 đến 60 tháng (0 = không hết hạn).",
    )
}

pub fn validate_table_input(input: &CloudTableInput) -> Result<CloudTableInput, CloudAdminError> {
    let code = input.table_code.trim().to_uppercase();
    let name = input.name.trim().to_string();
    let code_ok = !code.is_empty()
        && code.len() <= 32
        && code
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '-' || c == '_');
    if !code_ok {
        return Err(err(
            "INVALID_INPUT",
            "Mã bàn gồm 1–32 ký tự: chữ không dấu, số, '-' hoặc '_' (ví dụ B01).",
        ));
    }
    let name_len = name.chars().count();
    if name_len == 0 || name_len > 60 {
        return Err(err("INVALID_INPUT", "Tên bàn cần từ 1 đến 60 ký tự."));
    }
    if !(0..=10_000).contains(&input.sort_order) {
        return Err(err(
            "INVALID_INPUT",
            "Thứ tự hiển thị phải từ 0 đến 10.000.",
        ));
    }
    Ok(CloudTableInput {
        table_code: code,
        name,
        sort_order: input.sort_order,
        is_active: input.is_active,
    })
}

/// Maps a Worker answer to the message the owner sees. `on_tables` distinguishes table calls from login.
pub fn map_cloud_error(status: u16, body: &Value, on_tables: bool) -> CloudAdminError {
    let code = body
        .get("error")
        .and_then(|e| e.get("code").or(Some(e)))
        .and_then(Value::as_str)
        .unwrap_or("");
    let cloud_message = body.get("message").and_then(Value::as_str).unwrap_or("");
    match (status, code) {
        (401, _) if !on_tables => err(
            "INVALID_CREDENTIALS",
            "Tên đăng nhập hoặc mật khẩu Admin Web không đúng.",
        ),
        (401, _) => err(
            "LOGIN_REQUIRED",
            "Phiên đăng nhập Admin Web đã hết hạn. Vui lòng đăng nhập lại.",
        ),
        (403, _) => err(
            "LOGIN_REQUIRED",
            "Tài khoản này không có quyền quản trị trên Cloud.",
        ),
        (429, _) => err(
            "RATE_LIMITED",
            "Đã thử sai quá nhiều lần. Vui lòng đợi 15 phút rồi thử lại.",
        ),
        (400, "REASON_REQUIRED") => err("INVALID_INPUT", "Nhập lý do từ 5 đến 200 ký tự."),
        (400, "INVALID_INPUT") => err("INVALID_INPUT", "Kiểm tra lại thông tin đã nhập."),
        (404, "NOT_FOUND") => err("NOT_FOUND", "Không tìm thấy khách. Hãy tải lại danh sách."),
        (409, "PHONE_IN_USE") => err("INVALID_INPUT", "Số điện thoại này đã thuộc khách khác."),
        (502, "SHEET_WRITE_FAILED") => err("SERVER", "Chưa ghi được vào Sheet. Kiểm tra quyền sửa Sheet và kiểm tra dòng mới trước khi thử lại."),
        (503, "GOOGLE_SHEETS_NOT_CONNECTED") => err("SERVER", "Cloud chưa kết nối Google Sheet để ghi khoản mua."),
        (409, "IDEMPOTENCY_KEY_CONFLICT") => err(
            "INVALID_INPUT",
            "Mã điều chỉnh đã dùng. Hãy kiểm tra lịch sử.",
        ),
        (422, "INSUFFICIENT_BALANCE") => err("INVALID_INPUT", "Khách không đủ điểm để trừ."),
        (409, "RULES_CHANGED_CONCURRENTLY") => err(
            "SERVER",
            "Quy tắc vừa được đổi ở nơi khác. Hãy tải lại rồi lưu lại.",
        ),
        (409, "DUPLICATE_TABLE_CODE") => err(
            "DUPLICATE_CODE",
            if cloud_message.is_empty() {
                "Mã bàn này đã tồn tại."
            } else {
                cloud_message
            },
        ),
        (404, "TABLE_NOT_FOUND") => err(
            "NOT_FOUND",
            "Không tìm thấy bàn này trên Cloud. Hãy tải lại danh sách.",
        ),
        (400, _) | (413, _) => err(
            "INVALID_INPUT",
            if cloud_message.is_empty() {
                "Thông tin bàn chưa hợp lệ."
            } else {
                cloud_message
            },
        ),
        _ => err(
            "SERVER",
            format!("Cloud trả lỗi {status}. Vui lòng thử lại sau."),
        ),
    }
}

fn client() -> Result<reqwest::Client, CloudAdminError> {
    reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| err("SERVER", format!("Không khởi tạo được kết nối: {e}")))
}

fn base_url(manager: &StorageManager) -> Result<String, CloudAdminError> {
    match manager.cloud_sync_credentials()? {
        Some((url, _device_token)) => Ok(url),
        None => Err(err(
            "CLOUD_NOT_CONFIGURED",
            "Máy POS chưa kết nối Cloud. Vào Cài đặt & Sao lưu → Đồng bộ Cloud để kết nối trước.",
        )),
    }
}

fn network_error() -> CloudAdminError {
    err("NETWORK", "Không kết nối được tới Cloud. Kiểm tra mạng rồi thử lại; bàn đã lưu trên máy vẫn dùng được.")
}

async fn read_json(response: reqwest::Response) -> (u16, Value) {
    let status = response.status().as_u16();
    let body = response.json::<Value>().await.unwrap_or(Value::Null);
    (status, body)
}

impl CloudAdminSessions {
    fn current(
        &self,
        local_session: &str,
    ) -> Result<Option<(String, String, Instant)>, CloudAdminError> {
        let mut guard = self.0.lock().map_err(|_| err("SERVER", "Lỗi khóa phiên"))?;
        let keep = matches!(guard.as_ref(), Some(s)
            if s.local_session == local_session && Instant::now() + EXPIRY_MARGIN < s.expires_at);
        if !keep {
            *guard = None;
            return Ok(None);
        }
        Ok(guard
            .as_ref()
            .map(|s| (s.username.clone(), s.token.clone(), s.expires_at)))
    }

    fn token(&self, local_session: &str) -> Result<String, CloudAdminError> {
        self.current(local_session)?
            .map(|(_, token, _)| token)
            .ok_or_else(|| {
                err(
                    "LOGIN_REQUIRED",
                    "Đăng nhập tài khoản Admin Web để quản lý bàn.",
                )
            })
    }

    fn clear(&self) {
        if let Ok(mut guard) = self.0.lock() {
            *guard = None;
        }
    }

    pub fn status(
        &self,
        manager: &StorageManager,
        local_session: &str,
    ) -> Result<CloudAdminStatus, CloudAdminError> {
        manager.require_role(local_session, "ADMIN")?;
        Ok(match self.current(local_session)? {
            Some((username, _, expires_at)) => CloudAdminStatus {
                signed_in: true,
                username: Some(username),
                expires_in_seconds: Some(
                    expires_at
                        .saturating_duration_since(Instant::now())
                        .as_secs(),
                ),
            },
            None => CloudAdminStatus {
                signed_in: false,
                username: None,
                expires_in_seconds: None,
            },
        })
    }

    pub async fn login(
        &self,
        manager: &StorageManager,
        local_session: &str,
        username: &str,
        password: &str,
    ) -> Result<CloudAdminStatus, CloudAdminError> {
        manager.require_role(local_session, "ADMIN")?;
        let (username, token, lifetime) = self.authenticate(manager, username, password).await?;
        self.install(local_session, username, token, lifetime)?;
        self.status(manager, local_session)
    }

    pub async fn login_from_cloud(
        &self,
        manager: &StorageManager,
        username: &str,
        password: &str,
    ) -> Result<crate::storage::LoginResult, CloudAdminError> {
        let (username, token, lifetime) = self.authenticate(manager, username, password).await?;
        let local = manager.login_admin_from_cloud(&username)?;
        self.install(&local.session_token, username, token, lifetime)?;
        Ok(local)
    }

    async fn authenticate(
        &self,
        manager: &StorageManager,
        username: &str,
        password: &str,
    ) -> Result<(String, String, Duration), CloudAdminError> {
        let username = username.trim().to_lowercase();
        if username.is_empty() || password.is_empty() || password.len() > 256 {
            return Err(err(
                "INVALID_CREDENTIALS",
                "Nhập tên đăng nhập và mật khẩu Admin Web.",
            ));
        }
        let url = format!("{}/api/v1/auth/admin-login", base_url(manager)?);
        let response = client()?
            .post(url)
            .json(&json!({ "username": username, "password": password }))
            .send()
            .await
            .map_err(|_| network_error())?;
        let (status, body) = read_json(response).await;
        if status != 200 {
            return Err(map_cloud_error(status, &body, false));
        }
        let token = body
            .get("token")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let seconds = body
            .get("expires_in_seconds")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        if token.is_empty() || seconds == 0 {
            return Err(err("SERVER", "Cloud trả về phiên đăng nhập không hợp lệ."));
        }
        let lifetime = Duration::from_secs(seconds).min(MAX_SESSION);
        Ok((username, token, lifetime))
    }

    fn install(
        &self,
        local_session: &str,
        username: String,
        token: String,
        lifetime: Duration,
    ) -> Result<(), CloudAdminError> {
        {
            let mut guard = self.0.lock().map_err(|_| err("SERVER", "Lỗi khóa phiên"))?;
            *guard = Some(Session {
                local_session: local_session.to_string(),
                username: username.clone(),
                token,
                expires_at: Instant::now() + lifetime,
            });
        }
        Ok(())
    }

    /// Drops the in-memory session and asks the Cloud to revoke it (best effort: offline sign-out still works).
    pub async fn logout(
        &self,
        manager: &StorageManager,
        local_session: &str,
    ) -> Result<CloudAdminStatus, CloudAdminError> {
        manager.require_role(local_session, "ADMIN")?;
        let token = self.current(local_session)?.map(|(_, token, _)| token);
        self.clear();
        if let (Some(token), Ok(base)) = (token, base_url(manager)) {
            if let Ok(http) = client() {
                let _ = http
                    .post(format!("{base}/api/v1/auth/logout"))
                    .bearer_auth(token)
                    .send()
                    .await;
            }
        }
        Ok(CloudAdminStatus {
            signed_in: false,
            username: None,
            expires_in_seconds: None,
        })
    }

    async fn call_tables(
        &self,
        manager: &StorageManager,
        local_session: &str,
        request: impl FnOnce(&reqwest::Client, &str) -> reqwest::RequestBuilder,
    ) -> Result<Value, CloudAdminError> {
        manager.require_role(local_session, "ADMIN")?;
        let token = self.token(local_session)?;
        let base = base_url(manager)?;
        let http = client()?;
        let response = request(&http, &base)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|_| network_error())?;
        let (status, body) = read_json(response).await;
        if status == 200 || status == 201 {
            return Ok(body);
        }
        if status == 401 || status == 403 {
            self.clear();
        }
        Err(map_cloud_error(status, &body, true))
    }

    pub async fn list_tables(
        &self,
        manager: &StorageManager,
        local_session: &str,
    ) -> Result<Vec<CloudTable>, CloudAdminError> {
        let body = self
            .call_tables(manager, local_session, |http, base| {
                http.get(format!("{base}/api/v1/admin/tables"))
            })
            .await?;
        serde_json::from_value(body.get("tables").cloned().unwrap_or(Value::Null))
            .map_err(|_| err("SERVER", "Danh sách bàn từ Cloud không hợp lệ."))
    }

    /// Creates a table (`table_id = None`) or updates one. Returns the table as the Cloud stored it.
    pub async fn save_table(
        &self,
        manager: &StorageManager,
        local_session: &str,
        table_id: Option<&str>,
        input: &CloudTableInput,
    ) -> Result<CloudTable, CloudAdminError> {
        let clean = validate_table_input(input)?;
        if let Some(id) = table_id {
            if id.is_empty()
                || id.len() > 64
                || !id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            {
                return Err(err(
                    "NOT_FOUND",
                    "Mã định danh bàn không hợp lệ. Hãy tải lại danh sách.",
                ));
            }
        }
        let payload = json!({ "table_code": clean.table_code, "name": clean.name,
            "sort_order": clean.sort_order, "is_active": clean.is_active });
        let body = self
            .call_tables(manager, local_session, |http, base| match table_id {
                Some(id) => http
                    .put(format!("{base}/api/v1/admin/tables/{id}"))
                    .json(&payload),
                None => http
                    .post(format!("{base}/api/v1/admin/tables"))
                    .json(&payload),
            })
            .await?;
        serde_json::from_value(body.get("table").cloned().unwrap_or(Value::Null)).map_err(|_| {
            err(
                "SERVER",
                "Cloud đã lưu nhưng trả về dữ liệu bàn không hợp lệ. Hãy tải lại danh sách.",
            )
        })
    }
    /// Active loyalty rule on the Cloud, or `None` when the owner has not set one yet.
    pub async fn get_loyalty_rule(
        &self,
        manager: &StorageManager,
        local_session: &str,
    ) -> Result<Option<CloudLoyaltyRule>, CloudAdminError> {
        let body = self
            .call_tables(manager, local_session, |http, base| {
                http.get(format!("{base}/api/v1/admin/loyalty/rules"))
            })
            .await?;
        match body.get("active") {
            None | Some(Value::Null) => Ok(None),
            Some(v) => serde_json::from_value(v.clone())
                .map(Some)
                .map_err(|_| err("SERVER", "Quy tắc tích điểm từ Cloud không hợp lệ.")),
        }
    }

    /// Saves a new loyalty rule version on the Cloud. Earlier bills keep the version they were made with.
    pub async fn save_loyalty_rule(
        &self,
        manager: &StorageManager,
        local_session: &str,
        input: &CloudLoyaltyRuleInput,
    ) -> Result<CloudLoyaltyRule, CloudAdminError> {
        validate_loyalty_rule(input)?;
        let payload = serde_json::to_value(input)
            .map_err(|_| err("INVALID_INPUT", "Quy tắc chưa hợp lệ."))?;
        let body = self
            .call_tables(manager, local_session, |http, base| {
                http.post(format!("{base}/api/v1/admin/loyalty/rules"))
                    .json(&payload)
            })
            .await?;
        serde_json::from_value(body.get("active").cloned().unwrap_or(Value::Null)).map_err(|_| {
            err(
                "SERVER",
                "Cloud đã lưu nhưng trả về quy tắc không hợp lệ. Hãy tải lại.",
            )
        })
    }
}

// Only the audited reveal endpoint may return a full phone number.
#[derive(Serialize, Deserialize)]
pub struct Member {
    pub customer_id: String,
    pub display_name: Option<String>,
    pub phone_masked: String,
}

#[derive(Serialize, Deserialize)]
pub struct CustomerRow {
    #[serde(flatten)]
    pub customer: Member,
    pub balance: i64,
    pub entry_count: u64,
}

#[derive(Serialize, Deserialize)]
pub struct PointEntry {
    pub entry_id: String,
    pub kind: String,
    pub points: i64,
    pub reason: Option<String>,
    pub order_id: Option<String>,
    pub occurred_at_epoch: i64,
}

#[derive(Serialize, Deserialize)]
pub struct CustomerDetail {
    pub customer: Member,
    pub balance: i64,
    pub ledger: Vec<PointEntry>,
}

#[derive(Serialize, Deserialize)]
pub struct PointAdjustment {
    pub customer_id: String,
    pub points: i64,
    pub reason: String,
    pub idempotency_key: String,
}

#[derive(Serialize, Deserialize)]
pub struct AdjustmentResult {
    pub status: String,
    pub balance: i64,
}

fn valid_id(id: &str, max: usize) -> bool {
    (8..=max).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

fn validate_adjustment(input: &PointAdjustment) -> Result<(), CloudAdminError> {
    if !valid_id(&input.customer_id, 128) || !valid_id(&input.idempotency_key, 64) {
        return Err(err(
            "INVALID_INPUT",
            "Mã khách hoặc mã điều chỉnh không hợp lệ.",
        ));
    }
    if input.points == 0 || !(-100_000..=100_000).contains(&input.points) {
        return Err(err(
            "INVALID_INPUT",
            "Chọn cộng hoặc trừ từ 1 đến 100.000 điểm.",
        ));
    }
    if !(5..=200).contains(&input.reason.trim().encode_utf16().count()) {
        return Err(err("INVALID_INPUT", "Nhập lý do từ 5 đến 200 ký tự."));
    }
    Ok(())
}

fn customer_error() -> CloudAdminError {
    err(
        "SERVER",
        "Phản hồi khách tích điểm không hợp lệ. Hãy tải lại.",
    )
}

fn check_member(member: &Member) -> Result<(), CloudAdminError> {
    if !valid_id(&member.customer_id, 64)
        || !member.phone_masked.contains('•')
        || member
            .phone_masked
            .bytes()
            .filter(u8::is_ascii_digit)
            .count()
            > 5
    {
        return Err(customer_error());
    }
    Ok(())
}

fn customer_query(q: &str) -> Result<String, CloudAdminError> {
    let q = q.trim();
    if q.encode_utf16().count() > 60 {
        return Err(err(
            "INVALID_INPUT",
            "Tìm theo tên hoặc số điện thoại, tối đa 60 ký tự.",
        ));
    }
    Ok(
        reqwest::Url::parse_with_params("https://localhost/", [("q", q)])
            .map_err(|_| customer_error())?
            .query()
            .unwrap_or_default()
            .to_owned(),
    )
}

impl CloudAdminSessions {
    pub async fn list_loyalty_customers(
        &self,
        manager: &StorageManager,
        local: &str,
        query: &str,
    ) -> Result<Vec<CustomerRow>, CloudAdminError> {
        let params = customer_query(query)?;
        let mut body = self
            .call_tables(manager, local, |http, base| {
                http.get(format!("{base}/api/v1/admin/loyalty/customers?{params}"))
            })
            .await?;
        let rows: Vec<CustomerRow> =
            serde_json::from_value(body["customers"].take()).map_err(|_| customer_error())?;
        for row in &rows {
            check_member(&row.customer)?;
        }
        Ok(rows)
    }

    pub async fn get_loyalty_customer(
        &self,
        manager: &StorageManager,
        local: &str,
        id: &str,
    ) -> Result<CustomerDetail, CloudAdminError> {
        if !valid_id(id, 64) {
            return Err(err("INVALID_INPUT", "Mã khách không hợp lệ."));
        }
        let body = self
            .call_tables(manager, local, |http, base| {
                http.get(format!("{base}/api/v1/admin/loyalty/customers/{id}"))
            })
            .await?;
        let detail: CustomerDetail = serde_json::from_value(body).map_err(|_| customer_error())?;
        check_member(&detail.customer)?;
        if detail.customer.customer_id != id {
            return Err(customer_error());
        }
        Ok(detail)
    }

    pub async fn reveal_loyalty_phone(
        &self,
        manager: &StorageManager,
        local: &str,
        id: &str,
    ) -> Result<String, CloudAdminError> {
        if !valid_id(id, 64) {
            return Err(err("INVALID_INPUT", "Mã khách không hợp lệ."));
        }
        let body = self
            .call_tables(manager, local, |http, base| {
                http.post(format!("{base}/api/v1/admin/loyalty/customers/{id}/reveal"))
            })
            .await?;
        body["phone"]
            .as_str()
            .filter(|p| {
                p.len() == 10 && p.starts_with('0') && p.bytes().all(|c| c.is_ascii_digit())
            })
            .map(str::to_owned)
            .ok_or_else(customer_error)
    }

    pub async fn update_loyalty_customer(
        &self,
        manager: &StorageManager,
        local: &str,
        id: &str,
        display_name: &str,
        phone: &str,
    ) -> Result<Member, CloudAdminError> {
        if !valid_id(id, 64)
            || display_name.trim().chars().count() > 60
            || phone.len() != 10
            || !phone.starts_with('0')
            || !phone.bytes().all(|c| c.is_ascii_digit())
        {
            return Err(err("INVALID_INPUT", "Kiểm tra tên và số điện thoại khách."));
        }
        let body = self
            .call_tables(manager, local, |http, base| {
                http.post(format!("{base}/api/v1/admin/loyalty/customers/{id}"))
                    .json(&json!({"display_name": display_name.trim(), "phone": phone}))
            })
            .await?;
        let member: Member =
            serde_json::from_value(body["customer"].clone()).map_err(|_| customer_error())?;
        check_member(&member)?;
        Ok(member)
    }

    pub async fn quick_purchase(
        &self,
        manager: &StorageManager,
        local: &str,
        input: &Value,
    ) -> Result<Value, CloudAdminError> {
        self.call_tables(manager, local, |http, base| {
            http.post(format!("{base}/api/v1/admin/costs/quick-purchase"))
                .json(input)
        })
        .await
    }

    pub async fn adjust_loyalty_points(
        &self,
        manager: &StorageManager,
        local: &str,
        input: &PointAdjustment,
    ) -> Result<AdjustmentResult, CloudAdminError> {
        validate_adjustment(input)?;
        let body = self
            .call_tables(manager, local, |http, base| {
                http.post(format!("{base}/api/v1/admin/loyalty/adjustments"))
                    .json(input)
            })
            .await?;
        let reply: AdjustmentResult = serde_json::from_value(body).map_err(|_| customer_error())?;
        if !matches!(reply.status.as_str(), "adjusted" | "duplicate") {
            return Err(customer_error());
        }
        Ok(reply)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn customer_search_and_identifiers_are_bounded() {
        assert_eq!(customer_query(" A&B + ").unwrap(), "q=A%26B+%2B");
        assert!(customer_query(&"á".repeat(60)).is_ok());
        assert!(customer_query(&"á".repeat(61)).is_err());
        assert!(!valid_id("../admin", 64));
        assert!(!valid_id("abc?12345", 64));
        assert!(valid_id("test-001", 64));
        assert!(!valid_id(&"a".repeat(65), 64));
        let leaked = Member {
            customer_id: "test-001".into(),
            display_name: None,
            phone_masked: "0".repeat(10),
        };
        assert!(check_member(&leaked).is_err());
    }

    #[test]
    fn customer_adjustment_matches_cloud_limits() {
        let mut change = PointAdjustment {
            customer_id: "customer-1".into(),
            idempotency_key: "change_1".into(),
            reason: "Lý do".into(),
            points: -100_000,
        };
        assert!(validate_adjustment(&change).is_ok());
        for value in [0, -100_001, 100_001, i64::MIN] {
            change.points = value;
            assert!(validate_adjustment(&change).is_err());
        }
        change.points = 100_000;
        change.reason = "a".repeat(200);
        assert!(validate_adjustment(&change).is_ok());
        for reason in [" 1234 ".to_string(), "a".repeat(201)] {
            change.reason = reason;
            assert!(validate_adjustment(&change).is_err());
        }
        change.reason = "Lý do".into();
        for key in ["too few", "1234567", "1234567!", &"a".repeat(65)] {
            change.idempotency_key = key.into();
            assert!(validate_adjustment(&change).is_err());
        }
    }

    fn input(code: &str, name: &str, order: i64) -> CloudTableInput {
        CloudTableInput {
            table_code: code.into(),
            name: name.into(),
            sort_order: order,
            is_active: true,
        }
    }

    #[test]
    fn loyalty_rule_ranges_match_the_worker() {
        let ok = CloudLoyaltyRuleInput {
            earn_unit_vnd: 10_000,
            point_value_vnd: 500,
            min_redeem_points: 20,
            max_redeem_percent: 100,
            expiry_months: 12,
        };
        assert!(validate_loyalty_rule(&ok).is_ok());
        assert!(validate_loyalty_rule(&CloudLoyaltyRuleInput {
            earn_unit_vnd: 999,
            ..ok.clone()
        })
        .is_err());
        assert!(validate_loyalty_rule(&CloudLoyaltyRuleInput {
            max_redeem_percent: 101,
            ..ok.clone()
        })
        .is_err());
        assert!(validate_loyalty_rule(&CloudLoyaltyRuleInput {
            expiry_months: 0,
            ..ok.clone()
        })
        .is_ok());
        assert!(validate_loyalty_rule(&CloudLoyaltyRuleInput {
            min_redeem_points: 0,
            ..ok
        })
        .is_err());
    }

    #[test]
    fn validates_like_the_worker() {
        let ok = validate_table_input(&input(" b01 ", " Bàn 01 ", 1)).unwrap();
        assert_eq!(
            (ok.table_code.as_str(), ok.name.as_str()),
            ("B01", "Bàn 01")
        );
        assert!(
            validate_table_input(&input("Bàn 1", "Bàn 01", 1)).is_err(),
            "accents and spaces are not allowed in the code"
        );
        assert!(validate_table_input(&input("", "Bàn 01", 1)).is_err());
        assert!(validate_table_input(&input(&"A".repeat(33), "Bàn", 1)).is_err());
        assert!(validate_table_input(&input("B01", "   ", 1)).is_err());
        assert!(validate_table_input(&input("B01", &"á".repeat(61), 1)).is_err());
        assert!(
            validate_table_input(&input("B01", &"á".repeat(60), 1)).is_ok(),
            "60 Vietnamese characters are allowed"
        );
        assert!(validate_table_input(&input("B01", "Bàn", -1)).is_err());
        assert!(validate_table_input(&input("B01", "Bàn", 10_001)).is_err());
    }

    #[test]
    fn maps_cloud_answers_to_owner_messages() {
        let none = Value::Null;
        assert_eq!(
            map_cloud_error(401, &none, false).kind,
            "INVALID_CREDENTIALS"
        );
        assert_eq!(map_cloud_error(401, &none, true).kind, "LOGIN_REQUIRED");
        assert_eq!(map_cloud_error(403, &none, true).kind, "LOGIN_REQUIRED");
        assert_eq!(map_cloud_error(429, &none, false).kind, "RATE_LIMITED");
        let dup =
            json!({ "error": "DUPLICATE_TABLE_CODE", "message": "Mã bàn \"B01\" đã tồn tại." });
        let mapped = map_cloud_error(409, &dup, true);
        assert_eq!(
            (mapped.kind.as_str(), mapped.message.as_str()),
            ("DUPLICATE_CODE", "Mã bàn \"B01\" đã tồn tại.")
        );
        assert_eq!(
            map_cloud_error(404, &json!({ "error": "TABLE_NOT_FOUND" }), true).kind,
            "NOT_FOUND"
        );
        assert_eq!(
            map_cloud_error(400, &json!({ "error": "INVALID_TABLE_PAYLOAD" }), true).kind,
            "INVALID_INPUT"
        );
        assert_eq!(map_cloud_error(500, &none, true).kind, "SERVER");
    }

    #[test]
    fn session_is_bound_to_the_local_session_and_expires() {
        let sessions = CloudAdminSessions::default();
        *sessions.0.lock().unwrap() = Some(Session {
            local_session: "local-a".into(),
            username: "owner".into(),
            token: "t".into(),
            expires_at: Instant::now() + Duration::from_secs(3600),
        });
        assert!(sessions.token("local-a").is_ok());
        assert_eq!(
            sessions.token("local-b").unwrap_err().kind,
            "LOGIN_REQUIRED",
            "another POS login must sign in again"
        );
        assert!(
            sessions.token("local-a").is_err(),
            "a different local session also drops the Cloud session"
        );
        *sessions.0.lock().unwrap() = Some(Session {
            local_session: "local-a".into(),
            username: "owner".into(),
            token: "t".into(),
            expires_at: Instant::now() + Duration::from_secs(30),
        });
        assert_eq!(
            sessions.token("local-a").unwrap_err().kind,
            "LOGIN_REQUIRED",
            "sessions close to expiry are dropped"
        );
    }
}
