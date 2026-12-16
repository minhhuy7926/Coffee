use crate::storage::cloud_backup::{
    CLOUD_BACKUP_LAST_ERROR_KEY, CLOUD_BACKUP_LAST_ID_KEY, CLOUD_BACKUP_STATUS_KEY,
};
use crate::storage::encrypted_backup::{
    check_backup_passphrase, clear_persisted_passphrase, decrypt_backup_to_new_database,
    encrypt_verified_backup, has_persisted_passphrase, save_persisted_passphrase,
    validate_passphrase, EncryptedBackupArtifact,
};
use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use rusqlite::backup::{Backup, StepResult};
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};
use uuid::Uuid;

const DEST_KEY: &str = "backup_destination";
const STATUS_KEY: &str = "backup_status";
const LAST_ID_KEY: &str = "backup_last_id";
const LAST_AT_KEY: &str = "backup_last_at";
const LAST_ERROR_KEY: &str = "backup_last_error";
const RETAIN_COUNT: usize = 7;
const ENCRYPTION_STATUS_KEY: &str = "backup_encryption_status";
const ENCRYPTION_LAST_ID_KEY: &str = "backup_encryption_last_id";
const ENCRYPTION_LAST_ERROR_KEY: &str = "backup_encryption_last_error";
const ENCRYPTED_SHA_KEY_PREFIX: &str = "backup_encrypted_sha_";

#[derive(Debug, Clone, Serialize)]
pub struct BackupEncryptionStatus {
    pub armed_for_this_launch: bool,
    pub persisted_on_device: bool,
    pub status: String,
    pub last_encrypted_backup_id: Option<String>,
    pub last_error: Option<String>,
    pub cloud_status: String,
    pub cloud_last_uploaded_id: Option<String>,
    pub cloud_last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupManifest {
    pub backup_id: String,
    pub created_at: String,
    pub file_name: String,
    pub sha256: String,
    pub bytes: u64,
    pub ledger_count: i64,
    pub ledger_amount_vnd: i64,
    pub outbox_count: i64,
    pub same_volume: Option<bool>,
    pub physical_drive_verified: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupHealth {
    pub status: String,
    pub destination: Option<String>,
    pub last_backup_id: Option<String>,
    pub last_backup_at: Option<String>,
    pub last_backup_at_epoch: Option<i64>,
    pub last_error: Option<String>,
    pub same_volume: Option<bool>,
    pub physical_drive_verified: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct RestorePreview {
    pub backup_id: String,
    pub restored_path: String,
    pub ledger_count: i64,
    pub ledger_amount_vnd: i64,
    pub outbox_count: i64,
    pub source_sha256: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct EncryptedRestorePreview {
    pub restored_path: String,
    pub ledger_count: i64,
    pub ledger_amount_vnd: i64,
    pub outbox_count: i64,
    pub source_sha256: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupEntrySummary {
    pub backup_id: String,
    pub manifest_path: String,
    pub database_path: String,
    pub created_at: String,
    pub size_bytes: u64,
}

fn normalize_display_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{unc}");
        }
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return stripped.to_string();
        }
    }
    raw.into_owned()
}

fn io_error(context: &str, err: impl std::fmt::Display) -> StorageError {
    StorageError::QueryFailed(format!("{context}: {err}"))
}

fn create_private_file(path: &Path, context: &str) -> Result<File, StorageError> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path).map_err(|e| io_error(context, e))
}

pub(crate) fn file_sha256(path: &Path) -> Result<String, StorageError> {
    let mut input = File::open(path).map_err(|e| io_error("Open backup for checksum", e))?;
    let mut digest = Sha256::new();
    let mut chunk = [0_u8; 64 * 1024];
    loop {
        let count = input
            .read(&mut chunk)
            .map_err(|e| io_error("Read backup", e))?;
        if count == 0 {
            break;
        }
        digest.update(&chunk[..count]);
    }
    Ok(format!("{:x}", digest.finalize()))
}

pub(crate) fn backup_fingerprint(conn: &Connection) -> Result<(i64, i64, i64), StorageError> {
    let (count, amount): (i64, i64) = conn
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(amount_vnd),0) FROM financial_ledger_entries",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| map_rusqlite_error(e, "Read backup ledger"))?;
    let outbox: i64 = conn
        .query_row("SELECT COUNT(*) FROM sync_outbox", [], |row| row.get(0))
        .map_err(|e| map_rusqlite_error(e, "Read backup outbox"))?;
    Ok((count, amount, outbox))
}

pub(crate) fn verify_database(path: &Path) -> Result<(i64, i64, i64), StorageError> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| map_rusqlite_error(e, "Open backup for verification"))?;
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|e| map_rusqlite_error(e, "Check backup integrity"))?;
    if integrity != "ok" {
        return Err(StorageError::IntegrityCheckFailed(integrity));
    }
    let fk_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })
        .map_err(|e| map_rusqlite_error(e, "Check backup foreign keys"))?;
    if fk_count != 0 {
        return Err(StorageError::IntegrityCheckFailed(format!(
            "{fk_count} foreign key violations"
        )));
    }
    backup_fingerprint(&conn)
}

pub(crate) fn verify_manifest(path: &Path) -> Result<(BackupManifest, PathBuf), StorageError> {
    let data = fs::read(path).map_err(|e| io_error("Read backup manifest", e))?;
    let manifest: BackupManifest = serde_json::from_slice(&data)
        .map_err(|e| StorageError::ValidationFailed(format!("Invalid backup manifest: {e}")))?;
    Uuid::parse_str(&manifest.backup_id)
        .map_err(|_| StorageError::ValidationFailed("Invalid backup ID".into()))?;
    let parent = path
        .parent()
        .ok_or_else(|| StorageError::ValidationFailed("Manifest has no directory".into()))?;
    if path.file_name().and_then(|name| name.to_str())
        != Some(format!("brewpos-{}.json", manifest.backup_id).as_str())
        || manifest.file_name != format!("brewpos-{}.sqlite", manifest.backup_id)
    {
        return Err(StorageError::ValidationFailed(
            "Backup manifest name mismatch".into(),
        ));
    }
    let db = parent.join(&manifest.file_name);
    let size = fs::metadata(&db)
        .map_err(|e| io_error("Backup file missing", e))?
        .len();
    if size != manifest.bytes || file_sha256(&db)? != manifest.sha256 {
        return Err(StorageError::ChecksumMismatch(
            "Backup file does not match manifest".into(),
        ));
    }
    let fingerprint = verify_database(&db)?;
    if fingerprint
        != (
            manifest.ledger_count,
            manifest.ledger_amount_vnd,
            manifest.outbox_count,
        )
    {
        return Err(StorageError::IntegrityCheckFailed(
            "Backup financial counters do not match manifest".into(),
        ));
    }
    Ok((manifest, db))
}

#[cfg(unix)]
fn same_volume(source: &Path, destination: &Path) -> Option<bool> {
    use std::os::unix::fs::MetadataExt;
    let source_dev = fs::metadata(source).ok()?.dev();
    let destination_dev = fs::metadata(destination).ok()?.dev();
    Some(source_dev == destination_dev)
}

#[cfg(windows)]
fn same_volume(source: &Path, destination: &Path) -> Option<bool> {
    use std::path::Component;
    let source = fs::canonicalize(source).ok()?;
    let destination = fs::canonicalize(destination).ok()?;
    let prefix = |path: &Path| {
        path.components().find_map(|part| match part {
            Component::Prefix(p) => Some(p.as_os_str().to_string_lossy().to_ascii_lowercase()),
            _ => None,
        })
    };
    Some(prefix(&source)? == prefix(&destination)?)
}

#[cfg(not(any(unix, windows)))]
fn same_volume(_source: &Path, _destination: &Path) -> Option<bool> {
    None
}

impl StorageManager {
    pub fn backup_encryption_status(
        &self,
        session_token: &str,
    ) -> Result<BackupEncryptionStatus, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let armed = self
            .backup_passphrase
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?
            .is_some();
        Ok(BackupEncryptionStatus {
            armed_for_this_launch: armed,
            persisted_on_device: has_persisted_passphrase(self.db_path()),
            status: self
                .get_metadata(ENCRYPTION_STATUS_KEY)?
                .unwrap_or_else(|| "PASSPHRASE_REQUIRED".into()),
            last_encrypted_backup_id: self
                .get_metadata(ENCRYPTION_LAST_ID_KEY)?
                .filter(|value| !value.is_empty()),
            last_error: self
                .get_metadata(ENCRYPTION_LAST_ERROR_KEY)?
                .filter(|value| !value.is_empty()),
            cloud_status: self
                .get_metadata(CLOUD_BACKUP_STATUS_KEY)?
                .unwrap_or_else(|| "NOT_CONFIGURED".into()),
            cloud_last_uploaded_id: self
                .get_metadata(CLOUD_BACKUP_LAST_ID_KEY)?
                .filter(|value| !value.is_empty()),
            cloud_last_error: self
                .get_metadata(CLOUD_BACKUP_LAST_ERROR_KEY)?
                .filter(|value| !value.is_empty()),
        })
    }

    pub fn arm_backup_encryption(
        &self,
        session_token: &str,
        passphrase: &str,
    ) -> Result<BackupEncryptionStatus, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        validate_passphrase(passphrase)?;
        let _guard = self
            .backup_lock
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?;
        if let Some(id) = self
            .get_metadata(LAST_ID_KEY)?
            .filter(|value| !value.is_empty())
        {
            if let Some(directory) = self.get_metadata(DEST_KEY)? {
                let manifest_path = Path::new(&directory).join(format!("brewpos-{id}.json"));
                if manifest_path.is_file() {
                    let (manifest, source) = verify_manifest(&manifest_path)?;
                    let destination = source.with_extension("sqlite.enc");
                    let checksum_key = format!("{ENCRYPTED_SHA_KEY_PREFIX}{}", manifest.backup_id);
                    if !destination.exists() {
                        let artifact =
                            encrypt_verified_backup(&source, &destination, &manifest, passphrase)?;
                        self.set_metadata(&checksum_key, &artifact.sha256)?;
                    } else {
                        check_backup_passphrase(&destination, passphrase)?;
                        let actual = file_sha256(&destination)?;
                        if let Some(expected) = self.get_metadata(&checksum_key)? {
                            if actual != expected {
                                return Err(StorageError::ChecksumMismatch(
                                    "Tệp mã hóa đã thay đổi từ khi tạo.".into(),
                                ));
                            }
                        } else {
                            self.set_metadata(&checksum_key, &actual)?;
                        }
                    }
                    self.write_backup_metadata(&[
                        (ENCRYPTION_STATUS_KEY, "ENCRYPTED_LOCAL"),
                        (ENCRYPTION_LAST_ID_KEY, &manifest.backup_id),
                        (ENCRYPTION_LAST_ERROR_KEY, ""),
                    ])?;
                    if self
                        .get_metadata(&format!("cloud_backup_uploaded_{}", manifest.backup_id))?
                        .as_deref()
                        != Some("1")
                    {
                        self.write_backup_metadata(&[
                            (CLOUD_BACKUP_STATUS_KEY, "PENDING_UPLOAD"),
                            (CLOUD_BACKUP_LAST_ERROR_KEY, ""),
                        ])?;
                    }
                }
            }
        }
        save_persisted_passphrase(self.db_path(), passphrase)?;
        *self
            .backup_passphrase
            .lock()
            .map_err(|_| StorageError::LockPoisoned)? =
            Some(zeroize::Zeroizing::new(passphrase.to_owned()));
        self.backup_encryption_status(session_token)
    }

    pub fn disarm_backup_encryption(
        &self,
        session_token: &str,
    ) -> Result<BackupEncryptionStatus, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        *self
            .backup_passphrase
            .lock()
            .map_err(|_| StorageError::LockPoisoned)? = None;
        clear_persisted_passphrase(self.db_path())?;
        self.backup_encryption_status(session_token)
    }

    pub fn export_encrypted_backup(
        &self,
        session_token: &str,
        manifest_path: &Path,
        passphrase: &str,
    ) -> Result<EncryptedBackupArtifact, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let _guard = self
            .backup_lock
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?;
        let (manifest, source) = verify_manifest(manifest_path)?;
        let destination = source.with_extension("sqlite.enc");
        let checksum_key = format!("{ENCRYPTED_SHA_KEY_PREFIX}{}", manifest.backup_id);
        let artifact = if destination.is_file() {
            check_backup_passphrase(&destination, passphrase)?;
            let sha256 = file_sha256(&destination)?;
            if let Some(expected) = self.get_metadata(&checksum_key)? {
                if expected != sha256 {
                    return Err(StorageError::ChecksumMismatch(
                        "Tệp mã hóa đã thay đổi từ khi tạo.".into(),
                    ));
                }
            }
            EncryptedBackupArtifact {
                backup_id: manifest.backup_id.clone(),
                file_name: destination
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or_default()
                    .to_string(),
                sha256,
                bytes: fs::metadata(&destination)
                    .map_err(|e| io_error("Stat encrypted backup", e))?
                    .len(),
            }
        } else {
            encrypt_verified_backup(&source, &destination, &manifest, passphrase)?
        };
        self.set_metadata(&checksum_key, &artifact.sha256)?;
        self.write_backup_metadata(&[
            (ENCRYPTION_STATUS_KEY, "ENCRYPTED_LOCAL"),
            (ENCRYPTION_LAST_ID_KEY, &manifest.backup_id),
            (ENCRYPTION_LAST_ERROR_KEY, ""),
            (CLOUD_BACKUP_STATUS_KEY, "PENDING_UPLOAD"),
            (CLOUD_BACKUP_LAST_ERROR_KEY, ""),
        ])?;
        Ok(artifact)
    }

    pub fn preview_encrypted_backup_restore(
        &self,
        session_token: &str,
        encrypted_path: &Path,
        target: &Path,
        passphrase: &str,
    ) -> Result<EncryptedRestorePreview, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let (ledger_count, ledger_amount_vnd, outbox_count) =
            decrypt_backup_to_new_database(encrypted_path, target, passphrase)?;
        Ok(EncryptedRestorePreview {
            restored_path: target.to_string_lossy().into_owned(),
            ledger_count,
            ledger_amount_vnd,
            outbox_count,
            source_sha256: file_sha256(target)?,
        })
    }

    fn write_backup_metadata(&self, values: &[(&str, &str)]) -> Result<(), StorageError> {
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let transaction = conn
            .transaction()
            .map_err(|e| map_rusqlite_error(e, "Begin backup metadata update"))?;
        for (key, value) in values {
            transaction
                .execute(
                    "INSERT INTO app_metadata (meta_key, meta_value)
                     VALUES (?1, ?2)
                     ON CONFLICT(meta_key) DO UPDATE SET
                       meta_value = excluded.meta_value,
                       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
                    params![key, value],
                )
                .map_err(|e| map_rusqlite_error(e, "Update backup metadata"))?;
        }
        transaction
            .commit()
            .map_err(|e| map_rusqlite_error(e, "Commit backup metadata update"))
    }

    /// Copies a verified immutable backup into a newly created disposable database.
    /// It never replaces or attaches the live database.
    pub fn restore_backup_to_new_database(
        &self,
        session_token: &str,
        manifest_path: &Path,
        target: &Path,
    ) -> Result<RestorePreview, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let (manifest, source) = verify_manifest(manifest_path)?;
        let mut input = File::open(&source).map_err(|e| io_error("Open verified backup", e))?;
        let mut output = create_private_file(target, "Restore target must be a new file")?;
        let copied = (|| -> Result<RestorePreview, StorageError> {
            std::io::copy(&mut input, &mut output)
                .map_err(|e| io_error("Copy backup to disposable database", e))?;
            output
                .sync_all()
                .map_err(|e| io_error("Sync restored database", e))?;
            drop(output);
            let fingerprint = verify_database(target)?;
            if fingerprint
                != (
                    manifest.ledger_count,
                    manifest.ledger_amount_vnd,
                    manifest.outbox_count,
                )
                || file_sha256(target)? != manifest.sha256
            {
                return Err(StorageError::IntegrityCheckFailed(
                    "Restored database differs from backup manifest".into(),
                ));
            }
            Ok(RestorePreview {
                backup_id: manifest.backup_id,
                restored_path: target.to_string_lossy().into_owned(),
                ledger_count: fingerprint.0,
                ledger_amount_vnd: fingerprint.1,
                outbox_count: fingerprint.2,
                source_sha256: manifest.sha256,
            })
        })();
        if copied.is_err() {
            let _ = fs::remove_file(target);
        }
        copied
    }

    pub fn configure_backup_destination(
        &self,
        session_token: &str,
        directory: &Path,
    ) -> Result<BackupHealth, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let _guard = self
            .backup_lock
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?;
        let raw_dir = directory.to_string_lossy().trim().to_string();
        if raw_dir.is_empty() {
            return Err(StorageError::ValidationFailed(
                "Backup destination must be a directory".into(),
            ));
        }
        let requested_path = Path::new(&raw_dir);
        if requested_path.exists() && !requested_path.is_dir() {
            return Err(StorageError::ValidationFailed(
                "Backup destination must be a directory".into(),
            ));
        }
        if !requested_path.exists() {
            fs::create_dir_all(requested_path)
                .map_err(|e| io_error("Backup destination unavailable", e))?;
        }
        let destination = fs::canonicalize(requested_path)
            .map_err(|e| io_error("Backup destination unavailable", e))?;
        if !destination.is_dir() {
            return Err(StorageError::ValidationFailed(
                "Backup destination must be a directory".into(),
            ));
        }
        let source_parent = fs::canonicalize(self.db_path().parent().ok_or_else(|| {
            StorageError::ValidationFailed("Database has no parent directory".into())
        })?)
        .map_err(|e| io_error("Database directory unavailable", e))?;
        if source_parent == destination {
            return Err(StorageError::ValidationFailed(
                "Backup destination cannot be the database directory".into(),
            ));
        }
        let probe = destination.join(format!(".brewpos-probe-{}", Uuid::new_v4()));
        create_private_file(&probe, "Backup destination not writable")?;
        fs::remove_file(&probe).map_err(|e| io_error("Remove backup probe", e))?;
        let display_destination = normalize_display_path(&destination);
        let changed = self.get_metadata(DEST_KEY)?.as_deref() != Some(display_destination.as_str());
        if changed {
            self.write_backup_metadata(&[
                (DEST_KEY, display_destination.as_str()),
                (STATUS_KEY, "CONFIGURED_NO_BACKUP"),
                (LAST_ID_KEY, ""),
                (LAST_AT_KEY, ""),
                (LAST_ERROR_KEY, ""),
            ])?;
        }
        self.backup_health()
    }

    pub fn list_local_backups(
        &self,
        session_token: &str,
    ) -> Result<Vec<BackupEntrySummary>, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        let Some(dest) = self
            .get_metadata(DEST_KEY)?
            .filter(|value| !value.trim().is_empty())
        else {
            return Ok(Vec::new());
        };
        let dir = Path::new(&dest);
        if !dir.is_dir() {
            return Ok(Vec::new());
        }
        let entries = fs::read_dir(dir).map_err(|e| io_error("List backup directory", e))?;
        let mut items = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(file_name) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            if !file_name.starts_with("brewpos-") || !file_name.ends_with(".json") {
                continue;
            }
            let Ok(raw_manifest) = fs::read_to_string(&path) else {
                continue;
            };
            let Ok(manifest) = serde_json::from_str::<BackupManifest>(&raw_manifest) else {
                continue;
            };
            if manifest.file_name.trim().is_empty()
                || manifest.file_name.contains("..")
                || manifest.file_name.contains('/')
                || manifest.file_name.contains('\\')
            {
                continue;
            }
            let database_file = dir.join(&manifest.file_name);
            if !database_file.is_file() {
                continue;
            }
            items.push(BackupEntrySummary {
                backup_id: manifest.backup_id,
                manifest_path: normalize_display_path(&path),
                database_path: normalize_display_path(&database_file),
                created_at: manifest.created_at,
                size_bytes: manifest.bytes,
            });
        }
        items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        Ok(items)
    }

    pub fn backup_health(&self) -> Result<BackupHealth, StorageError> {
        let destination = self
            .get_metadata(DEST_KEY)?
            .filter(|value| !value.trim().is_empty())
            .map(|value| normalize_display_path(Path::new(&value)));
        let last_backup_at = self
            .get_metadata(LAST_AT_KEY)?
            .filter(|value| !value.is_empty());
        let last_backup_at_epoch = match last_backup_at.as_deref() {
            Some(value) => {
                let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
                conn.query_row("SELECT unixepoch(?1)", [value], |row| row.get(0))
                    .map_err(|e| map_rusqlite_error(e, "Read backup epoch"))?
            }
            None => None,
        };
        let same_physical_volume = destination
            .as_ref()
            .and_then(|path| same_volume(self.db_path(), Path::new(path)));
        Ok(BackupHealth {
            status: self
                .get_metadata(STATUS_KEY)?
                .unwrap_or_else(|| "NOT_CONFIGURED".into()),
            destination,
            last_backup_id: self
                .get_metadata(LAST_ID_KEY)?
                .filter(|value| !value.is_empty()),
            last_backup_at,
            last_backup_at_epoch,
            last_error: self
                .get_metadata(LAST_ERROR_KEY)?
                .filter(|value| !value.is_empty()),
            same_volume: same_physical_volume,
            physical_drive_verified: false,
        })
    }

    pub fn run_backup_now(&self, session_token: &str) -> Result<BackupManifest, StorageError> {
        self.require_role(session_token, "ADMIN")?;
        self.execute_backup()
    }

    pub fn run_backup_after_shift_close(&self) -> Result<Option<BackupManifest>, StorageError> {
        if self.get_metadata(DEST_KEY)?.is_none() {
            return Ok(None);
        }
        self.execute_backup().map(Some)
    }

    pub fn run_scheduled_backup_if_due(&self) -> Result<Option<BackupManifest>, StorageError> {
        if self.get_metadata(DEST_KEY)?.is_none() {
            return Ok(None);
        }
        let _guard = self
            .backup_lock
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?;
        let due: bool = if self.get_metadata(STATUS_KEY)?.as_deref() == Some("BACKUP_FAILED") {
            true
        } else {
            match self.get_metadata(LAST_AT_KEY)? {
                None => true,
                Some(last) => {
                    let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
                    conn.query_row(
                        "SELECT COALESCE(strftime('%s','now') - strftime('%s',?1) >= 86400,1)
                             OR EXISTS (
                               SELECT 1 FROM cash_shifts
                               WHERE status = 'SHIFT_CLOSED' AND closed_at > ?1
                             )",
                        [last],
                        |row| row.get(0),
                    )
                    .map_err(|e| map_rusqlite_error(e, "Check backup schedule"))?
                }
            }
        };
        if !due {
            return Ok(None);
        }
        self.execute_backup_locked().map(Some)
    }

    fn execute_backup(&self) -> Result<BackupManifest, StorageError> {
        let _guard = self
            .backup_lock
            .lock()
            .map_err(|_| StorageError::LockPoisoned)?;
        self.execute_backup_locked()
    }

    fn execute_backup_locked(&self) -> Result<BackupManifest, StorageError> {
        let result = self.create_backup();
        match &result {
            Ok(manifest) => {
                let status = if manifest.same_volume == Some(false) {
                    "BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED"
                } else {
                    "BACKUP_OK_SAME_OR_UNKNOWN_VOLUME"
                };
                self.write_backup_metadata(&[
                    (LAST_ID_KEY, &manifest.backup_id),
                    (LAST_AT_KEY, &manifest.created_at),
                    (LAST_ERROR_KEY, ""),
                    (STATUS_KEY, status),
                ])?;
                let passphrase = self
                    .backup_passphrase
                    .lock()
                    .map_err(|_| StorageError::LockPoisoned)?;
                if let Some(passphrase) = passphrase.as_ref() {
                    let directory = self.get_metadata(DEST_KEY)?.ok_or_else(|| {
                        StorageError::ValidationFailed(
                            "Backup destination is not configured".into(),
                        )
                    })?;
                    let source = Path::new(&directory).join(&manifest.file_name);
                    let destination = source.with_extension("sqlite.enc");
                    match encrypt_verified_backup(&source, &destination, manifest, passphrase) {
                        Ok(artifact) => {
                            self.set_metadata(
                                &format!("{ENCRYPTED_SHA_KEY_PREFIX}{}", manifest.backup_id),
                                &artifact.sha256,
                            )?;
                            self.write_backup_metadata(&[
                                (ENCRYPTION_STATUS_KEY, "ENCRYPTED_LOCAL"),
                                (ENCRYPTION_LAST_ID_KEY, &manifest.backup_id),
                                (ENCRYPTION_LAST_ERROR_KEY, ""),
                                (CLOUD_BACKUP_STATUS_KEY, "PENDING_UPLOAD"),
                                (CLOUD_BACKUP_LAST_ERROR_KEY, ""),
                            ])?
                        }
                        Err(error) => self.write_backup_metadata(&[
                            (ENCRYPTION_STATUS_KEY, "ENCRYPTION_FAILED"),
                            (ENCRYPTION_LAST_ERROR_KEY, &error.to_string()),
                            (CLOUD_BACKUP_STATUS_KEY, "ENCRYPTION_FAILED"),
                        ])?,
                    }
                } else {
                    self.write_backup_metadata(&[
                        (ENCRYPTION_STATUS_KEY, "PASSPHRASE_REQUIRED"),
                        (CLOUD_BACKUP_STATUS_KEY, "KEY_REQUIRED"),
                    ])?;
                }
            }
            Err(error) => {
                self.write_backup_metadata(&[
                    (STATUS_KEY, "BACKUP_FAILED"),
                    (LAST_ERROR_KEY, &error.to_string()),
                ])?;
            }
        }
        result
    }

    fn create_backup(&self) -> Result<BackupManifest, StorageError> {
        let destination = PathBuf::from(self.get_metadata(DEST_KEY)?.ok_or_else(|| {
            StorageError::ValidationFailed("Backup destination is not configured".into())
        })?);
        if !destination.is_dir() {
            return Err(StorageError::ValidationFailed(
                "Backup destination is unavailable".into(),
            ));
        }
        let id = Uuid::new_v4().to_string();
        let file_name = format!("brewpos-{id}.sqlite");
        let partial = destination.join(format!(".{file_name}.partial"));
        let final_path = destination.join(&file_name);
        let manifest_path = destination.join(format!("brewpos-{id}.json"));
        create_private_file(&partial, "Create backup partial file")?;
        let result = (|| -> Result<BackupManifest, StorageError> {
            let source =
                Connection::open_with_flags(self.db_path(), OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .map_err(|e| map_rusqlite_error(e, "Open live database for online backup"))?;
            source
                .busy_timeout(Duration::from_secs(5))
                .map_err(|e| map_rusqlite_error(e, "Set backup busy timeout"))?;
            let mut target = Connection::open(&partial)
                .map_err(|e| map_rusqlite_error(e, "Open backup target"))?;
            let backup = Backup::new(&source, &mut target)
                .map_err(|e| map_rusqlite_error(e, "Start SQLite online backup"))?;
            let deadline = Instant::now() + Duration::from_secs(90);
            loop {
                if Instant::now() > deadline {
                    return Err(StorageError::QueryFailed(
                        "SQLite online backup exceeded 90 seconds".into(),
                    ));
                }
                match backup
                    .step(128)
                    .map_err(|e| map_rusqlite_error(e, "Copy SQLite backup pages"))?
                {
                    StepResult::Done => break,
                    StepResult::More | StepResult::Busy | StepResult::Locked => {
                        thread::sleep(Duration::from_millis(5))
                    }
                    _ => {
                        return Err(StorageError::QueryFailed(
                            "Unknown SQLite backup step result".into(),
                        ))
                    }
                }
            }
            drop(backup);
            drop(target);
            drop(source);
            let (ledger_count, ledger_amount_vnd, outbox_count) = verify_database(&partial)?;
            let sha256 = file_sha256(&partial)?;
            let bytes = fs::metadata(&partial)
                .map_err(|e| io_error("Stat backup", e))?
                .len();
            OpenOptions::new()
                .read(true)
                .write(true)
                .open(&partial)
                .and_then(|file| file.sync_all())
                .map_err(|e| io_error("Sync backup", e))?;
            let created_at: String = {
                let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
                conn.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |row| {
                    row.get(0)
                })
                .map_err(|e| map_rusqlite_error(e, "Read backup timestamp"))?
            };
            let manifest = BackupManifest {
                backup_id: id,
                created_at,
                file_name,
                sha256,
                bytes,
                ledger_count,
                ledger_amount_vnd,
                outbox_count,
                same_volume: same_volume(self.db_path(), &destination),
                physical_drive_verified: false,
            };
            fs::rename(&partial, &final_path)
                .map_err(|e| io_error("Publish verified backup", e))?;
            let mut out = create_private_file(&manifest_path, "Create backup manifest")?;
            out.write_all(
                &serde_json::to_vec_pretty(&manifest)
                    .map_err(|e| io_error("Serialize backup manifest", e))?,
            )
            .map_err(|e| io_error("Write backup manifest", e))?;
            out.sync_all()
                .map_err(|e| io_error("Sync backup manifest", e))?;
            if let Err(error) = self.prune_backups(&destination, &manifest.backup_id) {
                eprintln!("[BREWPOS_BACKUP] retention cleanup deferred: {error}");
            }
            Ok(manifest)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&partial);
            let _ = fs::remove_file(&manifest_path);
            let _ = fs::remove_file(&final_path);
        }
        result
    }

    fn prune_backups(&self, directory: &Path, preserve_id: &str) -> Result<(), StorageError> {
        let mut manifests = Vec::new();
        for entry in fs::read_dir(directory).map_err(|e| io_error("List backups", e))? {
            let path = entry.map_err(|e| io_error("Read backup entry", e))?.path();
            let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if name.starts_with("brewpos-") && name.ends_with(".json") {
                manifests.push(path);
            }
        }
        manifests.sort();
        // UUID names do not sort by age; use manifest timestamp and retain only recognized pairs.
        let mut valid = Vec::new();
        for path in manifests {
            let Ok(bytes) = fs::read(&path) else { continue };
            let Ok(manifest) = serde_json::from_slice::<BackupManifest>(&bytes) else {
                continue;
            };
            if manifest.file_name != format!("brewpos-{}.sqlite", manifest.backup_id)
                || path != directory.join(format!("brewpos-{}.json", manifest.backup_id))
            {
                continue;
            }
            let db = directory.join(manifest.file_name);
            if !db.is_file() || file_sha256(&db).ok().as_deref() != Some(manifest.sha256.as_str()) {
                continue;
            }
            valid.push((manifest.created_at, manifest.backup_id, path, db));
        }
        valid.sort_by(|a, b| b.0.cmp(&a.0));
        let preserve_manifest = directory.join(format!("brewpos-{preserve_id}.json"));
        let mut kept = 1;
        for (_, backup_id, manifest, db) in valid {
            if manifest == preserve_manifest {
                continue;
            }
            if kept < RETAIN_COUNT {
                kept += 1;
                continue;
            }
            let encrypted = db.with_extension("sqlite.enc");
            if encrypted.is_file()
                && self
                    .get_metadata(&format!("cloud_backup_uploaded_{backup_id}"))?
                    .as_deref()
                    != Some("1")
            {
                // Never discard a pending encrypted backup while R2 is offline or unconfigured.
                continue;
            }
            if encrypted.is_file() {
                fs::remove_file(&encrypted)
                    .map_err(|e| io_error("Prune uploaded encrypted backup", e))?;
            }
            if db.is_file() {
                fs::remove_file(db).map_err(|e| io_error("Prune old backup", e))?;
            }
            fs::remove_file(manifest).map_err(|e| io_error("Prune old backup manifest", e))?;
        }
        Ok(())
    }
}
