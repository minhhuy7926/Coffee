use crate::storage::backup::{verify_manifest, BackupManifest};
use crate::storage::error::StorageError;
use crate::storage::repository::StorageManager;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;

pub(crate) const CLOUD_BACKUP_STATUS_KEY: &str = "cloud_backup_status";
pub(crate) const CLOUD_BACKUP_LAST_ID_KEY: &str = "cloud_backup_last_id";
pub(crate) const CLOUD_BACKUP_LAST_ERROR_KEY: &str = "cloud_backup_last_error";
const MAX_UPLOAD_BYTES: u64 = 95 * 1024 * 1024;

#[derive(Deserialize)]
struct UploadAck {
    status: String,
    backup: UploadAckRecord,
}

#[derive(Deserialize)]
struct UploadAckRecord {
    backup_id: String,
    ciphertext_sha256: String,
    plaintext_sha256: String,
}

struct UploadFlight<'a>(&'a std::sync::atomic::AtomicBool);
impl Drop for UploadFlight<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn candidate_pairs(directory: &Path) -> Result<Vec<(BackupManifest, PathBuf)>, StorageError> {
    let mut candidates = Vec::new();
    for entry in fs::read_dir(directory)
        .map_err(|error| StorageError::QueryFailed(format!("List cloud backups: {error}")))?
    {
        let path = entry
            .map_err(|error| {
                StorageError::QueryFailed(format!("Read cloud backup entry: {error}"))
            })?
            .path();
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if !name.starts_with("brewpos-") || !name.ends_with(".json") {
            continue;
        }
        let Ok(data) = fs::read(&path) else { continue };
        let Ok(manifest) = serde_json::from_slice::<BackupManifest>(&data) else {
            continue;
        };
        if uuid::Uuid::parse_str(&manifest.backup_id).is_err()
            || name != format!("brewpos-{}.json", manifest.backup_id)
            || manifest.file_name != format!("brewpos-{}.sqlite", manifest.backup_id)
        {
            continue;
        }
        let encrypted = directory.join(format!("{}.enc", manifest.file_name));
        if encrypted.is_file() {
            candidates.push((manifest, encrypted));
        }
    }
    candidates.sort_by(|a, b| a.0.created_at.cmp(&b.0.created_at));
    Ok(candidates)
}

impl StorageManager {
    fn record_cloud_backup_status(
        &self,
        status: &str,
        id: &str,
        error: &str,
    ) -> Result<(), StorageError> {
        self.set_metadata(CLOUD_BACKUP_STATUS_KEY, status)?;
        if !id.is_empty() {
            self.set_metadata(CLOUD_BACKUP_LAST_ID_KEY, id)?;
        }
        self.set_metadata(CLOUD_BACKUP_LAST_ERROR_KEY, error)
    }

    /// Uploads already encrypted local artifacts; never sends a plaintext SQLite file.
    /// Idempotent server responses allow the 60-second worker to retry after network failures.
    pub async fn run_cloud_backup_cycle(&self) -> Result<(), StorageError> {
        if self.backup_upload_in_flight.swap(true, Ordering::AcqRel) {
            return Ok(());
        }
        let _flight = UploadFlight(&self.backup_upload_in_flight);
        let Some(directory) = self.get_metadata("backup_destination")? else {
            return Ok(());
        };
        let candidates = candidate_pairs(Path::new(&directory))?;
        if candidates.is_empty() {
            return Ok(());
        }
        let Some((base_url, token)) = self.cloud_sync_credentials()? else {
            self.record_cloud_backup_status("CLOUD_NOT_CONFIGURED", "", "")?;
            return Ok(());
        };
        let parsed_base = reqwest::Url::parse(&base_url)
            .map_err(|_| StorageError::ValidationFailed("Cloud URL không hợp lệ.".into()))?;
        let local_http = parsed_base.scheme() == "http"
            && matches!(parsed_base.host_str(), Some("127.0.0.1" | "localhost"));
        if !(parsed_base.scheme() == "https" || local_http)
            || !parsed_base.username().is_empty()
            || parsed_base.password().is_some()
            || parsed_base.query().is_some()
            || parsed_base.fragment().is_some()
        {
            return Err(StorageError::ValidationFailed(
                "Cloud URL không an toàn.".into(),
            ));
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(90))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|error| {
                StorageError::QueryFailed(format!("Create backup HTTP client: {error}"))
            })?;
        for (manifest, encrypted) in candidates {
            let marker = format!("cloud_backup_uploaded_{}", manifest.backup_id);
            if self.get_metadata(&marker)?.as_deref() == Some("1") {
                continue;
            }
            let manifest_path =
                Path::new(&directory).join(format!("brewpos-{}.json", manifest.backup_id));
            if verify_manifest(&manifest_path).is_err() {
                self.record_cloud_backup_status(
                    "UPLOAD_FAILED",
                    "",
                    "Bản sao SQLite không còn khớp manifest hoặc kiểm tra toàn vẹn thất bại.",
                )?;
                return Ok(());
            }
            let size = fs::metadata(&encrypted)
                .map_err(|error| {
                    StorageError::QueryFailed(format!("Stat encrypted backup: {error}"))
                })?
                .len();
            if size > MAX_UPLOAD_BYTES {
                self.record_cloud_backup_status(
                    "UPLOAD_FAILED",
                    "",
                    "Tệp mã hóa vượt giới hạn 95 MiB.",
                )?;
                return Ok(());
            }
            let bytes = fs::read(&encrypted).map_err(|error| {
                StorageError::QueryFailed(format!("Read encrypted backup: {error}"))
            })?;
            if bytes.len() as u64 != size {
                self.record_cloud_backup_status(
                    "UPLOAD_FAILED",
                    "",
                    "Tệp mã hóa thay đổi trong lúc đọc.",
                )?;
                return Ok(());
            }
            let ciphertext_sha256 = format!("{:x}", Sha256::digest(&bytes));
            let baseline_key = format!("backup_encrypted_sha_{}", manifest.backup_id);
            if self.get_metadata(&baseline_key)?.as_deref() != Some(ciphertext_sha256.as_str()) {
                self.record_cloud_backup_status(
                    "UPLOAD_FAILED",
                    "",
                    "Checksum tệp mã hóa không khớp bản đã tạo.",
                )?;
                return Ok(());
            }
            let mut url = parsed_base.clone();
            url.set_path(&format!(
                "/api/v1/devices/self/backups/{}",
                manifest.backup_id
            ));
            let response = client
                .put(url)
                .bearer_auth(&token)
                .header("content-type", "application/octet-stream")
                .header("x-brewpos-backup-format-version", "1")
                .header("x-brewpos-encryption", "AES-256-GCM")
                .header("x-brewpos-kdf", "ARGON2ID")
                .header("x-brewpos-ciphertext-sha256", &ciphertext_sha256)
                .header("x-brewpos-plaintext-sha256", &manifest.sha256)
                .header("x-brewpos-plaintext-bytes", manifest.bytes.to_string())
                .header("x-brewpos-ledger-count", manifest.ledger_count.to_string())
                .header(
                    "x-brewpos-ledger-amount-vnd",
                    manifest.ledger_amount_vnd.to_string(),
                )
                .header("x-brewpos-outbox-count", manifest.outbox_count.to_string())
                .header("x-brewpos-created-at", &manifest.created_at)
                .body(bytes)
                .send()
                .await;
            let response = match response {
                Ok(response) => response,
                Err(_) => {
                    self.record_cloud_backup_status(
                        "UPLOAD_FAILED",
                        "",
                        "Không kết nối được Cloud để tải bản sao.",
                    )?;
                    return Ok(());
                }
            };
            if response.status() == reqwest::StatusCode::SERVICE_UNAVAILABLE {
                self.record_cloud_backup_status(
                    "R2_NOT_CONFIGURED",
                    "",
                    "Cloudflare R2 chưa có bucket được cấu hình.",
                )?;
                return Ok(());
            }
            if !response.status().is_success() {
                self.record_cloud_backup_status(
                    "UPLOAD_FAILED",
                    "",
                    &format!(
                        "Cloud từ chối bản sao: HTTP {}.",
                        response.status().as_u16()
                    ),
                )?;
                return Ok(());
            }
            let Ok(ack) = response.json::<UploadAck>().await else {
                self.record_cloud_backup_status(
                    "UPLOAD_FAILED",
                    "",
                    "Cloud trả về xác nhận không hợp lệ.",
                )?;
                return Ok(());
            };
            if !matches!(ack.status.as_str(), "uploaded" | "duplicate")
                || ack.backup.backup_id != manifest.backup_id
                || ack.backup.ciphertext_sha256 != ciphertext_sha256
                || ack.backup.plaintext_sha256 != manifest.sha256
            {
                self.record_cloud_backup_status(
                    "UPLOAD_FAILED",
                    "",
                    "Cloud xác nhận sai mã bản sao hoặc checksum.",
                )?;
                return Ok(());
            }
            self.set_metadata(&marker, "1")?;
            self.record_cloud_backup_status("BACKUP_OK", &manifest.backup_id, "")?;
        }
        Ok(())
    }
}
