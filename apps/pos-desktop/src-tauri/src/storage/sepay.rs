use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::orders::OrderStatus;
use crate::storage::payments::{ConfirmCashPaymentInput, ConfirmCashPaymentResult};
use crate::storage::repository::StorageManager;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::time::Duration;

const SEPAY_API_TOKEN_KEY: &str = "sepay_api_token";
const SEPAY_ACCOUNT_NUMBER_KEY: &str = "sepay_account_number";
const SEPAY_ENABLED_KEY: &str = "sepay_enabled";
pub const SEPAY_TRANSACTIONS_ENDPOINT: &str = "https://my.sepay.vn/userapi/transactions/list";

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct ConfigureSepayInput {
    pub enabled: bool,
    pub account_number: String,
    pub api_token: Option<String>,
    #[serde(default)]
    pub clear_token: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SepayConfigStatus {
    pub configured: bool,
    pub enabled: bool,
    pub account_number: String,
    pub token_hint: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SepayConnectionTestResult {
    pub ok: bool,
    pub message: String,
    pub recent_transaction_count: usize,
    pub latest_transaction_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct VerifySepayQrInput {
    pub order_id: String,
    pub expected_revision: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct VerifySepayQrResult {
    pub status: String,
    pub message: String,
    pub matched_reference: Option<String>,
    pub observed_amount_vnd: Option<i64>,
    pub payment: Option<ConfirmCashPaymentResult>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SepayTransaction {
    #[serde(default)]
    pub id: Value,
    #[serde(default)]
    pub account_number: Option<String>,
    #[serde(default)]
    pub transaction_date: Option<String>,
    #[serde(default)]
    pub amount_in: Value,
    #[serde(default)]
    pub amount_out: Value,
    #[serde(default)]
    pub transaction_content: Option<String>,
    #[serde(default)]
    pub reference_number: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SepayListResponse {
    #[serde(default)]
    status: Option<i64>,
    #[serde(default)]
    error: Option<Value>,
    #[serde(default)]
    transactions: Vec<SepayTransaction>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SepayMatchOutcome {
    Matched {
        bank_reference: String,
        transaction_id: String,
        amount_vnd: i64,
    },
    AmountMismatch {
        observed_amount_vnd: i64,
    },
    Pending,
}

#[derive(Debug, Clone)]
pub(crate) struct SepayRuntimeConfig {
    pub account_number: String,
    pub api_token: String,
}

#[derive(Debug, Clone)]
pub(crate) struct SepayOrderCheckSnapshot {
    pub order_id: String,
    pub order_code: String,
    pub status: OrderStatus,
    pub revision: i64,
    pub total_vnd: i64,
    pub existing_qr_payment: Option<(ConfirmCashPaymentResult, Option<String>)>,
    pub used_sepay_references: HashSet<String>,
    pub config: Option<SepayRuntimeConfig>,
}

pub fn digits_only(raw: &str) -> String {
    raw.chars().filter(|ch| ch.is_ascii_digit()).collect()
}

fn format_vnd_int(amount: i64) -> String {
    let negative = amount < 0;
    let digits = amount.unsigned_abs().to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3 + 4);
    if negative {
        out.push('-');
    }
    let len = digits.len();
    for (idx, ch) in digits.chars().enumerate() {
        if idx > 0 && (len - idx).is_multiple_of(3) {
            out.push('.');
        }
        out.push(ch);
    }
    out.push_str("\u{00A0}₫");
    out
}

pub fn mask_token(token: &str) -> String {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 4 {
        return "••••".to_string();
    }
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("••••{tail}")
}

fn value_to_id_string(value: &Value) -> Option<String> {
    match value {
        Value::String(raw) => {
            let trimmed = raw.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        Value::Number(num) => Some(num.to_string()),
        _ => None,
    }
}

pub fn parse_sepay_vnd_amount(value: &Value) -> Option<i64> {
    match value {
        Value::Number(num) => {
            if let Some(int_val) = num.as_i64() {
                return (int_val >= 0).then_some(int_val);
            }
            let repr = num.to_string();
            parse_decimal_vnd_str(&repr)
        }
        Value::String(raw) => parse_decimal_vnd_str(raw),
        _ => None,
    }
}

fn parse_decimal_vnd_str(raw: &str) -> Option<i64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return None;
    }
    if let Some((whole, frac)) = trimmed.split_once('.') {
        if whole.is_empty()
            || frac.is_empty()
            || !whole.bytes().all(|b| b.is_ascii_digit())
            || !frac.bytes().all(|b| b == b'0')
        {
            return None;
        }
        whole.parse::<i64>().ok()
    } else {
        if !trimmed.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        trimmed.parse::<i64>().ok()
    }
}

fn parse_amount_out_is_zero(value: &Value) -> bool {
    match value {
        Value::Null => true,
        other => matches!(parse_sepay_vnd_amount(other), Some(0)),
    }
}

/// Checks whether a bank transfer memo contains the exact order code as an isolated token.
/// Handles common Vietnamese bank memo formatting where hyphens/spaces may be stripped
/// (`ORD-0042`, `ORD 0042`, `ORD0042`, or `TTORD0042`), while rejecting prefix collisions
/// such as `ORD00420` or `AORD0042`.
pub fn content_contains_order_code(content: &str, order_code: &str) -> bool {
    let code_upper = order_code.trim().to_ascii_uppercase();
    let segments: Vec<&str> = code_upper
        .split(|ch: char| !ch.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect();
    if segments.is_empty() {
        return false;
    }
    let compact_len: usize = segments.iter().map(|part| part.len()).sum();
    let has_alpha = segments
        .iter()
        .any(|part| part.bytes().any(|b| b.is_ascii_alphabetic()));
    let has_digit = segments
        .iter()
        .any(|part| part.bytes().any(|b| b.is_ascii_digit()));
    if compact_len < 5 || !has_alpha || !has_digit {
        return false;
    }

    let haystack: Vec<u8> = content.to_ascii_uppercase().into_bytes();
    let first = segments[0].as_bytes();
    if haystack.len() < compact_len {
        return false;
    }

    for start in 0..haystack.len() {
        if !haystack[start..].starts_with(first) {
            continue;
        }
        let valid_left_boundary = start == 0
            || !haystack[start - 1].is_ascii_alphanumeric()
            || (start >= 2
                && &haystack[start - 2..start] == b"TT"
                && (start == 2 || !haystack[start - 3].is_ascii_alphanumeric()));
        if !valid_left_boundary {
            continue;
        }

        let mut cursor = start + first.len();
        let mut matched_all = true;
        for segment in &segments[1..] {
            while cursor < haystack.len() && matches!(haystack[cursor], b'-' | b' ' | b'_' | b'.') {
                cursor += 1;
            }
            let seg_bytes = segment.as_bytes();
            if !haystack[cursor..].starts_with(seg_bytes) {
                matched_all = false;
                break;
            }
            cursor += seg_bytes.len();
        }
        if !matched_all {
            continue;
        }
        let valid_right_boundary =
            cursor == haystack.len() || !haystack[cursor].is_ascii_alphanumeric();
        if valid_right_boundary {
            return true;
        }
    }

    false
}

pub fn evaluate_sepay_transactions(
    transactions: &[SepayTransaction],
    expected_account_digits: &str,
    expected_amount_vnd: i64,
    order_code: &str,
    used_references: &HashSet<String>,
) -> SepayMatchOutcome {
    if expected_account_digits.is_empty() || expected_amount_vnd <= 0 {
        return SepayMatchOutcome::Pending;
    }

    let mut observed_mismatch: Option<i64> = None;

    for tx in transactions {
        let Some(tx_id) = value_to_id_string(&tx.id) else {
            continue;
        };
        let bank_reference = format!("SEPAY:{tx_id}");
        if bank_reference.len() > 128 || used_references.contains(&bank_reference) {
            continue;
        }
        let Some(ref acct) = tx.account_number else {
            continue;
        };
        if digits_only(acct) != expected_account_digits {
            continue;
        }
        if !parse_amount_out_is_zero(&tx.amount_out) {
            continue;
        }
        let Some(amount_in) = parse_sepay_vnd_amount(&tx.amount_in) else {
            continue;
        };
        if amount_in <= 0 {
            continue;
        }
        let Some(ref content) = tx.transaction_content else {
            continue;
        };
        if !content_contains_order_code(content, order_code) {
            continue;
        }
        if amount_in == expected_amount_vnd {
            return SepayMatchOutcome::Matched {
                bank_reference,
                transaction_id: tx_id,
                amount_vnd: amount_in,
            };
        }
        if observed_mismatch.is_none() {
            observed_mismatch = Some(amount_in);
        }
    }

    match observed_mismatch {
        Some(observed_amount_vnd) => SepayMatchOutcome::AmountMismatch {
            observed_amount_vnd,
        },
        None => SepayMatchOutcome::Pending,
    }
}

pub async fn fetch_sepay_transactions_from_url(
    base_url: &str,
    api_token: &str,
    account_number: &str,
    limit: usize,
) -> Result<Vec<SepayTransaction>, StorageError> {
    let mut url = reqwest::Url::parse(base_url)
        .map_err(|_| StorageError::ValidationFailed("Địa chỉ API SePay không hợp lệ.".into()))?;
    let is_local_http =
        url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
    if url.scheme() != "https" && !is_local_http {
        return Err(StorageError::ValidationFailed(
            "Kết nối SePay bắt buộc dùng HTTPS.".into(),
        ));
    }
    {
        let mut pairs = url.query_pairs_mut();
        if !account_number.is_empty() {
            pairs.append_pair("account_number", account_number);
        }
        pairs.append_pair("limit", &limit.to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| {
            StorageError::QueryFailed("Không khởi tạo được kết nối HTTPS tới SePay.".into())
        })?;

    let response = client
        .get(url)
        .bearer_auth(api_token)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|_| {
            StorageError::QueryFailed(
                "Không kết nối được tới máy chủ SePay. Kiểm tra mạng Internet của máy POS.".into(),
            )
        })?;

    let status_code = response.status();
    if status_code == reqwest::StatusCode::UNAUTHORIZED
        || status_code == reqwest::StatusCode::FORBIDDEN
    {
        return Err(StorageError::ValidationFailed(
            "API Token SePay không hợp lệ hoặc đã hết hạn (HTTP 401/403). Vào Cài đặt quán để kiểm tra lại."
                .into(),
        ));
    }
    if status_code == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err(StorageError::QueryFailed(
            "SePay đang giới hạn tần suất truy vấn (429). Vui lòng chờ vài giây rồi thử lại."
                .into(),
        ));
    }
    if !status_code.is_success() {
        return Err(StorageError::QueryFailed(format!(
            "Máy chủ SePay trả lỗi HTTP {}. Vui lòng thử lại sau.",
            status_code.as_u16()
        )));
    }

    let payload: SepayListResponse = response.json().await.map_err(|_| {
        StorageError::QueryFailed("Phản hồi JSON từ SePay không đúng định dạng dự kiến.".into())
    })?;

    if let Some(api_status) = payload.status {
        if api_status != 200 {
            return Err(StorageError::QueryFailed(format!(
                "SePay từ chối yêu cầu (mã {api_status}). Kiểm tra lại cấu hình tài khoản ngân hàng trên SePay."
            )));
        }
    }
    if let Some(error_val) = payload.error {
        if !error_val.is_null() {
            return Err(StorageError::QueryFailed(
                "SePay báo lỗi khi đọc danh sách giao dịch. Kiểm tra lại API Token và số tài khoản."
                    .into(),
            ));
        }
    }

    Ok(payload.transactions)
}

fn read_meta_value(conn: &rusqlite::Connection, key: &str) -> Result<Option<String>, StorageError> {
    conn.query_row(
        "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|err| map_rusqlite_error(err, "Read app_metadata for SePay"))
}

fn upsert_meta_value(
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
    .map_err(|err| map_rusqlite_error(err, "Write app_metadata for SePay"))?;
    Ok(())
}

impl StorageManager {
    pub fn get_sepay_status(&self, session_token: &str) -> Result<SepayConfigStatus, StorageError> {
        self.require_role(session_token, "STAFF")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let token = read_meta_value(&conn, SEPAY_API_TOKEN_KEY)?.unwrap_or_default();
        let account_number = read_meta_value(&conn, SEPAY_ACCOUNT_NUMBER_KEY)?.unwrap_or_default();
        let enabled_raw = read_meta_value(&conn, SEPAY_ENABLED_KEY)?.unwrap_or_default();
        let has_token = !token.trim().is_empty();
        let configured = has_token && !account_number.trim().is_empty();
        let enabled = configured && enabled_raw.trim() == "1";

        Ok(SepayConfigStatus {
            configured,
            enabled,
            account_number,
            token_hint: mask_token(&token),
        })
    }

    pub fn configure_sepay(
        &self,
        session_token: &str,
        input: ConfigureSepayInput,
    ) -> Result<SepayConfigStatus, StorageError> {
        self.require_role(session_token, "ADMIN")?;

        let cleaned_account = digits_only(&input.account_number);
        let new_token = input
            .api_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        if let Some(token) = new_token {
            if !(16..=512).contains(&token.len())
                || token
                    .bytes()
                    .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
            {
                return Err(StorageError::ValidationFailed(
                    "API Token SePay phải có 16–512 ký tự và không chứa khoảng trắng.".into(),
                ));
            }
        }

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin configure SePay transaction"))?;

        let existing_token = read_meta_value(&tx, SEPAY_API_TOKEN_KEY)?.unwrap_or_default();
        let effective_token = if input.clear_token {
            String::new()
        } else if let Some(token) = new_token {
            token.to_string()
        } else {
            existing_token
        };

        if input.enabled {
            if effective_token.trim().is_empty() {
                return Err(StorageError::ValidationFailed(
                    "Vui lòng nhập API Token SePay trước khi bật xác nhận chuyển khoản tự động."
                        .into(),
                ));
            }
            if !(6..=24).contains(&cleaned_account.len()) {
                return Err(StorageError::ValidationFailed(
                    "Số tài khoản ngân hàng nhận tiền phải gồm 6–24 chữ số.".into(),
                ));
            }
        } else if !cleaned_account.is_empty() && !(6..=24).contains(&cleaned_account.len()) {
            return Err(StorageError::ValidationFailed(
                "Số tài khoản ngân hàng nhận tiền phải gồm 6–24 chữ số.".into(),
            ));
        }

        if input.clear_token {
            tx.execute(
                "DELETE FROM app_metadata WHERE meta_key = ?1",
                params![SEPAY_API_TOKEN_KEY],
            )
            .map_err(|err| map_rusqlite_error(err, "Clear SePay API token"))?;
        } else if let Some(token) = new_token {
            upsert_meta_value(&tx, SEPAY_API_TOKEN_KEY, token)?;
        }

        upsert_meta_value(&tx, SEPAY_ACCOUNT_NUMBER_KEY, &cleaned_account)?;
        let enabled_flag = if input.enabled && !input.clear_token {
            "1"
        } else {
            "0"
        };
        upsert_meta_value(&tx, SEPAY_ENABLED_KEY, enabled_flag)?;

        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit SePay configuration"))?;

        let configured = !effective_token.trim().is_empty() && !cleaned_account.is_empty();
        Ok(SepayConfigStatus {
            configured,
            enabled: configured && enabled_flag == "1",
            account_number: cleaned_account,
            token_hint: mask_token(&effective_token),
        })
    }

    pub(crate) fn load_sepay_runtime_config_for_admin(
        &self,
        session_token: &str,
    ) -> Result<SepayRuntimeConfig, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let api_token = read_meta_value(&conn, SEPAY_API_TOKEN_KEY)?.unwrap_or_default();
        let account_number = read_meta_value(&conn, SEPAY_ACCOUNT_NUMBER_KEY)?.unwrap_or_default();

        if api_token.trim().is_empty() || account_number.trim().is_empty() {
            return Err(StorageError::ValidationFailed(
                "Chưa lưu API Token SePay hoặc số tài khoản ngân hàng. Hãy nhập và nhấn Lưu cài đặt trước khi kiểm tra."
                    .into(),
            ));
        }

        Ok(SepayRuntimeConfig {
            account_number,
            api_token,
        })
    }

    pub(crate) fn prepare_sepay_order_check(
        &self,
        session_token: &str,
        order_id: &str,
    ) -> Result<SepayOrderCheckSnapshot, StorageError> {
        self.require_role(session_token, "STAFF")?;
        let trimmed_order_id = order_id.trim();
        if trimmed_order_id.is_empty() {
            return Err(StorageError::ValidationFailed(
                "Đơn hàng cần được lưu trước khi kiểm tra chuyển khoản SePay.".into(),
            ));
        }

        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let api_token = read_meta_value(&conn, SEPAY_API_TOKEN_KEY)?.unwrap_or_default();
        let account_number = read_meta_value(&conn, SEPAY_ACCOUNT_NUMBER_KEY)?.unwrap_or_default();
        let enabled = read_meta_value(&conn, SEPAY_ENABLED_KEY)?
            .map(|v| v.trim() == "1")
            .unwrap_or(false);

        let config = if enabled && !api_token.trim().is_empty() && !account_number.trim().is_empty()
        {
            Some(SepayRuntimeConfig {
                account_number,
                api_token,
            })
        } else {
            None
        };

        let row: Option<(String, String, i64, i64)> = conn
            .query_row(
                "SELECT order_code, status, revision, total_vnd FROM orders WHERE order_id = ?1",
                params![trimmed_order_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Read order for SePay check"))?;
        let Some((order_code, status_raw, revision, total_vnd)) = row else {
            return Err(StorageError::NotFound(format!(
                "Không tìm thấy đơn hàng '{trimmed_order_id}'."
            )));
        };
        let status = OrderStatus::parse(&status_raw)?;

        let existing_qr_payment = if status == OrderStatus::Paid {
            conn.query_row(
                "SELECT p.payment_id, p.order_id, o.revision, p.amount_vnd, p.tendered_vnd,
                        p.change_vnd, l.event_id, x.status, m.bank_reference
                 FROM confirmed_payments p
                 JOIN orders o ON o.order_id = p.order_id
                 JOIN financial_ledger_entries l ON l.payment_id = p.payment_id
                 JOIN sync_outbox x ON x.event_id = l.event_id
                 LEFT JOIN manual_qr_confirmations m ON m.payment_id = p.payment_id
                 WHERE p.order_id = ?1 AND p.method = 'BANK_TRANSFER_QR' AND p.status = 'CONFIRMED'
                 ORDER BY p.created_at DESC
                 LIMIT 1",
                params![trimmed_order_id],
                |r| {
                    Ok((
                        ConfirmCashPaymentResult {
                            payment_id: r.get(0)?,
                            order_id: r.get(1)?,
                            order_revision: r.get(2)?,
                            amount_vnd: r.get(3)?,
                            tendered_vnd: r.get(4)?,
                            change_vnd: r.get(5)?,
                            ledger_event_id: r.get(6)?,
                            outbox_status: r.get(7)?,
                            auto_print_status: None,
                            auto_print_error: None,
                            label_count: None,
                            label_queue_error: None,
                        },
                        r.get::<_, Option<String>>(8)?,
                    ))
                },
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Lookup existing QR payment for order"))?
        } else {
            None
        };

        let mut stmt = conn
            .prepare(
                "SELECT bank_reference FROM manual_qr_confirmations WHERE bank_reference LIKE 'SEPAY:%'",
            )
            .map_err(|err| map_rusqlite_error(err, "Prepare used SePay reference lookup"))?;
        let refs = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|err| map_rusqlite_error(err, "Query used SePay references"))?
            .collect::<Result<HashSet<String>, _>>()
            .map_err(|err| map_rusqlite_error(err, "Collect used SePay references"))?;

        Ok(SepayOrderCheckSnapshot {
            order_id: trimmed_order_id.to_string(),
            order_code,
            status,
            revision,
            total_vnd,
            existing_qr_payment,
            used_sepay_references: refs,
            config,
        })
    }

    pub async fn verify_sepay_qr_payment_with_endpoint(
        &self,
        session_token: &str,
        input: VerifySepayQrInput,
        endpoint: &str,
    ) -> Result<VerifySepayQrResult, StorageError> {
        let snapshot = self.prepare_sepay_order_check(session_token, &input.order_id)?;

        if snapshot.status == OrderStatus::Paid {
            if let Some((payment, matched_ref)) = snapshot.existing_qr_payment {
                return Ok(VerifySepayQrResult {
                    status: "CONFIRMED".to_string(),
                    message: format!(
                        "Đơn {} đã được xác nhận thanh toán QR.",
                        snapshot.order_code
                    ),
                    matched_reference: matched_ref,
                    observed_amount_vnd: Some(payment.amount_vnd),
                    payment: Some(payment),
                });
            }
            return Err(StorageError::InvalidStateTransition {
                from: "PAID".to_string(),
                to: "PAID".to_string(),
            });
        }

        if !matches!(snapshot.status, OrderStatus::Draft | OrderStatus::Open) {
            return Err(StorageError::InvalidStateTransition {
                from: snapshot.status.as_str().to_string(),
                to: "PAID".to_string(),
            });
        }
        if snapshot.revision != input.expected_revision {
            return Err(StorageError::RevisionConflict {
                expected: input.expected_revision,
                actual: snapshot.revision,
            });
        }

        let Some(config) = snapshot.config else {
            return Ok(VerifySepayQrResult {
                status: "NOT_CONFIGURED".to_string(),
                message:
                    "Chưa cấu hình SePay API Token. Quản trị viên hãy vào Cài đặt quán để kích hoạt xác nhận tự động."
                        .to_string(),
                matched_reference: None,
                observed_amount_vnd: None,
                payment: None,
            });
        };

        let transactions = fetch_sepay_transactions_from_url(
            endpoint,
            &config.api_token,
            &config.account_number,
            20,
        )
        .await?;

        match evaluate_sepay_transactions(
            &transactions,
            &config.account_number,
            snapshot.total_vnd,
            &snapshot.order_code,
            &snapshot.used_sepay_references,
        ) {
            SepayMatchOutcome::Matched {
                bank_reference,
                transaction_id,
                amount_vnd,
            } => {
                let idempotency_key = format!("sepay:{}:{transaction_id}", snapshot.order_id);
                let payment = self.confirm_verified_qr_payment(
                    session_token,
                    ConfirmCashPaymentInput {
                        order_id: snapshot.order_id,
                        expected_revision: snapshot.revision,
                        tendered_vnd: amount_vnd,
                        idempotency_key,
                    },
                    &bank_reference,
                )?;
                Ok(VerifySepayQrResult {
                    status: "CONFIRMED".to_string(),
                    message: format!(
                        "SePay đã xác nhận nhận đúng {} cho đơn {} (mã GD {}).",
                        format_vnd_int(amount_vnd),
                        snapshot.order_code,
                        bank_reference
                    ),
                    matched_reference: Some(bank_reference),
                    observed_amount_vnd: Some(amount_vnd),
                    payment: Some(payment),
                })
            }
            SepayMatchOutcome::AmountMismatch {
                observed_amount_vnd,
            } => Ok(VerifySepayQrResult {
                status: "AMOUNT_MISMATCH".to_string(),
                message: format!(
                    "SePay ghi nhận chuyển khoản có mã đơn {} nhưng số tiền ({}) không khớp tổng đơn ({}). Đơn chưa được đánh dấu đã thanh toán.",
                    snapshot.order_code,
                    format_vnd_int(observed_amount_vnd),
                    format_vnd_int(snapshot.total_vnd)
                ),
                matched_reference: None,
                observed_amount_vnd: Some(observed_amount_vnd),
                payment: None,
            }),
            SepayMatchOutcome::Pending => Ok(VerifySepayQrResult {
                status: "PENDING".to_string(),
                message: format!(
                    "Chưa thấy giao dịch khớp STK {}, số tiền và mã {} trên SePay.",
                    config.account_number, snapshot.order_code
                ),
                matched_reference: None,
                observed_amount_vnd: None,
                payment: None,
            }),
        }
    }

    pub async fn test_sepay_connection_with_endpoint(
        &self,
        session_token: &str,
        endpoint: &str,
    ) -> Result<SepayConnectionTestResult, StorageError> {
        let config = self.load_sepay_runtime_config_for_admin(session_token)?;
        let transactions = fetch_sepay_transactions_from_url(
            endpoint,
            &config.api_token,
            &config.account_number,
            5,
        )
        .await?;
        let latest_transaction_date = transactions
            .first()
            .and_then(|tx| tx.transaction_date.clone());
        let count = transactions.len();
        let message = if count > 0 {
            format!(
                "Kết nối SePay thành công cho STK {}. Đọc được {count} giao dịch gần nhất.",
                config.account_number
            )
        } else {
            format!(
                "Kết nối SePay thành công cho STK {} (chưa có giao dịch gần đây).",
                config.account_number
            )
        };
        Ok(SepayConnectionTestResult {
            ok: true,
            message,
            recent_transaction_count: count,
            latest_transaction_date,
        })
    }
}
