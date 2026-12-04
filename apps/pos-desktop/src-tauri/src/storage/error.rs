use serde::Serialize;
use std::fmt;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "code", content = "detail")]
pub enum StorageError {
    DirectoryCreation(String),
    OpenDatabase(String),
    PragmaVerificationFailed(String),
    MigrationFailed(String),
    ChecksumMismatch(String),
    UnsupportedSchemaVersion { current: i64, max_supported: i64 },
    IntegrityCheckFailed(String),
    ConstraintViolation(String),
    ValidationFailed(String),
    Unauthorized(String),
    SeedFailed(String),
    InvalidStateTransition { from: String, to: String },
    RevisionConflict { expected: i64, actual: i64 },
    QueryFailed(String),
    NotFound(String),
    LockPoisoned,
}

impl fmt::Display for StorageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StorageError::DirectoryCreation(msg) => {
                write!(f, "Failed to create SQLite data directory: {msg}")
            }
            StorageError::OpenDatabase(msg) => write!(f, "Failed to open SQLite database: {msg}"),
            StorageError::PragmaVerificationFailed(msg) => {
                write!(f, "SQLite PRAGMA verification failed: {msg}")
            }
            StorageError::MigrationFailed(msg) => write!(f, "SQLite migration failed: {msg}"),
            StorageError::ChecksumMismatch(msg) => {
                write!(f, "Applied migration checksum mismatch: {msg}")
            }
            StorageError::UnsupportedSchemaVersion {
                current,
                max_supported,
            } => write!(
                f,
                "Unsupported schema version {current}; this build only supports up to version {max_supported}. Refusing to downgrade or reset database."
            ),
            StorageError::IntegrityCheckFailed(msg) => {
                write!(f, "SQLite integrity check failed: {msg}")
            }
            StorageError::ConstraintViolation(msg) => {
                write!(f, "SQLite constraint violation: {msg}")
            }
            StorageError::ValidationFailed(msg) => {
                write!(f, "Storage input validation failed: {msg}")
            }
            StorageError::Unauthorized(msg) => write!(f, "Access denied: {msg}"),
            StorageError::SeedFailed(msg) => {
                write!(f, "Initial catalog seed failed: {msg}")
            }
            StorageError::InvalidStateTransition { from, to } => {
                write!(f, "Invalid order state transition from '{from}' to '{to}'")
            }
            StorageError::RevisionConflict { expected, actual } => {
                write!(
                    f,
                    "Order revision conflict: expected revision {expected}, actual revision {actual}"
                )
            }
            StorageError::QueryFailed(msg) => write!(f, "SQLite query failed: {msg}"),
            StorageError::NotFound(msg) => write!(f, "Record not found: {msg}"),
            StorageError::LockPoisoned => write!(f, "Storage mutex lock poisoned"),
        }
    }
}

impl std::error::Error for StorageError {}

pub fn map_rusqlite_error(err: rusqlite::Error, context: &str) -> StorageError {
    match &err {
        rusqlite::Error::SqliteFailure(ffi_err, _)
            if ffi_err.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            StorageError::ConstraintViolation(format!("{context}: {err}"))
        }
        rusqlite::Error::QueryReturnedNoRows => StorageError::NotFound(context.to_string()),
        _ => StorageError::QueryFailed(format!("{context}: {err}")),
    }
}
