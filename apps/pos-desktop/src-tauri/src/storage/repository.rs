use crate::storage::auth::StaffSession;
use crate::storage::catalog_seed::ensure_initial_catalog_seeded;
use crate::storage::config::StorageConfig;
use crate::storage::diagnostics::{
    apply_and_verify_pragmas, run_integrity_diagnostics, IntegrityReport,
};
use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::migrations::run_migrations;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use zeroize::Zeroizing;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct StorageProbeRecord {
    pub probe_id: String,
    pub label: String,
    pub payload: String,
    pub created_at: String,
}

#[derive(Debug)]
pub struct StorageManager {
    pub(crate) config: StorageConfig,
    pub(crate) conn: Mutex<Connection>,
    pub(crate) sessions: Mutex<HashMap<String, StaffSession>>,
    pub(crate) backup_lock: Mutex<()>,
    pub(crate) backup_passphrase: Mutex<Option<Zeroizing<String>>>,
    pub(crate) backup_upload_in_flight: AtomicBool,
    pub(crate) loyalty_refresh_lock: tauri::async_runtime::Mutex<()>,
    pub(crate) sync_in_flight: AtomicBool,
    pub(crate) sync_rerun_requested: AtomicBool,
    pub(crate) menu_pull_in_flight: AtomicBool,
    pub(crate) menu_pull_rerun_requested: AtomicBool,
    pub(crate) table_pull_in_flight: AtomicBool,
    pub(crate) table_pull_rerun_requested: AtomicBool,
}

impl StorageManager {
    /// Opens SQLite at `config.db_path`, ensures parent directory exists, configures
    /// and verifies WAL + FULL + FK + busy_timeout, runs idempotent migrations, and verifies integrity.
    pub fn open(config: StorageConfig) -> Result<Self, StorageError> {
        let parent_dir = config.db_path.parent().ok_or_else(|| {
            StorageError::DirectoryCreation(format!(
                "Database path '{}' has no parent directory",
                config.db_path.display()
            ))
        })?;

        if !parent_dir.as_os_str().is_empty() {
            std::fs::create_dir_all(parent_dir).map_err(|err| {
                StorageError::DirectoryCreation(format!(
                    "Cannot create directory '{}': {err}",
                    parent_dir.display()
                ))
            })?;
        }

        let mut conn = Connection::open(&config.db_path).map_err(|err| {
            StorageError::OpenDatabase(format!(
                "Cannot open SQLite database '{}': {err}",
                config.db_path.display()
            ))
        })?;

        apply_and_verify_pragmas(&conn, config.busy_timeout_ms)?;
        run_migrations(&mut conn)?;
        ensure_initial_catalog_seeded(&mut conn)?;
        run_integrity_diagnostics(&conn, &config.db_path)?;

        let manager = Self {
            config,
            conn: Mutex::new(conn),
            sessions: Mutex::new(HashMap::new()),
            backup_lock: Mutex::new(()),
            backup_passphrase: Mutex::new(None),
            backup_upload_in_flight: AtomicBool::new(false),
            loyalty_refresh_lock: Default::default(),
            sync_in_flight: AtomicBool::new(false),
            sync_rerun_requested: AtomicBool::new(false),
            menu_pull_in_flight: AtomicBool::new(false),
            menu_pull_rerun_requested: AtomicBool::new(false),
            table_pull_in_flight: AtomicBool::new(false),
            table_pull_rerun_requested: AtomicBool::new(false),
        };
        manager.recover_inflight_print_jobs()?;
        manager.recover_inflight_labels()?;
        if let Err(err) = manager.recover_missing_label_print_jobs() {
            eprintln!("[BrewPOS] Non-fatal label queue recovery warning on startup: {err}");
        }
        match crate::storage::encrypted_backup::load_persisted_passphrase(manager.db_path()) {
            Ok(Some(secret)) => {
                if let Ok(mut slot) = manager.backup_passphrase.lock() {
                    *slot = Some(secret);
                }
            }
            Ok(None) => {}
            Err(err) => {
                eprintln!(
                    "[BREWPOS_BACKUP] Non-fatal persisted passphrase warning on startup: {err}"
                );
            }
        }
        Ok(manager)
    }

    pub fn db_path(&self) -> &Path {
        &self.config.db_path
    }

    pub fn diagnostics(&self) -> Result<IntegrityReport, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        run_integrity_diagnostics(&conn, &self.config.db_path)
    }

    pub fn get_metadata(&self, key: &str) -> Result<Option<String>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.query_row(
            "SELECT meta_value FROM app_metadata WHERE meta_key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Read app_metadata"))
    }

    pub fn set_metadata(&self, key: &str, value: &str) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO app_metadata (meta_key, meta_value)
             VALUES (?1, ?2)
             ON CONFLICT(meta_key) DO UPDATE SET
               meta_value = excluded.meta_value,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
            params![key, value],
        )
        .map_err(|err| map_rusqlite_error(err, "Upsert app_metadata"))?;
        Ok(())
    }

    pub fn increment_boot_counter(&self) -> Result<i64, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let current_str: Option<String> = conn
            .query_row(
                "SELECT meta_value FROM app_metadata WHERE meta_key = 'boot_count'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Read boot_count"))?;

        let next_count = match current_str {
            Some(raw) => {
                raw.trim().parse::<i64>().map_err(|_| {
                    StorageError::QueryFailed(format!("Corrupt boot_count metadata value: '{raw}'"))
                })? + 1
            }
            None => 1,
        };

        conn.execute(
            "INSERT INTO app_metadata (meta_key, meta_value)
             VALUES ('boot_count', ?1)
             ON CONFLICT(meta_key) DO UPDATE SET
               meta_value = excluded.meta_value,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
            params![next_count.to_string()],
        )
        .map_err(|err| map_rusqlite_error(err, "Update boot_count"))?;

        Ok(next_count)
    }

    pub fn write_persistence_probe(
        &self,
        probe_id: &str,
        label: &str,
        payload: &str,
    ) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO storage_probes (probe_id, label, payload)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(probe_id) DO UPDATE SET
               label = excluded.label,
               payload = excluded.payload",
            params![probe_id, label, payload],
        )
        .map_err(|err| map_rusqlite_error(err, "Write storage_probes record"))?;
        Ok(())
    }

    pub fn read_persistence_probe(
        &self,
        probe_id: &str,
    ) -> Result<Option<StorageProbeRecord>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.query_row(
            "SELECT probe_id, label, payload, created_at
             FROM storage_probes
             WHERE probe_id = ?1",
            params![probe_id],
            |row| {
                Ok(StorageProbeRecord {
                    probe_id: row.get(0)?,
                    label: row.get(1)?,
                    payload: row.get(2)?,
                    created_at: row.get(3)?,
                })
            },
        )
        .optional()
        .map_err(|err| map_rusqlite_error(err, "Read storage_probes record"))
    }

    pub fn record_probe_event(
        &self,
        event_id: &str,
        probe_id: &str,
        sequence_no: i64,
        amount_vnd: i64,
        status: &str,
    ) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO storage_probe_events (event_id, probe_id, sequence_no, amount_vnd, status)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![event_id, probe_id, sequence_no, amount_vnd, status],
        )
        .map_err(|err| map_rusqlite_error(err, "Insert storage_probe_events"))?;
        Ok(())
    }
}
