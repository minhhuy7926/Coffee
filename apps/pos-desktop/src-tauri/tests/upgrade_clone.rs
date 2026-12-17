//! Manual, ignored migration smoke test for a copy of an existing POS database.
//! Set BREWPOS_UPGRADE_CLONE_PATH to the copied SQLite file; never point it at the live file.

use brewpos_terminal_lib::storage::{StorageConfig, StorageManager};
use rusqlite::Connection;

#[test]
#[ignore = "run only on an isolated backup copy"]
fn existing_database_copy_opens_and_remains_integral() {
    let path = std::path::PathBuf::from(
        std::env::var("BREWPOS_UPGRADE_CLONE_PATH").expect("set clone path"),
    );
    assert!(path.is_file(), "clone must exist");
    assert!(
        path.to_string_lossy().contains("upgrade-clone"),
        "refuse live database path"
    );
    let manager = StorageManager::open(StorageConfig::new(path.clone()))
        .expect("migrate isolated database copy");
    drop(manager);
    let db = Connection::open(path).expect("open migrated copy");
    let integrity: String = db
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .expect("integrity check");
    let foreign_keys: i64 = db
        .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })
        .expect("foreign key check");
    assert_eq!(integrity, "ok");
    assert_eq!(foreign_keys, 0);
}
