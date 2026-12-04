use crate::storage::error::StorageError;
use std::path::PathBuf;
use tauri::Manager;

pub const DEFAULT_DB_FILENAME: &str = "brewpos.sqlite";
pub const DEFAULT_BUSY_TIMEOUT_MS: u32 = 5000;
pub const TEST_DB_PATH_ENV: &str = "BREWPOS_TEST_DB_PATH";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageConfig {
    pub db_path: PathBuf,
    pub busy_timeout_ms: u32,
}

impl StorageConfig {
    pub fn new(db_path: PathBuf) -> Self {
        Self {
            db_path,
            busy_timeout_ms: DEFAULT_BUSY_TIMEOUT_MS,
        }
    }
}

/// Resolves the SQLite database path under the OS application data directory (`<app_data_dir>/brewpos.sqlite`),
/// or honors `BREWPOS_TEST_DB_PATH` during isolated restart/CLI verification harnesses.
pub fn resolve_app_db_path(app: &tauri::AppHandle) -> Result<PathBuf, StorageError> {
    if let Ok(override_path) = std::env::var(TEST_DB_PATH_ENV) {
        let trimmed = override_path.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }

    let app_data_dir = app.path().app_data_dir().map_err(|err| {
        StorageError::DirectoryCreation(format!("Cannot resolve app_data_dir: {err}"))
    })?;

    Ok(app_data_dir.join(DEFAULT_DB_FILENAME))
}
