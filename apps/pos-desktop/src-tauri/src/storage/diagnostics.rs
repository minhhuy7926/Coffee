use crate::storage::error::{map_rusqlite_error, StorageError};
use rusqlite::Connection;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PragmaState {
    pub journal_mode: String,
    pub synchronous: i64,
    pub foreign_keys: i64,
    pub busy_timeout_ms: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct IntegrityReport {
    pub db_path: String,
    pub sqlite_version: String,
    pub schema_version: i64,
    pub applied_migrations: i64,
    pub journal_mode: String,
    pub synchronous: i64,
    pub foreign_keys: i64,
    pub busy_timeout_ms: i64,
    pub integrity_check: String,
    pub integrity_ok: bool,
    pub foreign_key_violations: usize,
    pub migration_status: String,
}

/// Applies required SQLite safety PRAGMAs on the connection and reads back each
/// value from SQLite to prove the engine actually honored them.
pub fn apply_and_verify_pragmas(
    conn: &Connection,
    expected_busy_timeout_ms: u32,
) -> Result<PragmaState, StorageError> {
    conn.execute_batch(&format!(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = FULL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = {expected_busy_timeout_ms};"
    ))
    .map_err(|err| {
        StorageError::PragmaVerificationFailed(format!("Failed executing PRAGMA setup: {err}"))
    })?;

    let state = read_pragma_state(conn)?;

    if !state.journal_mode.eq_ignore_ascii_case("wal") {
        return Err(StorageError::PragmaVerificationFailed(format!(
            "Expected journal_mode='wal', got '{}'",
            state.journal_mode
        )));
    }
    if state.synchronous != 2 {
        return Err(StorageError::PragmaVerificationFailed(format!(
            "Expected synchronous=FULL (2), got {}",
            state.synchronous
        )));
    }
    if state.foreign_keys != 1 {
        return Err(StorageError::PragmaVerificationFailed(format!(
            "Expected foreign_keys=ON (1), got {}",
            state.foreign_keys
        )));
    }
    if state.busy_timeout_ms != i64::from(expected_busy_timeout_ms) {
        return Err(StorageError::PragmaVerificationFailed(format!(
            "Expected busy_timeout={}, got {}",
            expected_busy_timeout_ms, state.busy_timeout_ms
        )));
    }

    Ok(state)
}

pub fn read_pragma_state(conn: &Connection) -> Result<PragmaState, StorageError> {
    let journal_mode: String = conn
        .pragma_query_value(None, "journal_mode", |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Read PRAGMA journal_mode"))?;
    let synchronous: i64 = conn
        .pragma_query_value(None, "synchronous", |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Read PRAGMA synchronous"))?;
    let foreign_keys: i64 = conn
        .pragma_query_value(None, "foreign_keys", |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Read PRAGMA foreign_keys"))?;
    let busy_timeout_ms: i64 = conn
        .pragma_query_value(None, "busy_timeout", |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Read PRAGMA busy_timeout"))?;

    Ok(PragmaState {
        journal_mode,
        synchronous,
        foreign_keys,
        busy_timeout_ms,
    })
}

pub fn run_integrity_diagnostics(
    conn: &Connection,
    db_path: &Path,
) -> Result<IntegrityReport, StorageError> {
    let pragma_state = read_pragma_state(conn)?;
    let schema_version: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Read PRAGMA user_version"))?;

    let applied_migrations: i64 = conn
        .query_row("SELECT COUNT(*) FROM schema_migrations", [], |row| {
            row.get(0)
        })
        .unwrap_or(0);

    let mut integrity_stmt = conn
        .prepare("PRAGMA integrity_check")
        .map_err(|err| map_rusqlite_error(err, "Prepare PRAGMA integrity_check"))?;
    let integrity_rows: Vec<String> = integrity_stmt
        .query_map([], |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Query PRAGMA integrity_check"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| map_rusqlite_error(err, "Collect PRAGMA integrity_check"))?;

    let integrity_check = integrity_rows.join("; ");
    let integrity_ok = integrity_rows.len() == 1 && integrity_rows[0].eq_ignore_ascii_case("ok");

    let mut fk_stmt = conn
        .prepare("PRAGMA foreign_key_check")
        .map_err(|err| map_rusqlite_error(err, "Prepare PRAGMA foreign_key_check"))?;
    let fk_violations = fk_stmt
        .query_map([], |_row| Ok(()))
        .map_err(|err| map_rusqlite_error(err, "Query PRAGMA foreign_key_check"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| map_rusqlite_error(err, "Collect PRAGMA foreign_key_check"))?
        .len();

    if !integrity_ok || fk_violations > 0 {
        return Err(StorageError::IntegrityCheckFailed(format!(
            "integrity_check='{integrity_check}', foreign_key_violations={fk_violations}"
        )));
    }

    Ok(IntegrityReport {
        db_path: db_path.display().to_string(),
        sqlite_version: rusqlite::version().to_string(),
        schema_version,
        applied_migrations,
        journal_mode: pragma_state.journal_mode,
        synchronous: pragma_state.synchronous,
        foreign_keys: pragma_state.foreign_keys,
        busy_timeout_ms: pragma_state.busy_timeout_ms,
        integrity_check,
        integrity_ok,
        foreign_key_violations: fk_violations,
        migration_status: format!("up_to_date (v{schema_version})"),
    })
}
