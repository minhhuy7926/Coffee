use super::migrations::{run_migrations_with_specs, MigrationSpec};
use super::payments::PaymentFailpoint;
use super::*;
use rusqlite::{params, Connection};
use tempfile::TempDir;

#[test]
fn cloud_admin_opens_one_local_admin_session_with_audit() {
    let dir = TempDir::new().expect("temp dir");
    let manager = StorageManager::open(StorageConfig::new(dir.path().join("cloud-admin.sqlite")))
        .expect("open database");
    assert!(manager.login_admin_from_cloud("owner").is_err());
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin123".into()),
            display_name: "Quản trị viên".into(),
            pin: "Local@123".into(),
        })
        .expect("bootstrap");
    let session = manager
        .login_admin_from_cloud("owner")
        .expect("cloud admin session");
    assert_eq!(session.role, "ADMIN");
    assert_eq!(session.staff_id, "admin123");
    assert_eq!(session.display_name, "owner");
    assert!(manager
        .require_role(&session.session_token, "ADMIN")
        .is_ok());
    assert_eq!(
        manager
            .require_role_identity(&session.session_token, "ADMIN")
            .unwrap()
            .display_name,
        "owner"
    );
    let conn = manager.conn.lock().expect("database");
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM staff_auth_audit WHERE staff_id = 'admin123' AND event_type = 'LOGIN_OK' AND detail = 'CLOUD_ADMIN:owner'",
        [], |row| row.get(0),
    ).expect("audit");
    assert_eq!(count, 1);
}

#[test]
fn tc_bp27_online_backup_verifies_wal_and_preserves_last_good_on_destination_failure() {
    let dir = TempDir::new().expect("temp dir");
    let db = dir.path().join("live.sqlite");
    let backup_dir = dir.path().join("backup-drive-fixture");
    std::fs::create_dir(&backup_dir).expect("backup directory");
    let manager =
        StorageManager::open(StorageConfig::new(db.clone())).expect("open live WAL database");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@123".into(),
        })
        .expect("login");
    let shift = manager.open_cash_shift(0, "bp27-shift").expect("shift");
    let order = save_cash_test_order(&manager, "bp27-order");
    manager
        .confirm_cash_payment(sample_cash_request(&order.order_id, 1, 30000, "bp27-sale"))
        .expect("sale");
    let configured = manager
        .configure_backup_destination(&admin.session_token, &backup_dir)
        .expect("configure");
    assert_eq!(configured.status, "CONFIGURED_NO_BACKUP");
    assert_eq!(configured.same_volume, Some(true));
    assert!(!configured.physical_drive_verified);
    let manifest = manager
        .run_backup_now(&admin.session_token)
        .expect("online backup");
    assert_eq!(manifest.ledger_count, 1);
    assert_eq!(manifest.ledger_amount_vnd, 30000);
    assert_eq!(manifest.outbox_count, 1);
    let backup_path = backup_dir.join(&manifest.file_name);
    assert_eq!(
        super::backup::file_sha256(&backup_path).expect("sha256"),
        manifest.sha256
    );
    assert_eq!(
        super::backup::verify_database(&backup_path).expect("restore-open integrity"),
        (1, 30000, 1)
    );
    assert!(
        !manager
            .backup_encryption_status(&admin.session_token)
            .expect("encryption status")
            .armed_for_this_launch
    );
    let armed = manager
        .arm_backup_encryption(&admin.session_token, "safe test recovery phrase")
        .expect("arm encryption for launch");
    assert!(armed.armed_for_this_launch);
    assert!(backup_path.with_extension("sqlite.enc").is_file());
    assert!(manager
        .arm_backup_encryption(&admin.session_token, "wrong test recovery phrase")
        .is_err());
    let encrypted = dir.path().join("bp27.sqlite.enc");
    let artifact = super::encrypted_backup::encrypt_verified_backup(
        &backup_path,
        &encrypted,
        &manifest,
        "safe test recovery phrase",
    )
    .expect("encrypt verified backup");
    assert_eq!(artifact.backup_id, manifest.backup_id);
    assert_eq!(
        super::backup::file_sha256(&encrypted).expect("encrypted checksum"),
        artifact.sha256
    );
    let restored = dir.path().join("restored-from-encrypted.sqlite");
    assert_eq!(
        super::encrypted_backup::decrypt_backup_to_new_database(
            &encrypted,
            &restored,
            "safe test recovery phrase"
        )
        .expect("decrypt backup"),
        (1, 30000, 1)
    );
    assert_eq!(
        super::backup::file_sha256(&restored).expect("restored checksum"),
        manifest.sha256
    );
    assert!(super::encrypted_backup::decrypt_backup_to_new_database(
        &encrypted,
        &dir.path().join("wrong-passphrase.sqlite"),
        "wrong test recovery phrase"
    )
    .is_err());
    assert!(!dir.path().join("wrong-passphrase.sqlite").exists());
    let mut damaged_bytes = std::fs::read(&encrypted).expect("read encrypted backup");
    let last = damaged_bytes.len() - 1;
    damaged_bytes[last] ^= 1;
    let damaged = dir.path().join("damaged.sqlite.enc");
    std::fs::write(&damaged, damaged_bytes).expect("write damaged backup");
    assert!(super::encrypted_backup::decrypt_backup_to_new_database(
        &damaged,
        &dir.path().join("damaged-restored.sqlite"),
        "safe test recovery phrase"
    )
    .is_err());
    assert!(!dir.path().join("damaged-restored.sqlite").exists());
    assert_eq!(
        manager.backup_health().expect("health").status,
        "BACKUP_OK_SAME_OR_UNKNOWN_VOLUME"
    );
    assert!(manager
        .run_scheduled_backup_if_due()
        .expect("schedule")
        .is_none());

    let closed = manager
        .close_cash_shift(CloseCashShiftInput {
            reviewed_expected_vnd: None,
            shift_id: shift.shift_id,
            counted_cash_vnd: 30000,
            note: String::new(),
            idempotency_key: "bp27-close".into(),
        })
        .expect("close shift");
    assert_eq!(closed.status, "SHIFT_CLOSED");
    let after_close = manager
        .run_scheduled_backup_if_due()
        .expect("backup after close")
        .expect("closed shift must trigger backup before 24 hours");
    assert!(backup_dir
        .join(&after_close.file_name)
        .with_extension("sqlite.enc")
        .is_file());
    assert_eq!(
        manager
            .backup_encryption_status(&admin.session_token)
            .expect("status after close")
            .last_encrypted_backup_id
            .as_deref(),
        Some(after_close.backup_id.as_str())
    );
    let closed_backup = Connection::open(backup_dir.join(&after_close.file_name))
        .expect("open closed shift backup");
    let closed_count: i64 = closed_backup
        .query_row(
            "SELECT COUNT(*) FROM cash_shifts WHERE status = 'SHIFT_CLOSED'",
            [],
            |row| row.get(0),
        )
        .expect("read shift from backup");
    assert_eq!(closed_count, 1);
    drop(closed_backup);
    assert!(manager
        .run_scheduled_backup_if_due()
        .expect("schedule after close")
        .is_none());

    let relocated = dir.path().join("retained-good-backup");
    std::fs::rename(&backup_dir, &relocated).expect("relocate fixture");
    std::fs::write(&backup_dir, b"not a directory").expect("block destination");
    assert!(manager.run_backup_now(&admin.session_token).is_err());
    let failed = manager.backup_health().expect("failed health");
    assert_eq!(failed.status, "BACKUP_FAILED");
    assert!(failed.last_error.is_some());
    assert_eq!(
        failed.last_backup_id.as_deref(),
        Some(after_close.backup_id.as_str())
    );
    assert_eq!(
        super::backup::verify_database(&relocated.join(manifest.file_name))
            .expect("old good backup"),
        (1, 30000, 1)
    );
    println!("BP27_BACKUP ledger=1 amount_vnd=30000 outbox=1 sha256_verified=true integrity=ok failed_destination_preserves_good=true same_volume_warning=true");
}

#[test]
fn tc_bp28_restore_only_new_database_rejects_newer_live_and_corrupt_backup() {
    let dir = TempDir::new().expect("temp dir");
    let db = dir.path().join("live.sqlite");
    let backup_dir = dir.path().join("backup");
    std::fs::create_dir(&backup_dir).expect("backup directory");
    let manager = StorageManager::open(StorageConfig::new(db.clone())).expect("open live");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@123".into(),
        })
        .expect("login");
    manager.open_cash_shift(0, "bp28-shift").expect("shift");
    let first = save_cash_test_order(&manager, "bp28-first");
    manager
        .confirm_cash_payment(sample_cash_request(
            &first.order_id,
            1,
            30000,
            "bp28-first-sale",
        ))
        .expect("first sale");
    manager
        .configure_backup_destination(&admin.session_token, &backup_dir)
        .expect("configure");
    let manifest = manager
        .run_backup_now(&admin.session_token)
        .expect("backup");
    let manifest_path = backup_dir.join(format!("brewpos-{}.json", manifest.backup_id));
    let restored = dir.path().join("restored-test.sqlite");
    let preview = manager
        .restore_backup_to_new_database(&admin.session_token, &manifest_path, &restored)
        .expect("restore separate");
    assert_eq!(
        (
            preview.ledger_count,
            preview.ledger_amount_vnd,
            preview.outbox_count
        ),
        (1, 30000, 1)
    );
    assert_eq!(
        super::backup::verify_database(&restored).expect("restored DB integrity"),
        (1, 30000, 1)
    );
    let second = save_cash_test_order(&manager, "bp28-second");
    manager
        .confirm_cash_payment(sample_cash_request(
            &second.order_id,
            1,
            30000,
            "bp28-second-sale",
        ))
        .expect("newer sale");
    assert!(manager
        .restore_backup_to_new_database(&admin.session_token, &manifest_path, &db)
        .is_err());
    assert_eq!(
        super::backup::verify_database(&db).expect("new live data intact"),
        (2, 60000, 2)
    );
    let backup_file = backup_dir.join(manifest.file_name);
    use std::io::{Seek, SeekFrom, Write};
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .open(&backup_file)
        .expect("open backup to corrupt");
    file.seek(SeekFrom::Start(100)).expect("seek");
    file.write_all(b"X").expect("corrupt byte");
    file.sync_all().expect("sync corruption");
    let rejected_target = dir.path().join("should-not-exist.sqlite");
    assert!(matches!(
        manager.restore_backup_to_new_database(
            &admin.session_token,
            &manifest_path,
            &rejected_target
        ),
        Err(StorageError::ChecksumMismatch(_))
    ));
    assert!(!rejected_target.exists());
    assert_eq!(
        super::backup::verify_database(&db).expect("source still good"),
        (2, 60000, 2)
    );
    println!("BP28_RESTORE backup_ledger=1 backup_amount_vnd=30000 newer_live_ledger=2 newer_live_amount_vnd=60000 overwrite_denied=true corrupt_checksum_denied=true");
}

#[test]
fn bp27_retention_never_prunes_newly_verified_backup() {
    let dir = TempDir::new().expect("temp dir");
    let backup_dir = dir.path().join("backup");
    std::fs::create_dir(&backup_dir).expect("backup directory");
    let manager =
        StorageManager::open(StorageConfig::new(dir.path().join("live.sqlite"))).expect("open");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@123".into(),
        })
        .expect("login");
    manager
        .configure_backup_destination(&admin.session_token, &backup_dir)
        .expect("configure");
    let mut newest = None;
    for _ in 0..9 {
        newest = Some(
            manager
                .run_backup_now(&admin.session_token)
                .expect("backup"),
        );
    }
    let newest = newest.expect("last manifest");
    assert!(backup_dir.join(&newest.file_name).is_file());
    assert!(backup_dir
        .join(format!("brewpos-{}.json", newest.backup_id))
        .is_file());
    let files: Vec<_> = std::fs::read_dir(&backup_dir)
        .expect("list")
        .map(|entry| entry.expect("entry").path())
        .collect();
    assert_eq!(
        files
            .iter()
            .filter(|path| path.extension().is_some_and(|ext| ext == "sqlite"))
            .count(),
        7
    );
    assert_eq!(
        files
            .iter()
            .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
            .count(),
        7
    );
}

#[test]
fn pending_encrypted_backup_is_not_pruned_before_cloud_ack() {
    let dir = TempDir::new().expect("temp dir");
    let backup_dir = dir.path().join("backup");
    std::fs::create_dir(&backup_dir).expect("backup directory");
    let manager =
        StorageManager::open(StorageConfig::new(dir.path().join("live.sqlite"))).expect("open");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@123".into(),
        })
        .expect("login");
    manager
        .configure_backup_destination(&admin.session_token, &backup_dir)
        .expect("configure");
    let first = manager
        .run_backup_now(&admin.session_token)
        .expect("first backup");
    manager
        .arm_backup_encryption(&admin.session_token, "safe test recovery phrase")
        .expect("arm");
    for _ in 0..8 {
        manager
            .run_backup_now(&admin.session_token)
            .expect("more backups");
    }
    assert!(backup_dir.join(&first.file_name).is_file());
    assert!(backup_dir
        .join(&first.file_name)
        .with_extension("sqlite.enc")
        .is_file());
    assert!(backup_dir
        .join(format!("brewpos-{}.json", first.backup_id))
        .is_file());
}

#[test]
fn encrypted_backup_upload_requires_matching_server_ack_and_retries_idempotently() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::time::{Duration, Instant};

    let dir = TempDir::new().expect("temp dir");
    let backup_dir = dir.path().join("backup");
    std::fs::create_dir(&backup_dir).expect("backup directory");
    let manager =
        StorageManager::open(StorageConfig::new(dir.path().join("live.sqlite"))).expect("open");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@123".into(),
        })
        .expect("login");
    manager
        .configure_backup_destination(&admin.session_token, &backup_dir)
        .expect("configure");
    let manifest = manager
        .run_backup_now(&admin.session_token)
        .expect("backup");
    manager
        .arm_backup_encryption(&admin.session_token, "safe test recovery phrase")
        .expect("arm");
    let encrypted = backup_dir
        .join(&manifest.file_name)
        .with_extension("sqlite.enc");
    let ciphertext_hash = super::backup::file_sha256(&encrypted).expect("ciphertext hash");

    let listener = TcpListener::bind("127.0.0.1:0").expect("bind local mock");
    listener.set_nonblocking(true).expect("nonblocking");
    let address = listener.local_addr().expect("address");
    manager
        .set_metadata("cloud_sync_base_url", &format!("http://{address}"))
        .expect("url");
    manager
        .set_metadata("cloud_sync_bearer_token", &"x".repeat(43))
        .expect("token");
    let expected_id = manifest.backup_id.clone();
    let expected_plain_hash = manifest.sha256.clone();
    let server = std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut stream = loop {
            match listener.accept() {
                Ok((stream, _)) => break stream,
                Err(error)
                    if error.kind() == std::io::ErrorKind::WouldBlock
                        && Instant::now() < deadline =>
                {
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(error) => panic!("local upload did not arrive: {error}"),
            }
        };
        stream.set_nonblocking(false).expect("blocking stream");
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .expect("read timeout");
        let mut request = Vec::new();
        let header_end = loop {
            let mut chunk = [0_u8; 8192];
            let count = stream.read(&mut chunk).expect("read request");
            assert!(count > 0, "request closed before headers");
            request.extend_from_slice(&chunk[..count]);
            if let Some(index) = request.windows(4).position(|part| part == b"\r\n\r\n") {
                break index + 4;
            }
        };
        let headers = String::from_utf8_lossy(&request[..header_end]).to_ascii_lowercase();
        assert!(headers.starts_with(&format!("put /api/v1/devices/self/backups/{expected_id}")));
        assert!(headers.contains("x-brewpos-encryption: aes-256-gcm"));
        assert!(headers.contains("x-brewpos-kdf: argon2id"));
        let content_length: usize = headers
            .lines()
            .find_map(|line| line.strip_prefix("content-length: "))
            .expect("content length")
            .trim()
            .parse()
            .expect("length number");
        while request.len() - header_end < content_length {
            let mut chunk = [0_u8; 8192];
            let count = stream.read(&mut chunk).expect("read body");
            assert!(count > 0, "request closed before body");
            request.extend_from_slice(&chunk[..count]);
        }
        assert!(request[header_end..].starts_with(b"BREWPOS-ENC-v1\0"));
        assert!(!request[header_end..].starts_with(b"SQLite format 3"));
        let body = serde_json::json!({"status":"uploaded","backup":{
            "backup_id":expected_id,
            "ciphertext_sha256":ciphertext_hash,
            "plaintext_sha256":expected_plain_hash,
        }})
        .to_string();
        write!(stream, "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).expect("write ack");
    });
    tauri::async_runtime::block_on(manager.run_cloud_backup_cycle()).expect("upload cycle");
    server.join().expect("mock server");
    assert_eq!(
        manager
            .get_metadata("cloud_backup_status")
            .expect("status")
            .as_deref(),
        Some("BACKUP_OK")
    );
    assert_eq!(
        manager
            .get_metadata(&format!("cloud_backup_uploaded_{}", manifest.backup_id))
            .expect("marker")
            .as_deref(),
        Some("1")
    );
    tauri::async_runtime::block_on(manager.run_cloud_backup_cycle()).expect("idempotent retry");
}

#[test]
fn tc_bp25_admin_refund_is_compensating_idempotent_and_capped() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("refund.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "staff01".into(),
                display_name: "Nhân viên".into(),
                role: "STAFF".into(),
                pin: "Staff@654".into(),
            },
        )
        .expect("create staff");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "staff01".into(),
            pin: "Staff@654".into(),
        })
        .expect("staff login");
    manager.open_cash_shift(0, "bp25-shift").expect("shift");
    let order = save_cash_test_order(&manager, "bp25-order");
    let paid = manager
        .confirm_cash_payment(sample_cash_request(&order.order_id, 1, 30000, "bp25-sale"))
        .expect("cash sale");
    let first = RefundPaymentInput {
        order_id: order.order_id.clone(),
        amount_vnd: 10000,
        reason: "Khách trả lại một phần".into(),
        idempotency_key: "bp25-refund-1".into(),
    };
    assert!(matches!(
        manager.refund_payment(&staff.session_token, first.clone()),
        Err(StorageError::Unauthorized(_))
    ));
    let raw = Connection::open(&path).expect("raw db");
    let before: i64 = raw
        .query_row("SELECT COUNT(*) FROM financial_ledger_entries", [], |row| {
            row.get(0)
        })
        .expect("ledger before");
    assert_eq!(before, 1);
    let partial = manager
        .refund_payment(&admin.session_token, first.clone())
        .expect("partial refund");
    assert_eq!(partial.amount_vnd, 10000);
    assert_eq!(partial.remaining_vnd, 20000);
    let before_ack = manager
        .pending_sync_batch(i64::MAX, 20)
        .expect("batch before sale ACK");
    assert_eq!(before_ack.len(), 1);
    assert_eq!(before_ack[0].event_id, paid.ledger_event_id);
    manager
        .acknowledge_sync_event(&paid.ledger_event_id, &before_ack[0].payload_hash)
        .expect("sale ACK");
    let after_ack = manager
        .pending_sync_batch(i64::MAX, 20)
        .expect("batch after sale ACK");
    assert_eq!(after_ack.len(), 1);
    assert_eq!(after_ack[0].event_id, partial.event_id);
    assert_eq!(
        manager
            .get_order_detail(&order.order_id)
            .expect("order")
            .expect("exists")
            .status,
        OrderStatus::Paid
    );
    let replay = manager
        .refund_payment(&admin.session_token, first.clone())
        .expect("same replay");
    assert_eq!(replay.event_id, partial.event_id);
    let changed = RefundPaymentInput {
        amount_vnd: 5000,
        ..first.clone()
    };
    assert!(matches!(
        manager.refund_payment(&admin.session_token, changed),
        Err(StorageError::ValidationFailed(_))
    ));
    let over = RefundPaymentInput {
        amount_vnd: 25000,
        idempotency_key: "bp25-over".into(),
        ..first.clone()
    };
    assert!(matches!(
        manager.refund_payment(&admin.session_token, over),
        Err(StorageError::ValidationFailed(_))
    ));
    let full = RefundPaymentInput {
        amount_vnd: 20000,
        idempotency_key: "bp25-refund-2".into(),
        ..first
    };
    let completed = manager
        .refund_payment(&admin.session_token, full)
        .expect("complete refund");
    assert_eq!(completed.remaining_vnd, 0);
    assert_eq!(
        manager
            .get_order_detail(&order.order_id)
            .expect("order")
            .expect("exists")
            .status,
        OrderStatus::Refunded
    );
    let ledger: (i64, i64, i64, i64) = raw.query_row(
        "SELECT (SELECT COUNT(*) FROM financial_ledger_entries),
                (SELECT COALESCE(SUM(amount_vnd),0) FROM financial_ledger_entries WHERE event_type='CASH_REFUND'),
                (SELECT COUNT(*) FROM refund_actions), (SELECT COUNT(*) FROM sync_outbox)", [],
        |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?)),
    ).expect("ledger summary");
    assert_eq!(ledger, (3, 30000, 2, 3));
    let reference: String = raw
        .query_row(
            "SELECT reference_event_id FROM financial_ledger_entries WHERE event_id=?1",
            [&partial.event_id],
            |row| row.get(0),
        )
        .expect("reference");
    assert_eq!(reference, paid.ledger_event_id);
    assert!(raw
        .execute(
            "UPDATE financial_ledger_entries SET amount_vnd=1 WHERE event_id=?1",
            [&partial.event_id]
        )
        .is_err());
    let denied: i64 = raw.query_row("SELECT COUNT(*) FROM staff_auth_audit WHERE staff_id='staff01' AND event_type='ACCESS_DENIED'",
        [], |row| row.get(0)).expect("denied audit");
    assert!(denied >= 1);
}

#[test]
fn tc_bp24_paid_outbox_contains_snapshot_of_options_discount_and_payment() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("paid-snapshot.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager.open_cash_shift(0, "bp24-shift").expect("shift");
    let order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("bp24-order".into()),
            target_status: "OPEN".into(),
            note: "Bàn 03".into(),
            discount_vnd: 10000,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "Ít ngọt"), sample_milk_tea_line(1)],
        })
        .expect("save");
    assert_eq!(order.total_vnd, 70000);
    let payment = manager
        .confirm_cash_payment(sample_cash_request(
            &order.order_id,
            1,
            70000,
            "bp24-payment",
        ))
        .expect("pay");
    let raw = Connection::open(path).expect("raw");
    let payload: String = raw
        .query_row(
            "SELECT payload_json FROM sync_outbox WHERE event_id=?1",
            [&payment.ledger_event_id],
            |row| row.get(0),
        )
        .expect("outbox payload");
    let cloud: serde_json::Value = serde_json::from_str(&payload).expect("json");
    let local = manager
        .get_order_detail(&order.order_id)
        .expect("local")
        .expect("order");
    let snapshot: OrderDetail =
        serde_json::from_value(cloud["order_snapshot"].clone()).expect("snapshot");
    assert_eq!(cloud["amount_vnd"], 70000);
    assert_eq!(cloud["payment_id"], payment.payment_id);
    assert_eq!(snapshot.order_id, local.order_id);
    assert_eq!(snapshot.order_code, local.order_code);
    assert_eq!(snapshot.status, OrderStatus::Paid);
    assert_eq!(snapshot.lines, local.lines);
    assert_eq!(snapshot.discount_vnd, 10000);
    assert_eq!(snapshot.subtotal_vnd, 80000);
    assert_eq!(snapshot.total_vnd, 70000);
}

#[test]
fn tc_bp23_outbox_business_date_uses_vietnam_midnight() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("business-date.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager.open_cash_shift(0, "bp23-shift").expect("shift");
    let before = save_cash_test_order(&manager, "bp23-before");
    let after = save_cash_test_order(&manager, "bp23-after");
    let first = manager
        .confirm_cash_payment(sample_cash_request(
            &before.order_id,
            1,
            before.total_vnd,
            "bp23-first",
        ))
        .expect("first payment");
    let second = manager
        .confirm_cash_payment(sample_cash_request(
            &after.order_id,
            1,
            after.total_vnd,
            "bp23-second",
        ))
        .expect("second payment");
    let raw = Connection::open(path).expect("raw database");
    raw.execute(
        "UPDATE sync_outbox SET created_at='2026-11-30T16:59:00Z' WHERE event_id=?1",
        [&first.ledger_event_id],
    )
    .expect("before midnight");
    raw.execute(
        "UPDATE sync_outbox SET created_at='2026-11-30T17:01:00Z' WHERE event_id=?1",
        [&second.ledger_event_id],
    )
    .expect("after midnight");
    let batch = manager.pending_sync_batch(i64::MAX, 20).expect("batch");
    assert_eq!(batch.len(), 2);
    assert_eq!(batch[0].business_date, "2026-11-30");
    assert_eq!(batch[1].business_date, "2026-12-01");
}

#[test]
fn tc_bp22_catalog_revision_creates_category_product_variant_and_preserves_paid_snapshot() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("menu-admin.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager.open_cash_shift(0, "bp22-shift").expect("shift");
    let old = save_cash_test_order(&manager, "bp22-old");
    assert_eq!(old.total_vnd, 30000);
    manager
        .confirm_cash_payment(sample_cash_request(&old.order_id, 1, 30000, "bp22-paid"))
        .expect("old paid order");
    let rev1 = r#"{"categories":[{"id":"special","name":"Đặc biệt","is_active":true,"sort_order":11}],"products":[{"id":"special_01","category_id":"special","name":"Món thử","base_price_vnd":45000,"image_path":"images/coffee/den_da.jpg","is_active":true,"is_available":true,"sort_order":1}],"variants":[{"id":"special_01_large","product_id":"special_01","name":"Lớn","price_adjustment_vnd":5000,"is_active":true}]}"#;
    let hash1 = crate::storage::payments::sha256_hex(rev1.as_bytes());
    assert!(manager
        .apply_menu_revision(1, 0, rev1, &hash1)
        .expect("rev1"));
    let rev2 = r#"{"categories":[],"products":[{"id":"coffee_01","category_id":"coffee","name":"Đen đá","base_price_vnd":35000,"image_path":"images/coffee/den_da.jpg","is_active":true,"is_available":true,"sort_order":0}],"variants":[]}"#;
    let hash2 = crate::storage::payments::sha256_hex(rev2.as_bytes());
    assert!(manager
        .apply_menu_revision(2, 1, rev2, &hash2)
        .expect("rev2"));
    assert_eq!(
        manager
            .get_product_by_id("special_01")
            .expect("read new")
            .expect("new")
            .base_price_vnd,
        45000
    );
    assert_eq!(
        manager
            .get_product_by_id("coffee_01")
            .expect("read updated")
            .expect("updated")
            .base_price_vnd,
        35000
    );
    assert_eq!(
        manager
            .get_order_detail(&old.order_id)
            .expect("read old")
            .expect("old")
            .total_vnd,
        30000
    );
    let raw = Connection::open(path).expect("raw");
    let counts: (i64, i64, i64) = raw
        .query_row(
            "SELECT (SELECT COUNT(*) FROM product_variants WHERE variant_id='special_01_large'),
            (SELECT COALESCE(SUM(amount_vnd),0) FROM financial_ledger_entries),
            (SELECT COUNT(*) FROM menu_revision_log)",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("counts");
    assert_eq!(counts, (1, 30000, 2));
    eprintln!("BP22_LOCAL new_product=45000 old_paid_order=30000 current_coffee=35000 variant=1 ledger=30000 revision=2");
}

#[test]
fn tc_bp19_menu_revision_keeps_offline_price_snapshot_and_sales() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("menu.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    let initial_menu = manager.menu_cache_status().expect("initial menu status");
    assert_eq!(initial_menu.applied_revision, 0);
    assert!(
        !initial_menu.stale,
        "an untouched local menu is not a failed Cloud check"
    );
    manager.open_cash_shift(0, "menu-shift").expect("shift");
    let original = manager
        .save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("menu-original-order".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "")],
        })
        .expect("save original at 30k");
    assert_eq!(original.total_vnd, 30000);
    let rev1 = r#"{"products":[{"id":"coffee_01","base_price_vnd":30000,"is_available":true}]}"#;
    let hash1 = crate::storage::payments::sha256_hex(rev1.as_bytes());
    assert!(manager
        .apply_menu_revision(1, 0, rev1, &hash1)
        .expect("rev1"));
    assert!(!manager
        .apply_menu_revision(1, 0, rev1, &hash1)
        .expect("same rev replay"));
    let rev2 = r#"{"products":[{"id":"coffee_01","base_price_vnd":35000,"is_available":true}]}"#;
    let hash2 = crate::storage::payments::sha256_hex(rev2.as_bytes());
    assert!(matches!(
        manager.apply_menu_revision(3, 2, rev2, &hash2),
        Err(StorageError::ValidationFailed(_))
    ));
    assert!(matches!(
        manager.apply_menu_revision(2, 1, rev2, &"0".repeat(64)),
        Err(StorageError::ValidationFailed(_))
    ));
    assert!(manager
        .apply_menu_revision(2, 1, rev2, &hash2)
        .expect("rev2"));
    assert_eq!(
        manager
            .menu_cache_status()
            .expect("status")
            .applied_revision,
        2
    );
    assert_eq!(
        manager
            .get_product_by_id("coffee_01")
            .expect("catalog")
            .expect("product")
            .base_price_vnd,
        35000
    );
    let old = manager
        .get_order_detail(&original.order_id)
        .expect("read old")
        .expect("old exists");
    assert_eq!(old.total_vnd, 30000);
    assert_eq!(old.lines[0].base_price_snapshot_vnd, 30000);
    assert!(matches!(
        manager.save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("stale-price".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "")],
        }),
        Err(StorageError::Unauthorized(_))
    ));
    let mut new_line = sample_den_da_line(1, "");
    new_line.base_price_snapshot_vnd = 35000;
    let new_order = manager
        .save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("new-price".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![new_line],
        })
        .expect("new order at 35k");
    assert_eq!(new_order.total_vnd, 35000);
    manager
        .mark_menu_pull_failed("Cloud config unavailable")
        .expect("offline warning");
    assert!(manager.menu_cache_status().expect("stale status").stale);
    manager
        .confirm_cash_payment(sample_cash_request(
            &original.order_id,
            1,
            50000,
            "menu-offline-payment",
        ))
        .expect("offline cash sale");
    drop(manager);
    let reopened = StorageManager::open(StorageConfig::new(path.clone())).expect("offline restart");
    assert_eq!(
        reopened
            .menu_cache_status()
            .expect("status")
            .applied_revision,
        2
    );
    assert!(reopened.menu_cache_status().expect("status").stale);
    assert_eq!(
        reopened
            .get_order_detail(&original.order_id)
            .expect("old")
            .expect("old exists")
            .total_vnd,
        30000
    );
    let raw = Connection::open(path).expect("raw");
    let counts: (i64, i64, i64) = raw.query_row("SELECT (SELECT COUNT(*) FROM confirmed_payments), (SELECT COUNT(*) FROM financial_ledger_entries), (SELECT COUNT(*) FROM menu_revision_log)", [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))).expect("counts");
    assert_eq!(counts, (1, 1, 2));
    eprintln!("BP19_LOCAL old_order_vnd=30000 new_order_vnd=35000 menu_revision=2 stale=true payment={} ledger={} revision_log={}", counts.0, counts.1, counts.2);
}

#[test]
fn tc_bp18_local_outbox_ack_retry_conflict_survives_restart() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("sync.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager.open_cash_shift(0, "sync-shift").expect("shift");
    let first = save_cash_test_order(&manager, "sync-first");
    let first_payment = manager
        .confirm_cash_payment(sample_cash_request(
            &first.order_id,
            1,
            50000,
            "sync-payment-1",
        ))
        .expect("payment 1");
    let batch = manager.pending_sync_batch(0, 20).expect("pending batch");
    assert_eq!(batch.len(), 1);
    assert_eq!(batch[0].event_id, first_payment.ledger_event_id);
    assert_eq!(batch[0].payload_hash.len(), 64);
    assert!(matches!(
        manager.acknowledge_sync_event(&batch[0].event_id, &"0".repeat(64)),
        Err(StorageError::ValidationFailed(_))
    ));
    let due = manager
        .mark_sync_failure(&batch[0].event_id, "HTTP 503", 1_000_000)
        .expect("retry");
    assert!((1_005_000..=1_006_000).contains(&due));
    assert!(manager
        .pending_sync_batch(due - 1, 20)
        .expect("not due")
        .is_empty());
    drop(manager);

    let reopened = StorageManager::open(StorageConfig::new(path.clone())).expect("reopen");
    let retry = reopened.pending_sync_batch(due, 20).expect("retry batch");
    assert_eq!(retry.len(), 1);
    assert_eq!(retry[0], batch[0]);
    reopened
        .acknowledge_sync_event(&retry[0].event_id, &retry[0].payload_hash)
        .expect("persist matching ACK");
    reopened
        .acknowledge_sync_event(&retry[0].event_id, &retry[0].payload_hash)
        .expect("idempotent ACK replay");
    assert!(reopened
        .pending_sync_batch(i64::MAX, 20)
        .expect("empty")
        .is_empty());

    let second = save_cash_test_order(&reopened, "sync-second");
    let second_payment = reopened
        .confirm_cash_payment(sample_cash_request(
            &second.order_id,
            1,
            50000,
            "sync-payment-2",
        ))
        .expect("payment 2");
    reopened
        .mark_sync_conflict(&second_payment.ledger_event_id, "EVENT_ID_CONFLICT")
        .expect("flag conflict");
    assert!(reopened
        .pending_sync_batch(i64::MAX, 20)
        .expect("no auto retry")
        .is_empty());
    let raw = Connection::open(path).expect("raw");
    let state: (String, String, i64, i64, i64) = raw
        .query_row(
            "SELECT (SELECT status FROM sync_outbox WHERE event_id = ?1),
                (SELECT status FROM sync_outbox WHERE event_id = ?2),
                (SELECT COUNT(*) FROM sync_reconciliation_alerts),
                (SELECT COUNT(*) FROM confirmed_payments),
                (SELECT COUNT(*) FROM financial_ledger_entries)",
            params![
                first_payment.ledger_event_id,
                second_payment.ledger_event_id
            ],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .expect("state");
    assert_eq!(
        state,
        ("CLOUD_ACKNOWLEDGED".into(), "FAILED_SYNC".into(), 1, 2, 2)
    );
    eprintln!("BP18_LOCAL first_ack={} conflict_status={} alerts={} payments={} ledger={} retry_due={due}", state.0, state.1, state.2, state.3, state.4);
}

#[test]
fn tc_bp13_01_staff_cannot_create_admin_or_use_admin_role() {
    let dir = TempDir::new().expect("temp dir");
    let manager =
        StorageManager::open(StorageConfig::new(dir.path().join("auth.sqlite"))).expect("open");
    assert!(manager.needs_admin_bootstrap().expect("bootstrap check"));
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Chủ quán".into(),
            pin: "Admin@1234".into(),
        })
        .expect("first admin");
    let raw = Connection::open(dir.path().join("auth.sqlite")).expect("read auth db");
    let encoded: String = raw
        .query_row(
            "SELECT pin_hash FROM staff_accounts WHERE staff_id = 'admin'",
            [],
            |row| row.get(0),
        )
        .expect("read hash");
    assert!(encoded.starts_with("$argon2id$"));
    assert!(!encoded.contains("Admin@1234"));
    assert!(!manager.needs_admin_bootstrap().expect("bootstrap done"));
    assert!(matches!(
        manager.bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Other".into(),
            pin: "Other@4321".into(),
        }),
        Err(StorageError::Unauthorized(_))
    ));
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@1234".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "staff01".into(),
                display_name: "Nhân viên".into(),
                role: "STAFF".into(),
                pin: "Staff@8765".into(),
            },
        )
        .expect("create staff");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "staff01".into(),
            pin: "Staff@8765".into(),
        })
        .expect("staff login");
    assert_eq!(staff.role, "STAFF");
    assert_eq!(
        manager
            .require_role(&staff.session_token, "STAFF")
            .expect("staff role"),
        "staff01"
    );
    assert!(matches!(
        manager.require_role(&staff.session_token, "ADMIN"),
        Err(StorageError::Unauthorized(_))
    ));
    let denied_count: i64 = raw
        .query_row("SELECT COUNT(*) FROM staff_auth_audit WHERE staff_id = 'staff01' AND event_type = 'ACCESS_DENIED'", [], |row| row.get(0))
        .expect("access denial audit");
    assert_eq!(denied_count, 1);
    assert!(matches!(
        manager.create_staff_account(
            &staff.session_token,
            CreateStaffInput {
                staff_id: "staff02".into(),
                display_name: "New".into(),
                role: "ADMIN".into(),
                pin: "NewAdm@11".into(),
            }
        ),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.require_role("made-up-token", "STAFF"),
        Err(StorageError::Unauthorized(_))
    ));
}

#[test]
fn tc_bp13_02_failed_pin_lock_survives_restart_and_session_does_not() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("lock.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Chủ quán".into(),
            pin: "Admin@1234".into(),
        })
        .expect("bootstrap");
    let session = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@1234".into(),
        })
        .expect("login");
    manager
        .logout_staff(&session.session_token)
        .expect("lock session");
    assert!(matches!(
        manager.require_role(&session.session_token, "STAFF"),
        Err(StorageError::Unauthorized(_))
    ));
    for _ in 0..5 {
        assert!(matches!(
            manager.login_staff(LoginInput {
                staff_id: "admin".into(),
                pin: "Wrong@0000".into()
            }),
            Err(StorageError::Unauthorized(_))
        ));
    }
    assert!(matches!(
        manager.login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@1234".into()
        }),
        Err(StorageError::Unauthorized(_))
    ));
    drop(manager);
    let reopened = StorageManager::open(StorageConfig::new(path)).expect("restart");
    assert!(matches!(
        reopened.require_role(&session.session_token, "STAFF"),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        reopened.login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@1234".into()
        }),
        Err(StorageError::Unauthorized(_))
    ));
}

#[test]
fn bp13_staff_order_boundary_rejects_forged_base_price_and_discount() {
    let dir = TempDir::new().expect("temp dir");
    let manager =
        StorageManager::open(StorageConfig::new(dir.path().join("pricing.sqlite"))).expect("open");
    let mut forged = sample_den_da_line(1, "");
    forged.base_price_snapshot_vnd = 1000;
    let make_input = |line: SaveOrderLineInput, discount_vnd| SaveOrderInput {
        order_id: None,
        expected_revision: None,
        client_save_key: Some("staff-price-check".into()),
        target_status: "OPEN".into(),
        note: String::new(),
        discount_vnd,
        service_mode: None,
        table_id: None,
        lines: vec![line],
    };
    assert!(matches!(
        manager.save_authorized_order(make_input(forged, 0)),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.save_authorized_order(make_input(sample_den_da_line(1, ""), 1000)),
        Err(StorageError::Unauthorized(_))
    ));
    let saved = manager
        .save_authorized_order(make_input(sample_den_da_line(1, ""), 0))
        .expect("catalog price accepted");
    assert_eq!(saved.total_vnd, 30000);
}

struct OfflinePrinter;
impl PrinterPort for OfflinePrinter {
    fn send(&self, _content: &str, _paper_width_mm: i64) -> Result<(), String> {
        Err("Printer is offline".into())
    }
}

struct AcceptedPrinter;
impl PrinterPort for AcceptedPrinter {
    fn send(&self, _content: &str, _paper_width_mm: i64) -> Result<(), String> {
        Ok(())
    }
}

#[test]
fn daily_order_numbers_upgrade_and_cross_local_midnight() {
    let mut db = Connection::open_in_memory().unwrap();
    run_migrations_with_specs(&mut db, &MIGRATIONS[..16]).unwrap();
    let insert = |db: &Connection, id: &str, created_at: &str| {
        db.execute(
            "INSERT INTO orders(order_id, order_code, status, line_count, total_quantity,
             subtotal_vnd, total_vnd, created_at) VALUES (?1, 'ORD-' || ?1, 'DRAFT', 1, 1, 100, 100, ?2)",
            [id, created_at],
        ).unwrap();
    };
    insert(&db, "legacy", "2026-12-16T16:59:59Z");
    run_migrations(&mut db).unwrap();
    insert(&db, "held", "2026-12-16T16:59:59Z");
    db.execute(
        "UPDATE orders SET status='CANCELLED' WHERE order_id='held'",
        [],
    )
    .unwrap();
    insert(&db, "second", "2026-12-16T16:59:59Z");
    insert(&db, "next", "2026-12-16T17:00:00Z");
    let mut query = db.prepare(
        "SELECT order_day || ' ' || display_code FROM orders_for_display ORDER BY creation_rowid",
    ).unwrap();
    let labels: Vec<String> = query
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(
        labels,
        [
            "2026-12-16 ORD-legacy",
            "2026-12-16 OR001",
            "2026-12-16 OR002",
            "2026-12-17 OR001"
        ]
    );
}

#[test]
fn manual_qr_migration_preserves_existing_v11_data() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("upgrade.sqlite");
    let mut db = Connection::open(path).expect("open fixture");
    assert_eq!(
        run_migrations_with_specs(&mut db, &MIGRATIONS[..11]).expect("install v11"),
        11
    );
    db.execute(
        "INSERT INTO app_metadata (meta_key, meta_value) VALUES ('owner_data', 'preserved')",
        [],
    )
    .expect("existing data");
    assert_eq!(
        run_migrations(&mut db).expect("upgrade to latest schema"),
        LATEST_SCHEMA_VERSION
    );
    let value: String = db
        .query_row(
            "SELECT meta_value FROM app_metadata WHERE meta_key = 'owner_data'",
            [],
            |row| row.get(0),
        )
        .expect("read preserved data");
    assert_eq!(value, "preserved");
    let table_count: i64 = db
        .query_row("SELECT COUNT(*) FROM manual_qr_confirmations", [], |row| {
            row.get(0)
        })
        .expect("new audit table");
    assert_eq!(table_count, 0);
}

#[test]
fn manual_qr_requires_admin_statement_reference_and_keeps_one_audited_payment() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("manual-qr.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "staff01".into(),
                display_name: "Nhân viên".into(),
                role: "STAFF".into(),
                pin: "Staff@222".into(),
            },
        )
        .expect("create staff");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "staff01".into(),
            pin: "Staff@222".into(),
        })
        .expect("staff login");
    let order = save_cash_test_order(&manager, "manual-qr-order");
    let request = sample_cash_request(&order.order_id, 1, 30000, "manual-qr-key");
    assert!(matches!(
        manager.confirm_qr_payment(&staff.session_token, request.clone(), "BANK-TX-001"),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.confirm_qr_payment(&admin.session_token, request.clone(), ""),
        Err(StorageError::ValidationFailed(_))
    ));
    let payment = manager
        .confirm_qr_payment(&admin.session_token, request.clone(), "BANK-TX-001")
        .expect("admin confirms statement transfer");
    assert_eq!(payment.amount_vnd, 30000);
    assert_eq!(payment.change_vnd, 0);
    let replay = manager
        .confirm_qr_payment(&admin.session_token, request, "BANK-TX-001")
        .expect("same request replay");
    assert_eq!(payment.payment_id, replay.payment_id);
    assert!(matches!(
        manager.confirm_cash_payment(sample_cash_request(
            &order.order_id,
            1,
            30000,
            "manual-qr-key"
        )),
        Err(StorageError::ValidationFailed(_))
    ));
    let job = manager
        .auto_receipt_for_payment(&payment.payment_id)
        .expect("receipt lookup")
        .expect("automatic receipt");
    assert_eq!(job.status, "PRINT_PENDING");
    let dispatched = manager
        .dispatch_print_job(&job.print_job_id, &AcceptedPrinter)
        .expect("send automatic bill");
    assert_eq!(dispatched.status, "PRINTED");

    let second = save_cash_test_order(&manager, "manual-qr-second");
    assert!(manager
        .confirm_qr_payment(
            &admin.session_token,
            sample_cash_request(&second.order_id, 1, 30000, "manual-qr-second-key"),
            "BANK-TX-001",
        )
        .is_err());
    let db = Connection::open(path).expect("inspect database");
    let counts: (i64, i64, i64, i64) = db
        .query_row(
            "SELECT (SELECT COUNT(*) FROM confirmed_payments),
                    (SELECT COUNT(*) FROM financial_ledger_entries),
                    (SELECT COUNT(*) FROM manual_qr_confirmations),
                    (SELECT COUNT(*) FROM print_jobs)",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .expect("counts");
    assert_eq!(counts, (1, 1, 1, 1));
    let actor: String = db
        .query_row(
            "SELECT actor_id FROM manual_qr_confirmations WHERE payment_id = ?1",
            [&payment.payment_id],
            |row| row.get(0),
        )
        .expect("audit actor");
    assert_eq!(actor, "admin");
}

#[test]
fn tc_bp14_02_reprints_never_create_new_payment_or_revenue() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("reprint.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager.open_cash_shift(0, "print-shift").expect("shift");
    let order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("print-order".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "")],
        })
        .expect("order");
    manager
        .confirm_cash_payment(sample_cash_request(
            &order.order_id,
            1,
            30000,
            "print-payment",
        ))
        .expect("payment");
    let jobs = manager.list_print_jobs().expect("queue");
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0].job_type, "AUTO_RECEIPT");
    assert_eq!(jobs[0].status, "PRINT_PENDING");
    let first = manager
        .request_receipt_reprint(&order.order_id, "admin", 58, "reprint-one")
        .expect("first copy");
    let replay = manager
        .request_receipt_reprint(&order.order_id, "admin", 58, "reprint-one")
        .expect("idempotent replay");
    assert_eq!(first.print_job_id, replay.print_job_id);
    assert_eq!(first.copy_number, 1);
    let second = manager
        .request_receipt_reprint(&order.order_id, "admin", 80, "reprint-two")
        .expect("second copy");
    assert_eq!(second.copy_number, 2);
    let preview = manager
        .receipt_preview(&first.print_job_id)
        .expect("58mm preview");
    assert!(preview.contains("BẢN SAO"));
    assert!(preview.contains(&format!("{} · OR001", order.order_day)));
    assert!(preview.contains("30.000 đ"));
    assert!(preview.lines().all(|line| line.chars().count() <= 32));
    let raw = Connection::open(path).expect("read db");
    let counts: (i64, i64, i64) = raw.query_row("SELECT (SELECT COUNT(*) FROM confirmed_payments), (SELECT COUNT(*) FROM financial_ledger_entries), (SELECT COUNT(*) FROM print_jobs)", [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))).expect("counts");
    assert_eq!(counts, (1, 1, 3));
}

#[test]
fn tc_bp14_03_offline_printer_and_crash_keep_paid_order() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("offline-printer.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager
        .open_cash_shift(0, "offline-print-shift")
        .expect("shift");
    let order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("offline-print-order".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "")],
        })
        .expect("order");
    manager
        .confirm_cash_payment(sample_cash_request(
            &order.order_id,
            1,
            30000,
            "offline-print-payment",
        ))
        .expect("payment");
    let auto = manager.list_print_jobs().expect("queue").remove(0);
    let failed = manager
        .dispatch_print_job(&auto.print_job_id, &OfflinePrinter)
        .expect("failure recorded");
    assert_eq!(failed.status, "PRINT_FAILED");
    assert!(failed.last_error.contains("offline"));
    let retry = manager
        .request_receipt_reprint(&order.order_id, "admin", 80, "offline-retry")
        .expect("manual retry copy");
    let raw = Connection::open(&path).expect("raw db");
    raw.execute(
        "UPDATE print_jobs SET status = 'PRINTING' WHERE print_job_id = ?1",
        [&retry.print_job_id],
    )
    .expect("simulate crash mid-print");
    drop(raw);
    drop(manager);
    let reopened = StorageManager::open(StorageConfig::new(path.clone())).expect("restart");
    let unknown = reopened
        .get_print_job(&retry.print_job_id)
        .expect("read recovered job")
        .expect("job");
    assert_eq!(unknown.status, "PRINT_UNKNOWN");
    let raw = Connection::open(path).expect("read db");
    let counts: (i64, i64, String) = raw.query_row("SELECT (SELECT COUNT(*) FROM confirmed_payments), (SELECT COUNT(*) FROM financial_ledger_entries), (SELECT status FROM orders WHERE order_id = ?1)", [&order.order_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))).expect("financial state");
    assert_eq!(counts, (1, 1, "PAID".into()));
}

#[test]
fn tc_bp15_02_sqlite_page_limit_prevents_false_payment_success() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("full.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager.open_cash_shift(0, "full-shift").expect("shift");
    let mut orders = Vec::new();
    for index in 0..300 {
        let order = manager
            .save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some(format!("full-order-{index}")),
                target_status: "OPEN".into(),
                note: String::new(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![sample_den_da_line(1, "")],
            })
            .expect("order");
        orders.push(order.order_id);
    }
    {
        let conn = manager.conn.lock().expect("db lock");
        let pages: i64 = conn
            .query_row("PRAGMA page_count", [], |row| row.get(0))
            .expect("page count");
        conn.pragma_update(None, "max_page_count", pages)
            .expect("restrict page count");
    }
    let mut succeeded = 0;
    let mut failed_order = None;
    for order_id in &orders {
        let result = manager.confirm_cash_payment(sample_cash_request(
            order_id,
            1,
            30000,
            &format!("full-payment-{succeeded}"),
        ));
        match result {
            Ok(_) => succeeded += 1,
            Err(err) => {
                failed_order = Some((order_id.clone(), err));
                break;
            }
        }
    }
    let (failed_order, error) =
        failed_order.expect("expected SQLite page limit to cause write failure");
    assert!(
        format!("{error}").to_lowercase().contains("full"),
        "unexpected error: {error}"
    );
    let raw = Connection::open(path).expect("read after failure");
    let counts: (i64, i64, i64, i64) = raw.query_row("SELECT (SELECT COUNT(*) FROM confirmed_payments), (SELECT COUNT(*) FROM financial_ledger_entries), (SELECT COUNT(*) FROM sync_outbox), (SELECT COUNT(*) FROM print_jobs)", [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))).expect("counts");
    eprintln!("BP15_SQLITE_FULL error={error}; successful_payments={succeeded}; committed_counts={counts:?}; failed_order={failed_order}");
    assert_eq!(counts, (succeeded, succeeded, succeeded, succeeded));
    assert_eq!(
        manager
            .get_order_detail(&failed_order)
            .expect("read")
            .expect("order")
            .status,
        OrderStatus::Open
    );
}

#[test]
fn tc_bp15_03_integrity_flags_orphan_and_rejects_duplicate_outbox() {
    let dir = TempDir::new().expect("temp dir");
    let path = dir.path().join("corrupt.sqlite");
    let manager = StorageManager::open(StorageConfig::new(path.clone())).expect("open");
    manager
        .open_cash_shift(0, "integrity-shift")
        .expect("shift");
    let order = save_cash_test_order(&manager, "integrity-order");
    manager
        .confirm_cash_payment(sample_cash_request(
            &order.order_id,
            1,
            50000,
            "integrity-payment",
        ))
        .expect("payment");

    let raw = Connection::open(&path).expect("raw connection");
    let duplicate = raw.execute(
        "INSERT INTO sync_outbox (event_id, idempotency_key, payload_hash, payload_json)
         SELECT event_id, idempotency_key, payload_hash, payload_json FROM sync_outbox",
        [],
    );
    assert!(duplicate.is_err(), "duplicate outbox event must fail");
    let counts = |conn: &Connection| -> (i64, i64, i64) {
        conn.query_row(
            "SELECT (SELECT COUNT(*) FROM confirmed_payments),
                    (SELECT COUNT(*) FROM financial_ledger_entries),
                    (SELECT COUNT(*) FROM sync_outbox)",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("financial counts")
    };
    assert_eq!(counts(&raw), (1, 1, 1));

    // Deliberately bypass FK enforcement on a separate disposable test connection.
    raw.execute_batch("PRAGMA foreign_keys = OFF")
        .expect("disable FK only in test connection");
    raw.execute(
        "INSERT INTO print_audit (audit_id, print_job_id, order_id, actor_id, action)
         VALUES ('orphan-audit', 'missing-print-job', ?1, 'test', 'DISPATCH_FAILED')",
        [&order.order_id],
    )
    .expect("inject orphan");
    let error = manager
        .diagnostics()
        .expect_err("orphan must cause integrity diagnostic failure");
    assert!(matches!(error, StorageError::IntegrityCheckFailed(_)));
    assert!(format!("{error}").contains("foreign_key_violations=1"));
    eprintln!(
        "BP15_INTEGRITY duplicate_outbox_rejected=true; diagnostic={error}; financial_counts={:?}",
        counts(&raw)
    );
    assert_eq!(counts(&raw), (1, 1, 1), "diagnostic must not delete ledger");
    drop(raw);
    drop(manager);
    let reopened = StorageManager::open(StorageConfig::new(path));
    assert!(matches!(
        reopened,
        Err(StorageError::IntegrityCheckFailed(_))
    ));
}

#[test]
fn tc_bp08_01_migrations_idempotent_and_integrity_ok() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("tc_bp08_01.sqlite");

    // First run on fresh database
    let manager_1 = StorageManager::open(StorageConfig::new(db_path.clone())).expect("first open");
    let diag_1 = manager_1.diagnostics().expect("first diagnostics");
    let expected_migration_count = i64::try_from(MIGRATIONS.len()).expect("migration count");
    assert_eq!(diag_1.schema_version, LATEST_SCHEMA_VERSION);
    assert_eq!(diag_1.applied_migrations, expected_migration_count);
    assert!(diag_1.integrity_ok);
    assert_eq!(diag_1.integrity_check.to_lowercase(), "ok");
    assert_eq!(diag_1.foreign_key_violations, 0);

    manager_1
        .set_metadata("marker_key", "preserve_me")
        .expect("write metadata before 2nd migration");
    manager_1
        .write_persistence_probe("probe-idem", "Idempotency Probe", "payload-v1")
        .expect("write probe before 2nd migration");
    drop(manager_1);

    // Second run on same database -> idempotent, zero duplicate migrations, preserves data
    let manager_2 = StorageManager::open(StorageConfig::new(db_path)).expect("second open");
    let diag_2 = manager_2.diagnostics().expect("second diagnostics");
    assert_eq!(diag_2.schema_version, LATEST_SCHEMA_VERSION);
    assert_eq!(diag_2.applied_migrations, expected_migration_count);
    assert!(diag_2.integrity_ok);
    assert_eq!(diag_2.foreign_key_violations, 0);

    assert_eq!(
        manager_2.get_metadata("marker_key").expect("read metadata"),
        Some("preserve_me".to_string())
    );
    let probe = manager_2
        .read_persistence_probe("probe-idem")
        .expect("read probe")
        .expect("probe exists");
    assert_eq!(probe.payload, "payload-v1");
}

#[test]
fn tc_bp08_02_wal_full_fk_and_constraints_enforced() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("tc_bp08_02.sqlite");

    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open db");
    let diag = manager.diagnostics().expect("diagnostics");

    // Required PRAGMA settings verified directly from SQLite
    assert_eq!(diag.journal_mode.to_lowercase(), "wal");
    assert_eq!(diag.synchronous, 2); // 2 == FULL
    assert_eq!(diag.foreign_keys, 1); // 1 == ON
    assert_eq!(diag.busy_timeout_ms, i64::from(DEFAULT_BUSY_TIMEOUT_MS));

    // Foreign key violation rejected (non-existent parent probe_id)
    let fk_err = manager
        .record_probe_event("evt-orphan", "missing-probe", 1, 30000, "RECORDED")
        .expect_err("FK violation must be rejected");
    assert!(matches!(fk_err, StorageError::ConstraintViolation(_)));

    // Parent exists -> valid insert works
    manager
        .write_persistence_probe("probe-fk", "FK Parent", "ok")
        .expect("insert parent probe");
    manager
        .record_probe_event("evt-1", "probe-fk", 1, 30000, "RECORDED")
        .expect("insert valid event");

    // UNIQUE(probe_id, sequence_no) rejected
    let uniq_err = manager
        .record_probe_event("evt-dup-seq", "probe-fk", 1, 30000, "RECORDED")
        .expect_err("UNIQUE violation must be rejected");
    assert!(matches!(uniq_err, StorageError::ConstraintViolation(_)));

    // CHECK(amount_vnd >= 0) rejected
    let neg_err = manager
        .record_probe_event("evt-neg-vnd", "probe-fk", 2, -5000, "RECORDED")
        .expect_err("Negative VND must be rejected by CHECK constraint");
    assert!(matches!(neg_err, StorageError::ConstraintViolation(_)));

    // CHECK(status IN ('RECORDED', 'VERIFIED')) rejected
    let bad_status = manager
        .record_probe_event("evt-bad-status", "probe-fk", 3, 10000, "PAID_FAKE")
        .expect_err("Invalid status must be rejected by CHECK constraint");
    assert!(matches!(bad_status, StorageError::ConstraintViolation(_)));

    // Final integrity & FK check clean (zero orphans)
    let after = manager.diagnostics().expect("post-check diagnostics");
    assert!(after.integrity_ok);
    assert_eq!(after.foreign_key_violations, 0);
}

#[test]
fn unsupported_future_schema_version_rejected_without_reset() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("future_schema.sqlite");

    // Create DB and seed metadata first, then bump version to unsupported future v99
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("initial open");
    manager
        .set_metadata("do_not_wipe", "important")
        .expect("set metadata");
    drop(manager);

    let conn = Connection::open(&db_path).expect("reopen raw");
    conn.pragma_update(None, "user_version", 99)
        .expect("bump version to 99");
    drop(conn);

    let err = StorageManager::open(StorageConfig::new(db_path.clone()))
        .expect_err("future schema must fail loudly");
    assert_eq!(
        err,
        StorageError::UnsupportedSchemaVersion {
            current: 99,
            max_supported: LATEST_SCHEMA_VERSION,
        }
    );

    // Ensure original data was NOT wiped or downgraded
    let verify_conn = Connection::open(&db_path).expect("reopen verify");
    let preserved_version: i64 = verify_conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .expect("read user_version");
    assert_eq!(preserved_version, 99);
    let preserved_value: String = verify_conn
        .query_row(
            "SELECT meta_value FROM app_metadata WHERE meta_key = 'do_not_wipe'",
            [],
            |r| r.get(0),
        )
        .expect("metadata still intact");
    assert_eq!(preserved_value, "important");
}

#[test]
fn migration_failure_rolls_back_atomically() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("rollback_migration.sqlite");

    let mut conn = Connection::open(&db_path).expect("open db");
    let v1_only = &MIGRATIONS[0..1];
    let v = run_migrations_with_specs(&mut conn, v1_only).expect("apply v1");
    assert_eq!(v, 1);

    let broken_specs = [
        MIGRATIONS[0],
        MigrationSpec {
            version: 2,
            name: "002_broken_migration",
            sql: "CREATE TABLE partial_should_rollback (id INTEGER PRIMARY KEY); THIS_IS_INVALID_SQL;",
        },
    ];
    let err = run_migrations_with_specs(&mut conn, &broken_specs)
        .expect_err("broken migration v2 must fail");
    assert!(matches!(err, StorageError::MigrationFailed(_)));

    // Verify user_version stayed at 1 and partial table was rolled back
    let version_after: i64 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .expect("read user_version");
    assert_eq!(version_after, 1);

    let partial_table_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'partial_should_rollback'",
            [],
            |r| r.get(0),
        )
        .expect("check sqlite_master");
    assert_eq!(partial_table_count, 0);
}

#[test]
fn applied_migration_accepts_lf_or_crlf_checkout() {
    let lf = [MigrationSpec {
        version: 1,
        name: "line_ending_test",
        sql: "CREATE TABLE line_ending_test (id INTEGER);\n",
    }];
    let crlf = [MigrationSpec {
        version: 1,
        name: "line_ending_test",
        sql: "CREATE TABLE line_ending_test (id INTEGER);\r\n",
    }];

    let mut first = Connection::open_in_memory().expect("open LF db");
    run_migrations_with_specs(&mut first, &lf).expect("apply LF migration");
    run_migrations_with_specs(&mut first, &crlf).expect("accept CRLF checkout");

    let mut second = Connection::open_in_memory().expect("open CRLF db");
    run_migrations_with_specs(&mut second, &crlf).expect("apply CRLF migration");
    run_migrations_with_specs(&mut second, &lf).expect("accept LF checkout");
}

#[test]
fn tampered_migration_checksum_detected() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("tampered_checksum.sqlite");

    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open db");
    drop(manager);

    let conn = Connection::open(&db_path).expect("open raw");
    conn.execute(
        "UPDATE schema_migrations SET checksum = 'tampered0000' WHERE version = 1",
        [],
    )
    .expect("tamper checksum in test db");
    drop(conn);

    let err = StorageManager::open(StorageConfig::new(db_path))
        .expect_err("checksum mismatch must be detected");
    assert!(matches!(err, StorageError::ChecksumMismatch(_)));
}

#[test]
fn reopen_connection_persists_probe_data_and_boot_count() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("reopen_persistence.sqlite");

    {
        let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("boot 1");
        assert_eq!(manager.increment_boot_counter().expect("boot 1"), 1);
        manager
            .write_persistence_probe("restart-test", "Restart Probe", "durable-payload-123")
            .expect("write probe");
    }

    {
        let manager = StorageManager::open(StorageConfig::new(db_path)).expect("boot 2");
        assert_eq!(manager.increment_boot_counter().expect("boot 2"), 2);
        let read_back = manager
            .read_persistence_probe("restart-test")
            .expect("read probe")
            .expect("probe should survive close/reopen");
        assert_eq!(read_back.label, "Restart Probe");
        assert_eq!(read_back.payload, "durable-payload-123");
    }
}

#[test]
fn unavailable_db_path_returns_error_without_memory_fallback() {
    let temp_dir = TempDir::new().expect("create temp dir");
    // Path points to an existing directory instead of a file -> must fail cleanly
    let invalid_db_path = temp_dir.path().to_path_buf().join("dir_as_db");
    std::fs::create_dir_all(&invalid_db_path).expect("create blocking directory");

    let err = StorageManager::open(StorageConfig::new(invalid_db_path))
        .expect_err("opening a directory as SQLite must fail loudly");
    assert!(matches!(err, StorageError::OpenDatabase(_)));
}

#[test]
fn tc_bp09_01_seed_runs_only_on_fresh_db_and_preserves_edits() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("tc_bp09_01.sqlite");

    // 1. Fresh DB open seeds all 10 categories and 55 Photodata products
    {
        let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("boot 1");
        let snapshot = manager.get_catalog_snapshot().expect("snapshot 1");
        assert_eq!(snapshot.categories.len(), 10);
        assert_eq!(snapshot.products.len(), 55);
        assert_eq!(
            snapshot.state.seed_state.as_deref(),
            Some(CATALOG_SEED_STATE_SEEDED)
        );
        assert_eq!(
            snapshot.state.seed_source.as_deref(),
            Some(CATALOG_SEED_SOURCE_PHOTODATA)
        );

        // Spot check canonical Photodata values & verify BP-05 DEMO sold-out items remain available=true in SQLite
        let den_da = manager
            .get_product_by_id("coffee_01")
            .expect("get coffee_01")
            .expect("coffee_01 exists");
        assert_eq!(den_da.name, "Đen đá");
        assert_eq!(den_da.base_price_vnd, 30000);
        assert_eq!(den_da.currency, "VND");
        assert_eq!(den_da.image_path, "images/coffee/den_da.jpg");

        for demo_id in ["coffee_03", "matcha_05", "snack_09"] {
            let item = manager
                .get_product_by_id(demo_id)
                .expect("read demo item")
                .expect("demo item exists");
            assert!(
                item.is_available,
                "Initial SQLite seed must keep {demo_id} available (BP-05 sold-out is DEMO-only)"
            );
        }

        // Modify coffee_01 name and price
        manager
            .update_product(UpdateProductInput {
                id: "coffee_01".to_string(),
                category_id: "coffee".to_string(),
                name: "Đen đá đặc biệt".to_string(),
                base_price_vnd: 35000,
                currency: "VND".to_string(),
                image_path: "images/coffee/den_da.jpg".to_string(),
                is_active: true,
                is_available: true,
            })
            .expect("update coffee_01");
    }

    // 2. Repeated startups must NEVER re-seed, duplicate, or overwrite modified item
    for _ in 0..3 {
        let manager =
            StorageManager::open(StorageConfig::new(db_path.clone())).expect("reopen boot");
        let snapshot = manager
            .get_catalog_snapshot()
            .expect("snapshot after reopen");
        assert_eq!(snapshot.categories.len(), 10);
        assert_eq!(snapshot.products.len(), 55);
        assert_eq!(snapshot.state.total_products, 55);

        let modified = manager
            .get_product_by_id("coffee_01")
            .expect("read coffee_01")
            .expect("coffee_01 exists");
        assert_eq!(modified.name, "Đen đá đặc biệt");
        assert_eq!(modified.base_price_vnd, 35000);
    }
}

#[test]
fn empty_catalog_on_initialized_db_does_not_reseed() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("empty_initialized.sqlite");

    {
        let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("boot 1");
        assert_eq!(manager.list_products(true).expect("list").len(), 55);
    }

    // Simulate all products & categories deliberately removed in an already-initialized DB
    {
        let conn = Connection::open(&db_path).expect("raw open");
        conn.execute("DELETE FROM products", [])
            .expect("delete products");
        conn.execute("DELETE FROM product_categories", [])
            .expect("delete categories");
    }

    // Reopen -> catalog_seed_state exists so seed MUST NOT run again
    let manager_2 = StorageManager::open(StorageConfig::new(db_path)).expect("boot 2");
    let snapshot = manager_2.get_catalog_snapshot().expect("snapshot 2");
    assert_eq!(snapshot.categories.len(), 0);
    assert_eq!(snapshot.products.len(), 0);
    assert_eq!(snapshot.state.total_products, 0);
}

#[test]
fn seed_failure_rolls_back_atomically() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("seed_rollback.sqlite");

    let mut conn = Connection::open(&db_path).expect("open raw");
    apply_and_verify_pragmas(&conn, DEFAULT_BUSY_TIMEOUT_MS).expect("pragmas");
    run_migrations(&mut conn).expect("migrations");

    // Broken manifest containing duplicate product ID -> must fail and roll back everything
    let broken_manifest = r#"{
      "version": "1.0",
      "currency": "VND",
      "item_count": 2,
      "categories": [
        { "id": "coffee", "name": "Cà phê", "count": 2 }
      ],
      "items": [
        {
          "id": "dup_01",
          "name": "Món 1",
          "category_id": "coffee",
          "category": "Cà phê",
          "price": 30000,
          "currency": "VND",
          "image": "images/coffee/den_da.jpg",
          "image_width": 640,
          "image_height": 640,
          "image_source": "test",
          "ai_generated": false
        },
        {
          "id": "dup_01",
          "name": "Món 2",
          "category_id": "coffee",
          "category": "Cà phê",
          "price": 35000,
          "currency": "VND",
          "image": "images/coffee/nau_da.jpg",
          "image_width": 640,
          "image_height": 640,
          "image_source": "test",
          "ai_generated": false
        }
      ]
    }"#;

    let err =
        seed_catalog_from_json(&mut conn, broken_manifest).expect_err("broken seed must fail");
    assert!(matches!(err, StorageError::SeedFailed(_)));

    let cat_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM product_categories", [], |r| r.get(0))
        .expect("count cats");
    let prod_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM products", [], |r| r.get(0))
        .expect("count prods");
    let meta_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM app_metadata WHERE meta_key = ?1",
            rusqlite::params![CATALOG_SEED_STATE_KEY],
            |r| r.get(0),
        )
        .expect("count meta");

    assert_eq!(cat_count, 0);
    assert_eq!(prod_count, 0);
    assert_eq!(meta_count, 0);
}

#[test]
fn tc_bp09_02_catalog_crud_and_hide_persists_across_reopen() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("tc_bp09_02.sqlite");

    {
        let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("boot 1");

        // Create new product
        let created = manager
            .create_product(CreateProductInput {
                id: "custom_coffee_99".to_string(),
                category_id: "coffee".to_string(),
                name: "Cà phê muối đặc biệt".to_string(),
                base_price_vnd: 45000,
                currency: "VND".to_string(),
                image_path: "images/coffee/den_da.jpg".to_string(),
                image_width: 640,
                image_height: 640,
                image_source: "test_crud".to_string(),
                ai_generated: false,
                is_active: true,
                is_available: true,
                sort_order: 100,
            })
            .expect("create product");
        assert_eq!(created.base_price_vnd, 45000);

        // Edit price of existing item
        manager
            .update_product(UpdateProductInput {
                id: "coffee_02".to_string(),
                category_id: "coffee".to_string(),
                name: "Nâu đá size chuẩn".to_string(),
                base_price_vnd: 33000,
                currency: "VND".to_string(),
                image_path: "images/coffee/nau_da.jpg".to_string(),
                is_active: true,
                is_available: true,
            })
            .expect("update coffee_02");

        // Soft-hide existing item
        manager
            .update_product(UpdateProductInput {
                id: "coffee_04".to_string(),
                category_id: "coffee".to_string(),
                name: "Caffe sữa tươi kem béo".to_string(),
                base_price_vnd: 45000,
                currency: "VND".to_string(),
                image_path: "images/coffee/caffe_sua_tuoi_kem_beo.jpg".to_string(),
                is_active: false,
                is_available: true,
            })
            .expect("hide coffee_04");
    }

    // Reopen and verify the inactive product is visible in the offline snapshot.
    {
        let manager = StorageManager::open(StorageConfig::new(db_path)).expect("boot 2");
        let snapshot = manager.get_catalog_snapshot().expect("snapshot");
        assert_eq!(snapshot.state.total_products, 56);
        assert_eq!(snapshot.state.active_products, 55); // 55 + 1 created - 1 hidden
        assert_eq!(snapshot.products.len(), 56);

        let custom = manager
            .get_product_by_id("custom_coffee_99")
            .expect("get custom")
            .expect("custom exists");
        assert_eq!(custom.name, "Cà phê muối đặc biệt");
        assert_eq!(custom.base_price_vnd, 45000);

        let edited = manager
            .get_product_by_id("coffee_02")
            .expect("get coffee_02")
            .expect("coffee_02 exists");
        assert_eq!(edited.name, "Nâu đá size chuẩn");
        assert_eq!(edited.base_price_vnd, 33000);

        let hidden = manager
            .get_product_by_id("coffee_04")
            .expect("get coffee_04")
            .expect("hidden row remains in SQLite");
        assert!(!hidden.is_active);
        assert!(snapshot
            .products
            .iter()
            .any(|p| p.id == "coffee_04" && !p.is_active));
    }
}

#[test]
fn catalog_constraints_and_validation_enforced() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("catalog_constraints.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open");

    // Duplicate ID rejected
    let dup_err = manager
        .create_product(CreateProductInput {
            id: "coffee_01".to_string(),
            category_id: "coffee".to_string(),
            name: "Duplicate".to_string(),
            base_price_vnd: 30000,
            currency: "VND".to_string(),
            image_path: "images/coffee/den_da.jpg".to_string(),
            image_width: 640,
            image_height: 640,
            image_source: "test".to_string(),
            ai_generated: false,
            is_active: true,
            is_available: true,
            sort_order: 200,
        })
        .expect_err("duplicate product_id must fail");
    assert!(matches!(dup_err, StorageError::ConstraintViolation(_)));

    // Missing category FK rejected
    let fk_err = manager
        .create_product(CreateProductInput {
            id: "bad_cat_01".to_string(),
            category_id: "non_existent_category".to_string(),
            name: "Orphan".to_string(),
            base_price_vnd: 30000,
            currency: "VND".to_string(),
            image_path: "images/coffee/den_da.jpg".to_string(),
            image_width: 640,
            image_height: 640,
            image_source: "test".to_string(),
            ai_generated: false,
            is_active: true,
            is_available: true,
            sort_order: 201,
        })
        .expect_err("missing category FK must fail");
    assert!(matches!(fk_err, StorageError::ConstraintViolation(_)));

    // Non-positive price rejected
    let price_err = manager
        .create_product(CreateProductInput {
            id: "bad_price_01".to_string(),
            category_id: "coffee".to_string(),
            name: "Free Bad".to_string(),
            base_price_vnd: 0,
            currency: "VND".to_string(),
            image_path: "images/coffee/den_da.jpg".to_string(),
            image_width: 640,
            image_height: 640,
            image_source: "test".to_string(),
            ai_generated: false,
            is_active: true,
            is_available: true,
            sort_order: 202,
        })
        .expect_err("zero price must fail");
    assert!(matches!(price_err, StorageError::ValidationFailed(_)));

    // Unsafe image path rejected
    let img_err = manager
        .create_product(CreateProductInput {
            id: "bad_img_01".to_string(),
            category_id: "coffee".to_string(),
            name: "Bad Path".to_string(),
            base_price_vnd: 25000,
            currency: "VND".to_string(),
            image_path: "../etc/passwd".to_string(),
            image_width: 640,
            image_height: 640,
            image_source: "test".to_string(),
            ai_generated: false,
            is_active: true,
            is_available: true,
            sort_order: 203,
        })
        .expect_err("unsafe image path must fail");
    assert!(matches!(img_err, StorageError::ValidationFailed(_)));
}

fn sample_den_da_line(qty: i64, note: &str) -> SaveOrderLineInput {
    SaveOrderLineInput {
        product_id: "coffee_01".to_string(),
        product_name_snapshot: "Đen đá".to_string(),
        image_src_snapshot: "/photodata/images/coffee/den_da.jpg".to_string(),
        base_price_snapshot_vnd: 30000,
        size_id_snapshot: None,
        size_label_snapshot: None,
        size_adjustment_snapshot_vnd: 0,
        quantity: qty,
        note: note.to_string(),
        configuration_key: format!("coffee_01__no-size____{note}"),
        modifiers: vec![],
    }
}

fn sample_milk_tea_line(qty: i64) -> SaveOrderLineInput {
    SaveOrderLineInput {
        product_id: "milk_tea_02".to_string(),
        product_name_snapshot: "Trà sữa trân châu đường đen".to_string(),
        image_src_snapshot: "/photodata/images/milk_tea/tra_sua_tran_chau_duong_den.jpg"
            .to_string(),
        base_price_snapshot_vnd: 40000,
        size_id_snapshot: Some("size_l".to_string()),
        size_label_snapshot: Some("Lớn".to_string()),
        size_adjustment_snapshot_vnd: 5000,
        quantity: qty,
        note: "Ít đá, 50% đường".to_string(),
        configuration_key: "milk_tea_02__size_l__topping_01:1:5000__Ít đá, 50% đường".to_string(),
        modifiers: vec![SaveOrderModifierInput {
            modifier_id: "topping_01".to_string(),
            group_id: "topping".to_string(),
            name_snapshot: "Trân châu đen".to_string(),
            price_snapshot_vnd: 5000,
            quantity: 1,
            origin: "SOURCE_DATA".to_string(),
        }],
    }
}

#[test]
fn order_update_without_revision_preserves_saved_changes() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("missing_revision.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open db");

    let saved = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("missing-revision-create".to_string()),
            target_status: "OPEN".to_string(),
            note: "Original".to_string(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "Original")],
        })
        .expect("create order");

    let result = manager.save_draft_or_open_order(SaveOrderInput {
        order_id: Some(saved.order_id.clone()),
        expected_revision: None,
        client_save_key: None,
        target_status: "OPEN".to_string(),
        note: "Overwrite".to_string(),
        discount_vnd: 0,
        service_mode: None,
        table_id: None,
        lines: vec![sample_den_da_line(2, "Overwrite")],
    });

    assert!(matches!(result, Err(StorageError::ValidationFailed(_))));
    let persisted = manager
        .get_order_detail(&saved.order_id)
        .expect("read order")
        .expect("order exists");
    assert_eq!(persisted.revision, 1);
    assert_eq!(persisted.note, "Original");
    assert_eq!(persisted.total_quantity, 1);
}

#[test]
fn order_create_retry_with_changed_payload_is_rejected() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let manager = StorageManager::open(StorageConfig::new(temp_dir.path().join("retry.sqlite")))
        .expect("open db");
    let input = SaveOrderInput {
        order_id: None,
        expected_revision: None,
        client_save_key: Some("retry-key".to_string()),
        target_status: "OPEN".to_string(),
        note: "first".to_string(),
        discount_vnd: 0,
        service_mode: None,
        table_id: None,
        lines: vec![sample_den_da_line(1, "first")],
    };
    let saved = manager
        .save_draft_or_open_order(input.clone())
        .expect("first save");
    let replay = manager
        .save_draft_or_open_order(input.clone())
        .expect("same replay");
    assert_eq!(replay.order_id, saved.order_id);

    let mut changed = input;
    changed.lines[0].quantity = 2;
    assert!(matches!(
        manager.save_draft_or_open_order(changed),
        Err(StorageError::ValidationFailed(_))
    ));
    let persisted = manager
        .get_order_detail(&saved.order_id)
        .expect("read")
        .expect("exists");
    assert_eq!(persisted.total_quantity, 1);
}

#[test]
fn tc_bp10_01_save_edit_reopen_and_multi_order_isolation() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("tc_bp10_01.sqlite");

    let order_1_id: String;
    let order_2_id: String;

    {
        let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open db");

        // Order 1: 2 items with modifiers & notes
        let saved_1 = manager
            .save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some("save-key-order-1".to_string()),
                target_status: "OPEN".to_string(),
                note: "Bàn 03".to_string(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![sample_den_da_line(2, "Ít ngọt"), sample_milk_tea_line(1)],
            })
            .expect("save order 1");
        order_1_id = saved_1.order_id.clone();
        assert_eq!(saved_1.order_code, "ORD-0001");
        assert_eq!(saved_1.display_code, "OR001");
        assert_eq!(saved_1.status, OrderStatus::Open);
        assert_eq!(saved_1.revision, 1);
        assert_eq!(saved_1.total_quantity, 3);
        // 2 * 30000 + 1 * (40000 + 5000 + 5000) = 110000
        assert_eq!(saved_1.total_vnd, 110000);

        // Idempotent duplicate save key returns exact same order without creating ORD-0002
        let dup_retry = manager
            .save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some("save-key-order-1".to_string()),
                target_status: "OPEN".to_string(),
                note: "Bàn 03".to_string(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![sample_den_da_line(2, "Ít ngọt"), sample_milk_tea_line(1)],
            })
            .expect("idempotent retry");
        assert_eq!(dup_retry.order_id, order_1_id);
        assert_eq!(dup_retry.order_code, "ORD-0001");
        assert_eq!(dup_retry.display_code, saved_1.display_code);

        // Order 2: independent draft order
        let saved_2 = manager
            .save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: Some("save-key-order-2".to_string()),
                target_status: "DRAFT".to_string(),
                note: "Mang về".to_string(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![sample_den_da_line(1, "Không đường")],
            })
            .expect("save order 2");
        order_2_id = saved_2.order_id.clone();
        assert_eq!(saved_2.order_code, "ORD-0002");
        assert_eq!(saved_2.display_code, "OR002");
        assert_eq!(saved_2.status, OrderStatus::Draft);
        assert_eq!(saved_2.total_vnd, 30000);

        // Update Order 1 with optimistic revision=1 -> becomes revision=2
        let updated_1 = manager
            .save_draft_or_open_order(SaveOrderInput {
                order_id: Some(order_1_id.clone()),
                expected_revision: Some(1),
                client_save_key: None,
                target_status: "OPEN".to_string(),
                note: "Bàn 03 (đã cập nhật)".to_string(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![sample_den_da_line(3, "Ít ngọt"), sample_milk_tea_line(1)],
            })
            .expect("update order 1");
        assert_eq!(updated_1.revision, 2);
        assert_eq!(updated_1.display_code, saved_1.display_code);
        assert_eq!(updated_1.total_quantity, 4);
        assert_eq!(updated_1.total_vnd, 140000);

        // Stale revision=1 rejected without silent overwrite
        let conflict_err = manager
            .save_draft_or_open_order(SaveOrderInput {
                order_id: Some(order_1_id.clone()),
                expected_revision: Some(1),
                client_save_key: None,
                target_status: "OPEN".to_string(),
                note: "Stale".to_string(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![sample_den_da_line(1, "Stale")],
            })
            .expect_err("stale revision must conflict");
        assert_eq!(
            conflict_err,
            StorageError::RevisionConflict {
                expected: 1,
                actual: 2
            }
        );
    }

    // Reopen DB and verify both orders & all modifiers/notes persisted accurately
    {
        let manager = StorageManager::open(StorageConfig::new(db_path)).expect("reopen db");
        let unpaid = manager.list_unpaid_orders().expect("list unpaid");
        assert_eq!(unpaid.len(), 2);

        let d1 = manager
            .get_order_detail(&order_1_id)
            .expect("get order 1")
            .expect("order 1 exists");
        assert_eq!(d1.order_code, "ORD-0001");
        assert_eq!(d1.revision, 2);
        assert_eq!(d1.total_quantity, 4);
        assert_eq!(d1.total_vnd, 140000);
        assert_eq!(d1.lines.len(), 2);
        assert_eq!(d1.lines[0].note, "Ít ngọt");
        assert_eq!(d1.lines[1].size_label_snapshot.as_deref(), Some("Lớn"));
        assert_eq!(d1.lines[1].modifiers.len(), 1);
        assert_eq!(d1.lines[1].modifiers[0].name_snapshot, "Trân châu đen");
        assert_eq!(d1.lines[1].modifiers[0].price_snapshot_vnd, 5000);

        let d2 = manager
            .get_order_detail(&order_2_id)
            .expect("get order 2")
            .expect("order 2 exists");
        assert_eq!(d2.order_code, "ORD-0002");
        assert_eq!(d2.status, OrderStatus::Draft);
        assert_eq!(d2.total_vnd, 30000);
    }
}

#[test]
fn tc_bp10_02_order_price_snapshot_immutable_after_catalog_change() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("tc_bp10_02.sqlite");

    let order_id: String;
    {
        let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open db");
        let saved = manager
            .save_draft_or_open_order(SaveOrderInput {
                order_id: None,
                expected_revision: None,
                client_save_key: None,
                target_status: "OPEN".to_string(),
                note: "Snapshot test".to_string(),
                discount_vnd: 0,
                service_mode: None,
                table_id: None,
                lines: vec![sample_den_da_line(2, "Giữ giá 30k")],
            })
            .expect("save order at 30000");
        order_id = saved.order_id;
        assert_eq!(saved.total_vnd, 60000);

        // Update catalog price for coffee_01 from 30.000 -> 35.000 VND
        let updated_prod = manager
            .update_product(UpdateProductInput {
                id: "coffee_01".to_string(),
                category_id: "coffee".to_string(),
                name: "Đen đá".to_string(),
                base_price_vnd: 35000,
                currency: "VND".to_string(),
                image_path: "images/coffee/den_da.jpg".to_string(),
                is_active: true,
                is_available: true,
            })
            .expect("update catalog price");
        assert_eq!(updated_prod.base_price_vnd, 35000);
    }

    // Reopen DB -> catalog is 35.000, saved order keeps 30.000 / 60.000 snapshot
    {
        let manager = StorageManager::open(StorageConfig::new(db_path)).expect("reopen db");
        let catalog_item = manager
            .get_product_by_id("coffee_01")
            .expect("get catalog item")
            .expect("coffee_01 exists");
        assert_eq!(catalog_item.base_price_vnd, 35000);

        let reopened = manager
            .get_order_detail(&order_id)
            .expect("get order detail")
            .expect("order exists");
        assert_eq!(reopened.total_vnd, 60000);
        assert_eq!(reopened.lines[0].base_price_snapshot_vnd, 30000);
        assert_eq!(reopened.lines[0].unit_price_snapshot_vnd, 30000);
        assert_eq!(reopened.lines[0].line_total_vnd, 60000);
    }
}

#[test]
fn tc_bp10_03_order_state_machine_transitions() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("tc_bp10_03.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open db");

    // 1. Legal transitions on pure validator & persisted DB
    assert!(validate_order_transition(OrderStatus::Draft, OrderStatus::Open).is_ok());
    assert!(validate_order_transition(OrderStatus::Draft, OrderStatus::Cancelled).is_ok());
    assert!(validate_order_transition(OrderStatus::Open, OrderStatus::PaymentPending).is_ok());
    assert!(validate_order_transition(OrderStatus::PaymentPending, OrderStatus::Open).is_ok());
    assert!(validate_order_transition(OrderStatus::PaymentPending, OrderStatus::Paid).is_ok());
    assert!(validate_order_transition(OrderStatus::Paid, OrderStatus::Refunded).is_ok());

    // Forbidden transitions
    for (from, to) in [
        (OrderStatus::Open, OrderStatus::Draft),
        (OrderStatus::Paid, OrderStatus::Draft),
        (OrderStatus::Paid, OrderStatus::Open),
        (OrderStatus::Paid, OrderStatus::Cancelled),
        (OrderStatus::Cancelled, OrderStatus::Open),
        (OrderStatus::Cancelled, OrderStatus::Paid),
        (OrderStatus::Cancelled, OrderStatus::Refunded),
        (OrderStatus::Refunded, OrderStatus::Paid),
        (OrderStatus::Refunded, OrderStatus::Open),
        (OrderStatus::Refunded, OrderStatus::Refunded),
    ] {
        let err = validate_order_transition(from, to)
            .expect_err(&format!("transition {from:?}->{to:?} must be rejected"));
        assert!(matches!(err, StorageError::InvalidStateTransition { .. }));
    }

    // Persisted transition test: DRAFT -> OPEN -> PAID, then block PAID -> DRAFT/OPEN/CANCELLED & line edits
    let draft = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: None,
            target_status: "DRAFT".to_string(),
            note: "".to_string(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "")],
        })
        .expect("create draft");
    let open = manager
        .transition_order_status(&draft.order_id, OrderStatus::Open, Some(1))
        .expect("DRAFT -> OPEN");
    assert_eq!(open.status, OrderStatus::Open);

    // OPEN -> DRAFT forbidden
    assert!(matches!(
        manager.transition_order_status(&open.order_id, OrderStatus::Draft, Some(2)),
        Err(StorageError::InvalidStateTransition { .. })
    ));

    assert!(matches!(
        manager.transition_order_status(&open.order_id, OrderStatus::Paid, Some(2)),
        Err(StorageError::ValidationFailed(_))
    ));
    manager
        .open_cash_shift(0, "state-machine-shift")
        .expect("open cash shift");
    let payment = manager
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: open.order_id.clone(),
            expected_revision: 2,
            tendered_vnd: open.total_vnd,
            idempotency_key: "state-machine-cash".to_string(),
        })
        .expect("OPEN -> PAID through atomic financial transaction");
    assert_eq!(payment.amount_vnd, open.total_vnd);
    let paid = manager
        .get_order_detail(&open.order_id)
        .expect("read paid")
        .expect("paid exists");
    assert_eq!(paid.status, OrderStatus::Paid);
    assert!(manager.list_unpaid_orders().expect("unpaid").is_empty());
    assert!(matches!(
        manager.transition_order_status(
            &paid.order_id,
            OrderStatus::Cancelled,
            Some(paid.revision)
        ),
        Err(StorageError::InvalidStateTransition { .. })
    ));
    assert!(matches!(
        manager.transition_order_status(&paid.order_id, OrderStatus::Refunded, Some(paid.revision)),
        Err(StorageError::ValidationFailed(_))
    ));

    // Editing or reverting PAID order forbidden
    assert!(matches!(
        manager.transition_order_status(&paid.order_id, OrderStatus::Draft, None),
        Err(StorageError::InvalidStateTransition { .. })
    ));
    assert!(matches!(
        manager.save_draft_or_open_order(SaveOrderInput {
            order_id: Some(paid.order_id.clone()),
            expected_revision: None,
            client_save_key: None,
            target_status: "OPEN".to_string(),
            note: "Tamper".to_string(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(2, "Tamper")],
        }),
        Err(StorageError::InvalidStateTransition { .. })
    ));

    // CANCELLED -> PAID forbidden
    let order_b = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: None,
            target_status: "OPEN".to_string(),
            note: "".to_string(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "")],
        })
        .expect("create order B");
    assert!(matches!(
        manager.transition_order_status(&order_b.order_id, OrderStatus::Cancelled, Some(0)),
        Err(StorageError::RevisionConflict { .. })
    ));
    assert_eq!(manager.list_unpaid_orders().expect("unpaid").len(), 1);
    let cancelled = manager
        .transition_order_status(&order_b.order_id, OrderStatus::Cancelled, Some(1))
        .expect("OPEN -> CANCELLED");
    assert_eq!(cancelled.status, OrderStatus::Cancelled);
    assert!(manager.list_unpaid_orders().expect("unpaid").is_empty());
    assert_eq!(
        manager
            .get_order_detail(&order_b.order_id)
            .expect("read cancellation")
            .unwrap()
            .status,
        OrderStatus::Cancelled
    );
    assert!(matches!(
        manager.transition_order_status(&cancelled.order_id, OrderStatus::Paid, None),
        Err(StorageError::InvalidStateTransition { .. })
    ));
}

fn sample_cash_request(
    order_id: &str,
    revision: i64,
    tendered_vnd: i64,
    key: &str,
) -> ConfirmCashPaymentInput {
    ConfirmCashPaymentInput {
        order_id: order_id.to_string(),
        expected_revision: revision,
        tendered_vnd,
        idempotency_key: key.to_string(),
    }
}

fn save_cash_test_order(manager: &StorageManager, key: &str) -> OrderDetail {
    if manager
        .get_open_cash_shift()
        .expect("read cash shift")
        .is_none()
    {
        manager
            .open_cash_shift(0, "cash-test-shift")
            .expect("open cash shift");
    }
    manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some(key.to_string()),
            target_status: "OPEN".to_string(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "")],
        })
        .expect("save cash test order")
}

#[test]
fn tc_bp11_01_cash_payment_failpoints_rollback_all_records() {
    for (index, point) in [
        PaymentFailpoint::Ledger,
        PaymentFailpoint::Outbox,
        PaymentFailpoint::Commit,
        PaymentFailpoint::CommitFailure,
    ]
    .into_iter()
    .enumerate()
    {
        let dir = TempDir::new().expect("temp dir");
        let db_path = dir.path().join("atomic.sqlite");
        let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open");
        let order = save_cash_test_order(&manager, &format!("atomic-order-{index}"));
        let request = sample_cash_request(
            &order.order_id,
            order.revision,
            50000,
            &format!("atomic-pay-{index}"),
        );
        assert!(matches!(
            manager.confirm_cash_payment_with_failpoint(request, point),
            Err(StorageError::QueryFailed(_) | StorageError::ConstraintViolation(_))
        ));
        let raw = Connection::open(&db_path).expect("raw db");
        for table in [
            "confirmed_payments",
            "financial_ledger_entries",
            "sync_outbox",
        ] {
            let count: i64 = raw
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .expect("count");
            assert_eq!(count, 0, "{table} after {point:?}");
        }
        let restored = manager
            .get_order_detail(&order.order_id)
            .expect("read")
            .expect("exists");
        assert_eq!(restored.status, OrderStatus::Open);
        assert_eq!(restored.revision, 1);
    }
}

#[test]
fn tc_bp11_02_duplicate_and_concurrent_cash_payment_has_one_effect() {
    let dir = TempDir::new().expect("temp dir");
    let db_path = dir.path().join("duplicate.sqlite");
    let manager = std::sync::Arc::new(
        StorageManager::open(StorageConfig::new(db_path.clone())).expect("open"),
    );
    let order = save_cash_test_order(&manager, "duplicate-order");
    let request = sample_cash_request(&order.order_id, 1, 50000, "duplicate-cash-key");
    let handles: Vec<_> = (0..8)
        .map(|_| {
            let manager = manager.clone();
            let request = request.clone();
            std::thread::spawn(move || manager.confirm_cash_payment(request))
        })
        .collect();
    let results: Vec<_> = handles
        .into_iter()
        .map(|h| h.join().expect("thread").expect("payment"))
        .collect();
    assert!(results.iter().all(|p| p.payment_id == results[0].payment_id
        && p.ledger_event_id == results[0].ledger_event_id));
    assert_eq!(results[0].amount_vnd, 30000);
    assert_eq!(results[0].change_vnd, 20000);
    let conflict = manager.confirm_cash_payment(sample_cash_request(
        &order.order_id,
        1,
        60000,
        "duplicate-cash-key",
    ));
    assert!(matches!(conflict, Err(StorageError::ValidationFailed(_))));
    let another_key = manager.confirm_cash_payment(sample_cash_request(
        &order.order_id,
        1,
        50000,
        "different-key",
    ));
    assert!(matches!(
        another_key,
        Err(StorageError::InvalidStateTransition { .. })
    ));
    let raw = Connection::open(&db_path).expect("raw db");
    for table in [
        "confirmed_payments",
        "financial_ledger_entries",
        "sync_outbox",
    ] {
        let count: i64 = raw
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .expect("count");
        assert_eq!(count, 1, "{table}");
    }
    let revenue: i64 = raw
        .query_row(
            "SELECT SUM(amount_vnd) FROM financial_ledger_entries",
            [],
            |row| row.get(0),
        )
        .expect("revenue");
    assert_eq!(revenue, 30000);
    let tamper = raw.execute("UPDATE financial_ledger_entries SET amount_vnd = 1", []);
    assert!(tamper.is_err(), "ledger must be immutable");
    let delete = raw.execute("DELETE FROM financial_ledger_entries", []);
    assert!(delete.is_err(), "ledger must be append-only");
    assert!(raw.execute("DELETE FROM confirmed_payments", []).is_err());
    assert!(raw
        .execute("UPDATE sync_outbox SET payload_json = '{}'", [])
        .is_err());
    assert!(raw.execute("DELETE FROM sync_outbox", []).is_err());
    assert!(raw
        .execute(
            "UPDATE orders SET status = 'REFUNDED' WHERE order_id = ?1",
            [&order.order_id]
        )
        .is_err());
    assert!(raw
        .execute(
            "DELETE FROM order_lines WHERE order_id = ?1",
            [&order.order_id]
        )
        .is_err());
    let other = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("other-for-snapshot-protection".to_string()),
            target_status: "OPEN".to_string(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_milk_tea_line(1)],
        })
        .expect("other order");
    assert!(raw
        .execute(
            "UPDATE order_lines SET order_id = ?1, line_seq = 2 WHERE order_id = ?2",
            [&order.order_id, &other.order_id],
        )
        .is_err());
    assert!(raw
        .execute(
            "UPDATE order_line_modifiers SET order_line_id = ?1 WHERE order_line_id = ?2",
            [
                &format!("{}-L1", order.order_id),
                &format!("{}-L1", other.order_id),
            ],
        )
        .is_err());
    assert!(raw
        .execute(
            "UPDATE orders SET total_vnd = 1 WHERE order_id = ?1",
            [&order.order_id]
        )
        .is_err());
}

#[test]
fn tc_bp11_03_cash_and_pending_outbox_survive_storage_restart() {
    let dir = TempDir::new().expect("temp dir");
    let db_path = dir.path().join("restart.sqlite");
    let payment;
    let order_id;
    {
        let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("boot 1");
        let order = save_cash_test_order(&manager, "restart-order");
        order_id = order.order_id.clone();
        payment = manager
            .confirm_cash_payment(sample_cash_request(&order_id, 1, 50000, "restart-payment"))
            .expect("commit");
    }
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("boot 2");
    let paid = manager
        .get_order_detail(&order_id)
        .expect("read")
        .expect("exists");
    assert_eq!(paid.status, OrderStatus::Paid);
    assert_eq!(paid.revision, 2);
    let replay = manager
        .confirm_cash_payment(sample_cash_request(&order_id, 1, 50000, "restart-payment"))
        .expect("replay");
    assert_eq!(replay, payment);
    let raw = Connection::open(&db_path).expect("raw db");
    let state: (String, String, String) = raw.query_row(
        "SELECT p.status, x.status, l.payload_hash FROM confirmed_payments p JOIN financial_ledger_entries l ON l.payment_id=p.payment_id JOIN sync_outbox x ON x.event_id=l.event_id",
        [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).expect("persisted financial records");
    assert_eq!(state.0, "CONFIRMED");
    assert_eq!(state.1, "PENDING_SYNC");
    assert_eq!(state.2.len(), 64);
}

#[test]
fn tc_bp12_01_02_shift_reconciliation_and_visible_variance() {
    let dir = TempDir::new().expect("temp dir");
    let db_path = dir.path().join("shift.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open");
    let shift = manager
        .open_cash_shift(200000, "shift-open-1")
        .expect("open shift");
    let mut line = sample_den_da_line(1, "");
    line.base_price_snapshot_vnd = 90000;
    let order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("shift-sale".to_string()),
            target_status: "OPEN".to_string(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![line],
        })
        .expect("sale order");
    let payment = manager
        .confirm_cash_payment(sample_cash_request(
            &order.order_id,
            1,
            90000,
            "shift-payment",
        ))
        .expect("cash sale 90k");
    let cash_out_id = manager
        .record_cash_movement(RecordCashMovementInput {
            shift_id: shift.shift_id.clone(),
            kind: "CASH_OUT".to_string(),
            amount_vnd: 30000,
            actor_id: "manager-test".to_string(),
            reason: "Petty cash".to_string(),
            idempotency_key: "shift-out-30".to_string(),
        })
        .expect("cash out 30k");
    let cash_out_replay = manager
        .record_cash_movement(RecordCashMovementInput {
            shift_id: shift.shift_id.clone(),
            kind: "CASH_OUT".to_string(),
            amount_vnd: 30000,
            actor_id: "manager-test".to_string(),
            reason: "Petty cash".to_string(),
            idempotency_key: "shift-out-30".to_string(),
        })
        .expect("cash out replay");
    assert_eq!(cash_out_replay, cash_out_id);
    manager
        .record_cash_movement(RecordCashMovementInput {
            shift_id: shift.shift_id.clone(),
            kind: "CASH_IN".to_string(),
            amount_vnd: 20000,
            actor_id: "manager-test".to_string(),
            reason: "Cash top-up".to_string(),
            idempotency_key: "shift-in-20".to_string(),
        })
        .expect("cash in 20k");
    // BP25 refund service is not present yet; this is an explicit ledger fixture for the BP12 formula.
    let raw = Connection::open(&db_path).expect("raw db");
    let refund_payload = r#"{"event_type":"CASH_REFUND","amount_vnd":10000}"#;
    let refund_hash = super::payments::sha256_hex(refund_payload.as_bytes());
    raw.execute(
        "INSERT INTO financial_ledger_entries (event_id, order_id, shift_id, reference_event_id,
         actor_id, reason, event_type, amount_vnd, idempotency_key, payload_hash)
         VALUES ('refund-fixture', ?1, ?2, ?3, 'admin-test', 'Fixture only', 'CASH_REFUND', 10000, 'refund-fixture-key', ?4)",
        params![order.order_id, shift.shift_id, payment.ledger_event_id, refund_hash],
    ).expect("refund fixture ledger");
    raw.execute(
        "INSERT INTO sync_outbox (event_id, idempotency_key, payload_hash, payload_json)
        VALUES ('refund-fixture', 'refund-fixture-key', ?1, ?2)",
        params![refund_hash, refund_payload],
    )
    .expect("refund fixture outbox");
    let summary = manager
        .get_cash_shift_summary(&shift.shift_id)
        .expect("summary");
    assert_eq!(summary.cash_sales_vnd, 90000);
    assert_eq!(summary.cash_out_vnd, 30000);
    assert_eq!(summary.cash_refunds_vnd, 10000);
    assert_eq!(summary.cash_in_vnd, 20000);
    assert_eq!(summary.expected_cash_vnd, 270000);
    let no_note = manager.close_cash_shift(CloseCashShiftInput {
        reviewed_expected_vnd: None,
        shift_id: shift.shift_id.clone(),
        counted_cash_vnd: 260000,
        note: String::new(),
        idempotency_key: "shift-close".to_string(),
    });
    assert!(matches!(no_note, Err(StorageError::ValidationFailed(_))));
    let closed = manager
        .close_cash_shift(CloseCashShiftInput {
            reviewed_expected_vnd: None,
            shift_id: shift.shift_id.clone(),
            counted_cash_vnd: 260000,
            note: "Thiếu 10.000đ, cần kiểm tra két".to_string(),
            idempotency_key: "shift-close".to_string(),
        })
        .expect("close with variance");
    assert_eq!(closed.expected_cash_vnd, Some(270000));
    assert_eq!(closed.counted_cash_vnd, Some(260000));
    assert_eq!(closed.variance_vnd, Some(-10000));
    assert_eq!(closed.status, "SHIFT_CLOSED");
    assert!(matches!(
        manager.record_cash_movement(RecordCashMovementInput {
            shift_id: shift.shift_id.clone(),
            kind: "CASH_IN".to_string(),
            amount_vnd: 1,
            actor_id: "manager-test".to_string(),
            reason: "Late".to_string(),
            idempotency_key: "late-movement".to_string(),
        }),
        Err(StorageError::ValidationFailed(_))
    ));
    let ledger_count: i64 = raw
        .query_row("SELECT COUNT(*) FROM financial_ledger_entries", [], |r| {
            r.get(0)
        })
        .expect("ledger count");
    assert_eq!(ledger_count, 4);
    let integrity: String = raw
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .expect("integrity check");
    assert_eq!(integrity, "ok");
    let foreign_key_errors: i64 = raw
        .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| {
            r.get(0)
        })
        .expect("foreign key check");
    assert_eq!(foreign_key_errors, 0);
}

#[test]
fn bp12_cash_payment_requires_open_shift() {
    let dir = TempDir::new().expect("temp dir");
    let manager =
        StorageManager::open(StorageConfig::new(dir.path().join("no_shift.sqlite"))).expect("open");
    let order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("no-shift-order".to_string()),
            target_status: "OPEN".to_string(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "")],
        })
        .expect("order");
    assert!(matches!(
        manager.confirm_cash_payment(sample_cash_request(
            &order.order_id,
            1,
            30000,
            "no-shift-pay"
        )),
        Err(StorageError::ValidationFailed(_))
    ));
    assert_eq!(
        manager
            .get_order_detail(&order.order_id)
            .expect("read")
            .expect("exists")
            .status,
        OrderStatus::Open
    );
}

#[test]
fn tc_bp12_03_confirmed_qr_does_not_increase_expected_cash() {
    let dir = TempDir::new().expect("temp dir");
    let db_path = dir.path().join("qr_shift.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open");
    let shift = manager
        .open_cash_shift(200000, "qr-shift-open")
        .expect("open shift");
    let mut line = sample_den_da_line(1, "");
    line.base_price_snapshot_vnd = 80000;
    let order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("qr-shift-order".to_string()),
            target_status: "OPEN".to_string(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![line],
        })
        .expect("qr order");
    // QR confirmation service belongs to a later step; insert a complete confirmed fixture.
    let raw = Connection::open(&db_path).expect("raw db");
    let payload = r#"{"event_type":"QR_SALE","amount_vnd":80000}"#;
    let hash = super::payments::sha256_hex(payload.as_bytes());
    raw.execute("INSERT INTO confirmed_payments (payment_id, order_id, idempotency_key, request_hash,
        method, amount_vnd, tendered_vnd, change_vnd, status)
        VALUES ('qr-payment-fixture', ?1, 'qr-key', ?2, 'BANK_TRANSFER_QR', 80000, 80000, 0, 'CONFIRMED')",
        params![order.order_id, hash]).expect("qr payment fixture");
    raw.execute("INSERT INTO financial_ledger_entries (event_id, payment_id, order_id, shift_id, event_type,
        amount_vnd, idempotency_key, payload_hash)
        VALUES ('qr-event-fixture', 'qr-payment-fixture', ?1, ?2, 'QR_SALE', 80000, 'qr-key', ?3)",
        params![order.order_id, shift.shift_id, hash]).expect("qr ledger fixture");
    raw.execute(
        "INSERT INTO sync_outbox (event_id, idempotency_key, payload_hash, payload_json)
        VALUES ('qr-event-fixture', 'qr-key', ?1, ?2)",
        params![hash, payload],
    )
    .expect("qr outbox fixture");
    raw.execute(
        "UPDATE orders SET status = 'PAID', revision = revision + 1 WHERE order_id = ?1",
        [&order.order_id],
    )
    .expect("qr paid fixture");
    let summary = manager
        .get_cash_shift_summary(&shift.shift_id)
        .expect("summary");
    assert_eq!(summary.confirmed_qr_vnd, 80000);
    assert_eq!(summary.expected_cash_vnd, 200000);
}

#[test]
fn order_save_rollback_on_invalid_line_and_cascade_no_orphans() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("order_rollback.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open db");

    // 1. Save a valid order with 2 lines (one with modifier)
    let saved = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: None,
            target_status: "OPEN".to_string(),
            note: "".to_string(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(1, "Ban đầu"), sample_milk_tea_line(1)],
        })
        .expect("save initial");

    // 2. Attempt invalid update (quantity 0 / duplicate modifier) -> fails cleanly without corrupting saved order
    let err = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: Some(saved.order_id.clone()),
            expected_revision: Some(1),
            client_save_key: None,
            target_status: "OPEN".to_string(),
            note: "Invalid".to_string(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(0, "Invalid qty")],
        })
        .expect_err("zero quantity must fail before touching DB");
    assert!(matches!(err, StorageError::ValidationFailed(_)));

    // 3. Valid update removing the milk tea line -> ON DELETE CASCADE leaves 0 orphan modifiers
    let updated = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: Some(saved.order_id.clone()),
            expected_revision: Some(1),
            client_save_key: None,
            target_status: "OPEN".to_string(),
            note: "Trimmed".to_string(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![sample_den_da_line(2, "Giữ lại")],
        })
        .expect("update trimmed");
    assert_eq!(updated.lines.len(), 1);
    assert_eq!(updated.total_vnd, 60000);

    let diag = manager.diagnostics().expect("diagnostics");
    assert!(diag.integrity_ok);
    assert_eq!(diag.foreign_key_violations, 0);

    let raw_conn = Connection::open(&db_path).expect("raw open");
    let mod_count: i64 = raw_conn
        .query_row("SELECT COUNT(*) FROM order_line_modifiers", [], |r| {
            r.get(0)
        })
        .expect("count modifiers");
    assert_eq!(mod_count, 0);
}

#[test]
fn bp13_rbac_blocks_staff_from_all_admin_ops_and_5th_failed_pin_reports_lockout() {
    let temp_dir = TempDir::new().expect("create temp dir");
    let db_path = temp_dir.path().join("rbac_lockout.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open db");

    // Reject weak passwords missing uppercase, lowercase, digit, or special character
    for weak in ["123456", "abcdef", "Huy123", "huy@123", "HUY@123", "Huy@1"] {
        assert!(
            matches!(
                manager.bootstrap_admin(BootstrapAdminInput {
                    staff_id: Some("admin123".into()),
                    display_name: "Chủ quán".into(),
                    pin: weak.into(),
                }),
                Err(StorageError::ValidationFailed(_))
            ),
            "weak password {weak:?} must be rejected"
        );
    }

    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin123".into()),
            display_name: "Chủ quán".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap admin123");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin123".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "cashier01".into(),
                display_name: "Thu ngân 1".into(),
                role: "STAFF".into(),
                pin: "Cash@654".into(),
            },
        )
        .expect("create cashier");

    let staff = manager
        .login_staff(LoginInput {
            staff_id: "cashier01".into(),
            pin: "Cash@654".into(),
        })
        .expect("staff login");
    assert_eq!(staff.role, "STAFF");

    // STAFF is denied on every ADMIN-only Rust operation
    assert!(matches!(
        manager.list_staff_accounts(&staff.session_token),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.reset_staff_pin(
            &staff.session_token,
            ResetStaffPinInput {
                staff_id: "admin123".into(),
                new_pin: "New@999".into(),
            }
        ),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.set_staff_active(
            &staff.session_token,
            SetStaffActiveInput {
                staff_id: "admin123".into(),
                is_active: false,
            }
        ),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.confirm_qr_payment(
            &staff.session_token,
            ConfirmCashPaymentInput {
                order_id: "missing-order".into(),
                expected_revision: 1,
                tendered_vnd: 30000,
                idempotency_key: "staff-qr-denied".into(),
            },
            "VCB123456"
        ),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.configure_backup_destination(&staff.session_token, temp_dir.path()),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.run_backup_now(&staff.session_token),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.export_encrypted_backup(
            &staff.session_token,
            &temp_dir.path().join("missing.json"),
            "safe test recovery phrase"
        ),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.preview_encrypted_backup_restore(
            &staff.session_token,
            &temp_dir.path().join("missing.sqlite.enc"),
            &temp_dir.path().join("restored.sqlite"),
            "safe test recovery phrase"
        ),
        Err(StorageError::Unauthorized(_))
    ));

    // 5 failed attempts lock cashier01 for 15 minutes and surface lockout detail
    for attempt in 1..=4 {
        let err = manager
            .login_staff(LoginInput {
                staff_id: "cashier01".into(),
                pin: "Wrong@00".into(),
            })
            .expect_err("wrong password must fail");
        assert!(
            matches!(err, StorageError::Unauthorized(ref msg) if msg == "Invalid staff ID or PIN"),
            "attempt {attempt} returned unexpected error: {err:?}"
        );
    }
    let fifth = manager
        .login_staff(LoginInput {
            staff_id: "cashier01".into(),
            pin: "Wrong@00".into(),
        })
        .expect_err("5th wrong password must lock account");
    assert!(matches!(
        fifth,
        StorageError::Unauthorized(ref msg) if msg.contains("15 minutes")
    ));

    let accounts = manager.list_login_accounts().expect("list login accounts");
    let locked_cashier = accounts
        .iter()
        .find(|a| a.staff_id == "cashier01")
        .expect("cashier listed");
    assert!(locked_cashier.is_locked);

    // Reopening existing DB preserves accounts without resetting/deleting them
    drop(manager);
    let reopened = StorageManager::open(StorageConfig::new(db_path)).expect("reopen existing db");
    assert!(!reopened.needs_admin_bootstrap().expect("no re-bootstrap"));
    let reopened_accounts = reopened.list_login_accounts().expect("reopened accounts");
    assert_eq!(reopened_accounts.len(), 2);
}

#[test]
fn sepay_matching_rules_enforce_account_exact_vnd_code_boundary_and_anti_replay() {
    use super::sepay::{
        content_contains_order_code, evaluate_sepay_transactions, parse_sepay_vnd_amount,
        SepayMatchOutcome, SepayTransaction,
    };
    use serde_json::json;
    use std::collections::HashSet;

    assert!(content_contains_order_code("TT ORD0042", "ORD-0042"));
    assert!(content_contains_order_code("TT ORD-0042", "ORD-0042"));
    assert!(content_contains_order_code("TT ORD 0042", "ORD-0042"));
    assert!(content_contains_order_code(
        "MBVCB.9988.TTORD0042.CT tu 0123",
        "ORD-0042"
    ));
    assert!(!content_contains_order_code("TT ORD00420", "ORD-0042"));
    assert!(!content_contains_order_code("TT AORD0042", "ORD-0042"));
    assert!(!content_contains_order_code("TT ĐƠN MỚI", "ĐƠN MỚI"));
    assert!(!content_contains_order_code("", "ORD-0042"));

    assert_eq!(parse_sepay_vnd_amount(&json!("80000.00")), Some(80_000));
    assert_eq!(parse_sepay_vnd_amount(&json!("80000")), Some(80_000));
    assert_eq!(parse_sepay_vnd_amount(&json!(80_000)), Some(80_000));
    assert_eq!(parse_sepay_vnd_amount(&json!("80000.50")), None);
    assert_eq!(parse_sepay_vnd_amount(&json!("-1000")), None);

    let used = HashSet::from(["SEPAY:100".to_string()]);
    let txs = vec![
        // Replayed tx id must be ignored
        SepayTransaction {
            id: json!("100"),
            account_number: Some("668885555".into()),
            transaction_date: Some("2026-12-02 15:00:00".into()),
            amount_in: json!("80000.00"),
            amount_out: json!("0.00"),
            transaction_content: Some("TT ORD0042".into()),
            reference_number: Some("FT1".into()),
        },
        // Outgoing debit must be ignored
        SepayTransaction {
            id: json!("101"),
            account_number: Some("668885555".into()),
            transaction_date: Some("2026-12-02 15:01:00".into()),
            amount_in: json!("0.00"),
            amount_out: json!("80000.00"),
            transaction_content: Some("TT ORD0042".into()),
            reference_number: Some("FT2".into()),
        },
        // Wrong account must be ignored
        SepayTransaction {
            id: json!("102"),
            account_number: Some("999999999".into()),
            transaction_date: Some("2026-12-02 15:02:00".into()),
            amount_in: json!("80000.00"),
            amount_out: json!("0.00"),
            transaction_content: Some("TT ORD0042".into()),
            reference_number: Some("FT3".into()),
        },
        // Wrong amount reports AmountMismatch instead of confirming
        SepayTransaction {
            id: json!("103"),
            account_number: Some("668885555".into()),
            transaction_date: Some("2026-12-02 15:03:00".into()),
            amount_in: json!("75000.00"),
            amount_out: json!("0.00"),
            transaction_content: Some("TT ORD0042".into()),
            reference_number: Some("FT4".into()),
        },
    ];
    assert_eq!(
        evaluate_sepay_transactions(&txs, "668885555", 80_000, "ORD-0042", &used),
        SepayMatchOutcome::AmountMismatch {
            observed_amount_vnd: 75_000
        }
    );

    let mut with_exact = txs;
    with_exact.push(SepayTransaction {
        id: json!(104),
        account_number: Some("6688 85555".into()),
        transaction_date: Some("2026-12-02 15:04:00".into()),
        amount_in: json!("80000.00"),
        amount_out: json!("0.00"),
        transaction_content: Some("MBVCB.777.TT ORD0042.CT".into()),
        reference_number: Some("FT5".into()),
    });
    assert_eq!(
        evaluate_sepay_transactions(&with_exact, "668885555", 80_000, "ORD-0042", &used),
        SepayMatchOutcome::Matched {
            bank_reference: "SEPAY:104".into(),
            transaction_id: "104".into(),
            amount_vnd: 80_000,
        }
    );
}

#[test]
fn sepay_rbac_and_end_to_end_verification_commits_only_on_real_bank_match() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("sepay-test.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open db");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin123".into()),
            display_name: "Quản trị viên".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap admin");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin123".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "cashier01".into(),
                display_name: "Thu ngân 1".into(),
                role: "STAFF".into(),
                pin: "Staff@123".into(),
            },
        )
        .expect("create staff");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "cashier01".into(),
            pin: "Staff@123".into(),
        })
        .expect("staff login");
    manager
        .open_cash_shift(0, "sepay-test-shift")
        .expect("open shift");

    // STAFF cannot configure SePay API token
    assert!(matches!(
        manager.configure_sepay(
            &staff.session_token,
            ConfigureSepayInput {
                enabled: true,
                account_number: "668885555".into(),
                api_token: Some("TEST_SEPAY_TOKEN_1234567890".into()),
                clear_token: false,
            }
        ),
        Err(StorageError::Unauthorized(_))
    ));

    // ADMIN configures SePay; status returns masked hint, never plaintext token
    let configured = manager
        .configure_sepay(
            &admin.session_token,
            ConfigureSepayInput {
                enabled: true,
                account_number: "668885555".into(),
                api_token: Some("TEST_SEPAY_TOKEN_1234567890".into()),
                clear_token: false,
            },
        )
        .expect("admin configure sepay");
    assert!(configured.configured);
    assert!(configured.enabled);
    assert_eq!(configured.account_number, "668885555");
    assert_eq!(configured.token_hint, "••••7890");
    assert!(!configured.token_hint.contains("TEST_SEPAY_TOKEN"));

    // Create two orders: ORD-0001 (30.000 VND) and ORD-0002 (30.000 VND)
    let order1 = save_cash_test_order(&manager, "sepay-ord-1");
    let order2 = save_cash_test_order(&manager, "sepay-ord-2");
    {
        let conn = manager.conn.lock().expect("db lock");
        conn.execute("INSERT INTO loyalty_rule_cache(rule_version,earn_unit_vnd,point_value_vnd,min_redeem_points,max_redeem_percent,expiry_months,is_active) VALUES(1,10000,500,20,100,12,1)",[]).expect("loyalty rule");
    }
    let member = manager
        .loyalty_create_customer("0912345678", None)
        .expect("loyalty member");
    manager
        .loyalty_attach_customer(&order1.order_id, Some(&member.customer_id))
        .expect("attach member");
    let code1 = order1.order_code.replace('-', "");
    let code2 = order2.order_code.replace('-', "");

    let next_body = Arc::new(Mutex::new(String::new()));
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind local mock sepay");
    let addr = listener.local_addr().expect("local addr");
    let endpoint = format!("http://{addr}/userapi/transactions/list");

    let server_body = Arc::clone(&next_body);
    let server = std::thread::spawn(move || {
        for _ in 0..5 {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut req_buf = [0u8; 2048];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                let req_text = String::from_utf8_lossy(&req_buf[..n]);
                assert!(
                    req_text.contains("authorization: Bearer TEST_SEPAY_TOKEN_1234567890")
                        || req_text.contains("Authorization: Bearer TEST_SEPAY_TOKEN_1234567890"),
                    "SePay request must carry Bearer token, got: {req_text}"
                );
                let body = server_body.lock().expect("body lock").clone();
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
            }
        }
    });

    // 1. Test connection as ADMIN
    *next_body.lock().unwrap() = serde_json::json!({
        "status": 200,
        "error": null,
        "transactions": []
    })
    .to_string();
    let conn_test = tauri::async_runtime::block_on(
        manager.test_sepay_connection_with_endpoint(&admin.session_token, &endpoint),
    )
    .expect("admin test sepay connection");
    assert!(conn_test.ok);
    assert_eq!(conn_test.recent_transaction_count, 0);

    // 2. Pending when no matching tx exists (order1 stays OPEN)
    *next_body.lock().unwrap() = serde_json::json!({
        "status": 200,
        "error": null,
        "transactions": []
    })
    .to_string();
    let pending = tauri::async_runtime::block_on(manager.verify_sepay_qr_payment_with_endpoint(
        &staff.session_token,
        VerifySepayQrInput {
            order_id: order1.order_id.clone(),
            expected_revision: order1.revision,
        },
        &endpoint,
    ))
    .expect("pending check");
    assert_eq!(pending.status, "PENDING");
    assert!(pending.payment.is_none());
    assert_eq!(
        manager
            .loyalty_member_card(&member.customer_id)
            .expect("pending card")
            .customer
            .balance,
        0
    );
    assert_eq!(
        manager
            .get_order_detail(&order1.order_id)
            .unwrap()
            .unwrap()
            .status,
        OrderStatus::Open
    );

    // 3. Amount mismatch keeps order1 OPEN
    *next_body.lock().unwrap() = serde_json::json!({
        "status": 200,
        "error": null,
        "transactions": [{
            "id": "49681",
            "account_number": "668885555",
            "transaction_date": "2026-12-02 15:05:00",
            "amount_in": "25000.00",
            "amount_out": "0.00",
            "transaction_content": format!("TT {code1}"),
            "reference_number": "FT001"
        }]
    })
    .to_string();
    let mismatch = tauri::async_runtime::block_on(manager.verify_sepay_qr_payment_with_endpoint(
        &staff.session_token,
        VerifySepayQrInput {
            order_id: order1.order_id.clone(),
            expected_revision: order1.revision,
        },
        &endpoint,
    ))
    .expect("mismatch check");
    assert_eq!(mismatch.status, "AMOUNT_MISMATCH");
    assert_eq!(mismatch.observed_amount_vnd, Some(25_000));
    assert!(mismatch.payment.is_none());
    assert_eq!(
        manager
            .loyalty_member_card(&member.customer_id)
            .expect("mismatch card")
            .customer
            .balance,
        0
    );
    assert_eq!(
        manager
            .get_order_detail(&order1.order_id)
            .unwrap()
            .unwrap()
            .status,
        OrderStatus::Open
    );

    // 4. Exact bank match confirms order1 as PAID even when triggered by STAFF
    *next_body.lock().unwrap() = serde_json::json!({
        "status": 200,
        "error": null,
        "transactions": [{
            "id": "49682",
            "account_number": "668885555",
            "transaction_date": "2026-12-02 15:06:00",
            "amount_in": "30000.00",
            "amount_out": "0.00",
            "transaction_content": format!("MBVCB.123.TT {code1}.CT"),
            "reference_number": "FT002"
        }]
    })
    .to_string();
    let confirmed = tauri::async_runtime::block_on(manager.verify_sepay_qr_payment_with_endpoint(
        &staff.session_token,
        VerifySepayQrInput {
            order_id: order1.order_id.clone(),
            expected_revision: order1.revision,
        },
        &endpoint,
    ))
    .expect("confirmed check");
    assert_eq!(confirmed.status, "CONFIRMED");
    assert_eq!(confirmed.matched_reference.as_deref(), Some("SEPAY:49682"));
    let payment = confirmed.payment.expect("committed payment");
    assert_eq!(payment.amount_vnd, 30_000);
    let card = manager
        .loyalty_member_card(&member.customer_id)
        .expect("confirmed card");
    assert_eq!(card.customer.balance, 3);
    assert_eq!(card.entries.len(), 1);
    assert_eq!(
        manager
            .get_order_detail(&order1.order_id)
            .unwrap()
            .unwrap()
            .status,
        OrderStatus::Paid
    );

    // 5. Replaying SEPAY:49682 against order2 is rejected; order2 remains OPEN
    *next_body.lock().unwrap() = serde_json::json!({
        "status": 200,
        "error": null,
        "transactions": [{
            "id": "49682",
            "account_number": "668885555",
            "transaction_date": "2026-12-02 15:06:00",
            "amount_in": "30000.00",
            "amount_out": "0.00",
            "transaction_content": format!("TT {code2}"),
            "reference_number": "FT002"
        }]
    })
    .to_string();
    let replay = tauri::async_runtime::block_on(manager.verify_sepay_qr_payment_with_endpoint(
        &staff.session_token,
        VerifySepayQrInput {
            order_id: order2.order_id.clone(),
            expected_revision: order2.revision,
        },
        &endpoint,
    ))
    .expect("replay check");
    assert_eq!(replay.status, "PENDING");
    assert!(replay.payment.is_none());
    assert_eq!(
        manager
            .get_order_detail(&order2.order_id)
            .unwrap()
            .unwrap()
            .status,
        OrderStatus::Open
    );

    let confirmed_again =
        tauri::async_runtime::block_on(manager.verify_sepay_qr_payment_with_endpoint(
            &staff.session_token,
            VerifySepayQrInput {
                order_id: order1.order_id.clone(),
                expected_revision: order1.revision,
            },
            &endpoint,
        ))
        .expect("idempotent confirmed lookup");
    assert_eq!(confirmed_again.status, "CONFIRMED");
    assert_eq!(
        manager
            .loyalty_member_card(&member.customer_id)
            .expect("replayed card")
            .entries
            .len(),
        1
    );
    let cancelled = save_cash_test_order(&manager, "sepay-late-cancel");
    manager
        .transition_order_status(
            &cancelled.order_id,
            OrderStatus::Cancelled,
            Some(cancelled.revision),
        )
        .expect("cancel order");
    assert!(matches!(
        tauri::async_runtime::block_on(manager.verify_sepay_qr_payment_with_endpoint(
            &staff.session_token,
            VerifySepayQrInput {
                order_id: cancelled.order_id.clone(),
                expected_revision: cancelled.revision
            },
            &endpoint,
        )),
        Err(StorageError::InvalidStateTransition { .. })
    ));

    server.join().expect("mock sepay thread join");

    // 6. Clearing SePay token disables auto-verification cleanly
    let cleared = manager
        .configure_sepay(
            &admin.session_token,
            ConfigureSepayInput {
                enabled: false,
                account_number: "668885555".into(),
                api_token: None,
                clear_token: true,
            },
        )
        .expect("clear token");
    assert!(!cleared.configured);
    assert!(!cleared.enabled);
    assert!(cleared.token_hint.is_empty());
}

#[test]
fn payos_hmac_sha256_matches_rfc4231_and_payos_signature_spec() {
    use super::payos::{compute_payos_create_signature, format_payos_description, hmac_sha256_hex};

    // RFC 4231 Test Case 2 (standard key <= 64 bytes)
    assert_eq!(
        hmac_sha256_hex(b"Jefe", b"what do ya want for nothing?"),
        "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
    );
    // RFC 4231 Test Case 6 (key > 64 bytes: 131 bytes of 0xaa)
    let long_key = [0xaau8; 131];
    assert_eq!(
        hmac_sha256_hex(
            &long_key,
            b"Test Using Larger Than Block-Size Key - Hash Key First"
        ),
        "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
    );

    assert_eq!(format_payos_description("ORD-0042"), "ORD0042");
    assert!(format_payos_description("ORD-123456789").len() <= 9);

    let sig = compute_payos_create_signature(
        "0123456789abcdef0123456789abcdef",
        80_000,
        "https://brewpos.local/payos/cancel",
        "ORD0042",
        1796200001,
        "https://brewpos.local/payos/return",
    );
    assert_eq!(sig.len(), 64);
    assert_eq!(
        sig,
        hmac_sha256_hex(
            b"0123456789abcdef0123456789abcdef",
            b"amount=80000&cancelUrl=https://brewpos.local/payos/cancel&description=ORD0042&orderCode=1796200001&returnUrl=https://brewpos.local/payos/return"
        )
    );
}

#[test]
fn payos_rbac_create_link_and_verify_commits_only_on_exact_paid_status() {
    use super::payos::compute_payos_create_signature;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("payos-test.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open db");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin123".into()),
            display_name: "Quản trị viên".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap admin");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin123".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "cashier01".into(),
                display_name: "Thu ngân 1".into(),
                role: "STAFF".into(),
                pin: "Staff@123".into(),
            },
        )
        .expect("create staff");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "cashier01".into(),
            pin: "Staff@123".into(),
        })
        .expect("staff login");
    manager
        .open_cash_shift(0, "payos-test-shift")
        .expect("open shift");

    let client_id = "payos-client-1234";
    let api_key = "payos-api-key-1234567890";
    let checksum_key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    // STAFF cannot configure payOS
    assert!(matches!(
        manager.configure_payos(
            &staff.session_token,
            ConfigurePayosInput {
                enabled: true,
                client_id: Some(client_id.into()),
                api_key: Some(api_key.into()),
                checksum_key: Some(checksum_key.into()),
                clear_credentials: false,
            }
        ),
        Err(StorageError::Unauthorized(_))
    ));

    // ADMIN configures payOS; status returns masked hints only
    let configured = manager
        .configure_payos(
            &admin.session_token,
            ConfigurePayosInput {
                enabled: true,
                client_id: Some(client_id.into()),
                api_key: Some(api_key.into()),
                checksum_key: Some(checksum_key.into()),
                clear_credentials: false,
            },
        )
        .expect("admin configure payos");
    assert!(configured.configured);
    assert!(configured.enabled);
    assert_eq!(configured.client_id_hint, "••••1234");
    assert_eq!(configured.api_key_hint, "••••7890");
    assert_eq!(configured.checksum_key_hint, "••••cdef");
    assert!(!configured.api_key_hint.contains("payos-api-key"));

    let order = save_cash_test_order(&manager, "payos-ord-1");

    let next_body = Arc::new(Mutex::new(String::new()));
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind local mock payos");
    let addr = listener.local_addr().expect("local addr");
    let endpoint = format!("http://{addr}/v2/payment-requests");

    let server_body = Arc::clone(&next_body);
    let server = std::thread::spawn(move || {
        for step in 0..5 {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut req_buf = [0u8; 4096];
                let n = stream.read(&mut req_buf).unwrap_or(0);
                let req_text = String::from_utf8_lossy(&req_buf[..n]);
                let lower = req_text.to_ascii_lowercase();
                assert!(
                    lower.contains("x-client-id: payos-client-1234"),
                    "missing x-client-id on step {step}: {req_text}"
                );
                assert!(
                    lower.contains("x-api-key: payos-api-key-1234567890"),
                    "missing x-api-key on step {step}: {req_text}"
                );

                // On POST create link (step 1), verify HMAC-SHA256 signature matches payOS spec!
                let body = if step == 1 {
                    let json_part = req_text.split("\r\n\r\n").nth(1).unwrap_or("{}");
                    let parsed: serde_json::Value =
                        serde_json::from_str(json_part).expect("valid POST body JSON");
                    let oc = parsed["orderCode"].as_i64().expect("numeric orderCode");
                    let amt = parsed["amount"].as_i64().expect("numeric amount");
                    let desc = parsed["description"].as_str().expect("description");
                    let ret = parsed["returnUrl"].as_str().expect("returnUrl");
                    let cancel = parsed["cancelUrl"].as_str().expect("cancelUrl");
                    let sig = parsed["signature"].as_str().expect("signature");
                    let expected_sig = compute_payos_create_signature(
                        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                        amt,
                        cancel,
                        desc,
                        oc,
                        ret,
                    );
                    assert_eq!(sig, expected_sig, "payOS HMAC signature must match spec");
                    serde_json::json!({
                        "code": "00",
                        "desc": "success",
                        "data": {
                            "bin": "970422",
                            "accountNumber": "668885555",
                            "accountName": "NGUYEN MINH HUY",
                            "amount": amt,
                            "description": format!("CSK99 {desc}"),
                            "orderCode": oc,
                            "paymentLinkId": "plink-001",
                            "checkoutUrl": "https://pay.payos.vn/web/plink-001",
                            "qrCode": "00020101021238570010A000000727"
                        }
                    })
                    .to_string()
                } else {
                    server_body.lock().expect("body lock").clone()
                };

                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
            }
        }
    });

    // Step 0: test_payos_connection as ADMIN
    *next_body.lock().unwrap() = serde_json::json!({
        "code": "101",
        "desc": "Không tồn tại thông tin thanh toán",
        "data": null
    })
    .to_string();
    let conn_ok = tauri::async_runtime::block_on(
        manager.test_payos_connection_with_endpoint(&admin.session_token, &endpoint),
    )
    .expect("admin test payos");
    assert!(conn_ok.ok);

    // Step 1: create_payos_qr_link as STAFF (server verifies HMAC-SHA256 signature)
    let link = tauri::async_runtime::block_on(manager.create_payos_qr_link_with_endpoint(
        &staff.session_token,
        CreatePayosQrInput {
            order_id: order.order_id.clone(),
            expected_revision: order.revision,
            force_new: false,
        },
        &endpoint,
    ))
    .expect("create payos link");
    assert_eq!(link.account_number, "668885555");
    assert_eq!(link.amount_vnd, 30_000);
    assert!(link.description.contains("ORD0001"));

    // Calling create again returns cached link without extra HTTP call!
    let cached = tauri::async_runtime::block_on(manager.create_payos_qr_link_with_endpoint(
        &staff.session_token,
        CreatePayosQrInput {
            order_id: order.order_id.clone(),
            expected_revision: order.revision,
            force_new: false,
        },
        &endpoint,
    ))
    .expect("cached payos link");
    assert_eq!(cached.payos_order_code, link.payos_order_code);

    // Step 2: PENDING keeps order OPEN
    *next_body.lock().unwrap() = serde_json::json!({
        "code": "00",
        "desc": "success",
        "data": {
            "id": "plink-001",
            "orderCode": link.payos_order_code,
            "amount": 30000,
            "amountPaid": 0,
            "amountRemaining": 30000,
            "status": "PENDING",
            "transactions": []
        }
    })
    .to_string();
    let pending = tauri::async_runtime::block_on(manager.verify_payos_qr_payment_with_endpoint(
        &staff.session_token,
        VerifyPayosQrInput {
            order_id: order.order_id.clone(),
            expected_revision: order.revision,
            payos_order_code: Some(link.payos_order_code),
        },
        &endpoint,
    ))
    .expect("pending verify");
    assert_eq!(pending.status, "PENDING");
    assert!(pending.payment.is_none());

    // Step 3: Underpaid amount returns AMOUNT_MISMATCH and keeps order OPEN
    *next_body.lock().unwrap() = serde_json::json!({
        "code": "00",
        "desc": "success",
        "data": {
            "id": "plink-001",
            "orderCode": link.payos_order_code,
            "amount": 30000,
            "amountPaid": 20000,
            "amountRemaining": 10000,
            "status": "PENDING",
            "transactions": []
        }
    })
    .to_string();
    let mismatch = tauri::async_runtime::block_on(manager.verify_payos_qr_payment_with_endpoint(
        &staff.session_token,
        VerifyPayosQrInput {
            order_id: order.order_id.clone(),
            expected_revision: order.revision,
            payos_order_code: Some(link.payos_order_code),
        },
        &endpoint,
    ))
    .expect("mismatch verify");
    assert_eq!(mismatch.status, "AMOUNT_MISMATCH");
    assert_eq!(mismatch.observed_amount_vnd, Some(20_000));
    assert_eq!(
        manager
            .get_order_detail(&order.order_id)
            .unwrap()
            .unwrap()
            .status,
        OrderStatus::Open
    );

    // Step 4: Exact PAID commits order atomically for STAFF
    *next_body.lock().unwrap() = serde_json::json!({
        "code": "00",
        "desc": "success",
        "data": {
            "id": "plink-001",
            "orderCode": link.payos_order_code,
            "amount": 30000,
            "amountPaid": 30000,
            "amountRemaining": 0,
            "status": "PAID",
            "transactions": [{ "reference": "FT26336001" }]
        }
    })
    .to_string();
    let confirmed = tauri::async_runtime::block_on(manager.verify_payos_qr_payment_with_endpoint(
        &staff.session_token,
        VerifyPayosQrInput {
            order_id: order.order_id.clone(),
            expected_revision: order.revision,
            payos_order_code: Some(link.payos_order_code),
        },
        &endpoint,
    ))
    .expect("confirmed payos");
    assert_eq!(confirmed.status, "CONFIRMED");
    assert_eq!(
        confirmed.matched_reference.as_deref(),
        Some(format!("PAYOS:{}:FT26336001", link.payos_order_code).as_str())
    );
    assert_eq!(confirmed.payment.expect("payment").amount_vnd, 30_000);
    assert_eq!(
        manager
            .get_order_detail(&order.order_id)
            .unwrap()
            .unwrap()
            .status,
        OrderStatus::Paid
    );

    server.join().expect("mock payos thread join");

    // Clearing payOS credentials disables it cleanly
    let cleared = manager
        .configure_payos(
            &admin.session_token,
            ConfigurePayosInput {
                enabled: false,
                client_id: None,
                api_key: None,
                checksum_key: None,
                clear_credentials: true,
            },
        )
        .expect("clear payos");
    assert!(!cleared.configured);
    assert!(!cleared.enabled);
    assert!(cleared.api_key_hint.is_empty());
}

#[test]
fn p0_migration_v13_preserves_v12_shifts_and_enforces_session_staff_midnight_variance_and_handover()
{
    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("p0-v12-upgrade.sqlite");

    // 1. Seed a genuine v12 database with 1 closed shift (260.000 VND) and 0 open shifts
    {
        let mut conn = Connection::open(&db_path).expect("open v12 db");
        apply_and_verify_pragmas(&conn, DEFAULT_BUSY_TIMEOUT_MS).expect("pragmas");
        run_migrations_with_specs(&mut conn, &MIGRATIONS[..12]).expect("migrate to v12");
        conn.execute(
            "INSERT INTO cash_shifts (shift_id, open_key, close_key, status, opening_float_vnd,
              expected_cash_vnd, counted_cash_vnd, variance_vnd, close_note, opened_at, closed_at)
             VALUES ('legacy-closed-1', 'legacy-open-1', 'legacy-close-1', 'SHIFT_CLOSED',
                     200000, 270000, 260000, -10000, 'Lệch ca cũ',
                     '2026-12-01T00:00:00.000Z', '2026-12-01T07:00:00.000Z')",
            [],
        )
        .expect("insert legacy v12 shift");
    }

    // 2. Upgrade cleanly through v13 and verify integrity + legacy row preservation
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("upgrade to v13");
    let diag = manager.diagnostics().expect("diagnostics after v13");
    assert!(diag.integrity_ok);
    assert_eq!(diag.foreign_key_violations, 0);
    assert_eq!(diag.schema_version, LATEST_SCHEMA_VERSION);

    let legacy = manager
        .get_cash_shift_summary("legacy-closed-1")
        .expect("read legacy shift");
    assert_eq!(legacy.shift.opened_by_staff_id, None);
    assert_eq!(legacy.shift.counted_cash_vnd, Some(260_000));

    // 3. Bootstrap Admin + two Staff accounts
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin123".into()),
            display_name: "Chủ quán".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin123".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "cashier01".into(),
                display_name: "Thu ngân A".into(),
                role: "STAFF".into(),
                pin: "Staff@123".into(),
            },
        )
        .expect("create cashier01");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "cashier02".into(),
                display_name: "Thu ngân B".into(),
                role: "STAFF".into(),
                pin: "Staff@456".into(),
            },
        )
        .expect("create cashier02");

    let staff1 = manager
        .login_staff(LoginInput {
            staff_id: "cashier01".into(),
            pin: "Staff@123".into(),
        })
        .expect("staff1 login");
    let staff2 = manager
        .login_staff(LoginInput {
            staff_id: "cashier02".into(),
            pin: "Staff@456".into(),
        })
        .expect("staff2 login");

    // 4. Context exposes last closed shift reference (260.000 VND) and session identity
    let ctx1 = manager
        .get_shift_opening_context(&staff1.session_token)
        .expect("context staff1");
    assert_eq!(ctx1.current_staff.staff_id, "cashier01");
    assert_eq!(ctx1.current_staff.display_name, "Thu ngân A");
    assert!(ctx1.active_shift.is_none());
    assert_eq!(
        ctx1.last_closed_shift.as_ref().map(|r| r.counted_cash_vnd),
        Some(260_000)
    );

    // 5. Opening with variance vs 260.000 VND without reason note is rejected
    assert!(matches!(
        manager.open_cash_shift_for_session(
            &staff1.session_token,
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd: 200_000,
                idempotency_key: "p0-open-missing-note".into(),
                shift_type: Some("TOI".into()),
                planned_start_hm: Some("21:30".into()),
                planned_end_hm: Some("02:00".into()),
                opening_note: Some(String::new()),
            }
        ),
        Err(StorageError::ValidationFailed(_))
    ));

    // 6. Opening cross-midnight TOI shift with variance + reason succeeds, flags needs_admin_review
    let opened = manager
        .open_cash_shift_for_session(
            &staff1.session_token,
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd: 200_000,
                idempotency_key: "p0-open-toi-1".into(),
                shift_type: Some("TOI".into()),
                planned_start_hm: Some("21:30".into()),
                planned_end_hm: Some("02:00".into()),
                opening_note: Some("Chủ quán rút 60.000 ₫ giữa hai ca".into()),
            },
        )
        .expect("open TOI shift");
    assert_eq!(opened.shift_type, "TOI");
    assert!(opened.crosses_midnight);
    assert_eq!(opened.opened_by_staff_id.as_deref(), Some("cashier01"));
    assert_eq!(opened.opened_by_name_snapshot, "Thu ngân A");
    assert_eq!(opened.current_staff_id.as_deref(), Some("cashier01"));
    assert_eq!(opened.reference_handover_vnd, Some(260_000));
    assert_eq!(opened.opening_variance_vnd, -60_000);
    assert!(opened.needs_admin_review);

    // Idempotent replay returns exact same shift; second open shift is rejected
    let replay = manager
        .open_cash_shift_for_session(
            &staff1.session_token,
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd: 200_000,
                idempotency_key: "p0-open-toi-1".into(),
                shift_type: Some("TOI".into()),
                planned_start_hm: Some("21:30".into()),
                planned_end_hm: Some("02:00".into()),
                opening_note: Some("Chủ quán rút 60.000 ₫ giữa hai ca".into()),
            },
        )
        .expect("idempotent open replay");
    assert_eq!(replay.shift_id, opened.shift_id);

    assert!(matches!(
        manager.open_cash_shift_for_session(
            &staff2.session_token,
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd: 200_000,
                idempotency_key: "p0-open-second-blocked".into(),
                shift_type: Some("SANG".into()),
                planned_start_hm: None,
                planned_end_hm: None,
                opening_note: None,
            }
        ),
        Err(StorageError::ValidationFailed(_))
    ));

    // 7. Handover to staff2 records append-only event and updates current_staff without altering opener
    let handover = manager
        .handover_cash_shift_for_session(
            &staff2.session_token,
            HandoverCashShiftInput {
                shift_id: opened.shift_id.clone(),
                counted_cash_vnd: 200_000,
                note: "Đã kiểm đủ 200.000 ₫ bàn giao".into(),
                idempotency_key: "p0-handover-1".into(),
            },
        )
        .expect("handover to staff2");
    assert_eq!(handover.from_staff_id.as_deref(), Some("cashier01"));
    assert_eq!(handover.to_staff_id, "cashier02");
    assert_eq!(handover.variance_vnd, 0);

    let after_handover = manager
        .get_cash_shift_summary(&opened.shift_id)
        .expect("summary after handover");
    assert_eq!(
        after_handover.shift.opened_by_staff_id.as_deref(),
        Some("cashier01")
    );
    assert_eq!(
        after_handover.shift.current_staff_id.as_deref(),
        Some("cashier02")
    );
    assert_eq!(after_handover.handovers.len(), 1);

    // 8. Non-owner STAFF (cashier01 after handover) cannot close cashier02's shift;
    //    current assignee STAFF (cashier02) CAN close their own shift and records closed_by snapshot
    assert!(matches!(
        manager.close_cash_shift_for_session(
            &staff1.session_token,
            CloseCashShiftInput {
                reviewed_expected_vnd: None,
                shift_id: opened.shift_id.clone(),
                counted_cash_vnd: 200_000,
                note: String::new(),
                idempotency_key: "p0-close-other-staff-denied".into(),
            }
        ),
        Err(StorageError::Unauthorized(_))
    ));

    assert!(manager
        .close_cash_shift_for_session(
            &staff2.session_token,
            CloseCashShiftInput {
                reviewed_expected_vnd: Some(199_000),
                shift_id: opened.shift_id.clone(),
                counted_cash_vnd: 200_000,
                note: "stale review".into(),
                idempotency_key: "stale-count".into(),
            }
        )
        .is_err());
    let closed = manager
        .close_cash_shift_for_session(
            &staff2.session_token,
            CloseCashShiftInput {
                reviewed_expected_vnd: None,
                shift_id: opened.shift_id.clone(),
                counted_cash_vnd: 200_000,
                note: "Đổi thêm tiền lẻ".into(),
                idempotency_key: "p0-close-assignee-ok".into(),
            },
        )
        .expect("assignee staff close shift");
    assert_eq!(closed.status, "SHIFT_CLOSED");
    assert_eq!(closed.closed_by_staff_id.as_deref(), Some("cashier02"));
    assert_eq!(closed.closed_by_name_snapshot, "Thu ngân B");
    assert!(closed.needs_admin_review);

    // Owner 16/12/2026: Admin approves the variance; staff cannot, and the closed row stays immutable.
    assert!(matches!(
        manager.approve_shift_review(&staff2.session_token, &closed.shift_id),
        Err(StorageError::Unauthorized(_))
    ));
    let reviewed = manager
        .approve_shift_review(&admin.session_token, &closed.shift_id)
        .expect("admin approves shift review");
    assert!(!reviewed.needs_admin_review);
    assert!(reviewed.reviewed_at.is_some());
    assert_eq!(reviewed.counted_cash_vnd, closed.counted_cash_vnd);
    assert_eq!(reviewed.variance_vnd, closed.variance_vnd);
    let again = manager
        .approve_shift_review(&admin.session_token, &closed.shift_id)
        .expect("second approval is a no-op");
    assert_eq!(again.reviewed_at, reviewed.reviewed_at);
    let ctx = manager
        .get_shift_opening_context(&admin.session_token)
        .expect("admin context");
    let listed = ctx
        .recent_shifts
        .iter()
        .find(|s| s.shift_id == closed.shift_id)
        .expect("reviewed shift listed");
    assert!(!listed.needs_admin_review);
    assert!(listed.reviewed_by_name.is_some());

    let reference = ctx.last_closed_shift.unwrap();
    assert_eq!(reference.close_note, "Đổi thêm tiền lẻ");
    let mut request = OpenCashShiftInput {
        handover: Some(super::shifts::OpeningHandoverInput {
            previous_shift_id: closed.shift_id.clone(),
            withdrawn_vnd: 50_000,
        }),
        opening_float_vnd: 148_000,
        opening_note: Some("Thiếu 2.000".into()),
        shift_type: None,
        planned_start_hm: None,
        planned_end_hm: None,
        idempotency_key: "next-count".into(),
    };
    let next = manager
        .open_cash_shift_for_session(&staff1.session_token, request.clone())
        .unwrap();
    assert_eq!(next.reference_handover_vnd, Some(150_000));
    assert_eq!(next.opening_variance_vnd, -2_000);
    assert_eq!(
        next.reference_shift_id.as_deref(),
        Some(closed.shift_id.as_str())
    );
    assert_eq!(
        manager
            .open_cash_shift_for_session(&staff1.session_token, request.clone())
            .unwrap(),
        next
    );
    request.handover.as_mut().unwrap().withdrawn_vnd += 1;
    assert!(manager
        .open_cash_shift_for_session(&staff1.session_token, request)
        .is_err());
    assert_eq!(
        manager
            .get_cash_shift_summary(&closed.shift_id)
            .unwrap()
            .shift
            .counted_cash_vnd,
        Some(200_000)
    );
}

#[test]
fn workspace_store_settings_and_ops_data_persist_in_sqlite_with_rbac() {
    let dir = TempDir::new().expect("temp dir");
    let db_path = dir.path().join("workspace-persist.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open db");

    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin01".into()),
            display_name: "Chủ quán".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "staff01".into(),
                display_name: "Thu ngân".into(),
                role: "STAFF".into(),
                pin: "Staff@123".into(),
            },
        )
        .expect("create staff");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "staff01".into(),
            pin: "Staff@123".into(),
        })
        .expect("staff login");

    // STAFF cannot write store settings or read/write workspace ops data
    assert!(matches!(
        manager.save_store_settings(
            &staff.session_token,
            crate::storage::StoreSettingsRecord {
                store_name: "Hack".into(),
                store_address: String::new(),
                store_phone: String::new(),
                wifi_password: String::new(),
                bank_code: "MB".into(),
                bank_account_number: "123456789".into(),
                bank_account_name: "TEST".into(),
            }
        ),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.get_workspace_ops_data(&staff.session_token),
        Err(StorageError::Unauthorized(_))
    ));

    // ADMIN saves store settings & workspace ops data
    let saved_settings = manager
        .save_store_settings(
            &admin.session_token,
            crate::storage::StoreSettingsRecord {
                store_name: "  BrewPOS Flagship  ".into(),
                store_address: "123 Lê Lợi".into(),
                store_phone: "0909123456".into(),
                wifi_password: "coffee123".into(),
                bank_code: "mb".into(),
                bank_account_number: "123 456 789".into(),
                bank_account_name: "nguyen minh huy".into(),
            },
        )
        .expect("save settings");
    assert_eq!(saved_settings.store_name, "BrewPOS Flagship");
    assert_eq!(saved_settings.bank_code, "MB");
    assert_eq!(saved_settings.bank_account_number, "123456789");
    assert_eq!(saved_settings.bank_account_name, "NGUYEN MINH HUY");

    // STAFF can read store settings for VietQR rendering
    let staff_read = manager
        .get_store_settings(&staff.session_token)
        .expect("staff read settings")
        .expect("settings present");
    assert_eq!(staff_read, saved_settings);

    let saved_ops = manager
        .save_workspace_ops_data(
            &admin.session_token,
            crate::storage::SaveWorkspaceOpsInput {
                expected: None,
                inventory: Some(serde_json::json!([{"id": "inv-1", "name": "Cà phê hạt"}])),
                movements: Some(serde_json::json!([{"id": "mov-1", "kind": "IMPORT"}])),
                expenses: Some(serde_json::json!([{"id": "exp-1", "amountVnd": 500000}])),
                recipes: None,
            },
        )
        .expect("save ops");
    assert!(saved_ops.inventory.is_some());
    assert!(saved_ops.movements.is_some());
    assert!(saved_ops.expenses.is_some());
    let mut outdated = saved_ops.clone();
    outdated.expenses = Some(serde_json::json!([]));
    let stale_cleanup = manager.save_workspace_ops_data(
        &admin.session_token,
        crate::storage::SaveWorkspaceOpsInput {
            expected: Some(outdated),
            inventory: Some(serde_json::json!([])),
            movements: Some(serde_json::json!([])),
            expenses: Some(serde_json::json!([])),
            recipes: None,
        },
    );
    assert!(matches!(
        stale_cleanup,
        Err(StorageError::ValidationFailed(_))
    ));
    assert_eq!(
        manager
            .get_workspace_ops_data(&admin.session_token)
            .unwrap(),
        saved_ops
    );

    // Reopen database from disk and verify durability
    drop(manager);
    let reopened = StorageManager::open(StorageConfig::new(db_path)).expect("reopen");
    let admin2 = reopened
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("relogin");
    let reloaded_settings = reopened
        .get_store_settings(&admin2.session_token)
        .expect("reload settings")
        .expect("persisted settings");
    assert_eq!(reloaded_settings.bank_account_number, "123456789");
    let reloaded_ops = reopened
        .get_workspace_ops_data(&admin2.session_token)
        .expect("reload ops");
    assert_eq!(reloaded_ops.expenses.unwrap()[0]["amountVnd"], 500000);

    // Cloud Sync config RBAC & persistence
    let staff2 = reopened
        .login_staff(LoginInput {
            staff_id: "staff01".into(),
            pin: "Staff@123".into(),
        })
        .expect("staff relogin");
    assert!(matches!(
        reopened.get_cloud_sync_status(&staff2.session_token),
        Err(StorageError::Unauthorized(_))
    ));
    let sample_token = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq";
    assert_eq!(sample_token.len(), 43);
    let saved_sync = reopened
        .configure_cloud_sync(
            &admin2.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: "https://brewpos-api.example.workers.dev/".into(),
                bearer_token: Some(sample_token.into()),
                clear_token: false,
                auto_sync_enabled: None,
            },
        )
        .expect("save cloud sync config");
    assert!(saved_sync.configured);
    assert!(saved_sync.auto_sync_enabled);
    assert_eq!(
        saved_sync.base_url,
        "https://brewpos-api.example.workers.dev"
    );
    assert_eq!(saved_sync.token_hint, "••••nopq");
    assert_eq!(saved_sync.pending_count, 0);
}

type CapturedCloudRequests =
    std::sync::Arc<std::sync::Mutex<Vec<(String, String, serde_json::Value)>>>;

fn spawn_mock_cloud_sync_server(
    expected_requests: usize,
) -> (String, CapturedCloudRequests, std::thread::JoinHandle<()>) {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock cloud server");
    let addr = listener.local_addr().expect("mock addr");
    let captured = Arc::new(Mutex::new(Vec::<(String, String, serde_json::Value)>::new()));
    let captured_clone = Arc::clone(&captured);

    let handle = std::thread::spawn(move || {
        for _ in 0..expected_requests {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
            let mut buf = Vec::new();
            let mut chunk = [0u8; 4096];
            let mut header_end: Option<usize> = None;
            let mut content_length: usize = 0;

            loop {
                match stream.read(&mut chunk) {
                    Ok(0) => break,
                    Ok(n) => {
                        buf.extend_from_slice(&chunk[..n]);
                        if header_end.is_none() {
                            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                                header_end = Some(pos + 4);
                                let headers_str = String::from_utf8_lossy(&buf[..pos]);
                                for line in headers_str.lines() {
                                    if let Some((k, v)) = line.split_once(':') {
                                        if k.eq_ignore_ascii_case("content-length") {
                                            content_length = v.trim().parse().unwrap_or(0);
                                        }
                                    }
                                }
                            }
                        }
                        if let Some(end) = header_end {
                            if buf.len() >= end + content_length {
                                break;
                            }
                        }
                    }
                    Err(_) => break,
                }
            }

            let end = header_end.unwrap_or(buf.len());
            let head = String::from_utf8_lossy(&buf[..end]).to_string();
            let body_bytes = &buf[end..buf.len().min(end + content_length)];
            let body_json: serde_json::Value =
                serde_json::from_slice(body_bytes).unwrap_or(serde_json::Value::Null);

            let first_line = head.lines().next().unwrap_or("");
            let path = first_line
                .split_whitespace()
                .nth(1)
                .unwrap_or("")
                .to_string();
            let auth = head
                .lines()
                .find_map(|line| {
                    let (k, v) = line.split_once(':')?;
                    k.eq_ignore_ascii_case("authorization")
                        .then(|| v.trim().to_string())
                })
                .unwrap_or_default();

            captured_clone
                .lock()
                .unwrap()
                .push((path.clone(), auth, body_json.clone()));

            let resp_body = if path == "/api/v1/sync/events" {
                let results: Vec<serde_json::Value> = body_json["events"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .map(|ev| {
                        serde_json::json!({
                            "event_id": ev["event_id"],
                            "status": "ACK_NEW",
                            "payload_hash": ev["payload_hash"],
                        })
                    })
                    .collect();
                serde_json::json!({ "results": results }).to_string()
            } else if path == "/api/v1/devices/self/shifts" {
                serde_json::json!({
                    "status": "recorded",
                    "shift_id": body_json["shift_id"],
                    "synced_at_epoch": 1760000000,
                })
                .to_string()
            } else if path == "/api/v1/devices/self/sync-status" {
                serde_json::json!({ "status": "ok" }).to_string()
            } else {
                serde_json::json!({ "error": "NOT_FOUND" }).to_string()
            };

            let status_line = if matches!(
                path.as_str(),
                "/api/v1/sync/events"
                    | "/api/v1/devices/self/shifts"
                    | "/api/v1/devices/self/sync-status"
            ) {
                "HTTP/1.1 200 OK"
            } else {
                "HTTP/1.1 404 Not Found"
            };
            let reply = format!(
                "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{resp_body}",
                resp_body.len()
            );
            let _ = stream.write_all(reply.as_bytes());
            let _ = stream.flush();
        }
    });

    (format!("http://{addr}"), captured, handle)
}

#[test]
fn auto_sync_cycle_pushes_outbox_and_shift_summary_dedups_and_enforces_single_flight() {
    use std::sync::atomic::Ordering;

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("auto-sync-1a.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open db");

    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin01".into()),
            display_name: "Quản trị".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap admin");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "staff01".into(),
                display_name: "Thu ngân A".into(),
                role: "STAFF".into(),
                pin: "Staff@123".into(),
            },
        )
        .expect("create staff");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "staff01".into(),
            pin: "Staff@123".into(),
        })
        .expect("staff login");

    // 1st cycle: sync-status (pre-batch) + sync/events + sync-status (post-batch) + devices/self/shifts = 4
    // 2nd cycle (unchanged): sync-status (empty outbox) = 1
    // 3rd manual cycle after disabling auto-sync: sync-status (empty outbox) = 1
    let (base_url, captured, server_handle) = spawn_mock_cloud_sync_server(6);
    let device_token = "TEST_SYNC_TOKEN_0123456789abcdefghijklmnopq";
    assert_eq!(device_token.len(), 43);

    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: base_url.clone(),
                bearer_token: Some(device_token.into()),
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("configure cloud sync");

    // RBAC: STAFF can read non-sensitive indicator but cannot access admin sync status/config/run
    let staff_indicator = manager
        .get_cloud_sync_indicator(&staff.session_token)
        .expect("staff indicator allowed");
    assert!(staff_indicator.configured);
    assert!(staff_indicator.auto_sync_enabled);
    assert!(!staff_indicator.in_flight);
    assert!(matches!(
        manager.get_cloud_sync_status(&staff.session_token),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        tauri::async_runtime::block_on(manager.run_cloud_sync_now(&staff.session_token)),
        Err(StorageError::Unauthorized(_))
    ));

    // Open shift -> sell cash order -> handover to admin -> close shift with variance + note
    let shift = manager
        .open_cash_shift_for_session(
            &staff.session_token,
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd: 500_000,
                idempotency_key: "shift-1a-open".into(),
                shift_type: Some("SANG".into()),
                planned_start_hm: Some("06:30".into()),
                planned_end_hm: Some("14:00".into()),
                opening_note: Some("Đủ tiền lẻ".into()),
            },
        )
        .expect("open shift");

    let order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("sync-1a-order-1".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: None,
                size_label_snapshot: None,
                size_adjustment_snapshot_vnd: 0,
                quantity: 2,
                note: String::new(),
                configuration_key: "coffee_01__no-size".into(),
                modifiers: vec![],
            }],
        })
        .expect("save order");
    manager
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: order.order_id,
            expected_revision: order.revision,
            tendered_vnd: 100_000,
            idempotency_key: "sync-1a-pay-1".into(),
        })
        .expect("confirm cash payment");

    manager
        .handover_cash_shift_for_session(
            &admin.session_token,
            HandoverCashShiftInput {
                shift_id: shift.shift_id.clone(),
                counted_cash_vnd: 560_000,
                note: "Bàn giao giữa ca".into(),
                idempotency_key: "shift-1a-handover".into(),
            },
        )
        .expect("handover shift");

    manager
        .close_cash_shift_for_session(
            &admin.session_token,
            CloseCashShiftInput {
                reviewed_expected_vnd: None,
                shift_id: shift.shift_id.clone(),
                counted_cash_vnd: 555_000,
                note: "Thiếu 5k tiền lẻ".into(),
                idempotency_key: "shift-1a-close".into(),
            },
        )
        .expect("close shift");

    // 1st auto-sync cycle pushes both outbox payment event and closed shift summary
    let first = tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
        .expect("first sync cycle")
        .expect("first cycle executed");
    assert_eq!(first.run.attempted, 1);
    assert_eq!(first.run.acknowledged, 1);
    assert_eq!(first.run.conflicts, 0);
    assert_eq!(first.run.retry_scheduled, 0);
    assert_eq!(first.shifts.attempted, 1);
    assert_eq!(first.shifts.synced, 1);
    assert_eq!(first.shifts.failed, 0);
    assert_eq!(first.status.pending_count, 0);
    assert_eq!(first.status.synced_count, 1);
    assert!(!first.status.in_flight);
    assert!(first.status.last_sync_at.is_some());
    assert!(first.status.last_shift_sync_at.is_some());
    assert!(first.status.last_error.is_empty());

    // Verify exact shift payload schema matches apps/cloud-api/src/shifts.ts
    {
        let reqs = captured.lock().unwrap();
        let shift_req = reqs
            .iter()
            .find(|(path, _, _)| path == "/api/v1/devices/self/shifts")
            .expect("shift summary POST recorded");
        assert_eq!(shift_req.1, format!("Bearer {device_token}"));
        let body = &shift_req.2;
        assert_eq!(body["shift_id"], shift.shift_id);
        assert_eq!(body["status"], "SHIFT_CLOSED");
        assert_eq!(body["shift_type"], "SANG");
        assert_eq!(body["opening_float_vnd"], 500_000);
        assert_eq!(body["expected_cash_vnd"], 560_000);
        assert_eq!(body["counted_cash_vnd"], 555_000);
        assert_eq!(body["closing_variance_vnd"], -5_000);
        assert_eq!(body["closing_note"], "Thiếu 5k tiền lẻ");
        assert_eq!(body["needs_admin_review"], true);
        let handovers = body["handovers"].as_array().expect("handovers array");
        assert_eq!(handovers.len(), 1);
        assert_eq!(handovers[0]["to_staff_id"], "admin01");
        assert!(handovers[0]["handed_over_at"]
            .as_str()
            .is_some_and(|s| !s.is_empty()));
    }

    // 2nd cycle with no new changes skips redundant shift POST (digest dedup)
    let second = tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
        .expect("second sync cycle")
        .expect("second cycle executed");
    assert_eq!(second.run.attempted, 0);
    assert_eq!(second.shifts.attempted, 0);
    assert_eq!(second.shifts.synced, 0);

    // Single-flight anti-overlap: when sync_in_flight is true, concurrent calls do NOT overlap
    let req_count_before_lock = captured.lock().unwrap().len();
    manager.sync_in_flight.store(true, Ordering::Release);
    manager.sync_rerun_requested.store(false, Ordering::Release);

    let overlapped = tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
        .expect("overlapped call returns Ok(None)");
    assert!(overlapped.is_none());
    assert!(manager.sync_rerun_requested.load(Ordering::Acquire));

    let manual_during_flight =
        tauri::async_runtime::block_on(manager.run_cloud_sync_now(&admin.session_token));
    assert!(matches!(
        manual_during_flight,
        Err(StorageError::ValidationFailed(_))
    ));
    assert_eq!(captured.lock().unwrap().len(), req_count_before_lock);

    manager.sync_in_flight.store(false, Ordering::Release);
    manager.sync_rerun_requested.store(false, Ordering::Release);

    // Disabling auto-sync skips automatic cycles while preserving manual sync
    let disabled = manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url,
                bearer_token: None,
                clear_token: false,
                auto_sync_enabled: Some(false),
            },
        )
        .expect("disable auto sync");
    assert!(!disabled.auto_sync_enabled);
    assert!(
        tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
            .expect("auto disabled")
            .is_none()
    );
    let manual = tauri::async_runtime::block_on(manager.run_cloud_sync_now(&admin.session_token))
        .expect("manual sync still works when auto-sync disabled");
    assert_eq!(manual.run.attempted, 0);

    server_handle.join().expect("mock server finished");
}

#[test]
fn auto_sync_offline_error_never_fakes_ack_preserves_backoff_error_and_allows_sales() {
    use std::net::TcpListener;

    // Reserve an unused loopback port and immediately drop it so connections fail offline.
    let closed_port = {
        let l = TcpListener::bind("127.0.0.1:0").expect("bind temp port");
        l.local_addr().expect("local addr").port()
    };

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("auto-sync-offline.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open db");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin01".into()),
            display_name: "Quản trị".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap admin");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");

    let device_token = "OFFLINE_TEST_TOKEN_0123456789abcdefghijklm0";
    assert_eq!(device_token.len(), 43);
    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: format!("http://127.0.0.1:{closed_port}"),
                bearer_token: Some(device_token.into()),
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("configure offline target");

    // Local shift + sale succeed completely offline
    manager
        .open_cash_shift(300_000, "offline-shift-1")
        .expect("open shift offline");
    let order1 = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("offline-order-1".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: None,
                size_label_snapshot: None,
                size_adjustment_snapshot_vnd: 0,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__offline".into(),
                modifiers: vec![],
            }],
        })
        .expect("save order offline");
    manager
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: order1.order_id,
            expected_revision: order1.revision,
            tendered_vnd: 50_000,
            idempotency_key: "offline-pay-1".into(),
        })
        .expect("cash payment succeeds offline");

    // Auto-sync records real failure, never fakes ACK or last_sync_at
    let failed_cycle = tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
        .expect("offline sync returns honest outcome")
        .expect("cycle executed");
    assert_eq!(failed_cycle.run.attempted, 1);
    assert_eq!(failed_cycle.run.acknowledged, 0);
    assert_eq!(failed_cycle.run.retry_scheduled, 1);
    assert_eq!(failed_cycle.shifts.attempted, 1);
    assert_eq!(failed_cycle.shifts.synced, 0);
    assert_eq!(failed_cycle.shifts.failed, 1);
    assert_eq!(failed_cycle.status.pending_count, 1);
    assert_eq!(failed_cycle.status.failed_count, 1);
    assert_eq!(failed_cycle.status.synced_count, 0);
    assert!(failed_cycle.status.last_sync_at.is_none());
    assert!(failed_cycle.status.last_shift_sync_at.is_none());
    assert!(!failed_cycle.status.last_error.is_empty());

    // Immediate re-run during 5s backoff using an instant HTTP 500 mock server must NOT falsely erase last_error
    let (err500_url, err500_handle) = {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind 500 mock");
        let addr = listener.local_addr().expect("500 addr");
        let handle = std::thread::spawn(move || {
            for _ in 0..8 {
                let Ok((mut stream, _)) = listener.accept() else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(2)));
                let mut buf = [0u8; 4096];
                let _ = stream.read(&mut buf);
                let body = r#"{"error":"SERVER_UNAVAILABLE"}"#;
                let reply = format!(
                    "HTTP/1.1 500 Internal Server Error\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(reply.as_bytes());
                let _ = stream.flush();
            }
        });
        (format!("http://{addr}"), handle)
    };
    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: err500_url,
                bearer_token: None,
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("switch to 500 mock");

    // Subsequent local sale is still completely unblocked
    let order2 = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("offline-order-2".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: None,
                size_label_snapshot: None,
                size_adjustment_snapshot_vnd: 0,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__offline2".into(),
                modifiers: vec![],
            }],
        })
        .expect("second offline order succeeds");
    manager
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: order2.order_id,
            expected_revision: order2.revision,
            tendered_vnd: 30_000,
            idempotency_key: "offline-pay-2".into(),
        })
        .expect("second offline payment succeeds");

    // 1st 500 cycle fails fast (<50ms) and schedules 5s+ backoff on both events
    let http500_cycle = tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
        .expect("http 500 cycle")
        .expect("http 500 executed");
    assert_eq!(http500_cycle.run.http_status, Some(500));
    assert!(http500_cycle.run.retry_scheduled >= 1);
    assert_eq!(http500_cycle.shifts.http_status, Some(500));
    assert_eq!(http500_cycle.shifts.failed, 1);
    assert!(http500_cycle.status.last_sync_at.is_none());
    assert!(http500_cycle.status.last_error.contains("HTTP 500"));

    // Immediate re-run while all failed events are inside retry backoff window must preserve last_error
    let backoff_cycle = tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
        .expect("backoff cycle")
        .expect("backoff executed");
    assert_eq!(backoff_cycle.run.attempted, 0);
    assert_eq!(backoff_cycle.status.failed_count, 2);
    assert!(backoff_cycle.status.last_sync_at.is_none());
    assert!(!backoff_cycle.status.last_error.is_empty());

    drop(err500_handle);
}

#[test]
fn auto_sync_backfills_15_offline_shifts_across_restart_and_mid_backfill_interruption() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("auto-sync-15-shifts.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open db");

    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin01".into()),
            display_name: "Quản trị".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap admin");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "staff01".into(),
                display_name: "Thu ngân 1".into(),
                role: "STAFF".into(),
                pin: "Staff@123".into(),
            },
        )
        .expect("create staff");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "staff01".into(),
            pin: "Staff@123".into(),
        })
        .expect("staff login");

    // Create and close 14 shifts completely offline (with handovers on even shifts),
    // plus leave shift #15 SHIFT_OPEN (total = 15 offline shifts, well above 12).
    let mut created_shift_ids: Vec<String> = Vec::new();
    for idx in 1..=14 {
        let shift = manager
            .open_cash_shift_for_session(
                &staff.session_token,
                OpenCashShiftInput {
                    handover: None,
                    opening_float_vnd: 500_000,
                    idempotency_key: format!("offline-15-open-{idx}"),
                    shift_type: Some(if idx % 2 == 0 { "CHIEU" } else { "SANG" }.into()),
                    planned_start_hm: Some("06:30".into()),
                    planned_end_hm: Some("14:00".into()),
                    opening_note: Some(format!("Mở ca offline #{idx}")),
                },
            )
            .expect("open offline shift");
        if idx % 2 == 0 {
            manager
                .handover_cash_shift_for_session(
                    &admin.session_token,
                    HandoverCashShiftInput {
                        shift_id: shift.shift_id.clone(),
                        counted_cash_vnd: 500_000,
                        note: format!("Bàn giao ca #{idx}"),
                        idempotency_key: format!("offline-15-ho-{idx}"),
                    },
                )
                .expect("handover offline shift");
        }
        manager
            .close_cash_shift_for_session(
                &admin.session_token,
                CloseCashShiftInput {
                    reviewed_expected_vnd: None,
                    shift_id: shift.shift_id.clone(),
                    counted_cash_vnd: 500_000,
                    note: String::new(),
                    idempotency_key: format!("offline-15-close-{idx}"),
                },
            )
            .expect("close offline shift");
        created_shift_ids.push(shift.shift_id);
    }

    let open_shift_15 = manager
        .open_cash_shift_for_session(
            &staff.session_token,
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd: 500_000,
                idempotency_key: "offline-15-open-15".into(),
                shift_type: Some("TOI".into()),
                planned_start_hm: Some("21:30".into()),
                planned_end_hm: Some("02:00".into()),
                opening_note: Some("Ca mở thứ 15".into()),
            },
        )
        .expect("open 15th shift");
    created_shift_ids.push(open_shift_15.shift_id.clone());

    // Local mock server: fails once on the 7th shift POST (HTTP 500) to test mid-backfill crash/restart,
    // then succeeds for all remaining requests.
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind 15-shift mock server");
    let addr = listener.local_addr().expect("mock addr");
    let received_shifts: Arc<Mutex<Vec<serde_json::Value>>> = Arc::new(Mutex::new(Vec::new()));
    let received_clone = Arc::clone(&received_shifts);

    // Expected total requests across 4 cycles:
    // Cycle 1: 1 sync-status + 7 shift POSTs (6 OK, 7th 500) = 8
    // Cycle 2 (after restart): 1 sync-status + 9 shift POSTs (#7..#15 OK) = 10
    // Cycle 3 (after 2nd restart, no changes): 1 sync-status = 1
    // Cycle 4 (after closing #15): 1 sync-status + 1 shift POST (#15 closed) = 2
    // Total = 21
    let server_handle = std::thread::spawn(move || {
        let mut shift_post_count = 0usize;
        for _ in 0..21 {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
            let mut buf = Vec::new();
            let mut chunk = [0u8; 4096];
            let mut header_end: Option<usize> = None;
            let mut content_length: usize = 0;

            loop {
                match stream.read(&mut chunk) {
                    Ok(0) => break,
                    Ok(n) => {
                        buf.extend_from_slice(&chunk[..n]);
                        if header_end.is_none() {
                            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                                header_end = Some(pos + 4);
                                let headers_str = String::from_utf8_lossy(&buf[..pos]);
                                for line in headers_str.lines() {
                                    if let Some((k, v)) = line.split_once(':') {
                                        if k.eq_ignore_ascii_case("content-length") {
                                            content_length = v.trim().parse().unwrap_or(0);
                                        }
                                    }
                                }
                            }
                        }
                        if let Some(end) = header_end {
                            if buf.len() >= end + content_length {
                                break;
                            }
                        }
                    }
                    Err(_) => break,
                }
            }

            let end = header_end.unwrap_or(buf.len());
            let head = String::from_utf8_lossy(&buf[..end]).to_string();
            let body_bytes = &buf[end..buf.len().min(end + content_length)];
            let body_json: serde_json::Value =
                serde_json::from_slice(body_bytes).unwrap_or(serde_json::Value::Null);
            let path = head
                .lines()
                .next()
                .and_then(|line| line.split_whitespace().nth(1))
                .unwrap_or("");

            let (status_line, resp_body) = if path == "/api/v1/devices/self/shifts" {
                shift_post_count += 1;
                if shift_post_count == 7 {
                    (
                        "HTTP/1.1 500 Internal Server Error",
                        serde_json::json!({ "error": "TRANSIENT_FAILURE" }).to_string(),
                    )
                } else {
                    received_clone.lock().unwrap().push(body_json.clone());
                    (
                        "HTTP/1.1 200 OK",
                        serde_json::json!({
                            "status": "recorded",
                            "shift_id": body_json["shift_id"],
                            "synced_at_epoch": 1760000100,
                        })
                        .to_string(),
                    )
                }
            } else {
                (
                    "HTTP/1.1 200 OK",
                    serde_json::json!({ "status": "ok" }).to_string(),
                )
            };

            let reply = format!(
                "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{resp_body}",
                resp_body.len()
            );
            let _ = stream.write_all(reply.as_bytes());
            let _ = stream.flush();
        }
    });

    let device_token = "BACKFILL_15_TOKEN_0123456789abcdefghijklm01";
    assert_eq!(device_token.len(), 43);
    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: format!("http://{addr}"),
                bearer_token: Some(device_token.into()),
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("configure backfill target");

    // Restart #1 BEFORE any shift has synced: all 15 offline shifts must survive restart
    drop(manager);
    let reopened_1 = StorageManager::open(StorageConfig::new(db_path.clone())).expect("reopen 1");

    // Cycle 1: shifts #1..#6 ACK, shift #7 fails HTTP 500 -> stops cleanly with watermark at 6
    let cycle1 = tauri::async_runtime::block_on(reopened_1.run_cloud_sync_cycle(true))
        .expect("cycle 1")
        .expect("cycle 1 ran");
    assert_eq!(cycle1.shifts.synced, 6);
    assert_eq!(cycle1.shifts.failed, 1);
    assert!(cycle1.status.last_sync_at.is_none());
    assert!(cycle1.status.last_error.contains("HTTP 500"));

    // Restart #2 mid-backfill: must resume from shift #7 without re-sending #1..#6
    drop(reopened_1);
    let reopened_2 = StorageManager::open(StorageConfig::new(db_path.clone())).expect("reopen 2");

    let cycle2 = tauri::async_runtime::block_on(reopened_2.run_cloud_sync_cycle(true))
        .expect("cycle 2")
        .expect("cycle 2 ran");
    assert_eq!(cycle2.shifts.synced, 9);
    assert_eq!(cycle2.shifts.failed, 0);
    assert!(cycle2.status.last_sync_at.is_some());
    assert!(cycle2.status.last_error.is_empty());

    // Verify all 15 unique shifts arrived in exact chronological order with handover staff & timestamp
    {
        let got = received_shifts.lock().unwrap();
        assert_eq!(got.len(), 15);
        let got_ids: Vec<String> = got
            .iter()
            .map(|v| v["shift_id"].as_str().unwrap_or("").to_string())
            .collect();
        assert_eq!(got_ids, created_shift_ids);
        // Check an even shift (e.g. index 1 = shift #2) kept to_staff_id & handed_over_at
        let shift2_handovers = got[1]["handovers"].as_array().expect("shift 2 handovers");
        assert_eq!(shift2_handovers.len(), 1);
        assert_eq!(shift2_handovers[0]["to_staff_id"], "admin01");
        assert!(shift2_handovers[0]["handed_over_at"]
            .as_str()
            .is_some_and(|s| !s.is_empty()));
        assert_eq!(got[14]["status"], "SHIFT_OPEN");
    }

    // Restart #3 with no changes: zero redundant shift POSTs
    drop(reopened_2);
    let reopened_3 = StorageManager::open(StorageConfig::new(db_path)).expect("reopen 3");
    let cycle3 = tauri::async_runtime::block_on(reopened_3.run_cloud_sync_cycle(true))
        .expect("cycle 3")
        .expect("cycle 3 ran");
    assert_eq!(cycle3.shifts.attempted, 0);
    assert_eq!(cycle3.shifts.synced, 0);

    // Close shift #15 -> only shift #15 is pushed as SHIFT_CLOSED
    let admin3 = reopened_3
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin relogin");
    reopened_3
        .close_cash_shift_for_session(
            &admin3.session_token,
            CloseCashShiftInput {
                reviewed_expected_vnd: None,
                shift_id: open_shift_15.shift_id.clone(),
                counted_cash_vnd: 500_000,
                note: String::new(),
                idempotency_key: "offline-15-close-15".into(),
            },
        )
        .expect("close 15th shift");

    let cycle4 = tauri::async_runtime::block_on(reopened_3.run_cloud_sync_cycle(true))
        .expect("cycle 4")
        .expect("cycle 4 ran");
    assert_eq!(cycle4.shifts.attempted, 1);
    assert_eq!(cycle4.shifts.synced, 1);
    {
        let got = received_shifts.lock().unwrap();
        assert_eq!(got.len(), 16);
        assert_eq!(got[15]["shift_id"], open_shift_15.shift_id);
        assert_eq!(got[15]["status"], "SHIFT_CLOSED");
    }

    server_handle.join().expect("15-shift mock server done");
}

#[test]
fn auto_sync_sends_all_25_handovers_without_truncation_and_rejects_partial_or_413_ack() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("auto-sync-25-handovers.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open db");

    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin01".into()),
            display_name: "Quản trị".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap admin");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "staff01".into(),
                display_name: "Thu ngân đầu ca".into(),
                role: "STAFF".into(),
                pin: "Staff@123".into(),
            },
        )
        .expect("create staff01");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "staff01".into(),
            pin: "Staff@123".into(),
        })
        .expect("staff01 login");

    // Open shift and perform 25 alternating handovers (>20) so early handovers MUST NOT be dropped
    let shift = manager
        .open_cash_shift_for_session(
            &staff.session_token,
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd: 500_000,
                idempotency_key: "ho25-open".into(),
                shift_type: Some("SANG".into()),
                planned_start_hm: Some("06:30".into()),
                planned_end_hm: Some("14:00".into()),
                opening_note: Some("Ca nhiều bàn giao".into()),
            },
        )
        .expect("open shift");

    for idx in 1..=25 {
        let receiver_token = if idx % 2 == 1 {
            &admin.session_token
        } else {
            &staff.session_token
        };
        manager
            .handover_cash_shift_for_session(
                receiver_token,
                HandoverCashShiftInput {
                    shift_id: shift.shift_id.clone(),
                    counted_cash_vnd: 500_000,
                    note: format!("Bàn giao lần #{idx:02}"),
                    idempotency_key: format!("ho25-step-{idx:02}"),
                },
            )
            .expect("handover step");
    }
    manager
        .close_cash_shift_for_session(
            &admin.session_token,
            CloseCashShiftInput {
                reviewed_expected_vnd: None,
                shift_id: shift.shift_id.clone(),
                counted_cash_vnd: 500_000,
                note: String::new(),
                idempotency_key: "ho25-close".into(),
            },
        )
        .expect("close shift");

    // Mock server tests 3 responses on /api/v1/devices/self/shifts:
    // 1st POST -> HTTP 413 HANDOVERS_TOO_LARGE (must fail honestly, NOT ACK)
    // 2nd POST -> HTTP 200 with truncated handover_count: 20 (must reject partial ACK!)
    // 3rd POST -> HTTP 200 with full handover_count: 25 (must ACK and advance watermark)
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind 25-ho mock");
    let addr = listener.local_addr().expect("addr");
    let captured_payload: Arc<Mutex<Option<serde_json::Value>>> = Arc::new(Mutex::new(None));
    let captured_clone = Arc::clone(&captured_payload);

    // 3 cycles * (1 sync-status + 1 shifts POST) = 6 requests
    let server_handle = std::thread::spawn(move || {
        let mut shift_posts = 0usize;
        for _ in 0..6 {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
            let mut buf = Vec::new();
            let mut chunk = [0u8; 4096];
            let mut header_end: Option<usize> = None;
            let mut content_length: usize = 0;

            loop {
                match stream.read(&mut chunk) {
                    Ok(0) => break,
                    Ok(n) => {
                        buf.extend_from_slice(&chunk[..n]);
                        if header_end.is_none() {
                            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                                header_end = Some(pos + 4);
                                let headers_str = String::from_utf8_lossy(&buf[..pos]);
                                for line in headers_str.lines() {
                                    if let Some((k, v)) = line.split_once(':') {
                                        if k.eq_ignore_ascii_case("content-length") {
                                            content_length = v.trim().parse().unwrap_or(0);
                                        }
                                    }
                                }
                            }
                        }
                        if let Some(end) = header_end {
                            if buf.len() >= end + content_length {
                                break;
                            }
                        }
                    }
                    Err(_) => break,
                }
            }

            let end = header_end.unwrap_or(buf.len());
            let head = String::from_utf8_lossy(&buf[..end]).to_string();
            let body_bytes = &buf[end..buf.len().min(end + content_length)];
            let body_json: serde_json::Value =
                serde_json::from_slice(body_bytes).unwrap_or(serde_json::Value::Null);
            let path = head
                .lines()
                .next()
                .and_then(|line| line.split_whitespace().nth(1))
                .unwrap_or("");

            let (status_line, resp_body) = if path == "/api/v1/devices/self/shifts" {
                shift_posts += 1;
                *captured_clone.lock().unwrap() = Some(body_json.clone());
                match shift_posts {
                    1 => (
                        "HTTP/1.1 413 Payload Too Large",
                        serde_json::json!({ "error": "HANDOVERS_TOO_LARGE" }).to_string(),
                    ),
                    2 => (
                        "HTTP/1.1 200 OK",
                        serde_json::json!({
                            "status": "recorded",
                            "shift_id": body_json["shift_id"],
                            "handover_count": 20,
                            "synced_at_epoch": 1760000200,
                        })
                        .to_string(),
                    ),
                    _ => (
                        "HTTP/1.1 200 OK",
                        serde_json::json!({
                            "status": "recorded",
                            "shift_id": body_json["shift_id"],
                            "handover_count": body_json["handovers"].as_array().map(|a| a.len()).unwrap_or(0),
                            "synced_at_epoch": 1760000201,
                        })
                        .to_string(),
                    ),
                }
            } else {
                (
                    "HTTP/1.1 200 OK",
                    serde_json::json!({ "status": "ok" }).to_string(),
                )
            };

            let reply = format!(
                "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{resp_body}",
                resp_body.len()
            );
            let _ = stream.write_all(reply.as_bytes());
            let _ = stream.flush();
        }
    });

    let device_token = "HANDOVER_25_TOKEN_0123456789abcdefghijklm02";
    assert_eq!(device_token.len(), 43);
    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: format!("http://{addr}"),
                bearer_token: Some(device_token.into()),
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("configure 25-ho target");

    // 1st pass: HTTP 413 HANDOVERS_TOO_LARGE must fail honestly with clear code and NO ACK
    let pass1 = tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
        .expect("pass 1")
        .expect("pass 1 ran");
    assert_eq!(pass1.shifts.synced, 0);
    assert_eq!(pass1.shifts.failed, 1);
    assert_eq!(pass1.shifts.http_status, Some(413));
    assert!(pass1.status.last_sync_at.is_none());
    assert!(pass1.status.last_error.contains("HANDOVERS_TOO_LARGE"));

    // 2nd pass: server returns handover_count=20 instead of 25 -> must refuse incomplete ACK!
    let pass2 = tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
        .expect("pass 2")
        .expect("pass 2 ran");
    assert_eq!(pass2.shifts.synced, 0);
    assert_eq!(pass2.shifts.failed, 1);
    assert!(pass2.status.last_sync_at.is_none());
    assert!(pass2.status.last_error.contains("thiếu bàn giao"));

    // 3rd pass: full 25 handovers verified ACKed -> succeeds, earliest handover #01 preserved!
    let pass3 = tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
        .expect("pass 3")
        .expect("pass 3 ran");
    assert_eq!(pass3.shifts.synced, 1);
    assert_eq!(pass3.shifts.failed, 0);
    assert!(pass3.status.last_sync_at.is_some());
    assert!(pass3.status.last_error.is_empty());

    let sent = captured_payload
        .lock()
        .unwrap()
        .clone()
        .expect("payload captured");
    let handovers = sent["handovers"].as_array().expect("handovers array");
    assert_eq!(handovers.len(), 25);
    assert_eq!(handovers[0]["note"], "Bàn giao lần #01");
    assert_eq!(handovers[0]["to_staff_id"], "admin01");
    assert!(handovers[0]["handed_over_at"]
        .as_str()
        .is_some_and(|s| !s.is_empty()));
    assert_eq!(handovers[24]["note"], "Bàn giao lần #25");

    server_handle.join().expect("25-ho mock server done");
}

#[test]
fn auto_menu_pull_applies_2_revisions_preserves_open_and_paid_snapshots_handles_sold_out_401_offline_restart_and_single_flight(
) {
    use crate::storage::payments::sha256_hex;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::Ordering;
    use std::sync::{Arc, Mutex};

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("auto-menu-pull-1b.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open db");

    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin01".into()),
            display_name: "Quản trị".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap admin");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "staff01".into(),
                display_name: "Thu ngân".into(),
                role: "STAFF".into(),
                pin: "Staff@123".into(),
            },
        )
        .expect("create staff");
    let staff = manager
        .login_staff(LoginInput {
            staff_id: "staff01".into(),
            pin: "Staff@123".into(),
        })
        .expect("staff login");

    // Open a shift -> verify pending_shift_count is 1 (honest: not 0 when shift isn't synced!)
    manager
        .open_cash_shift_for_session(
            &staff.session_token,
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd: 500_000,
                idempotency_key: "menu-1b-shift-1".into(),
                shift_type: Some("SANG".into()),
                planned_start_hm: Some("06:30".into()),
                planned_end_hm: Some("14:00".into()),
                opening_note: None,
            },
        )
        .expect("open shift");
    let ind_before = manager
        .get_cloud_sync_indicator(&staff.session_token)
        .expect("indicator");
    assert_eq!(ind_before.pending_count, 0);
    assert_eq!(ind_before.pending_shift_count, 1);

    // Baseline catalog check: coffee_01 = 30_000 VND (available), milk_tea_01 available
    let initial_coffee = manager
        .get_product_by_id("coffee_01")
        .expect("get coffee_01")
        .expect("coffee_01 exists");
    assert_eq!(initial_coffee.base_price_vnd, 30_000);
    assert!(initial_coffee.is_available);

    // Create Order #1 (OPEN) at old price 30_000 VND
    let open_order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("menu-1b-open-order".into()),
            target_status: "OPEN".into(),
            note: "Đơn mở trước khi đổi giá".into(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: None,
                size_label_snapshot: None,
                size_adjustment_snapshot_vnd: 0,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__open".into(),
                modifiers: vec![],
            }],
        })
        .expect("save open order");

    // Create & PAY Order #2 (PAID) at old price 30_000 VND
    let paid_order = manager
        .save_draft_or_open_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("menu-1b-paid-order".into()),
            target_status: "OPEN".into(),
            note: "Đơn đã thu trước khi đổi giá".into(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: None,
                size_label_snapshot: None,
                size_adjustment_snapshot_vnd: 0,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__paid".into(),
                modifiers: vec![],
            }],
        })
        .expect("save paid order");
    manager
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: paid_order.order_id.clone(),
            expected_revision: paid_order.revision,
            tendered_vnd: 50_000,
            idempotency_key: "menu-1b-pay-paid-order".into(),
        })
        .expect("pay order #2");

    // Mock Cloud API serving 2 revisions:
    // Rev 1: coffee_01 -> 36_000 VND
    // Rev 2: coffee_01 -> 42_000 VND, milk_tea_01 -> is_available = false (sold out)
    let rev1_changes =
        serde_json::json!({ "products": [{ "id": "coffee_01", "base_price_vnd": 36_000, "is_available": true }] })
            .to_string();
    let rev1_hash = sha256_hex(rev1_changes.as_bytes());
    let rev2_changes = serde_json::json!({
        "products": [
            { "id": "coffee_01", "base_price_vnd": 42_000, "is_available": true },
            { "id": "milk_tea_01", "base_price_vnd": 40_000, "is_available": false }
        ]
    })
    .to_string();
    let rev2_hash = sha256_hex(rev2_changes.as_bytes());

    let valid_token = "MENU_PULL_VALID_TOKEN_0123456789abcdefghijk";
    let wrong_token = "MENU_PULL_WRONG_TOKEN_0123456789abcdefghijk";
    assert_eq!(valid_token.len(), 43);
    assert_eq!(wrong_token.len(), 43);

    let listener = TcpListener::bind("127.0.0.1:0").expect("bind menu mock");
    let addr = listener.local_addr().expect("menu mock addr");
    let request_count = Arc::new(Mutex::new(0usize));
    let request_count_clone = Arc::clone(&request_count);
    let valid_token_owned = valid_token.to_string();

    // Expect 2 HTTP requests:
    // 1) valid token GET /api/v1/menu/revisions?after=0 -> 200 with rev 1 & rev 2
    // 2) wrong token GET /api/v1/menu/revisions?after=2 -> 401 Unauthorized
    let server_handle = std::thread::spawn(move || {
        for _ in 0..2 {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]).to_string();
            *request_count_clone.lock().unwrap() += 1;

            let auth = head
                .lines()
                .find_map(|line| {
                    let (k, v) = line.split_once(':')?;
                    k.eq_ignore_ascii_case("authorization")
                        .then(|| v.trim().to_string())
                })
                .unwrap_or_default();

            let (status_line, body) = if auth != format!("Bearer {valid_token_owned}") {
                (
                    "HTTP/1.1 401 Unauthorized",
                    serde_json::json!({ "error": "UNAUTHORIZED" }).to_string(),
                )
            } else {
                (
                    "HTTP/1.1 200 OK",
                    serde_json::json!({
                        "latest_revision": 2,
                        "revisions": [
                            {
                                "revision": 1,
                                "previous_revision": 0,
                                "changes_json": rev1_changes,
                                "payload_hash": rev1_hash,
                            },
                            {
                                "revision": 2,
                                "previous_revision": 1,
                                "changes_json": rev2_changes,
                                "payload_hash": rev2_hash,
                            }
                        ]
                    })
                    .to_string(),
                )
            };
            let reply = format!(
                "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(reply.as_bytes());
            let _ = stream.flush();
        }
    });

    // Unconfigured cloud returns Ok(None) with zero network calls
    assert!(
        tauri::async_runtime::block_on(manager.run_menu_pull_cycle())
            .expect("unconfigured menu pull")
            .is_none()
    );

    // Configure Cloud Sync and run automatic menu pull cycle
    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: format!("http://{addr}"),
                bearer_token: Some(valid_token.into()),
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("configure cloud for menu pull");

    let pulled = tauri::async_runtime::block_on(manager.run_menu_pull_cycle())
        .expect("pull rev 1 & 2")
        .expect("pull executed");
    assert_eq!(pulled.previous_revision, 0);
    assert_eq!(pulled.applied_count, 2);
    assert!(pulled.updated);
    assert_eq!(pulled.status.applied_revision, 2);
    assert!(!pulled.status.stale);
    assert!(pulled.status.last_error.is_empty());

    // Catalog reflects rev 2 (new price 42_000 & milk_tea_01 sold out)
    let updated_coffee = manager
        .get_product_by_id("coffee_01")
        .expect("read coffee_01")
        .expect("coffee_01 exists");
    assert_eq!(updated_coffee.base_price_vnd, 42_000);
    let updated_milk_tea = manager
        .get_product_by_id("milk_tea_01")
        .expect("read milk_tea_01")
        .expect("milk_tea_01 exists");
    assert!(!updated_milk_tea.is_available);

    // Existing OPEN order & PAID order MUST retain 30_000 VND snapshots!
    let open_after = manager
        .get_order_detail(&open_order.order_id)
        .expect("read open order")
        .expect("open order exists");
    assert_eq!(open_after.total_vnd, 30_000);
    assert_eq!(open_after.lines[0].base_price_snapshot_vnd, 30_000);

    let paid_after = manager
        .get_order_detail(&paid_order.order_id)
        .expect("read paid order")
        .expect("paid order exists");
    assert_eq!(paid_after.total_vnd, 30_000);
    assert_eq!(paid_after.lines[0].base_price_snapshot_vnd, 30_000);

    // Paying the pre-existing OPEN order charges its old snapshot price (30_000 VND)
    let open_paid = manager
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: open_order.order_id.clone(),
            expected_revision: open_after.revision,
            tendered_vnd: 30_000,
            idempotency_key: "menu-1b-pay-open-order".into(),
        })
        .expect("pay pre-existing open order at old price");
    assert_eq!(open_paid.amount_vnd, 30_000);

    // New order created AFTER rev 2 uses the new price 42_000 VND (save_authorized_order reads SQLite price)
    let new_order = manager
        .save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("menu-1b-new-order".into()),
            target_status: "OPEN".into(),
            note: "Đơn mới sau khi đổi giá".into(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 42_000,
                size_id_snapshot: None,
                size_label_snapshot: None,
                size_adjustment_snapshot_vnd: 0,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__new".into(),
                modifiers: vec![],
            }],
        })
        .expect("new order at new 42_000 VND price");
    assert_eq!(new_order.total_vnd, 42_000);

    // Single-flight anti-overlap: when menu_pull_in_flight is true, concurrent call returns Ok(None) & makes 0 HTTP calls
    let reqs_before_lock = *request_count.lock().unwrap();
    manager.menu_pull_in_flight.store(true, Ordering::Release);
    manager
        .menu_pull_rerun_requested
        .store(false, Ordering::Release);
    assert!(
        tauri::async_runtime::block_on(manager.run_menu_pull_cycle())
            .expect("in-flight returns Ok(None)")
            .is_none()
    );
    assert!(manager.menu_pull_rerun_requested.load(Ordering::Acquire));
    assert_eq!(*request_count.lock().unwrap(), reqs_before_lock);
    manager.menu_pull_in_flight.store(false, Ordering::Release);
    manager
        .menu_pull_rerun_requested
        .store(false, Ordering::Release);

    // Wrong token -> HTTP 401 surfaces clear error, marks stale=true, keeps rev 2 & catalog intact
    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: format!("http://{addr}"),
                bearer_token: Some(wrong_token.into()),
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("set wrong token");
    let unauth = tauri::async_runtime::block_on(manager.run_menu_pull_cycle())
        .expect("401 pull returns honest stale status")
        .expect("401 executed");
    assert!(!unauth.updated);
    assert_eq!(unauth.status.applied_revision, 2);
    assert!(unauth.status.stale);
    assert!(unauth.status.last_error.contains("401"));

    server_handle.join().expect("menu mock server finished");

    // Offline + Restart: point to closed port, reopen SQLite, verify cached rev 2 & offline sales unblocked
    let closed_port = {
        let l = TcpListener::bind("127.0.0.1:0").expect("bind closed port");
        l.local_addr().expect("closed addr").port()
    };
    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: format!("http://127.0.0.1:{closed_port}"),
                bearer_token: None,
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("point to offline port");

    drop(manager);
    let reopened = StorageManager::open(StorageConfig::new(db_path)).expect("reopen after rev 2");
    assert_eq!(
        reopened
            .get_product_by_id("coffee_01")
            .expect("reopened coffee")
            .unwrap()
            .base_price_vnd,
        42_000
    );
    assert!(
        !reopened
            .get_product_by_id("milk_tea_01")
            .expect("reopened milk_tea")
            .unwrap()
            .is_available
    );

    let offline_pull = tauri::async_runtime::block_on(reopened.run_menu_pull_cycle())
        .expect("offline pull")
        .expect("offline pull ran");
    assert!(!offline_pull.updated);
    assert_eq!(offline_pull.status.applied_revision, 2);
    assert!(offline_pull.status.stale);
    assert!(!offline_pull.status.last_error.is_empty());

    // Offline sale of new_order at 42_000 VND still works smoothly!
    let offline_paid = reopened
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: new_order.order_id,
            expected_revision: new_order.revision,
            tendered_vnd: 50_000,
            idempotency_key: "menu-1b-pay-new-order-offline".into(),
        })
        .expect("offline payment succeeds after menu pull failure");
    assert_eq!(offline_paid.amount_vnd, 42_000);
}

#[test]
fn auto_menu_pull_syncs_cloud_variants_locks_inactive_preserves_old_order_size_snapshot_and_survives_offline_restart(
) {
    use crate::storage::payments::sha256_hex;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("auto-menu-variants-1b.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open db");

    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin01".into()),
            display_name: "Quản trị".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap admin");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("admin login");
    manager
        .open_cash_shift(500_000, "var-1b-shift")
        .expect("open shift");

    // Rev 1: define Cloud variants for coffee_01 (Size M +0, Size L +5_000, Size XL +10_000)
    let rev1_changes = serde_json::json!({
        "variants": [
            { "id": "var_coffee_m", "product_id": "coffee_01", "name": "Size M", "price_adjustment_vnd": 0, "is_active": true },
            { "id": "var_coffee_l", "product_id": "coffee_01", "name": "Size L", "price_adjustment_vnd": 5_000, "is_active": true },
            { "id": "var_coffee_xl", "product_id": "coffee_01", "name": "Size XL", "price_adjustment_vnd": 10_000, "is_active": true }
        ]
    })
    .to_string();
    let rev1_hash = sha256_hex(rev1_changes.as_bytes());

    // Rev 2: Admin updates Size L -> +9_000 VND and disables Size XL (is_active: false)
    let rev2_changes = serde_json::json!({
        "variants": [
            { "id": "var_coffee_l", "product_id": "coffee_01", "name": "Size L", "price_adjustment_vnd": 9_000, "is_active": true },
            { "id": "var_coffee_xl", "product_id": "coffee_01", "name": "Size XL", "price_adjustment_vnd": 10_000, "is_active": false }
        ]
    })
    .to_string();
    let rev2_hash = sha256_hex(rev2_changes.as_bytes());

    let listener = TcpListener::bind("127.0.0.1:0").expect("bind variant mock");
    let addr = listener.local_addr().expect("variant addr");
    let server_handle = std::thread::spawn(move || {
        // Request 1: after=0 -> returns rev 1; Request 2: after=1 -> returns rev 2
        for step in 1..=2 {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let body = if step == 1 {
                serde_json::json!({
                    "latest_revision": 1,
                    "revisions": [{
                        "revision": 1,
                        "previous_revision": 0,
                        "changes_json": rev1_changes,
                        "payload_hash": rev1_hash,
                    }]
                })
                .to_string()
            } else {
                serde_json::json!({
                    "latest_revision": 2,
                    "revisions": [{
                        "revision": 2,
                        "previous_revision": 1,
                        "changes_json": rev2_changes,
                        "payload_hash": rev2_hash,
                    }]
                })
                .to_string()
            };
            let reply = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(reply.as_bytes());
            let _ = stream.flush();
        }
    });

    let token = "VARIANT_SYNC_TOKEN_0123456789abcdefghijklm0";
    assert_eq!(token.len(), 43);
    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: format!("http://{addr}"),
                bearer_token: Some(token.into()),
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("configure variant cloud sync");

    // Pull Rev 1 -> catalog snapshot exposes all 3 variants
    let pull1 = tauri::async_runtime::block_on(manager.run_menu_pull_cycle())
        .expect("pull rev 1")
        .expect("pull 1 ran");
    assert_eq!(pull1.status.applied_revision, 1);
    let snap1 = manager.get_catalog_snapshot().expect("snapshot 1");
    let coffee_vars_1: Vec<_> = snap1
        .variants
        .iter()
        .filter(|v| v.product_id == "coffee_01")
        .collect();
    assert_eq!(coffee_vars_1.len(), 3);
    assert_eq!(coffee_vars_1[1].id, "var_coffee_l");
    assert_eq!(coffee_vars_1[1].price_adjustment_vnd, 5_000);
    assert!(coffee_vars_1[1].is_active);

    // Save OPEN Order #1 using rev 1 Size L (+5_000 VND -> 35_000 VND)
    let old_order = manager
        .save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("var-1b-old-order".into()),
            target_status: "OPEN".into(),
            note: "Đơn trước khi đổi giá size".into(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: Some("var_coffee_l".into()),
                size_label_snapshot: Some("Size L".into()),
                size_adjustment_snapshot_vnd: 5_000,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__var_coffee_l____".into(),
                modifiers: vec![],
            }],
        })
        .expect("save old order with rev 1 size");
    assert_eq!(old_order.total_vnd, 35_000);

    // Pull Rev 2 -> Size L becomes +9_000 VND, Size XL becomes inactive
    let pull2 = tauri::async_runtime::block_on(manager.run_menu_pull_cycle())
        .expect("pull rev 2")
        .expect("pull 2 ran");
    assert_eq!(pull2.status.applied_revision, 2);
    server_handle.join().expect("variant mock finished");

    let snap2 = manager.get_catalog_snapshot().expect("snapshot 2");
    let var_l_2 = snap2
        .variants
        .iter()
        .find(|v| v.id == "var_coffee_l")
        .expect("var_coffee_l present");
    assert_eq!(var_l_2.price_adjustment_vnd, 9_000);
    assert!(var_l_2.is_active);
    let var_xl_2 = snap2
        .variants
        .iter()
        .find(|v| v.id == "var_coffee_xl")
        .expect("var_coffee_xl present");
    assert!(!var_xl_2.is_active);

    // Updating & paying pre-existing Order #1 keeps its old +5_000 VND size snapshot (35_000 VND)
    let old_order_updated = manager
        .save_authorized_order(SaveOrderInput {
            order_id: Some(old_order.order_id.clone()),
            expected_revision: Some(old_order.revision),
            client_save_key: None,
            target_status: "OPEN".into(),
            note: "Thêm ghi chú giữ giá size cũ".into(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: Some("var_coffee_l".into()),
                size_label_snapshot: Some("Size L".into()),
                size_adjustment_snapshot_vnd: 5_000,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__var_coffee_l____".into(),
                modifiers: vec![],
            }],
        })
        .expect("existing order retains old size snapshot");
    assert_eq!(old_order_updated.total_vnd, 35_000);
    let old_paid = manager
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: old_order_updated.order_id,
            expected_revision: old_order_updated.revision,
            tendered_vnd: 40_000,
            idempotency_key: "var-1b-pay-old".into(),
        })
        .expect("pay old order at 35_000 VND");
    assert_eq!(old_paid.amount_vnd, 35_000);

    // NEW order with stale +5_000 VND size price MUST be rejected!
    assert!(matches!(
        manager.save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("var-1b-stale-new".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: Some("var_coffee_l".into()),
                size_label_snapshot: Some("Size L".into()),
                size_adjustment_snapshot_vnd: 5_000,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__var_coffee_l____stale".into(),
                modifiers: vec![],
            }],
        }),
        Err(StorageError::Unauthorized(_))
    ));

    // NEW order with inactive var_coffee_xl (is_active=false) MUST be rejected!
    assert!(matches!(
        manager.save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("var-1b-inactive-xl".into()),
            target_status: "OPEN".into(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: Some("var_coffee_xl".into()),
                size_label_snapshot: Some("Size XL".into()),
                size_adjustment_snapshot_vnd: 10_000,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__var_coffee_xl____".into(),
                modifiers: vec![],
            }],
        }),
        Err(StorageError::Unauthorized(_))
    ));

    // Offline + Restart: variants persist cleanly in SQLite and new order uses +9_000 VND (39_000 VND)
    let closed_port = {
        let l = TcpListener::bind("127.0.0.1:0").expect("closed port");
        l.local_addr().expect("addr").port()
    };
    manager
        .configure_cloud_sync(
            &admin.session_token,
            crate::storage::ConfigureCloudSyncInput {
                base_url: format!("http://127.0.0.1:{closed_port}"),
                bearer_token: None,
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("switch to offline port");

    drop(manager);
    let reopened = StorageManager::open(StorageConfig::new(db_path)).expect("reopen variants db");
    let offline_pull = tauri::async_runtime::block_on(reopened.run_menu_pull_cycle())
        .expect("offline pull")
        .expect("offline ran");
    assert!(offline_pull.status.stale);
    assert_eq!(offline_pull.status.applied_revision, 2);

    let reopened_snap = reopened.get_catalog_snapshot().expect("reopened snapshot");
    assert_eq!(
        reopened_snap
            .variants
            .iter()
            .find(|v| v.id == "var_coffee_l")
            .unwrap()
            .price_adjustment_vnd,
        9_000
    );
    assert!(
        !reopened_snap
            .variants
            .iter()
            .find(|v| v.id == "var_coffee_xl")
            .unwrap()
            .is_active
    );

    let new_order = reopened
        .save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("var-1b-new-order".into()),
            target_status: "OPEN".into(),
            note: "Đơn mới offline dùng giá size mới".into(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![SaveOrderLineInput {
                product_id: "coffee_01".into(),
                product_name_snapshot: "Đen đá".into(),
                image_src_snapshot: String::new(),
                base_price_snapshot_vnd: 30_000,
                size_id_snapshot: Some("var_coffee_l".into()),
                size_label_snapshot: Some("Size L".into()),
                size_adjustment_snapshot_vnd: 9_000,
                quantity: 1,
                note: String::new(),
                configuration_key: "coffee_01__var_coffee_l____new".into(),
                modifiers: vec![],
            }],
        })
        .expect("new order accepts new +9_000 VND size");
    assert_eq!(new_order.total_vnd, 39_000);
    let new_paid = reopened
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: new_order.order_id,
            expected_revision: new_order.revision,
            tendered_vnd: 50_000,
            idempotency_key: "var-1b-pay-new".into(),
        })
        .expect("pay new order offline at 39_000 VND");
    assert_eq!(new_paid.amount_vnd, 39_000);
}

#[test]
fn save_authorized_order_rejects_size_and_modifier_price_tampering_while_preserving_exact_prior_snapshot(
) {
    use crate::storage::payments::sha256_hex;

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("auth-size-mod-tamper.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path)).expect("open db");

    let topping_01 = manager
        .get_product_by_id("topping_01")
        .expect("lookup topping_01")
        .expect("topping_01 seeded");
    assert_eq!(topping_01.category_id, "topping");
    assert!(topping_01.base_price_vnd > 0);

    let make_line =
        |size_id: Option<&str>,
         size_label: Option<&str>,
         size_adj: i64,
         modifiers: Vec<SaveOrderModifierInput>| SaveOrderLineInput {
            product_id: "coffee_01".into(),
            product_name_snapshot: "Đen đá".into(),
            image_src_snapshot: String::new(),
            base_price_snapshot_vnd: 30_000,
            size_id_snapshot: size_id.map(ToString::to_string),
            size_label_snapshot: size_label.map(ToString::to_string),
            size_adjustment_snapshot_vnd: size_adj,
            quantity: 1,
            note: String::new(),
            configuration_key: "coffee_01__sec_test".into(),
            modifiers,
        };

    let wrap = |order_id: Option<String>,
                expected_revision: Option<i64>,
                key: Option<&str>,
                line: SaveOrderLineInput| SaveOrderInput {
        order_id,
        expected_revision,
        client_save_key: key.map(ToString::to_string),
        target_status: "OPEN".into(),
        note: String::new(),
        discount_vnd: 0,
        service_mode: None,
        table_id: None,
        lines: vec![line],
    };

    // 1. Before Cloud variants: tampering paid local size_l to 0 VND or forging label/id MUST fail
    assert!(matches!(
        manager.save_authorized_order(wrap(
            None,
            None,
            Some("tamper-local-size-zero"),
            make_line(Some("size_l"), Some("Size L"), 0, vec![]),
        )),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.save_authorized_order(wrap(
            None,
            None,
            Some("tamper-label-no-id"),
            make_line(None, Some("Size XL"), 0, vec![]),
        )),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.save_authorized_order(wrap(
            None,
            None,
            Some("tamper-unknown-size"),
            make_line(Some("free_vip_xl"), Some("Size XL"), 0, vec![]),
        )),
        Err(StorageError::Unauthorized(_))
    ));

    // 2. Modifier tamper: topping at 0 VND, PENDING_OWNER_DECISION origin, or unknown modifier MUST fail
    assert!(matches!(
        manager.save_authorized_order(wrap(
            None,
            None,
            Some("tamper-topping-zero"),
            make_line(
                None,
                None,
                0,
                vec![SaveOrderModifierInput {
                    modifier_id: "demo-topping-topping_01".into(),
                    group_id: "demo-milk-tea-toppings".into(),
                    name_snapshot: topping_01.name.clone(),
                    price_snapshot_vnd: 0,
                    quantity: 1,
                    origin: "SOURCE_DATA".into(),
                }],
            ),
        )),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.save_authorized_order(wrap(
            None,
            None,
            Some("tamper-unapproved-origin"),
            make_line(
                None,
                None,
                0,
                vec![SaveOrderModifierInput {
                    modifier_id: "demo-topping-topping_01".into(),
                    group_id: "test-ice-cream-flavors".into(),
                    name_snapshot: topping_01.name.clone(),
                    price_snapshot_vnd: topping_01.base_price_vnd,
                    quantity: 1,
                    origin: "PENDING_OWNER_DECISION".into(),
                }],
            ),
        )),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.save_authorized_order(wrap(
            None,
            None,
            Some("tamper-unknown-mod"),
            make_line(
                None,
                None,
                0,
                vec![SaveOrderModifierInput {
                    modifier_id: "forged_free_mod".into(),
                    group_id: "custom".into(),
                    name_snapshot: "Extra shot".into(),
                    price_snapshot_vnd: 0,
                    quantity: 1,
                    origin: "DEMO_CONFIGURATION".into(),
                }],
            ),
        )),
        Err(StorageError::Unauthorized(_))
    ));

    // 3. Valid order with approved local Size L (+5_000) + verified SQLite topping + 0-VND sugar level succeeds
    let valid_topping = SaveOrderModifierInput {
        modifier_id: "demo-topping-topping_01".into(),
        group_id: "demo-milk-tea-toppings".into(),
        name_snapshot: topping_01.name.clone(),
        price_snapshot_vnd: topping_01.base_price_vnd,
        quantity: 1,
        origin: "SOURCE_DATA".into(),
    };
    let valid_sugar = SaveOrderModifierInput {
        modifier_id: "sugar_50".into(),
        group_id: "sugar_level".into(),
        name_snapshot: "50% đường".into(),
        price_snapshot_vnd: 0,
        quantity: 1,
        origin: "DEMO_CONFIGURATION".into(),
    };
    let saved = manager
        .save_authorized_order(wrap(
            None,
            None,
            Some("valid-baseline-order"),
            make_line(
                Some("size_l"),
                Some("Size L"),
                5_000,
                vec![valid_sugar.clone(), valid_topping.clone()],
            ),
        ))
        .expect("valid order with approved size & SQLite topping");
    assert_eq!(saved.total_vnd, 30_000 + 5_000 + topping_01.base_price_vnd);

    // 4. Apply Cloud revision adding paid variant var_coffee_l (+9_000) & raising coffee_01 -> 38_000
    let rev1 = serde_json::json!({
        "products": [{ "id": "coffee_01", "base_price_vnd": 38_000, "is_available": true }],
        "variants": [
            { "id": "var_coffee_l", "product_id": "coffee_01", "name": "Size L", "price_adjustment_vnd": 9_000, "is_active": true }
        ]
    })
    .to_string();
    let rev1_hash = sha256_hex(rev1.as_bytes());
    manager
        .apply_menu_revision(1, 0, &rev1, &rev1_hash)
        .expect("apply rev 1");

    // 5. Against Cloud variant: tampering adjustment=0 OR forging size_label MUST fail
    let mut cloud_zero_adj = make_line(Some("var_coffee_l"), Some("Size L"), 0, vec![]);
    cloud_zero_adj.base_price_snapshot_vnd = 38_000;
    assert!(matches!(
        manager.save_authorized_order(wrap(
            None,
            None,
            Some("tamper-cloud-adj-zero"),
            cloud_zero_adj,
        )),
        Err(StorageError::Unauthorized(_))
    ));

    let mut cloud_forged_label = make_line(Some("var_coffee_l"), Some("Size XL"), 9_000, vec![]);
    cloud_forged_label.base_price_snapshot_vnd = 38_000;
    assert!(matches!(
        manager.save_authorized_order(wrap(
            None,
            None,
            Some("tamper-cloud-label"),
            cloud_forged_label,
        )),
        Err(StorageError::Unauthorized(_))
    ));

    // 6. Prior snapshot: re-saving saved order with tampered label OR tampered modifier price MUST fail,
    // while re-saving with exact prior snapshot succeeds and preserves old prices!
    assert!(matches!(
        manager.save_authorized_order(wrap(
            Some(saved.order_id.clone()),
            Some(saved.revision),
            None,
            make_line(
                Some("size_l"),
                Some("Size XL"), // forged label on existing order!
                5_000,
                vec![valid_sugar.clone(), valid_topping.clone()],
            ),
        )),
        Err(StorageError::Unauthorized(_))
    ));

    let mut tampered_topping = valid_topping.clone();
    tampered_topping.price_snapshot_vnd = 0;
    assert!(matches!(
        manager.save_authorized_order(wrap(
            Some(saved.order_id.clone()),
            Some(saved.revision),
            None,
            make_line(
                Some("size_l"),
                Some("Size L"),
                5_000,
                vec![valid_sugar.clone(), tampered_topping],
            ),
        )),
        Err(StorageError::Unauthorized(_))
    ));

    let exact_resave = manager
        .save_authorized_order(wrap(
            Some(saved.order_id.clone()),
            Some(saved.revision),
            None,
            make_line(
                Some("size_l"),
                Some("Size L"),
                5_000,
                vec![valid_sugar, valid_topping],
            ),
        ))
        .expect("exact prior snapshot still permitted after catalog update");
    assert_eq!(
        exact_resave.total_vnd,
        30_000 + 5_000 + topping_01.base_price_vnd
    );
}

#[test]
fn slice_1c_migration_v13_to_v14_preserves_orders_payments_and_adds_tables_and_label_queue() {
    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("slice-1c-v13-upgrade.sqlite");

    {
        let mut conn = Connection::open(&db_path).expect("open v13 db");
        apply_and_verify_pragmas(&conn, DEFAULT_BUSY_TIMEOUT_MS).expect("pragmas");
        run_migrations_with_specs(&mut conn, &MIGRATIONS[..13]).expect("migrate to v13");
        conn.execute(
            "INSERT INTO cash_shifts (shift_id, open_key, status, opening_float_vnd)
             VALUES ('v13-shift-1', 'v13-open-1', 'SHIFT_OPEN', 100000)",
            [],
        )
        .expect("insert v13 shift");
        // Seed one legacy OPEN order and one genuine legacy PAID order (via v13 financial records)
        conn.execute(
            "INSERT INTO orders (
                order_id, order_code, status, revision, currency,
                line_count, total_quantity, subtotal_vnd, discount_vnd, total_vnd, note
             ) VALUES
             ('v13-ord-1', 'ORD-0001', 'OPEN', 1, 'VND', 1, 1, 30000, 0, 30000, 'Đơn mở v13'),
             ('v13-ord-paid', 'ORD-0002', 'OPEN', 1, 'VND', 1, 2, 60000, 0, 60000, 'Đơn đã trả v13')",
            [],
        )
        .expect("insert v13 orders");
        conn.execute(
            "INSERT INTO order_lines (
                order_line_id, order_id, line_seq, product_id, product_name_snapshot,
                image_src_snapshot, base_price_snapshot_vnd, size_id_snapshot,
                size_label_snapshot, size_adjustment_snapshot_vnd, modifier_total_snapshot_vnd,
                unit_price_snapshot_vnd, quantity, line_total_vnd, note, configuration_key
             ) VALUES (
                'v13-ord-paid-L1', 'v13-ord-paid', 1, 'coffee_01', 'Đen đá',
                '', 30000, NULL, NULL, 0, 0, 30000, 2, 60000, '', 'coffee_01__no-size'
             )",
            [],
        )
        .expect("insert v13 paid line");
        let hash64 = "a".repeat(64);
        conn.execute(
            "INSERT INTO confirmed_payments (
                payment_id, order_id, idempotency_key, request_hash, method,
                amount_vnd, tendered_vnd, change_vnd, status
             ) VALUES (
                'v13-pay-1', 'v13-ord-paid', 'v13-pay-key', ?1, 'CASH',
                60000, 60000, 0, 'CONFIRMED'
             )",
            params![&hash64],
        )
        .expect("insert v13 confirmed payment");
        conn.execute(
            "INSERT INTO financial_ledger_entries (
                event_id, payment_id, order_id, shift_id, event_type,
                amount_vnd, idempotency_key, payload_hash
             ) VALUES (
                'v13-evt-1', 'v13-pay-1', 'v13-ord-paid', 'v13-shift-1', 'CASH_SALE',
                60000, 'v13-pay-key', ?1
             )",
            params![&hash64],
        )
        .expect("insert v13 ledger entry");
        conn.execute(
            "INSERT INTO sync_outbox (event_id, idempotency_key, payload_hash, payload_json)
             VALUES ('v13-evt-1', 'v13-pay-key', ?1, '{\"event_id\":\"v13-evt-1\"}')",
            params![&hash64],
        )
        .expect("insert v13 outbox");
        conn.execute(
            "INSERT INTO app_metadata (meta_key, meta_value) VALUES ('order_code_seq', '2')",
            [],
        )
        .expect("advance order_code_seq in v13 fixture");
        conn.execute(
            "UPDATE orders SET status = 'PAID', revision = 2 WHERE order_id = 'v13-ord-paid'",
            [],
        )
        .expect("mark v13 order PAID");
    }

    let manager =
        StorageManager::open(StorageConfig::new(db_path.clone())).expect("upgrade to v14");
    let diag = manager.diagnostics().expect("diagnostics after v14");
    assert!(diag.integrity_ok);
    assert_eq!(diag.foreign_key_violations, 0);
    assert_eq!(diag.schema_version, LATEST_SCHEMA_VERSION);

    // Pre-v14 orders MUST have service_mode == 'UNKNOWN' (never falsely labeled TAKEAWAY)
    let legacy_open = manager
        .get_order_detail("v13-ord-1")
        .expect("read v13 open order")
        .expect("v13 open order preserved");
    assert_eq!(legacy_open.service_mode, "UNKNOWN");
    assert_eq!(legacy_open.table_id, None);
    assert_eq!(legacy_open.table_name_snapshot, "");
    assert_eq!(legacy_open.total_vnd, 30_000);

    let legacy_paid = manager
        .get_order_detail("v13-ord-paid")
        .expect("read v13 paid order")
        .expect("v13 paid order preserved");
    assert_eq!(legacy_paid.service_mode, "UNKNOWN");

    // Pre-v14 UNKNOWN open order CANNOT be re-saved silently as TAKEAWAY without explicit selection
    let line_coffee = SaveOrderLineInput {
        product_id: "coffee_01".to_string(),
        product_name_snapshot: "Đen đá".to_string(),
        image_src_snapshot: String::new(),
        base_price_snapshot_vnd: 30_000,
        size_id_snapshot: None,
        size_label_snapshot: None,
        size_adjustment_snapshot_vnd: 0,
        quantity: 1,
        note: String::new(),
        configuration_key: "coffee_01__no-size".to_string(),
        modifiers: vec![],
    };
    assert!(matches!(
        manager.save_authorized_order(SaveOrderInput {
            order_id: Some("v13-ord-1".to_string()),
            expected_revision: Some(1),
            client_save_key: None,
            target_status: "OPEN".to_string(),
            note: "Sửa đơn cũ".to_string(),
            discount_vnd: 0,
            service_mode: None,
            table_id: None,
            lines: vec![line_coffee.clone()],
        }),
        Err(StorageError::ValidationFailed(_))
    ));

    // Pre-v14 PAID order MUST NOT receive auto-recovered cup labels on v14 upgrade or restart
    let labels_after_upgrade = manager
        .list_label_print_jobs(50)
        .expect("list labels after upgrade");
    assert!(labels_after_upgrade.is_empty());

    // Simulate crash right after post-v14 payment COMMIT before label enqueue completes
    manager
        .apply_dining_tables_snapshot(&[super::tables::DiningTable {
            table_id: "tbl_recovery".to_string(),
            table_code: "B09".to_string(),
            name: "Bàn 09".to_string(),
            sort_order: 9,
            is_active: true,
            updated_at_epoch: 1_764_723_600,
        }])
        .expect("seed table");
    let post_v14_order = manager
        .save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("post-v14-crash-order".to_string()),
            target_status: "OPEN".to_string(),
            note: "Ít đường".to_string(),
            discount_vnd: 0,
            service_mode: Some("DINE_IN".to_string()),
            table_id: Some("tbl_recovery".to_string()),
            lines: vec![SaveOrderLineInput {
                quantity: 2,
                ..line_coffee
            }],
        })
        .expect("save post-v14 order");

    let crashed_pay = manager
        .confirm_cash_payment_with_failpoint(
            ConfirmCashPaymentInput {
                order_id: post_v14_order.order_id.clone(),
                expected_revision: post_v14_order.revision,
                tendered_vnd: 60_000,
                idempotency_key: "pay-post-v14-crash".to_string(),
            },
            super::payments::PaymentFailpoint::AfterCommitBeforeLabelEnqueue,
        )
        .expect("payment committed before simulated crash");
    assert!(crashed_pay.label_count.is_none());
    assert!(manager
        .list_label_print_jobs_for_payment(&crashed_pay.payment_id)
        .expect("no labels created before crash")
        .is_empty());
    drop(manager);

    // Reopen POS -> recovery generates ONLY the 2 missing cup labels for post-v14 payment,
    // NEVER for pre-v14 legacy payment!
    let recovered = StorageManager::open(StorageConfig::new(db_path.clone())).expect("reopen");
    let all_labels = recovered
        .list_label_print_jobs(50)
        .expect("recovered labels");
    assert_eq!(all_labels.len(), 2);
    assert!(all_labels
        .iter()
        .all(|j| j.payment_id == crashed_pay.payment_id && j.status == "LABEL_PENDING_PREVIEW"));
    assert!(recovered
        .list_label_print_jobs_for_payment("v13-pay-1")
        .expect("v13 payment labels stay empty")
        .is_empty());
    drop(recovered);

    // Reopen a second time -> zero duplicates
    let reopened_again =
        StorageManager::open(StorageConfig::new(db_path)).expect("reopen 2nd time");
    assert_eq!(
        reopened_again
            .list_label_print_jobs(50)
            .expect("no dupes")
            .len(),
        2
    );
}

#[test]
fn slice_1c_tables_pull_offline_restart_disabled_preservation_and_sync_payload() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };

    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("slice-1c-tables.sqlite");
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock tables server");
    let addr = listener.local_addr().expect("mock addr");
    let call_counter = Arc::new(AtomicUsize::new(0));
    let counter_clone = Arc::clone(&call_counter);

    let server = std::thread::spawn(move || {
        for stream in listener.incoming().take(2) {
            let mut stream = stream.expect("accept");
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let n = counter_clone.fetch_add(1, Ordering::SeqCst);
            let body = if n == 0 {
                r#"{"tables":[
                    {"table_id":"tbl_01","table_code":"B01","name":"Bàn 01","sort_order":1,"is_active":true,"updated_at_epoch":1764723600},
                    {"table_id":"tbl_02","table_code":"B02","name":"Bàn 02","sort_order":2,"is_active":true,"updated_at_epoch":1764723600}
                ]}"#
            } else {
                r#"{"tables":[
                    {"table_id":"tbl_01","table_code":"B01","name":"Bàn 01 (Đổi tên)","sort_order":1,"is_active":false,"updated_at_epoch":1764723900},
                    {"table_id":"tbl_02","table_code":"B02","name":"Bàn 02 - Sân vườn","sort_order":2,"is_active":true,"updated_at_epoch":1764723900}
                ]}"#
            };
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(resp.as_bytes()).expect("write response");
        }
    });

    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open storage");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin1c".to_string()),
            display_name: "Admin 1C".to_string(),
            pin: "Brew1c#Secure".to_string(),
        })
        .expect("bootstrap admin");
    let admin_token = manager
        .login_staff(LoginInput {
            staff_id: "admin1c".to_string(),
            pin: "Brew1c#Secure".to_string(),
        })
        .expect("login admin")
        .session_token;
    manager
        .configure_cloud_sync(
            &admin_token,
            ConfigureCloudSyncInput {
                base_url: format!("http://{addr}"),
                bearer_token: Some("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA".to_string()),
                clear_token: false,
                auto_sync_enabled: Some(true),
            },
        )
        .expect("configure cloud sync");

    // 1. Pull initial tables (Bàn 01 active, Bàn 02 active)
    let first_pull = tauri::async_runtime::block_on(manager.run_table_pull_cycle())
        .expect("first table pull")
        .expect("configured outcome");
    assert_eq!(first_pull.table_count, 2);
    assert_eq!(first_pull.status.tables.len(), 2);

    // 2. Save a DINE_IN order on active Bàn 01
    let line_coffee = SaveOrderLineInput {
        product_id: "coffee_01".to_string(),
        product_name_snapshot: "Đen đá".to_string(),
        image_src_snapshot: String::new(),
        base_price_snapshot_vnd: 30_000,
        size_id_snapshot: None,
        size_label_snapshot: None,
        size_adjustment_snapshot_vnd: 0,
        quantity: 1,
        note: String::new(),
        configuration_key: "coffee_01__no-size".to_string(),
        modifiers: vec![],
    };
    let dine_in_order = manager
        .save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("1c-dine-in-b01".to_string()),
            target_status: "OPEN".to_string(),
            note: "Khách ngồi trong".to_string(),
            discount_vnd: 0,
            service_mode: Some("DINE_IN".to_string()),
            table_id: Some("tbl_01".to_string()),
            lines: vec![line_coffee.clone()],
        })
        .expect("save dine-in order on active Bàn 01");
    assert_eq!(dine_in_order.service_mode, "DINE_IN");
    assert_eq!(dine_in_order.table_id.as_deref(), Some("tbl_01"));
    assert_eq!(dine_in_order.table_name_snapshot, "Bàn 01");

    // 3. Pull rev 2: Bàn 01 is disabled & renamed, Bàn 02 is active & renamed
    let second_pull = tauri::async_runtime::block_on(manager.run_table_pull_cycle())
        .expect("second table pull")
        .expect("configured outcome");
    assert_eq!(second_pull.table_count, 2);
    server.join().expect("mock server finished");
    drop(manager);

    // 4. Restart offline (server closed): cached tables persist and offline operations work
    let restarted = StorageManager::open(StorageConfig::new(db_path)).expect("reopen offline");
    let offline_pull = tauri::async_runtime::block_on(restarted.run_table_pull_cycle())
        .expect("offline pull returns status without panic")
        .expect("configured");
    assert!(!offline_pull.status.last_error.is_empty());
    assert_eq!(offline_pull.status.tables.len(), 2);

    // 5. Editing existing order on disabled Bàn 01 MUST preserve original "Bàn 01" snapshot
    let updated_old = restarted
        .save_authorized_order(SaveOrderInput {
            order_id: Some(dine_in_order.order_id.clone()),
            expected_revision: Some(dine_in_order.revision),
            client_save_key: None,
            target_status: "OPEN".to_string(),
            note: "Thêm ghi chú".to_string(),
            discount_vnd: 0,
            service_mode: Some("DINE_IN".to_string()),
            table_id: Some("tbl_01".to_string()),
            lines: vec![line_coffee.clone()],
        })
        .expect("existing order preserves disabled table snapshot");
    assert_eq!(updated_old.table_name_snapshot, "Bàn 01");

    // 6. New order on disabled Bàn 01 MUST be rejected
    let rejected = restarted.save_authorized_order(SaveOrderInput {
        order_id: None,
        expected_revision: None,
        client_save_key: Some("1c-new-disabled-b01".to_string()),
        target_status: "OPEN".to_string(),
        note: String::new(),
        discount_vnd: 0,
        service_mode: Some("DINE_IN".to_string()),
        table_id: Some("tbl_01".to_string()),
        lines: vec![line_coffee.clone()],
    });
    assert!(matches!(rejected, Err(StorageError::ValidationFailed(_))));

    // 7. New order on active cached Bàn 02 works offline with updated name
    let b02_order = restarted
        .save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("1c-offline-b02".to_string()),
            target_status: "OPEN".to_string(),
            note: String::new(),
            discount_vnd: 0,
            service_mode: Some("DINE_IN".to_string()),
            table_id: Some("tbl_02".to_string()),
            lines: vec![line_coffee],
        })
        .expect("active cached table selectable offline");
    assert_eq!(b02_order.table_name_snapshot, "Bàn 02 - Sân vườn");

    // 8. Pay old Bàn 01 order -> outbox payload carries exact DINE_IN + "Bàn 01" snapshot to D1
    restarted
        .open_cash_shift(100_000, "shift-1c-tables")
        .expect("open shift");
    let paid = restarted
        .confirm_cash_payment(ConfirmCashPaymentInput {
            order_id: updated_old.order_id.clone(),
            expected_revision: updated_old.revision,
            tendered_vnd: 30_000,
            idempotency_key: "pay-1c-b01".to_string(),
        })
        .expect("pay dine-in order");

    let payload_json: String = restarted
        .conn
        .lock()
        .expect("lock")
        .query_row(
            "SELECT payload_json FROM sync_outbox WHERE event_id = ?1",
            params![paid.ledger_event_id],
            |row| row.get(0),
        )
        .expect("read outbox payload");
    let parsed: serde_json::Value = serde_json::from_str(&payload_json).expect("valid json");
    assert_eq!(parsed["service_mode"], "DINE_IN");
    assert_eq!(parsed["table_id"], "tbl_01");
    assert_eq!(parsed["table_name_snapshot"], "Bàn 01");
    assert_eq!(parsed["order_snapshot"]["table_name_snapshot"], "Bàn 01");
}

#[test]
fn slice_1c_label_queue_quantity_idempotency_immutability_and_no_receipt_dispatch() {
    let temp_dir = TempDir::new().expect("temp dir");
    let db_path = temp_dir.path().join("slice-1c-labels.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db_path.clone())).expect("open storage");

    manager
        .apply_dining_tables_snapshot(&[super::tables::DiningTable {
            table_id: "tbl_01".to_string(),
            table_code: "B01".to_string(),
            name: "Bàn 01".to_string(),
            sort_order: 1,
            is_active: true,
            updated_at_epoch: 1_764_723_600,
        }])
        .expect("seed cached table");

    manager
        .open_cash_shift(100_000, "shift-1c-labels")
        .expect("open shift");

    let topping_01 = manager
        .get_product_by_id("topping_01")
        .expect("lookup topping")
        .expect("topping_01 exists");

    let order = manager
        .save_authorized_order(SaveOrderInput {
            order_id: None,
            expected_revision: None,
            client_save_key: Some("1c-label-order".to_string()),
            target_status: "OPEN".to_string(),
            note: "Ghi chú đơn".to_string(),
            discount_vnd: 0,
            service_mode: Some("DINE_IN".to_string()),
            table_id: Some("tbl_01".to_string()),
            lines: vec![
                SaveOrderLineInput {
                    product_id: "coffee_01".to_string(),
                    product_name_snapshot: "Đen đá".to_string(),
                    image_src_snapshot: String::new(),
                    base_price_snapshot_vnd: 30_000,
                    size_id_snapshot: Some("size_l".to_string()),
                    size_label_snapshot: Some("Size L".to_string()),
                    size_adjustment_snapshot_vnd: 5_000,
                    quantity: 2,
                    note: "Ít bọt".to_string(),
                    configuration_key: "coffee_01__size_l__mod__it_bot".to_string(),
                    modifiers: vec![
                        SaveOrderModifierInput {
                            modifier_id: "sugar_50".to_string(),
                            group_id: "sugar_level".to_string(),
                            name_snapshot: "50% đường".to_string(),
                            price_snapshot_vnd: 0,
                            quantity: 1,
                            origin: "SOURCE_DATA".to_string(),
                        },
                        SaveOrderModifierInput {
                            modifier_id: "ice_50".to_string(),
                            group_id: "ice_level".to_string(),
                            name_snapshot: "Ít đá".to_string(),
                            price_snapshot_vnd: 0,
                            quantity: 1,
                            origin: "SOURCE_DATA".to_string(),
                        },
                        SaveOrderModifierInput {
                            modifier_id: "topping_01".to_string(),
                            group_id: "topping".to_string(),
                            name_snapshot: topping_01.name.clone(),
                            price_snapshot_vnd: topping_01.base_price_vnd,
                            quantity: 1,
                            origin: "SOURCE_DATA".to_string(),
                        },
                    ],
                },
                SaveOrderLineInput {
                    product_id: "coffee_02".to_string(),
                    product_name_snapshot: "Nâu đá".to_string(),
                    image_src_snapshot: String::new(),
                    base_price_snapshot_vnd: 30_000,
                    size_id_snapshot: None,
                    size_label_snapshot: None,
                    size_adjustment_snapshot_vnd: 0,
                    quantity: 1,
                    note: String::new(),
                    configuration_key: "coffee_02__no-size".to_string(),
                    modifiers: vec![],
                },
            ],
        })
        .expect("save order for label test");

    let pay_input = ConfirmCashPaymentInput {
        order_id: order.order_id.clone(),
        expected_revision: order.revision,
        tendered_vnd: order.total_vnd,
        idempotency_key: "pay-1c-labels".to_string(),
    };
    let paid = manager
        .confirm_cash_payment(pay_input.clone())
        .expect("confirm cash payment");
    assert_eq!(paid.label_count, Some(3));
    assert_eq!(paid.label_queue_error, None);

    // 1. Receipt queue MUST NOT receive label jobs (only 1 AUTO_RECEIPT)
    let receipt_jobs = manager.list_print_jobs().expect("list receipt jobs");
    assert_eq!(receipt_jobs.len(), 1);
    assert_eq!(receipt_jobs[0].job_type, "AUTO_RECEIPT");

    // 2. Label queue MUST have 3 cups, 50x30 mm, status LABEL_PENDING_PREVIEW (never PRINTED)
    let labels = manager
        .list_label_print_jobs_for_payment(&paid.payment_id)
        .expect("list payment labels");
    assert_eq!(labels.len(), 3);
    assert!(labels
        .iter()
        .all(|job| job.status == "LABEL_PENDING_PREVIEW"
            && job.label_width_mm == 50
            && job.label_height_mm == 30));
    assert_eq!(labels[0].payload.product_name_snapshot, "Đen đá");
    assert_eq!(
        labels[0].payload.size_label_snapshot.as_deref(),
        Some("Size L")
    );
    assert_eq!(labels[0].payload.sugar_label.as_deref(), Some("50% đường"));
    assert_eq!(labels[0].payload.ice_label.as_deref(), Some("Ít đá"));
    assert_eq!(labels[0].payload.toppings, vec![topping_01.name.clone()]);
    assert_eq!(labels[0].payload.note, "Ít bọt");
    assert_eq!(labels[0].payload.service_label, "Tại quán · Bàn 01");
    assert_eq!(labels[0].payload.unit_index, 1);
    assert_eq!(labels[0].payload.unit_total, 2);
    assert_eq!(labels[0].payload.order_unit_index, 1);
    assert_eq!(labels[0].payload.order_unit_total, 3);
    assert_eq!(labels[1].payload.unit_index, 2);
    assert_eq!(labels[1].payload.order_unit_index, 2);
    assert_eq!(labels[2].payload.product_name_snapshot, "Nâu đá");
    assert_eq!(labels[2].payload.unit_index, 1);
    assert_eq!(labels[2].payload.unit_total, 1);
    assert_eq!(labels[2].payload.order_unit_index, 3);

    // With no printer configured, the same dispatcher used by the app saves one PDF per cup.
    if crate::pdf_export::find_edge().is_some() {
        assert_eq!(manager.label_printer_name().expect("printer setting"), None);
        let folder = temp_dir.path().join("TemLy");
        for job in &labels {
            crate::cup_printing::send(&manager, &folder, job).expect("save cup PDF");
        }
        let files: Vec<_> = std::fs::read_dir(&folder)
            .expect("PDF folder")
            .map(|item| item.expect("PDF entry").path())
            .collect();
        assert_eq!(files.len(), 3, "one PDF per paid cup");
        for path in &files {
            let bytes = std::fs::read(path).expect("read cup PDF");
            assert!(bytes.starts_with(b"%PDF-"));
            assert!(bytes[bytes.len().saturating_sub(64)..]
                .windows(5)
                .any(|tail| tail == b"%%EOF"));
        }
        let dispatched = manager
            .list_label_print_jobs_for_payment(&paid.payment_id)
            .expect("PDF status");
        assert!(dispatched
            .iter()
            .all(|job| job.dispatch_status == "PDF" && job.dispatch_attempt == 1));
    }

    // 3. Retry enqueue AND replay payment -> 0 duplicate labels
    let retried = manager
        .enqueue_label_jobs_for_payment(&paid.payment_id)
        .expect("retry enqueue idempotent");
    assert_eq!(retried.len(), 3);
    let replayed_payment = manager
        .confirm_cash_payment(pay_input)
        .expect("idempotent payment replay");
    assert_eq!(replayed_payment.label_count, Some(3));
    assert_eq!(
        manager.list_label_print_jobs(50).expect("all labels").len(),
        3
    );

    // 4. Editing menu & renaming/disabling table AFTER sale MUST NOT mutate label snapshots
    manager
        .update_product(UpdateProductInput {
            id: "coffee_01".to_string(),
            category_id: "coffee".to_string(),
            name: "Đen đá (Giá mới)".to_string(),
            base_price_vnd: 49_000,
            currency: "VND".to_string(),
            image_path: "images/coffee/den_da.jpg".to_string(),
            is_active: true,
            is_available: true,
        })
        .expect("update product after sale");
    manager
        .apply_dining_tables_snapshot(&[super::tables::DiningTable {
            table_id: "tbl_01".to_string(),
            table_code: "B01".to_string(),
            name: "Bàn VIP 99".to_string(),
            sort_order: 1,
            is_active: false,
            updated_at_epoch: 1_764_727_200,
        }])
        .expect("rename & disable table after sale");

    // Direct tampering on payload_json or DELETE MUST be blocked by SQLite trigger
    {
        let conn = manager.conn.lock().expect("lock");
        assert!(conn
            .execute(
                "UPDATE label_print_jobs SET payload_json = '{}' WHERE label_job_id = ?1",
                params![labels[0].label_job_id],
            )
            .is_err());
        assert!(conn
            .execute(
                "DELETE FROM label_print_jobs WHERE label_job_id = ?1",
                params![labels[0].label_job_id],
            )
            .is_err());
    }

    // 5. Mark previewed -> transitions ONLY to LABEL_PREVIEWED and persists across restart
    let previewed = manager
        .mark_label_job_previewed(&labels[0].label_job_id)
        .expect("mark previewed");
    assert_eq!(previewed.status, "LABEL_PREVIEWED");
    assert!(previewed.previewed_at.is_some());
    drop(manager);

    let reopened = StorageManager::open(StorageConfig::new(db_path)).expect("reopen storage");
    let reloaded_labels = reopened
        .list_label_print_jobs_for_payment(&paid.payment_id)
        .expect("reload labels after restart");
    assert_eq!(reloaded_labels.len(), 3);
    assert_eq!(reloaded_labels[0].status, "LABEL_PREVIEWED");
    assert_eq!(reloaded_labels[0].payload.product_name_snapshot, "Đen đá");
    assert_eq!(
        reloaded_labels[0].payload.service_label,
        "Tại quán · Bàn 01"
    );
}

#[test]
fn backup_destination_auto_creates_nested_directory_and_lists_backups() {
    let dir = TempDir::new().expect("temp dir");
    let db = dir.path().join("live.sqlite");
    let nested_backup_dir = dir.path().join("SecondaryDrive").join("BrewPOS-Backup");
    assert!(!nested_backup_dir.exists());

    let manager = StorageManager::open(StorageConfig::new(db)).expect("open live WAL database");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@123".into(),
        })
        .expect("login");

    let health = manager
        .configure_backup_destination(&admin.session_token, &nested_backup_dir)
        .expect("configure auto-created destination");
    assert!(nested_backup_dir.is_dir());
    let dest = health.destination.expect("configured destination path");
    assert!(!dest.starts_with(r"\\?\"));

    let manifest = manager
        .run_backup_now(&admin.session_token)
        .expect("run backup");
    let backups = manager
        .list_local_backups(&admin.session_token)
        .expect("list local backups");
    assert_eq!(backups.len(), 1);
    assert_eq!(backups[0].backup_id, manifest.backup_id);
    assert!(!backups[0].manifest_path.starts_with(r"\\?\"));
    assert!(std::path::Path::new(&backups[0].manifest_path).is_file());
    assert!(std::path::Path::new(&backups[0].database_path).is_file());
}

#[test]
fn catalog_accepts_offline_raster_data_url_and_rejects_svg() {
    let dir = TempDir::new().expect("temp dir");
    let manager =
        StorageManager::open(StorageConfig::new(dir.path().join("catalog.sqlite"))).expect("open");

    let created = manager
        .create_product(CreateProductInput {
            id: "custom_latte_upload".into(),
            category_id: "coffee".into(),
            name: "Latte Tùy Chỉnh".into(),
            base_price_vnd: 48_000,
            currency: "VND".into(),
            image_path: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD=".into(),
            image_width: 360,
            image_height: 360,
            image_source: "pos_upload".into(),
            ai_generated: false,
            is_active: true,
            is_available: true,
            sort_order: 99,
        })
        .expect("create product with uploaded data url");
    assert_eq!(created.id, "custom_latte_upload");

    let rejected = manager.create_product(CreateProductInput {
        id: "custom_svg_rejected".into(),
        category_id: "coffee".into(),
        name: "SVG Bị Chặn".into(),
        base_price_vnd: 30_000,
        currency: "VND".into(),
        image_path: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=".into(),
        image_width: 360,
        image_height: 360,
        image_source: "pos_upload".into(),
        ai_generated: false,
        is_active: true,
        is_available: true,
        sort_order: 100,
    });
    assert!(rejected.is_err());
}

#[test]
fn v16_keeps_closed_v15_orders_and_blocks_new_mixed_zero_sales() {
    let mut db = Connection::open_in_memory().expect("open fixture");
    run_migrations_with_specs(&mut db, &MIGRATIONS[..15]).expect("install v15");
    db.execute_batch("
        INSERT INTO loyalty_customers(customer_id,phone_e164,created_by)
            VALUES ('customer-test','+84900000000','fixture');
        INSERT INTO loyalty_rule_cache(rule_version,earn_unit_vnd,point_value_vnd,min_redeem_points,max_redeem_percent,expiry_months)
            VALUES (1,10000,500,20,100,12);
    ").expect("seed customer and rule");
    for id in ["closed-v15", "open-v15"] {
        db.execute("INSERT INTO orders(order_id,order_code,status,revision,currency,line_count,total_quantity,subtotal_vnd,discount_vnd,total_vnd,note)
            VALUES (?1,?1,'OPEN',1,'VND',1,1,30000,30000,0,'')", [id]).unwrap();
        db.execute("INSERT INTO order_loyalty(order_id,customer_id,base_discount_vnd,redeem_points,redeem_value_vnd,rule_version)
            VALUES (?1,'customer-test',10000,40,20000,1)", [id]).unwrap();
        db.execute("INSERT INTO zero_total_sales(order_id,event_id,idempotency_key,request_hash,payload_hash,payload_json)
            VALUES (?1,?1,?1,?2,?2,'{}')", params![id, "a".repeat(64)]).unwrap();
    }
    let close = "UPDATE orders SET status='PAID',revision=revision+1 WHERE order_id=?1";
    db.execute(close, ["closed-v15"])
        .expect("v15 accepts mixed sale");
    run_migrations(&mut db).expect("upgrade from v15");
    let err = db
        .execute(close, ["open-v15"])
        .expect_err("mixed sale rejected");
    assert!(
        err.to_string()
            .contains("full redemption without promotions"),
        "{err}"
    );
    let history: Vec<(String, String, i64)> = db.prepare(
        "SELECT o.order_id,o.status,l.redeem_value_vnd FROM orders o JOIN order_loyalty l USING(order_id) ORDER BY o.order_id"
    ).unwrap().query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap().collect::<Result<_, _>>().unwrap();
    assert_eq!(
        history,
        vec![
            ("closed-v15".into(), "PAID".into(), 20000),
            ("open-v15".into(), "OPEN".into(), 20000)
        ]
    );
}

#[test]
fn backup_passphrase_persists_via_dpapi_across_restart_and_clears_on_disarm() {
    let dir = TempDir::new().expect("temp dir");
    let db = dir.path().join("live-dpapi.sqlite");
    let backup_dir = dir.path().join("backup-dpapi");
    std::fs::create_dir(&backup_dir).expect("backup directory");

    let passphrase = "set-once-recovery-phrase-2026";
    {
        let manager = StorageManager::open(StorageConfig::new(db.clone())).expect("open db");
        manager
            .bootstrap_admin(BootstrapAdminInput {
                staff_id: None,
                display_name: "Quản lý".into(),
                pin: "Admin@123".into(),
            })
            .expect("bootstrap");
        let admin = manager
            .login_staff(LoginInput {
                staff_id: "admin".into(),
                pin: "Admin@123".into(),
            })
            .expect("login");
        manager
            .configure_backup_destination(&admin.session_token, &backup_dir)
            .expect("configure");
        let armed = manager
            .arm_backup_encryption(&admin.session_token, passphrase)
            .expect("arm encryption once");
        assert!(armed.armed_for_this_launch);
        assert_eq!(armed.persisted_on_device, cfg!(windows));

        let dpapi_path =
            super::encrypted_backup::persisted_passphrase_path(&db).expect("dpapi path");
        if cfg!(windows) {
            assert!(dpapi_path.is_file());
            let protected = std::fs::read(&dpapi_path).expect("read dpapi file");
            assert!(
                !protected
                    .windows(passphrase.len())
                    .any(|w| w == passphrase.as_bytes()),
                "DPAPI file must never store plaintext passphrase"
            );
        }

        let conn = manager.conn.lock().expect("db lock");
        let leaked_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM app_metadata WHERE meta_value LIKE ?1",
                [format!("%{passphrase}%")],
                |row| row.get(0),
            )
            .expect("check app_metadata");
        assert_eq!(leaked_count, 0, "passphrase must never be stored in SQLite");
    }

    // Simulated app restart: manager opens again without calling arm_backup_encryption
    {
        let manager = StorageManager::open(StorageConfig::new(db.clone())).expect("reopen db");
        let admin = manager
            .login_staff(LoginInput {
                staff_id: "admin".into(),
                pin: "Admin@123".into(),
            })
            .expect("login after restart");
        let status = manager
            .backup_encryption_status(&admin.session_token)
            .expect("encryption status after restart");
        assert_eq!(status.armed_for_this_launch, cfg!(windows));
        assert_eq!(status.persisted_on_device, cfg!(windows));

        if cfg!(windows) {
            let manifest = manager
                .run_backup_now(&admin.session_token)
                .expect("auto-encrypted backup");
            let encrypted = backup_dir
                .join(&manifest.file_name)
                .with_extension("sqlite.enc");
            assert!(
                encrypted.is_file(),
                "backup should auto-encrypt across restart"
            );
            super::encrypted_backup::check_backup_passphrase(&encrypted, passphrase)
                .expect("encrypted backup matches persisted passphrase");
        }

        let disarmed = manager
            .disarm_backup_encryption(&admin.session_token)
            .expect("disarm encryption");
        assert!(!disarmed.armed_for_this_launch);
        assert!(!disarmed.persisted_on_device);
        let dpapi_path =
            super::encrypted_backup::persisted_passphrase_path(&db).expect("dpapi path");
        assert!(!dpapi_path.exists());
    }

    // Confirm disarm survives restart too
    {
        let manager = StorageManager::open(StorageConfig::new(db)).expect("reopen disarmed db");
        let admin = manager
            .login_staff(LoginInput {
                staff_id: "admin".into(),
                pin: "Admin@123".into(),
            })
            .expect("login after disarm restart");
        let status = manager
            .backup_encryption_status(&admin.session_token)
            .expect("status after disarm restart");
        assert!(!status.armed_for_this_launch);
        assert!(!status.persisted_on_device);
    }
}

#[test]
fn admin_can_delete_staff_safely_preserving_audit_and_blocking_self_or_open_shift() {
    let dir = TempDir::new().expect("temp dir");
    let db = dir.path().join("staff-delete.sqlite");
    let manager = StorageManager::open(StorageConfig::new(db)).expect("open");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin".into()),
            display_name: "Chủ quán".into(),
            pin: "Admin@1234".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@1234".into(),
        })
        .expect("admin login");
    manager
        .create_staff_account(
            &admin.session_token,
            CreateStaffInput {
                staff_id: "nv01".into(),
                display_name: "Thu ngân 01".into(),
                role: "STAFF".into(),
                pin: "Staff@1234".into(),
            },
        )
        .expect("create staff");
    let nv = manager
        .login_staff(LoginInput {
            staff_id: "nv01".into(),
            pin: "Staff@1234".into(),
        })
        .expect("nv login");

    // Non-admin cannot delete
    assert!(matches!(
        manager.delete_staff_account(
            &nv.session_token,
            DeleteStaffInput {
                staff_id: "admin".into(),
            }
        ),
        Err(StorageError::Unauthorized(_))
    ));
    // Self-delete blocked
    assert!(matches!(
        manager.delete_staff_account(
            &admin.session_token,
            DeleteStaffInput {
                staff_id: "admin".into(),
            }
        ),
        Err(StorageError::ValidationFailed(_))
    ));

    // Staff opening a shift cannot be deleted until shift closes
    let shift = manager
        .open_cash_shift_for_session(
            &nv.session_token,
            OpenCashShiftInput {
                handover: None,
                opening_float_vnd: 500_000,
                idempotency_key: "open-delete-block".into(),
                shift_type: Some("SANG".into()),
                planned_start_hm: Some("06:30".into()),
                planned_end_hm: Some("14:00".into()),
                opening_note: None,
            },
        )
        .expect("open shift");
    assert!(matches!(
        manager.delete_staff_account(
            &admin.session_token,
            DeleteStaffInput {
                staff_id: "nv01".into(),
            }
        ),
        Err(StorageError::ValidationFailed(_))
    ));
    let closed_shift = manager
        .close_cash_shift_for_session(
            &nv.session_token,
            CloseCashShiftInput {
                reviewed_expected_vnd: None,
                shift_id: shift.shift_id.clone(),
                counted_cash_vnd: 500_000,
                note: "Bàn giao".into(),
                idempotency_key: "close-delete-unblock".into(),
            },
        )
        .expect("close shift");
    assert_eq!(closed_shift.status, "SHIFT_CLOSED");

    // Safe delete succeeds after shift closes
    manager
        .delete_staff_account(
            &admin.session_token,
            DeleteStaffInput {
                staff_id: "nv01".into(),
            },
        )
        .expect("delete staff");

    // Hidden from both login list & admin staff list
    let staff_list = manager
        .list_staff_accounts(&admin.session_token)
        .expect("list staff");
    assert!(!staff_list.iter().any(|s| s.staff_id == "nv01"));
    let login_list = manager.list_login_accounts().expect("list login");
    assert!(!login_list.iter().any(|s| s.staff_id == "nv01"));

    // Existing session is invalidated and login fails
    assert!(matches!(
        manager.require_role(&nv.session_token, "STAFF"),
        Err(StorageError::Unauthorized(_))
    ));
    assert!(matches!(
        manager.login_staff(LoginInput {
            staff_id: "nv01".into(),
            pin: "Staff@1234".into(),
        }),
        Err(StorageError::Unauthorized(_))
    ));

    // Audit & closed shift history preserved in SQLite
    let reopened = manager
        .get_cash_shift_summary(&shift.shift_id)
        .expect("shift summary preserved");
    assert_eq!(reopened.shift.status, "SHIFT_CLOSED");
}

#[test]
fn sample_cleanup_stale_check_ignores_saved_recipes() {
    let dir = TempDir::new().expect("temp dir");
    let manager =
        StorageManager::open(StorageConfig::new(dir.path().join("live.sqlite"))).expect("open");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: None,
            display_name: "Quản lý".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin".into(),
            pin: "Admin@123".into(),
        })
        .expect("login")
        .session_token;
    let saved = manager
        .save_workspace_ops_data(
            &admin,
            SaveWorkspaceOpsInput {
                expected: None,
                inventory: Some(serde_json::json!([{"id": "inv-1"}])),
                movements: Some(serde_json::json!([])),
                expenses: Some(serde_json::json!([])),
                recipes: Some(serde_json::json!([{"productId": "p-1", "lines": []}])),
            },
        )
        .expect("save with recipes");
    // The cleanup sends only the three lists it reviewed, so `recipes` arrives as None.
    let expected = WorkspaceOpsSnapshot {
        recipes: None,
        ..saved.clone()
    };
    let cleaned = manager
        .save_workspace_ops_data(
            &admin,
            SaveWorkspaceOpsInput {
                expected: Some(expected),
                inventory: Some(serde_json::json!([])),
                movements: None,
                expenses: None,
                recipes: None,
            },
        )
        .expect("cleanup is not reported as stale");
    assert_eq!(cleaned.inventory, Some(serde_json::json!([])));
    assert_eq!(cleaned.recipes, saved.recipes, "recipes are kept");
}

#[test]
fn push_workspace_inventory_and_recipes_dedups_and_syncs_changes() {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    let dir = TempDir::new().expect("temp dir");
    let manager =
        StorageManager::open(StorageConfig::new(dir.path().join("inv-sync.sqlite"))).expect("open");
    manager
        .bootstrap_admin(BootstrapAdminInput {
            staff_id: Some("admin01".into()),
            display_name: "Quản trị".into(),
            pin: "Admin@123".into(),
        })
        .expect("bootstrap");
    let admin = manager
        .login_staff(LoginInput {
            staff_id: "admin01".into(),
            pin: "Admin@123".into(),
        })
        .expect("login")
        .session_token;

    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let addr = listener.local_addr().expect("addr");
    let captured: Arc<Mutex<Vec<(String, String)>>> = Arc::new(Mutex::new(Vec::new()));
    let captured_ref = Arc::clone(&captured);

    let handle = std::thread::spawn(move || {
        for _ in 0..3 {
            let (mut stream, _) = listener.accept().expect("accept");
            let mut buf = Vec::new();
            let mut tmp = [0u8; 4096];
            let header_end;
            loop {
                let n = stream.read(&mut tmp).expect("read");
                if n == 0 {
                    header_end = buf.len();
                    break;
                }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    header_end = pos + 4;
                    break;
                }
            }
            let headers = String::from_utf8_lossy(&buf[..header_end]).to_string();
            let content_len: usize = headers
                .lines()
                .find_map(|line| {
                    let (k, v) = line.split_once(':')?;
                    if k.trim().eq_ignore_ascii_case("content-length") {
                        v.trim().parse().ok()
                    } else {
                        None
                    }
                })
                .unwrap_or(0);
            while buf.len() - header_end < content_len {
                let n = stream.read(&mut tmp).expect("read body");
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&tmp[..n]);
            }
            let body = String::from_utf8_lossy(&buf[header_end..header_end + content_len]).to_string();
            let req_line = headers.lines().next().unwrap_or_default().to_string();
            captured_ref.lock().unwrap().push((req_line, body));

            let resp = r#"{"status":"synced"}"#;
            let reply = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{resp}",
                resp.len()
            );
            stream.write_all(reply.as_bytes()).expect("write");
            stream.flush().expect("flush");
        }
    });

    let base_url = format!("http://{addr}");
    let token = "TEST_SYNC_TOKEN_0123456789abcdefghijklmnopq";

    // No workspace inventory/recipes saved yet -> 0 HTTP requests
    let empty_pushed = tauri::async_runtime::block_on(
        manager.push_workspace_inventory_and_recipes(&base_url, token, false),
    )
    .expect("empty push");
    assert!(!empty_pushed);
    assert_eq!(captured.lock().unwrap().len(), 0);

    // Save inventory + recipes -> 1st sync pushes
    manager
        .save_workspace_ops_data(
            &admin,
            SaveWorkspaceOpsInput {
                expected: None,
                inventory: Some(serde_json::json!([
                    {"id":"ing-cf","name":"Cà phê","category":"Cà phê & Trà","unit":"kg","currentStock":4.5,"maxStock":10,"lastUnitCostVnd":230000,"supplier":""}
                ])),
                movements: None,
                expenses: None,
                recipes: Some(serde_json::json!([
                    {"productId":"coffee_01","lines":[{"itemId":"ing-cf","quantity":20}]}
                ])),
            },
        )
        .expect("save workspace");

    let first = tauri::async_runtime::block_on(
        manager.push_workspace_inventory_and_recipes(&base_url, token, false),
    )
    .expect("first push");
    assert!(first);
    assert_eq!(captured.lock().unwrap().len(), 1);

    // Unchanged snapshot -> deduped (0 extra requests)
    let deduped = tauri::async_runtime::block_on(
        manager.push_workspace_inventory_and_recipes(&base_url, token, false),
    )
    .expect("dedup push");
    assert!(!deduped);
    assert_eq!(captured.lock().unwrap().len(), 1);

    // Modify stock -> pushes 2nd request
    manager
        .save_workspace_ops_data(
            &admin,
            SaveWorkspaceOpsInput {
                expected: None,
                inventory: Some(serde_json::json!([
                    {"id":"ing-cf","name":"Cà phê","category":"Cà phê & Trà","unit":"kg","currentStock":1.5,"maxStock":10,"lastUnitCostVnd":230000,"supplier":""}
                ])),
                movements: None,
                expenses: None,
                recipes: None,
            },
        )
        .expect("update stock");

    let second = tauri::async_runtime::block_on(
        manager.push_workspace_inventory_and_recipes(&base_url, token, false),
    )
    .expect("second push");
    assert!(second);

    // force = true pushes even when snapshot hash matches
    let forced = tauri::async_runtime::block_on(
        manager.push_workspace_inventory_and_recipes(&base_url, token, true),
    )
    .expect("forced push");
    assert!(forced);
    handle.join().expect("server thread");

    let calls = captured.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert!(calls[0].0.starts_with("POST /api/v1/devices/self/inventory "));
    let p1: serde_json::Value = serde_json::from_str(&calls[0].1).expect("p1");
    let p2: serde_json::Value = serde_json::from_str(&calls[1].1).expect("p2");
    assert_eq!(p1["inventory"][0]["currentStock"], 4.5);
    assert_eq!(p1["recipes"][0]["productId"], "coffee_01");
    assert_eq!(p2["inventory"][0]["currentStock"], 1.5);
}
