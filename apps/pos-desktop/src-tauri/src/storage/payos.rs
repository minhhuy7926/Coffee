use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::orders::OrderStatus;
use crate::storage::payments::{ConfirmCashPaymentInput, ConfirmCashPaymentResult};
use crate::storage::repository::StorageManager;
use crate::storage::sepay::mask_token;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const PAYOS_ENABLED_KEY: &str = "payos_enabled";
const PAYOS_CLIENT_ID_KEY: &str = "payos_client_id";
const PAYOS_API_KEY_KEY: &str = "payos_api_key";
const PAYOS_CHECKSUM_KEY_KEY: &str = "payos_checksum_key";
const PAYOS_LINK_KEY_PREFIX: &str = "payos_link:";
const PAYOS_RETURN_URL: &str = "https://brewpos.local/payos/return";
const PAYOS_CANCEL_URL: &str = "https://brewpos.local/payos/cancel";
const PAYOS_LINK_TTL_SECS: i64 = 15 * 60;
pub const PAYOS_PAYMENT_REQUESTS_ENDPOINT: &str =
    "https://api-merchant.payos.vn/v2/payment-requests";

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct ConfigurePayosInput {
    pub enabled: bool,
    pub client_id: Option<String>,
    pub api_key: Option<String>,
    pub checksum_key: Option<String>,
    #[serde(default)]
    pub clear_credentials: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PayosConfigStatus {
    pub configured: bool,
    pub enabled: bool,
    pub client_id_hint: String,
    pub api_key_hint: String,
    pub checksum_key_hint: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PayosConnectionTestResult {
    pub ok: bool,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct CreatePayosQrInput {
    pub order_id: String,
    pub expected_revision: i64,
    #[serde(default)]
    pub force_new: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct PayosQrPaymentLink {
    pub order_id: String,
    pub order_code: String,
    pub payos_order_code: i64,
    pub payment_link_id: String,
    pub bin: String,
    pub account_number: String,
    pub account_name: String,
    pub amount_vnd: i64,
    pub description: String,
    pub qr_code: String,
    pub checkout_url: String,
    pub expired_at: i64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct VerifyPayosQrInput {
    pub order_id: String,
    pub expected_revision: i64,
    pub payos_order_code: Option<i64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct VerifyPayosQrResult {
    pub status: String,
    pub message: String,
    pub matched_reference: Option<String>,
    pub observed_amount_vnd: Option<i64>,
    pub payment: Option<ConfirmCashPaymentResult>,
}

#[derive(Debug, Clone)]
pub(crate) struct PayosRuntimeConfig {
    pub client_id: String,
    pub api_key: String,
    pub checksum_key: String,
}

#[derive(Debug, Deserialize)]
struct PayosEnvelope<T> {
    #[serde(default)]
    code: String,
    #[serde(default)]
    desc: String,
    #[serde(default)]
    data: Option<T>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PayosCreateLinkData {
    #[serde(default)]
    bin: String,
    #[serde(default)]
    account_number: String,
    #[serde(default)]
    account_name: String,
    #[serde(default)]
    amount: i64,
    #[serde(default)]
    description: String,
    #[serde(default)]
    order_code: i64,
    #[serde(default)]
    payment_link_id: String,
    #[serde(default)]
    checkout_url: String,
    #[serde(default)]
    qr_code: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PayosPaymentTx {
    #[serde(default)]
    reference: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PayosPaymentInfoData {
    #[serde(default)]
    id: String,
    #[serde(default)]
    order_code: i64,
    #[serde(default)]
    amount: i64,
    #[serde(default)]
    amount_paid: i64,
    #[serde(default)]
    amount_remaining: i64,
    #[serde(default)]
    status: String,
    #[serde(default)]
    transactions: Vec<PayosPaymentTx>,
}

/// RFC 2104 HMAC-SHA256 returning lowercase 64-char hex string.
pub fn hmac_sha256_hex(key: &[u8], message: &[u8]) -> String {
    const BLOCK_SIZE: usize = 64;
    let mut key_block = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let digest = Sha256::digest(key);
        key_block[..digest.len()].copy_from_slice(&digest);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }

    let mut i_key_pad = [0x36u8; BLOCK_SIZE];
    let mut o_key_pad = [0x5cu8; BLOCK_SIZE];
    for idx in 0..BLOCK_SIZE {
        i_key_pad[idx] ^= key_block[idx];
        o_key_pad[idx] ^= key_block[idx];
    }

    let mut inner = Sha256::new();
    inner.update(i_key_pad);
    inner.update(message);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(o_key_pad);
    outer.update(inner_hash);
    format!("{:x}", outer.finalize())
}

/// Computes the exact payOS v2 payment-request signature over sorted parameters:
/// `amount=$amount&cancelUrl=$cancelUrl&description=$description&orderCode=$orderCode&returnUrl=$returnUrl`
pub fn compute_payos_create_signature(
    checksum_key: &str,
    amount: i64,
    cancel_url: &str,
    description: &str,
    order_code: i64,
    return_url: &str,
) -> String {
    let data = format!(
        "amount={amount}&cancelUrl={cancel_url}&description={description}&orderCode={order_code}&returnUrl={return_url}"
    );
    hmac_sha256_hex(checksum_key.as_bytes(), data.as_bytes())
}

/// Compact ASCII transfer description strictly <= 9 chars so it works on all payOS bank channels
/// (including standard linked personal accounts that enforce a 9-char memo cap).
pub fn format_payos_description(order_code: &str) -> String {
    let compact: String = order_code
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .map(|ch| ch.to_ascii_uppercase())
        .take(9)
        .collect();
    if compact.is_empty() {
        "BREWPOS".to_string()
    } else {
        compact
    }
}

fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_secs()).unwrap_or(0))
        .unwrap_or(0)
}

fn generate_payos_order_code() -> i64 {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(1);
    // Keep strictly within positive JS safe integer range (<= 9_007_199_254_740_991)
    i64::try_from(ms % 9_000_000_000_000_000u128).unwrap_or(1)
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

fn validate_secret_field(
    label: &str,
    value: &str,
    min_len: usize,
    max_len: usize,
) -> Result<(), StorageError> {
    if !(min_len..=max_len).contains(&value.len())
        || value
            .bytes()
            .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
    {
        return Err(StorageError::ValidationFailed(format!(
            "{label} phải có {min_len}–{max_len} ký tự và không chứa khoảng trắng."
        )));
    }
    Ok(())
}

fn validate_payos_endpoint(base_url: &str) -> Result<reqwest::Url, StorageError> {
    let url = reqwest::Url::parse(base_url)
        .map_err(|_| StorageError::ValidationFailed("Địa chỉ API payOS không hợp lệ.".into()))?;
    let is_local_http =
        url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
    if url.scheme() != "https" && !is_local_http {
        return Err(StorageError::ValidationFailed(
            "Kết nối payOS bắt buộc dùng HTTPS.".into(),
        ));
    }
    Ok(url)
}

fn build_payos_http_client() -> Result<reqwest::Client, StorageError> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| {
            StorageError::QueryFailed("Không khởi tạo được kết nối HTTPS tới payOS.".into())
        })
}

fn read_meta_value(conn: &rusqlite::Connection, key: &str) -> Result<Option<String>, StorageError> {
    conn.query_row(
        "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|err| map_rusqlite_error(err, "Read app_metadata for payOS"))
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
    .map_err(|err| map_rusqlite_error(err, "Write app_metadata for payOS"))?;
    Ok(())
}

fn link_cache_key(order_id: &str, revision: i64) -> String {
    format!("{PAYOS_LINK_KEY_PREFIX}{order_id}:{revision}")
}

impl StorageManager {
    pub fn get_payos_status(&self, session_token: &str) -> Result<PayosConfigStatus, StorageError> {
        self.require_role(session_token, "STAFF")?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let client_id = read_meta_value(&conn, PAYOS_CLIENT_ID_KEY)?.unwrap_or_default();
        let api_key = read_meta_value(&conn, PAYOS_API_KEY_KEY)?.unwrap_or_default();
        let checksum_key = read_meta_value(&conn, PAYOS_CHECKSUM_KEY_KEY)?.unwrap_or_default();
        let enabled_raw = read_meta_value(&conn, PAYOS_ENABLED_KEY)?.unwrap_or_default();
        let configured = !client_id.trim().is_empty()
            && !api_key.trim().is_empty()
            && !checksum_key.trim().is_empty();
        let enabled = configured && enabled_raw.trim() == "1";

        Ok(PayosConfigStatus {
            configured,
            enabled,
            client_id_hint: mask_token(&client_id),
            api_key_hint: mask_token(&api_key),
            checksum_key_hint: mask_token(&checksum_key),
        })
    }

    pub fn configure_payos(
        &self,
        session_token: &str,
        input: ConfigurePayosInput,
    ) -> Result<PayosConfigStatus, StorageError> {
        self.require_role(session_token, "ADMIN")?;

        let new_client_id = input
            .client_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let new_api_key = input
            .api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let new_checksum_key = input
            .checksum_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        if let Some(val) = new_client_id {
            validate_secret_field("Client ID payOS", val, 8, 128)?;
        }
        if let Some(val) = new_api_key {
            validate_secret_field("API Key payOS", val, 16, 256)?;
        }
        if let Some(val) = new_checksum_key {
            validate_secret_field("Checksum Key payOS", val, 32, 256)?;
        }

        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin configure payOS transaction"))?;

        let existing_client_id = read_meta_value(&tx, PAYOS_CLIENT_ID_KEY)?.unwrap_or_default();
        let existing_api_key = read_meta_value(&tx, PAYOS_API_KEY_KEY)?.unwrap_or_default();
        let existing_checksum_key =
            read_meta_value(&tx, PAYOS_CHECKSUM_KEY_KEY)?.unwrap_or_default();

        let eff_client_id = if input.clear_credentials {
            String::new()
        } else {
            new_client_id
                .map(str::to_string)
                .unwrap_or(existing_client_id)
        };
        let eff_api_key = if input.clear_credentials {
            String::new()
        } else {
            new_api_key.map(str::to_string).unwrap_or(existing_api_key)
        };
        let eff_checksum_key = if input.clear_credentials {
            String::new()
        } else {
            new_checksum_key
                .map(str::to_string)
                .unwrap_or(existing_checksum_key)
        };

        let configured = !eff_client_id.trim().is_empty()
            && !eff_api_key.trim().is_empty()
            && !eff_checksum_key.trim().is_empty();

        if input.enabled && !configured {
            return Err(StorageError::ValidationFailed(
                "Vui lòng nhập đầy đủ Client ID, API Key và Checksum Key từ my.payos.vn trước khi bật payOS."
                    .into(),
            ));
        }

        if input.clear_credentials {
            for key in [
                PAYOS_CLIENT_ID_KEY,
                PAYOS_API_KEY_KEY,
                PAYOS_CHECKSUM_KEY_KEY,
            ] {
                tx.execute("DELETE FROM app_metadata WHERE meta_key = ?1", params![key])
                    .map_err(|err| map_rusqlite_error(err, "Clear payOS credentials"))?;
            }
        } else {
            if let Some(val) = new_client_id {
                upsert_meta_value(&tx, PAYOS_CLIENT_ID_KEY, val)?;
            }
            if let Some(val) = new_api_key {
                upsert_meta_value(&tx, PAYOS_API_KEY_KEY, val)?;
            }
            if let Some(val) = new_checksum_key {
                upsert_meta_value(&tx, PAYOS_CHECKSUM_KEY_KEY, val)?;
            }
        }

        let enabled_flag = if input.enabled && !input.clear_credentials {
            "1"
        } else {
            "0"
        };
        upsert_meta_value(&tx, PAYOS_ENABLED_KEY, enabled_flag)?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit payOS configuration"))?;

        Ok(PayosConfigStatus {
            configured,
            enabled: configured && enabled_flag == "1",
            client_id_hint: mask_token(&eff_client_id),
            api_key_hint: mask_token(&eff_api_key),
            checksum_key_hint: mask_token(&eff_checksum_key),
        })
    }

    fn load_payos_runtime_config(
        &self,
        require_enabled: bool,
    ) -> Result<Option<PayosRuntimeConfig>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let client_id = read_meta_value(&conn, PAYOS_CLIENT_ID_KEY)?.unwrap_or_default();
        let api_key = read_meta_value(&conn, PAYOS_API_KEY_KEY)?.unwrap_or_default();
        let checksum_key = read_meta_value(&conn, PAYOS_CHECKSUM_KEY_KEY)?.unwrap_or_default();
        let enabled = read_meta_value(&conn, PAYOS_ENABLED_KEY)?
            .map(|v| v.trim() == "1")
            .unwrap_or(false);

        let configured = !client_id.trim().is_empty()
            && !api_key.trim().is_empty()
            && !checksum_key.trim().is_empty();
        if !configured || (require_enabled && !enabled) {
            return Ok(None);
        }

        Ok(Some(PayosRuntimeConfig {
            client_id,
            api_key,
            checksum_key,
        }))
    }

    fn load_cached_payos_link(
        &self,
        order_id: &str,
        revision: i64,
    ) -> Result<Option<PayosQrPaymentLink>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let raw = read_meta_value(&conn, &link_cache_key(order_id, revision))?;
        let Some(json) = raw else {
            return Ok(None);
        };
        Ok(serde_json::from_str::<PayosQrPaymentLink>(&json).ok())
    }

    fn save_cached_payos_link(
        &self,
        order_id: &str,
        revision: i64,
        link: &PayosQrPaymentLink,
    ) -> Result<(), StorageError> {
        let encoded = serde_json::to_string(link).map_err(|err| {
            StorageError::QueryFailed(format!("Serialize payOS link cache: {err}"))
        })?;
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin save payOS link cache"))?;
        upsert_meta_value(&tx, &link_cache_key(order_id, revision), &encoded)?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit payOS link cache"))?;
        Ok(())
    }

    fn delete_cached_payos_link(&self, order_id: &str, revision: i64) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "DELETE FROM app_metadata WHERE meta_key = ?1",
            params![link_cache_key(order_id, revision)],
        )
        .map_err(|err| map_rusqlite_error(err, "Delete payOS link cache"))?;
        Ok(())
    }

    pub async fn test_payos_connection_with_endpoint(
        &self,
        session_token: &str,
        endpoint: &str,
    ) -> Result<PayosConnectionTestResult, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let Some(config) = self.load_payos_runtime_config(false)? else {
            return Err(StorageError::ValidationFailed(
                "Chưa lưu đủ Client ID, API Key và Checksum Key payOS. Hãy nhập và nhấn Lưu cài đặt trước."
                    .into(),
            ));
        };

        let base = validate_payos_endpoint(endpoint)?;
        let probe_url = format!("{}/0", base.as_str().trim_end_matches('/'));
        let client = build_payos_http_client()?;

        let response = client
            .get(&probe_url)
            .header("x-client-id", &config.client_id)
            .header("x-api-key", &config.api_key)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| {
                StorageError::QueryFailed(
                    "Không kết nối được tới máy chủ payOS. Kiểm tra mạng Internet của máy POS."
                        .into(),
                )
            })?;

        let status = response.status();
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err(StorageError::ValidationFailed(
                "Client ID hoặc API Key payOS không hợp lệ (HTTP 401/403). Kiểm tra lại trong mục Kênh thanh toán trên my.payos.vn."
                    .into(),
            ));
        }

        if status.is_success() || status == reqwest::StatusCode::NOT_FOUND {
            let body = response
                .json::<PayosEnvelope<serde_json::Value>>()
                .await
                .ok();
            if let Some(ref env) = body {
                if env.code == "401" || env.code == "403" {
                    return Err(StorageError::ValidationFailed(
                        "Client ID hoặc API Key payOS không hợp lệ. Kiểm tra lại trên my.payos.vn."
                            .into(),
                    ));
                }
            }
            return Ok(PayosConnectionTestResult {
                ok: true,
                message:
                    "Kết nối payOS thành công! Client ID và API Key hợp lệ (Checksum Key sẽ được payOS đối chiếu khi tạo mã QR thanh toán)."
                        .into(),
            });
        }

        Err(StorageError::QueryFailed(format!(
            "Máy chủ payOS trả lỗi HTTP {}. Vui lòng thử lại sau.",
            status.as_u16()
        )))
    }

    pub async fn create_payos_qr_link_with_endpoint(
        &self,
        session_token: &str,
        input: CreatePayosQrInput,
        endpoint: &str,
    ) -> Result<PayosQrPaymentLink, StorageError> {
        self.require_role(session_token, "STAFF")?;
        let Some(config) = self.load_payos_runtime_config(true)? else {
            return Err(StorageError::ValidationFailed(
                "Chưa bật payOS trong Cài đặt quán. Quản trị viên hãy cấu hình Client ID, API Key và Checksum Key."
                    .into(),
            ));
        };

        let order_id = input.order_id.trim();
        if order_id.is_empty() {
            return Err(StorageError::ValidationFailed(
                "Đơn hàng cần được lưu trước khi tạo mã QR payOS.".into(),
            ));
        }

        let (order_code, status, revision, total_vnd) = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let row: Option<(String, String, i64, i64)> = conn
                .query_row(
                    "SELECT order_code, status, revision, total_vnd FROM orders WHERE order_id = ?1",
                    params![order_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()
                .map_err(|err| map_rusqlite_error(err, "Read order for payOS link"))?;
            let Some((code, status_raw, rev, total)) = row else {
                return Err(StorageError::NotFound(format!(
                    "Không tìm thấy đơn hàng '{order_id}'."
                )));
            };
            (code, OrderStatus::parse(&status_raw)?, rev, total)
        };

        if !matches!(status, OrderStatus::Draft | OrderStatus::Open) {
            return Err(StorageError::InvalidStateTransition {
                from: status.as_str().to_string(),
                to: "PAID".to_string(),
            });
        }
        if revision != input.expected_revision {
            return Err(StorageError::RevisionConflict {
                expected: input.expected_revision,
                actual: revision,
            });
        }
        if total_vnd < 2_000 {
            return Err(StorageError::ValidationFailed(
                "payOS yêu cầu số tiền chuyển khoản tối thiểu 2.000 ₫.".into(),
            ));
        }

        let now = now_unix_secs();
        if !input.force_new {
            if let Some(cached) = self.load_cached_payos_link(order_id, revision)? {
                if cached.amount_vnd == total_vnd && cached.expired_at > now + 30 {
                    return Ok(cached);
                }
            }
        }

        let payos_order_code = generate_payos_order_code();
        let description = format_payos_description(&order_code);
        let expired_at = now + PAYOS_LINK_TTL_SECS;
        let signature = compute_payos_create_signature(
            &config.checksum_key,
            total_vnd,
            PAYOS_CANCEL_URL,
            &description,
            payos_order_code,
            PAYOS_RETURN_URL,
        );

        let url = validate_payos_endpoint(endpoint)?;
        let client = build_payos_http_client()?;
        let body = serde_json::json!({
            "orderCode": payos_order_code,
            "amount": total_vnd,
            "description": description,
            "returnUrl": PAYOS_RETURN_URL,
            "cancelUrl": PAYOS_CANCEL_URL,
            "expiredAt": expired_at,
            "signature": signature,
        });

        let response = client
            .post(url)
            .header("x-client-id", &config.client_id)
            .header("x-api-key", &config.api_key)
            .header(reqwest::header::ACCEPT, "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|_| {
                StorageError::QueryFailed(
                    "Không kết nối được tới payOS để tạo mã QR động. Kiểm tra mạng Internet."
                        .into(),
                )
            })?;

        let status_code = response.status();
        if status_code == reqwest::StatusCode::UNAUTHORIZED
            || status_code == reqwest::StatusCode::FORBIDDEN
        {
            return Err(StorageError::ValidationFailed(
                "Client ID hoặc API Key payOS không hợp lệ (HTTP 401/403).".into(),
            ));
        }
        if !status_code.is_success() {
            return Err(StorageError::QueryFailed(format!(
                "payOS trả lỗi HTTP {} khi tạo mã thanh toán.",
                status_code.as_u16()
            )));
        }

        let envelope: PayosEnvelope<PayosCreateLinkData> = response.json().await.map_err(|_| {
            StorageError::QueryFailed("Phản hồi JSON tạo QR từ payOS không đúng định dạng.".into())
        })?;
        if envelope.code != "00" {
            let desc = envelope.desc.trim();
            return Err(StorageError::ValidationFailed(if desc.is_empty() {
                format!("payOS từ chối tạo mã QR (mã lỗi {}). Kiểm tra lại Checksum Key và Kênh thanh toán.", envelope.code)
            } else {
                format!("payOS từ chối tạo mã QR (mã {}): {desc}", envelope.code)
            }));
        }
        let Some(data) = envelope.data else {
            return Err(StorageError::QueryFailed(
                "payOS không trả dữ liệu mã QR thanh toán.".into(),
            ));
        };
        if data.amount != total_vnd {
            return Err(StorageError::ValidationFailed(
                "Số tiền payOS trả về không khớp tổng đơn hàng.".into(),
            ));
        }

        let link = PayosQrPaymentLink {
            order_id: order_id.to_string(),
            order_code,
            payos_order_code: if data.order_code > 0 {
                data.order_code
            } else {
                payos_order_code
            },
            payment_link_id: data.payment_link_id,
            bin: data.bin,
            account_number: data.account_number,
            account_name: data.account_name,
            amount_vnd: data.amount,
            description: if data.description.trim().is_empty() {
                description
            } else {
                data.description
            },
            qr_code: data.qr_code,
            checkout_url: data.checkout_url,
            expired_at,
        };
        self.save_cached_payos_link(order_id, revision, &link)?;
        Ok(link)
    }

    pub async fn verify_payos_qr_payment_with_endpoint(
        &self,
        session_token: &str,
        input: VerifyPayosQrInput,
        endpoint: &str,
    ) -> Result<VerifyPayosQrResult, StorageError> {
        self.require_role(session_token, "STAFF")?;
        let order_id = input.order_id.trim();
        if order_id.is_empty() {
            return Err(StorageError::ValidationFailed(
                "Đơn hàng cần được lưu trước khi kiểm tra thanh toán payOS.".into(),
            ));
        }

        let (order_code, status, revision, total_vnd, existing_payment) = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let row: Option<(String, String, i64, i64)> = conn
                .query_row(
                    "SELECT order_code, status, revision, total_vnd FROM orders WHERE order_id = ?1",
                    params![order_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()
                .map_err(|err| map_rusqlite_error(err, "Read order for payOS verification"))?;
            let Some((code, status_raw, rev, total)) = row else {
                return Err(StorageError::NotFound(format!(
                    "Không tìm thấy đơn hàng '{order_id}'."
                )));
            };
            let parsed_status = OrderStatus::parse(&status_raw)?;
            let existing = if parsed_status == OrderStatus::Paid {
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
                    params![order_id],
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
                .map_err(|err| map_rusqlite_error(err, "Lookup existing payOS payment"))?
            } else {
                None
            };
            (code, parsed_status, rev, total, existing)
        };

        if status == OrderStatus::Paid {
            if let Some((payment, matched_ref)) = existing_payment {
                return Ok(VerifyPayosQrResult {
                    status: "CONFIRMED".to_string(),
                    message: format!("Đơn {order_code} đã được xác nhận thanh toán QR."),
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

        if !matches!(status, OrderStatus::Draft | OrderStatus::Open) {
            return Err(StorageError::InvalidStateTransition {
                from: status.as_str().to_string(),
                to: "PAID".to_string(),
            });
        }
        if revision != input.expected_revision {
            return Err(StorageError::RevisionConflict {
                expected: input.expected_revision,
                actual: revision,
            });
        }

        let Some(config) = self.load_payos_runtime_config(true)? else {
            return Ok(VerifyPayosQrResult {
                status: "NOT_CONFIGURED".to_string(),
                message: "Chưa cấu hình payOS. Quản trị viên hãy vào Cài đặt quán để kích hoạt."
                    .to_string(),
                matched_reference: None,
                observed_amount_vnd: None,
                payment: None,
            });
        };

        let cached_link = self.load_cached_payos_link(order_id, revision)?;
        let payos_order_code = input
            .payos_order_code
            .or_else(|| cached_link.as_ref().map(|l| l.payos_order_code))
            .ok_or_else(|| {
                StorageError::ValidationFailed(
                    "Chưa có mã QR payOS cho đơn này. Hãy tạo mã QR trước khi kiểm tra.".into(),
                )
            })?;

        let base = validate_payos_endpoint(endpoint)?;
        let query_url = format!(
            "{}/{}",
            base.as_str().trim_end_matches('/'),
            payos_order_code
        );
        let client = build_payos_http_client()?;

        let response = client
            .get(&query_url)
            .header("x-client-id", &config.client_id)
            .header("x-api-key", &config.api_key)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| {
                StorageError::QueryFailed(
                    "Không kết nối được tới payOS để kiểm tra thanh toán. Kiểm tra mạng Internet."
                        .into(),
                )
            })?;

        let status_code = response.status();
        if status_code == reqwest::StatusCode::UNAUTHORIZED
            || status_code == reqwest::StatusCode::FORBIDDEN
        {
            return Err(StorageError::ValidationFailed(
                "Client ID hoặc API Key payOS không hợp lệ (HTTP 401/403).".into(),
            ));
        }
        if status_code == reqwest::StatusCode::TOO_MANY_REQUESTS {
            return Err(StorageError::QueryFailed(
                "payOS đang giới hạn tần suất truy vấn (429). Vui lòng chờ vài giây rồi thử lại."
                    .into(),
            ));
        }
        if !status_code.is_success() {
            return Err(StorageError::QueryFailed(format!(
                "payOS trả lỗi HTTP {} khi kiểm tra trạng thái đơn.",
                status_code.as_u16()
            )));
        }

        let envelope: PayosEnvelope<PayosPaymentInfoData> =
            response.json().await.map_err(|_| {
                StorageError::QueryFailed(
                    "Phản hồi JSON kiểm tra từ payOS không đúng định dạng.".into(),
                )
            })?;
        if envelope.code != "00" {
            return Err(StorageError::QueryFailed(format!(
                "payOS không đọc được trạng thái đơn (mã {}): {}",
                envelope.code,
                envelope.desc.trim()
            )));
        }
        let Some(data) = envelope.data else {
            return Ok(VerifyPayosQrResult {
                status: "PENDING".to_string(),
                message: format!("Chưa thấy thanh toán cho đơn {order_code} trên payOS."),
                matched_reference: None,
                observed_amount_vnd: None,
                payment: None,
            });
        };

        if data.order_code != payos_order_code {
            return Err(StorageError::ValidationFailed(
                "Mã đơn payOS phản hồi không khớp với mã đã tạo.".into(),
            ));
        }

        let normalized_status = data.status.trim().to_ascii_uppercase();
        if normalized_status == "PAID" {
            if data.amount != total_vnd
                || data.amount_paid != total_vnd
                || data.amount_remaining != 0
            {
                return Ok(VerifyPayosQrResult {
                    status: "AMOUNT_MISMATCH".to_string(),
                    message: format!(
                        "payOS ghi nhận số tiền đã chuyển ({}) chưa khớp tổng đơn ({}). Đơn chưa được đánh dấu đã thanh toán.",
                        format_vnd_int(data.amount_paid),
                        format_vnd_int(total_vnd)
                    ),
                    matched_reference: None,
                    observed_amount_vnd: Some(data.amount_paid),
                    payment: None,
                });
            }

            let raw_ref = data
                .transactions
                .first()
                .map(|tx| tx.reference.trim())
                .filter(|r| !r.is_empty())
                .or_else(|| {
                    let trimmed = data.id.trim();
                    (!trimmed.is_empty()).then_some(trimmed)
                })
                .unwrap_or("CONFIRMED");
            let mut bank_reference = format!("PAYOS:{payos_order_code}:{raw_ref}");
            if bank_reference.len() > 128 {
                bank_reference.truncate(128);
            }
            let idempotency_key = format!("payos:{order_id}:{payos_order_code}");

            let payment = self.confirm_verified_qr_payment(
                session_token,
                ConfirmCashPaymentInput {
                    order_id: order_id.to_string(),
                    expected_revision: revision,
                    tendered_vnd: total_vnd,
                    idempotency_key,
                },
                &bank_reference,
            )?;
            let _ = self.delete_cached_payos_link(order_id, revision);

            return Ok(VerifyPayosQrResult {
                status: "CONFIRMED".to_string(),
                message: format!(
                    "payOS đã xác nhận nhận đúng {} cho đơn {} (mã GD {}).",
                    format_vnd_int(total_vnd),
                    order_code,
                    bank_reference
                ),
                matched_reference: Some(bank_reference),
                observed_amount_vnd: Some(total_vnd),
                payment: Some(payment),
            });
        }

        if data.amount_paid > 0 && data.amount_paid != total_vnd {
            return Ok(VerifyPayosQrResult {
                status: "AMOUNT_MISMATCH".to_string(),
                message: format!(
                    "payOS ghi nhận khách mới chuyển {} trên tổng đơn {}. Đơn chưa được đánh dấu đã thanh toán.",
                    format_vnd_int(data.amount_paid),
                    format_vnd_int(total_vnd)
                ),
                matched_reference: None,
                observed_amount_vnd: Some(data.amount_paid),
                payment: None,
            });
        }

        if matches!(normalized_status.as_str(), "CANCELLED" | "EXPIRED") {
            let _ = self.delete_cached_payos_link(order_id, revision);
            return Ok(VerifyPayosQrResult {
                status: "EXPIRED".to_string(),
                message: "Mã QR payOS đã hết hạn hoặc bị hủy. Bấm tạo lại mã QR mới cho khách."
                    .to_string(),
                matched_reference: None,
                observed_amount_vnd: None,
                payment: None,
            });
        }

        Ok(VerifyPayosQrResult {
            status: "PENDING".to_string(),
            message: format!("Đang chờ khách chuyển khoản cho đơn {order_code} trên payOS…"),
            matched_reference: None,
            observed_amount_vnd: None,
            payment: None,
        })
    }
}
