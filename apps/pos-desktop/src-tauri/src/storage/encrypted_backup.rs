//! Portable encrypted SQLite backup format. The recovery phrase is never stored by this module.
use crate::storage::backup::{file_sha256, verify_database, BackupManifest};
use crate::storage::error::StorageError;
use argon2::{Algorithm, Argon2, Params, Version};
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use ring::rand::{SecureRandom, SystemRandom};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use uuid::Uuid;

const MAGIC: &[u8; 15] = b"BREWPOS-ENC-v1\0";
const SALT_LEN: usize = 16;
const NONCE_PREFIX_LEN: usize = 8;
const HASH_LEN: usize = 64;
const HEADER_LEN: usize = MAGIC.len() + SALT_LEN + NONCE_PREFIX_LEN + 8 + HASH_LEN;
const CHUNK_SIZE: usize = 1024 * 1024;
const TAG_LEN: usize = 16;

#[derive(Debug, Clone, Serialize)]
pub struct EncryptedBackupArtifact {
    pub backup_id: String,
    pub file_name: String,
    pub sha256: String,
    pub bytes: u64,
}

fn invalid(message: &str) -> StorageError {
    StorageError::ValidationFailed(message.into())
}

fn io(context: &str, error: impl std::fmt::Display) -> StorageError {
    StorageError::QueryFailed(format!("{context}: {error}"))
}

pub(crate) fn validate_passphrase(passphrase: &str) -> Result<(), StorageError> {
    if !(12..=1024).contains(&passphrase.len()) {
        return Err(invalid("Mật khẩu khôi phục phải dài 12–1024 byte UTF-8."));
    }
    Ok(())
}

fn key(passphrase: &str, salt: &[u8]) -> Result<LessSafeKey, StorageError> {
    let mut bytes = [0_u8; 32];
    // Format v1 fixes these parameters so a future dependency update cannot make old files unreadable.
    let params = Params::new(19 * 1024, 2, 1, Some(32))
        .map_err(|_| invalid("Tham số khóa bản sao không hợp lệ."))?;
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(passphrase.as_bytes(), salt, &mut bytes)
        .map_err(|_| invalid("Không tạo được khóa mã hóa bản sao."))?;
    let unbound = UnboundKey::new(&AES_256_GCM, &bytes)
        .map_err(|_| invalid("Không tạo được khóa AES-256-GCM."))?;
    bytes.fill(0);
    Ok(LessSafeKey::new(unbound))
}

fn nonce(prefix: &[u8], index: u32) -> Nonce {
    let mut bytes = [0_u8; 12];
    bytes[..NONCE_PREFIX_LEN].copy_from_slice(prefix);
    bytes[NONCE_PREFIX_LEN..].copy_from_slice(&index.to_be_bytes());
    Nonce::assume_unique_for_key(bytes)
}

fn aad(header: &[u8], index: u32) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(header.len() + 4);
    bytes.extend_from_slice(header);
    bytes.extend_from_slice(&index.to_be_bytes());
    bytes
}

fn private_file(path: &Path) -> Result<File, StorageError> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
        .open(path)
        .map_err(|error| io("Create encrypted backup", error))
}

fn chunk_count(plain_len: u64) -> Result<u32, StorageError> {
    if plain_len == 0 {
        return Err(invalid("Bản sao SQLite rỗng."));
    }
    let chunks = plain_len.div_ceil(CHUNK_SIZE as u64);
    u32::try_from(chunks).map_err(|_| invalid("Bản sao vượt giới hạn định dạng mã hóa."))
}

/// Encrypt an already verified online backup into a separate portable artifact.
/// The original SQLite backup remains intact on every failure.
pub fn encrypt_verified_backup(
    source: &Path,
    destination: &Path,
    manifest: &BackupManifest,
    passphrase: &str,
) -> Result<EncryptedBackupArtifact, StorageError> {
    validate_passphrase(passphrase)?;
    Uuid::parse_str(&manifest.backup_id).map_err(|_| invalid("Mã bản sao không hợp lệ."))?;
    let expected_name = format!("brewpos-{}.sqlite", manifest.backup_id);
    if manifest.file_name != expected_name
        || source.file_name().and_then(|name| name.to_str()) != Some(expected_name.as_str())
        || manifest.sha256.len() != HASH_LEN
        || !manifest.sha256.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(invalid("Thông tin bản sao SQLite không hợp lệ."));
    }
    let source_len = fs::metadata(source)
        .map_err(|error| io("Read SQLite backup metadata", error))?
        .len();
    if source_len != manifest.bytes {
        return Err(StorageError::ChecksumMismatch(
            "Kích thước bản sao SQLite đã thay đổi.".into(),
        ));
    }
    let fingerprint = verify_database(source)?;
    if fingerprint
        != (
            manifest.ledger_count,
            manifest.ledger_amount_vnd,
            manifest.outbox_count,
        )
        || file_sha256(source)? != manifest.sha256
    {
        return Err(StorageError::ChecksumMismatch(
            "Bản sao SQLite không còn khớp manifest.".into(),
        ));
    }
    let total_chunks = chunk_count(source_len)?;
    if destination.exists() {
        return Err(invalid("Tệp mã hóa đích đã tồn tại."));
    }
    let parent = destination
        .parent()
        .ok_or_else(|| invalid("Đường dẫn đích mã hóa không hợp lệ."))?;
    if !parent.is_dir() {
        return Err(invalid("Thư mục đích mã hóa không tồn tại."));
    }
    let random = SystemRandom::new();
    let mut salt = [0_u8; SALT_LEN];
    let mut prefix = [0_u8; NONCE_PREFIX_LEN];
    random
        .fill(&mut salt)
        .map_err(|_| invalid("Không tạo được salt ngẫu nhiên."))?;
    random
        .fill(&mut prefix)
        .map_err(|_| invalid("Không tạo được nonce ngẫu nhiên."))?;
    let mut header = Vec::with_capacity(HEADER_LEN);
    header.extend_from_slice(MAGIC);
    header.extend_from_slice(&salt);
    header.extend_from_slice(&prefix);
    header.extend_from_slice(&source_len.to_le_bytes());
    header.extend_from_slice(manifest.sha256.as_bytes());
    let cipher = key(passphrase, &salt)?;
    let partial = parent.join(format!(".brewpos-{}.enc.partial", Uuid::new_v4()));
    let result = (|| -> Result<EncryptedBackupArtifact, StorageError> {
        let mut input = File::open(source).map_err(|error| io("Open SQLite backup", error))?;
        let mut output = private_file(&partial)?;
        output
            .write_all(&header)
            .map_err(|error| io("Write encrypted backup header", error))?;
        let mut remaining = source_len;
        for index in 0..total_chunks {
            let count = remaining.min(CHUNK_SIZE as u64) as usize;
            let mut chunk = vec![0_u8; count];
            input
                .read_exact(&mut chunk)
                .map_err(|error| io("Read SQLite backup chunk", error))?;
            cipher
                .seal_in_place_append_tag(
                    nonce(&prefix, index),
                    Aad::from(aad(&header, index)),
                    &mut chunk,
                )
                .map_err(|_| invalid("Không mã hóa được bản sao SQLite."))?;
            output
                .write_all(&chunk)
                .map_err(|error| io("Write encrypted backup chunk", error))?;
            remaining -= count as u64;
        }
        let mut extra = [0_u8; 1];
        if input
            .read(&mut extra)
            .map_err(|error| io("Check backup size", error))?
            != 0
        {
            return Err(invalid("Bản sao SQLite thay đổi trong lúc mã hóa."));
        }
        output
            .sync_all()
            .map_err(|error| io("Sync encrypted backup", error))?;
        drop(output);
        let sha256 = file_sha256(&partial)?;
        let bytes = fs::metadata(&partial)
            .map_err(|error| io("Stat encrypted backup", error))?
            .len();
        fs::rename(&partial, destination).map_err(|error| io("Publish encrypted backup", error))?;
        Ok(EncryptedBackupArtifact {
            backup_id: manifest.backup_id.clone(),
            file_name: destination
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| invalid("Tên tệp mã hóa không hợp lệ."))?
                .to_string(),
            sha256,
            bytes,
        })
    })();
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

/// Decrypt to a new database path only; never overwrite the live SQLite file.
pub fn decrypt_backup_to_new_database(
    encrypted: &Path,
    destination: &Path,
    passphrase: &str,
) -> Result<(i64, i64, i64), StorageError> {
    validate_passphrase(passphrase)?;
    if destination.exists() {
        return Err(invalid("Không được ghi đè cơ sở dữ liệu đang tồn tại."));
    }
    let parent = destination
        .parent()
        .ok_or_else(|| invalid("Đường dẫn khôi phục không hợp lệ."))?;
    if !parent.is_dir() {
        return Err(invalid("Thư mục khôi phục không tồn tại."));
    }
    let mut input = File::open(encrypted).map_err(|error| io("Open encrypted backup", error))?;
    let mut header = [0_u8; HEADER_LEN];
    input
        .read_exact(&mut header)
        .map_err(|_| invalid("Tệp mã hóa thiếu header."))?;
    if &header[..MAGIC.len()] != MAGIC {
        return Err(invalid("Tệp mã hóa không đúng định dạng BrewPOS."));
    }
    let salt_start = MAGIC.len();
    let prefix_start = salt_start + SALT_LEN;
    let len_start = prefix_start + NONCE_PREFIX_LEN;
    let hash_start = len_start + 8;
    let prefix = &header[prefix_start..len_start];
    let plain_len = u64::from_le_bytes(
        header[len_start..hash_start]
            .try_into()
            .map_err(|_| invalid("Header bản sao không hợp lệ."))?,
    );
    let expected_hash = std::str::from_utf8(&header[hash_start..])
        .map_err(|_| invalid("Checksum bản sao không hợp lệ."))?;
    if !expected_hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(invalid("Checksum bản sao không hợp lệ."));
    }
    let total_chunks = chunk_count(plain_len)?;
    let expected_len = HEADER_LEN as u64 + plain_len + total_chunks as u64 * TAG_LEN as u64;
    if fs::metadata(encrypted)
        .map_err(|error| io("Stat encrypted backup", error))?
        .len()
        != expected_len
    {
        return Err(invalid("Tệp mã hóa bị cắt ngắn hoặc có dữ liệu thừa."));
    }
    let cipher = key(passphrase, &header[salt_start..prefix_start])?;
    let partial = parent.join(format!(".brewpos-restore-{}.partial", Uuid::new_v4()));
    let result = (|| -> Result<(i64, i64, i64), StorageError> {
        let mut output = private_file(&partial)?;
        let mut hash = Sha256::new();
        let mut remaining = plain_len;
        for index in 0..total_chunks {
            let count = remaining.min(CHUNK_SIZE as u64) as usize;
            let mut chunk = vec![0_u8; count + TAG_LEN];
            input
                .read_exact(&mut chunk)
                .map_err(|_| invalid("Tệp mã hóa bị cắt ngắn."))?;
            let plaintext = cipher
                .open_in_place(
                    nonce(prefix, index),
                    Aad::from(aad(&header, index)),
                    &mut chunk,
                )
                .map_err(|_| invalid("Sai mật khẩu khôi phục hoặc tệp mã hóa đã bị sửa."))?;
            hash.update(&*plaintext);
            output
                .write_all(plaintext)
                .map_err(|error| io("Write restored SQLite chunk", error))?;
            remaining -= count as u64;
        }
        if format!("{:x}", hash.finalize()) != expected_hash {
            return Err(StorageError::ChecksumMismatch(
                "Checksum SQLite sau giải mã không khớp.".into(),
            ));
        }
        output
            .sync_all()
            .map_err(|error| io("Sync restored SQLite", error))?;
        drop(output);
        let fingerprint = verify_database(&partial)?;
        fs::rename(&partial, destination).map_err(|error| io("Publish restored SQLite", error))?;
        Ok(fingerprint)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

/// Authenticate the first encrypted chunk before accepting a passphrase for this app launch.
/// Full integrity is still checked by the restore path.
pub fn check_backup_passphrase(encrypted: &Path, passphrase: &str) -> Result<(), StorageError> {
    validate_passphrase(passphrase)?;
    let mut input = File::open(encrypted).map_err(|error| io("Open encrypted backup", error))?;
    let mut header = [0_u8; HEADER_LEN];
    input
        .read_exact(&mut header)
        .map_err(|_| invalid("Tệp mã hóa thiếu header."))?;
    if &header[..MAGIC.len()] != MAGIC {
        return Err(invalid("Tệp mã hóa không đúng định dạng BrewPOS."));
    }
    let salt_start = MAGIC.len();
    let prefix_start = salt_start + SALT_LEN;
    let len_start = prefix_start + NONCE_PREFIX_LEN;
    let plain_len = u64::from_le_bytes(
        header[len_start..len_start + 8]
            .try_into()
            .map_err(|_| invalid("Header bản sao không hợp lệ."))?,
    );
    let total_chunks = chunk_count(plain_len)?;
    let expected_len = HEADER_LEN as u64 + plain_len + total_chunks as u64 * TAG_LEN as u64;
    if fs::metadata(encrypted)
        .map_err(|error| io("Stat encrypted backup", error))?
        .len()
        != expected_len
    {
        return Err(invalid("Tệp mã hóa bị cắt ngắn hoặc có dữ liệu thừa."));
    }
    let cipher = key(passphrase, &header[salt_start..prefix_start])?;
    let first_len = plain_len.min(CHUNK_SIZE as u64) as usize + TAG_LEN;
    let mut first_chunk = vec![0_u8; first_len];
    input
        .read_exact(&mut first_chunk)
        .map_err(|_| invalid("Tệp mã hóa bị cắt ngắn."))?;
    cipher
        .open_in_place(
            nonce(&header[prefix_start..len_start], 0),
            Aad::from(aad(&header, 0)),
            &mut first_chunk,
        )
        .map_err(|_| invalid("Mật khẩu không mở được bản sao mã hóa gần nhất."))?;
    Ok(())
}
