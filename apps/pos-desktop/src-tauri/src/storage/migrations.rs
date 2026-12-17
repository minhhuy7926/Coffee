use crate::storage::error::{map_rusqlite_error, StorageError};
use rusqlite::{params, Connection, TransactionBehavior};

pub const LATEST_SCHEMA_VERSION: i64 = 20;

#[derive(Debug, Clone, Copy)]
pub struct MigrationSpec {
    pub version: i64,
    pub name: &'static str,
    pub sql: &'static str,
}

pub const MIGRATION_001_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS app_metadata (
    meta_key TEXT PRIMARY KEY NOT NULL CHECK(length(trim(meta_key)) > 0),
    meta_value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE IF NOT EXISTS storage_probes (
    probe_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(probe_id)) > 0),
    label TEXT NOT NULL CHECK(length(trim(label)) > 0),
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE IF NOT EXISTS storage_probe_events (
    event_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(event_id)) > 0),
    probe_id TEXT NOT NULL REFERENCES storage_probes(probe_id) ON DELETE RESTRICT,
    sequence_no INTEGER NOT NULL CHECK(sequence_no >= 1),
    amount_vnd INTEGER NOT NULL CHECK(amount_vnd >= 0),
    status TEXT NOT NULL CHECK(status IN ('RECORDED', 'VERIFIED')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(probe_id, sequence_no)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_storage_probe_events_probe_id
    ON storage_probe_events(probe_id);
"#;

pub const MIGRATION_002_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS product_categories (
    category_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(category_id)) > 0),
    name TEXT NOT NULL CHECK(length(trim(name)) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order >= 0),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(name)
) STRICT;

CREATE TABLE IF NOT EXISTS products (
    product_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(product_id)) > 0),
    category_id TEXT NOT NULL REFERENCES product_categories(category_id) ON DELETE RESTRICT,
    name TEXT NOT NULL CHECK(length(trim(name)) > 0),
    base_price_vnd INTEGER NOT NULL CHECK(base_price_vnd > 0 AND base_price_vnd <= 1000000000),
    currency TEXT NOT NULL DEFAULT 'VND' CHECK(currency = 'VND'),
    image_path TEXT NOT NULL CHECK(length(trim(image_path)) > 0),
    image_width INTEGER NOT NULL DEFAULT 640 CHECK(image_width > 0),
    image_height INTEGER NOT NULL DEFAULT 640 CHECK(image_height > 0),
    image_source TEXT NOT NULL DEFAULT '',
    ai_generated INTEGER NOT NULL DEFAULT 0 CHECK(ai_generated IN (0, 1)),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
    is_available INTEGER NOT NULL DEFAULT 1 CHECK(is_available IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order >= 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX IF NOT EXISTS idx_products_category_id
    ON products(category_id);

CREATE INDEX IF NOT EXISTS idx_products_active_sort
    ON products(is_active, sort_order, product_id);

CREATE INDEX IF NOT EXISTS idx_product_categories_active_sort
    ON product_categories(is_active, sort_order, category_id);
"#;

pub const MIGRATION_003_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(order_id)) > 0),
    order_code TEXT NOT NULL UNIQUE CHECK(length(trim(order_code)) > 0),
    status TEXT NOT NULL CHECK(status IN ('DRAFT', 'OPEN', 'PAYMENT_PENDING', 'PAID', 'CANCELLED', 'REFUNDED')),
    revision INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
    currency TEXT NOT NULL DEFAULT 'VND' CHECK(currency = 'VND'),
    line_count INTEGER NOT NULL CHECK(line_count >= 0),
    total_quantity INTEGER NOT NULL CHECK(total_quantity >= 0),
    subtotal_vnd INTEGER NOT NULL CHECK(subtotal_vnd >= 0),
    discount_vnd INTEGER NOT NULL DEFAULT 0 CHECK(discount_vnd >= 0 AND discount_vnd <= subtotal_vnd),
    total_vnd INTEGER NOT NULL CHECK(total_vnd >= 0 AND total_vnd = subtotal_vnd - discount_vnd),
    note TEXT NOT NULL DEFAULT '',
    client_save_key TEXT UNIQUE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE IF NOT EXISTS order_lines (
    order_line_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(order_line_id)) > 0),
    order_id TEXT NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
    line_seq INTEGER NOT NULL CHECK(line_seq >= 1),
    product_id TEXT NOT NULL CHECK(length(trim(product_id)) > 0),
    product_name_snapshot TEXT NOT NULL CHECK(length(trim(product_name_snapshot)) > 0),
    image_src_snapshot TEXT NOT NULL DEFAULT '',
    base_price_snapshot_vnd INTEGER NOT NULL CHECK(base_price_snapshot_vnd > 0 AND base_price_snapshot_vnd <= 1000000000),
    size_id_snapshot TEXT,
    size_label_snapshot TEXT,
    size_adjustment_snapshot_vnd INTEGER NOT NULL DEFAULT 0 CHECK(size_adjustment_snapshot_vnd >= 0),
    modifier_total_snapshot_vnd INTEGER NOT NULL DEFAULT 0 CHECK(modifier_total_snapshot_vnd >= 0),
    unit_price_snapshot_vnd INTEGER NOT NULL CHECK(unit_price_snapshot_vnd > 0 AND unit_price_snapshot_vnd = base_price_snapshot_vnd + size_adjustment_snapshot_vnd + modifier_total_snapshot_vnd),
    quantity INTEGER NOT NULL CHECK(quantity >= 1 AND quantity <= 999),
    line_total_vnd INTEGER NOT NULL CHECK(line_total_vnd > 0 AND line_total_vnd = unit_price_snapshot_vnd * quantity),
    note TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 120),
    configuration_key TEXT NOT NULL CHECK(length(trim(configuration_key)) > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(order_id, line_seq)
) STRICT;

CREATE TABLE IF NOT EXISTS order_line_modifiers (
    order_line_modifier_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(order_line_modifier_id)) > 0),
    order_line_id TEXT NOT NULL REFERENCES order_lines(order_line_id) ON DELETE CASCADE,
    modifier_seq INTEGER NOT NULL CHECK(modifier_seq >= 1),
    modifier_id TEXT NOT NULL CHECK(length(trim(modifier_id)) > 0),
    group_id TEXT NOT NULL CHECK(length(trim(group_id)) > 0),
    name_snapshot TEXT NOT NULL CHECK(length(trim(name_snapshot)) > 0),
    price_snapshot_vnd INTEGER NOT NULL CHECK(price_snapshot_vnd >= 0 AND price_snapshot_vnd <= 1000000000),
    quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity >= 1),
    origin TEXT NOT NULL CHECK(origin IN ('SOURCE_DATA', 'DEMO_CONFIGURATION', 'PENDING_OWNER_DECISION')),
    UNIQUE(order_line_id, modifier_seq)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_orders_status_updated
    ON orders(status, updated_at DESC, order_code DESC);

CREATE INDEX IF NOT EXISTS idx_order_lines_order_id
    ON order_lines(order_id, line_seq);

CREATE INDEX IF NOT EXISTS idx_order_line_modifiers_line_id
    ON order_line_modifiers(order_line_id, modifier_seq);
"#;

pub const MIGRATION_004_SQL: &str = r#"
CREATE TABLE confirmed_payments (
    payment_id TEXT PRIMARY KEY NOT NULL,
    order_id TEXT NOT NULL UNIQUE REFERENCES orders(order_id),
    idempotency_key TEXT NOT NULL UNIQUE CHECK(length(trim(idempotency_key)) > 0),
    request_hash TEXT NOT NULL CHECK(length(request_hash) = 64),
    method TEXT NOT NULL CHECK(method IN ('CASH', 'BANK_TRANSFER_QR')),
    amount_vnd INTEGER NOT NULL CHECK(amount_vnd > 0 AND amount_vnd <= 1000000000),
    tendered_vnd INTEGER NOT NULL CHECK(tendered_vnd >= amount_vnd),
    change_vnd INTEGER NOT NULL CHECK(change_vnd = tendered_vnd - amount_vnd),
    status TEXT NOT NULL CHECK(status = 'CONFIRMED'),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TRIGGER confirmed_payment_no_update BEFORE UPDATE ON confirmed_payments
BEGIN SELECT RAISE(ABORT, 'confirmed payment is immutable'); END;
CREATE TRIGGER confirmed_payment_no_delete BEFORE DELETE ON confirmed_payments
BEGIN SELECT RAISE(ABORT, 'confirmed payment is immutable'); END;

CREATE TABLE financial_ledger_entries (
    event_id TEXT PRIMARY KEY NOT NULL,
    payment_id TEXT UNIQUE REFERENCES confirmed_payments(payment_id),
    order_id TEXT REFERENCES orders(order_id),
    shift_id TEXT,
    reference_event_id TEXT REFERENCES financial_ledger_entries(event_id),
    actor_id TEXT,
    reason TEXT,
    event_type TEXT NOT NULL CHECK(event_type IN ('CASH_SALE', 'QR_SALE', 'CASH_REFUND', 'QR_REFUND', 'CASH_IN', 'CASH_OUT', 'RECONCILIATION_ADJUSTMENT')),
    amount_vnd INTEGER NOT NULL CHECK(amount_vnd > 0 AND amount_vnd <= 1000000000),
    idempotency_key TEXT NOT NULL UNIQUE,
    payload_hash TEXT NOT NULL CHECK(length(payload_hash) = 64),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK(event_type NOT IN ('CASH_SALE', 'QR_SALE') OR (payment_id IS NOT NULL AND order_id IS NOT NULL)),
    CHECK(event_type NOT IN ('CASH_REFUND', 'QR_REFUND') OR (order_id IS NOT NULL AND reference_event_id IS NOT NULL))
) STRICT;

CREATE TRIGGER financial_ledger_no_update BEFORE UPDATE ON financial_ledger_entries
BEGIN SELECT RAISE(ABORT, 'financial ledger is append-only'); END;
CREATE TRIGGER financial_ledger_no_delete BEFORE DELETE ON financial_ledger_entries
BEGIN SELECT RAISE(ABORT, 'financial ledger is append-only'); END;

CREATE TABLE sync_outbox (
    event_id TEXT PRIMARY KEY NOT NULL REFERENCES financial_ledger_entries(event_id),
    idempotency_key TEXT NOT NULL UNIQUE,
    payload_hash TEXT NOT NULL CHECK(length(payload_hash) = 64),
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING_SYNC' CHECK(status IN ('PENDING_SYNC', 'FAILED_SYNC', 'CLOUD_ACKNOWLEDGED')),
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TRIGGER sync_outbox_payload_immutable BEFORE UPDATE OF event_id, idempotency_key, payload_hash, payload_json ON sync_outbox
BEGIN SELECT RAISE(ABORT, 'outbox event identity and payload are immutable'); END;

CREATE TRIGGER sync_outbox_no_delete BEFORE DELETE ON sync_outbox
BEGIN SELECT RAISE(ABORT, 'outbox event requires retained ACK history'); END;

CREATE TRIGGER paid_order_requires_financial_records BEFORE UPDATE OF status ON orders
WHEN NEW.status = 'PAID' AND OLD.status <> 'PAID'
BEGIN
    SELECT RAISE(ABORT, 'paid order requires matching payment, ledger, and outbox')
    WHERE NOT EXISTS (
        SELECT 1 FROM confirmed_payments p
        JOIN financial_ledger_entries l ON l.payment_id = p.payment_id AND l.order_id = p.order_id
        JOIN sync_outbox o ON o.event_id = l.event_id
        WHERE p.order_id = NEW.order_id AND p.amount_vnd = NEW.total_vnd
          AND l.amount_vnd = NEW.total_vnd AND l.payload_hash = o.payload_hash
    );
END;

CREATE TRIGGER no_paid_order_insert BEFORE INSERT ON orders
WHEN NEW.status = 'PAID'
BEGIN SELECT RAISE(ABORT, 'paid order must use financial transaction'); END;

CREATE TRIGGER no_unbacked_refund BEFORE UPDATE OF status ON orders
WHEN NEW.status = 'REFUNDED' AND OLD.status <> 'REFUNDED'
BEGIN SELECT RAISE(ABORT, 'refund requires compensating financial transaction'); END;

CREATE TRIGGER paid_order_no_total_change BEFORE UPDATE OF total_vnd, subtotal_vnd, discount_vnd ON orders
WHEN OLD.status = 'PAID'
BEGIN SELECT RAISE(ABORT, 'paid order totals are immutable'); END;

CREATE TRIGGER paid_order_no_update BEFORE UPDATE ON orders
WHEN OLD.status = 'PAID'
BEGIN SELECT RAISE(ABORT, 'paid order snapshot is immutable'); END;

CREATE TRIGGER paid_order_line_no_insert BEFORE INSERT ON order_lines
WHEN (SELECT status FROM orders WHERE order_id = NEW.order_id) = 'PAID'
BEGIN SELECT RAISE(ABORT, 'paid order lines are immutable'); END;
CREATE TRIGGER paid_order_line_no_update BEFORE UPDATE ON order_lines
WHEN (SELECT status FROM orders WHERE order_id = OLD.order_id) = 'PAID'
  OR (SELECT status FROM orders WHERE order_id = NEW.order_id) = 'PAID'
BEGIN SELECT RAISE(ABORT, 'paid order lines are immutable'); END;
CREATE TRIGGER paid_order_line_no_delete BEFORE DELETE ON order_lines
WHEN (SELECT status FROM orders WHERE order_id = OLD.order_id) = 'PAID'
BEGIN SELECT RAISE(ABORT, 'paid order lines are immutable'); END;

CREATE TRIGGER paid_order_modifier_no_insert BEFORE INSERT ON order_line_modifiers
WHEN (SELECT o.status FROM orders o JOIN order_lines l ON l.order_id = o.order_id WHERE l.order_line_id = NEW.order_line_id) = 'PAID'
BEGIN SELECT RAISE(ABORT, 'paid order modifiers are immutable'); END;
CREATE TRIGGER paid_order_modifier_no_update BEFORE UPDATE ON order_line_modifiers
WHEN (SELECT o.status FROM orders o JOIN order_lines l ON l.order_id = o.order_id WHERE l.order_line_id = OLD.order_line_id) = 'PAID'
  OR (SELECT o.status FROM orders o JOIN order_lines l ON l.order_id = o.order_id WHERE l.order_line_id = NEW.order_line_id) = 'PAID'
BEGIN SELECT RAISE(ABORT, 'paid order modifiers are immutable'); END;
CREATE TRIGGER paid_order_modifier_no_delete BEFORE DELETE ON order_line_modifiers
WHEN (SELECT o.status FROM orders o JOIN order_lines l ON l.order_id = o.order_id WHERE l.order_line_id = OLD.order_line_id) = 'PAID'
BEGIN SELECT RAISE(ABORT, 'paid order modifiers are immutable'); END;

CREATE INDEX idx_sync_outbox_status_created ON sync_outbox(status, created_at);
CREATE INDEX idx_financial_ledger_order ON financial_ledger_entries(order_id);
"#;

pub const MIGRATION_005_SQL: &str = r#"
CREATE TABLE cash_shifts (
    shift_id TEXT PRIMARY KEY NOT NULL,
    open_key TEXT NOT NULL UNIQUE,
    close_key TEXT UNIQUE,
    status TEXT NOT NULL CHECK(status IN ('SHIFT_OPEN', 'SHIFT_CLOSED')),
    opening_float_vnd INTEGER NOT NULL CHECK(opening_float_vnd >= 0 AND opening_float_vnd <= 1000000000),
    expected_cash_vnd INTEGER CHECK(expected_cash_vnd >= 0),
    counted_cash_vnd INTEGER CHECK(counted_cash_vnd >= 0),
    variance_vnd INTEGER,
    close_note TEXT NOT NULL DEFAULT '',
    opened_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    closed_at TEXT,
    CHECK((status = 'SHIFT_OPEN' AND close_key IS NULL AND expected_cash_vnd IS NULL AND counted_cash_vnd IS NULL AND variance_vnd IS NULL AND closed_at IS NULL)
       OR (status = 'SHIFT_CLOSED' AND close_key IS NOT NULL AND expected_cash_vnd IS NOT NULL AND counted_cash_vnd IS NOT NULL AND variance_vnd IS NOT NULL AND closed_at IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX one_open_cash_shift ON cash_shifts(status) WHERE status = 'SHIFT_OPEN';
CREATE TRIGGER cash_shift_no_delete BEFORE DELETE ON cash_shifts
BEGIN SELECT RAISE(ABORT, 'cash shift history is immutable'); END;
CREATE TRIGGER cash_shift_closed_no_update BEFORE UPDATE ON cash_shifts
WHEN OLD.status = 'SHIFT_CLOSED'
BEGIN SELECT RAISE(ABORT, 'closed cash shift is immutable'); END;
CREATE TRIGGER cash_shift_open_identity_immutable BEFORE UPDATE OF shift_id, open_key, opening_float_vnd, opened_at ON cash_shifts
BEGIN SELECT RAISE(ABORT, 'cash shift opening record is immutable'); END;
CREATE TRIGGER ledger_requires_open_shift BEFORE INSERT ON financial_ledger_entries
WHEN NEW.shift_id IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'ledger event requires an open cash shift')
    WHERE NOT EXISTS (SELECT 1 FROM cash_shifts WHERE shift_id = NEW.shift_id AND status = 'SHIFT_OPEN');
END;
"#;

pub const MIGRATION_006_SQL: &str = r#"
CREATE TABLE staff_accounts (
    staff_id TEXT PRIMARY KEY NOT NULL,
    display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 80),
    role TEXT NOT NULL CHECK(role IN ('STAFF', 'ADMIN')),
    pin_hash TEXT NOT NULL,
    failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK(failed_attempts >= 0),
    locked_until INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE staff_auth_audit (
    audit_id TEXT PRIMARY KEY NOT NULL,
    staff_id TEXT REFERENCES staff_accounts(staff_id),
    event_type TEXT NOT NULL CHECK(event_type IN ('BOOTSTRAP_ADMIN', 'CREATE_STAFF', 'LOGIN_OK', 'LOGIN_DENIED', 'LOCKED', 'LOGOUT', 'ACCESS_DENIED')),
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TRIGGER staff_auth_audit_no_update BEFORE UPDATE ON staff_auth_audit
BEGIN SELECT RAISE(ABORT, 'staff auth audit is append-only'); END;
CREATE TRIGGER staff_auth_audit_no_delete BEFORE DELETE ON staff_auth_audit
BEGIN SELECT RAISE(ABORT, 'staff auth audit is append-only'); END;
"#;

pub const MIGRATION_007_SQL: &str = r#"
CREATE TABLE print_jobs (
    print_job_id TEXT PRIMARY KEY NOT NULL,
    order_id TEXT NOT NULL REFERENCES orders(order_id),
    payment_id TEXT NOT NULL REFERENCES confirmed_payments(payment_id),
    job_type TEXT NOT NULL CHECK(job_type IN ('AUTO_RECEIPT', 'REPRINT')),
    copy_number INTEGER NOT NULL CHECK(copy_number >= 0),
    paper_width_mm INTEGER NOT NULL CHECK(paper_width_mm IN (58, 80)),
    status TEXT NOT NULL DEFAULT 'PRINT_PENDING' CHECK(status IN ('PRINT_PENDING', 'PRINTING', 'PRINTED', 'PRINT_FAILED', 'PRINT_UNKNOWN')),
    idempotency_key TEXT NOT NULL UNIQUE,
    requested_by TEXT NOT NULL DEFAULT '',
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK((job_type = 'AUTO_RECEIPT' AND copy_number = 0)
       OR (job_type = 'REPRINT' AND copy_number > 0))
) STRICT;

CREATE UNIQUE INDEX one_auto_receipt_per_payment ON print_jobs(payment_id) WHERE job_type = 'AUTO_RECEIPT';
CREATE INDEX idx_print_jobs_status_created ON print_jobs(status, created_at);
CREATE TRIGGER print_job_identity_immutable BEFORE UPDATE OF print_job_id, order_id, payment_id, job_type, copy_number, idempotency_key ON print_jobs
BEGIN SELECT RAISE(ABORT, 'print job identity is immutable'); END;
CREATE TRIGGER print_job_no_delete BEFORE DELETE ON print_jobs
BEGIN SELECT RAISE(ABORT, 'print job history is retained'); END;

CREATE TABLE print_audit (
    audit_id TEXT PRIMARY KEY NOT NULL,
    print_job_id TEXT NOT NULL REFERENCES print_jobs(print_job_id),
    order_id TEXT NOT NULL REFERENCES orders(order_id),
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('REPRINT_REQUESTED', 'DISPATCH_FAILED', 'DISPATCHED', 'RECOVERED_UNKNOWN')),
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER print_audit_no_update BEFORE UPDATE ON print_audit
BEGIN SELECT RAISE(ABORT, 'print audit is append-only'); END;
CREATE TRIGGER print_audit_no_delete BEFORE DELETE ON print_audit
BEGIN SELECT RAISE(ABORT, 'print audit is append-only'); END;
"#;

pub const MIGRATION_008_SQL: &str = r#"
ALTER TABLE sync_outbox ADD COLUMN next_retry_at_ms INTEGER NOT NULL DEFAULT 0 CHECK(next_retry_at_ms >= 0);
ALTER TABLE sync_outbox ADD COLUMN last_error TEXT NOT NULL DEFAULT '';
ALTER TABLE sync_outbox ADD COLUMN ack_at TEXT;
ALTER TABLE sync_outbox ADD COLUMN ack_payload_hash TEXT CHECK(ack_payload_hash IS NULL OR length(ack_payload_hash) = 64);
ALTER TABLE sync_outbox ADD COLUMN manual_resolution_required INTEGER NOT NULL DEFAULT 0 CHECK(manual_resolution_required IN (0, 1));
CREATE INDEX idx_sync_outbox_retry ON sync_outbox(status, manual_resolution_required, next_retry_at_ms, created_at);

CREATE TABLE sync_reconciliation_alerts (
    event_id TEXT PRIMARY KEY NOT NULL REFERENCES sync_outbox(event_id),
    reason TEXT NOT NULL CHECK(length(trim(reason)) > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER sync_reconciliation_alert_no_update BEFORE UPDATE ON sync_reconciliation_alerts
BEGIN SELECT RAISE(ABORT, 'sync alert is append-only'); END;
CREATE TRIGGER sync_reconciliation_alert_no_delete BEFORE DELETE ON sync_reconciliation_alerts
BEGIN SELECT RAISE(ABORT, 'sync alert is append-only'); END;
"#;

pub const MIGRATION_009_SQL: &str = r#"
CREATE TABLE menu_cache_state (
    singleton_id INTEGER PRIMARY KEY NOT NULL CHECK(singleton_id = 1),
    applied_revision INTEGER NOT NULL DEFAULT 0 CHECK(applied_revision >= 0),
    last_checked_at TEXT,
    last_error TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT INTO menu_cache_state (singleton_id, applied_revision) VALUES (1, 0);

CREATE TABLE menu_revision_log (
    revision INTEGER PRIMARY KEY NOT NULL CHECK(revision > 0),
    payload_hash TEXT NOT NULL CHECK(length(payload_hash) = 64),
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER menu_revision_log_no_update BEFORE UPDATE ON menu_revision_log
BEGIN SELECT RAISE(ABORT, 'menu revision log is append-only'); END;
CREATE TRIGGER menu_revision_log_no_delete BEFORE DELETE ON menu_revision_log
BEGIN SELECT RAISE(ABORT, 'menu revision log is append-only'); END;
"#;

pub const MIGRATION_010_SQL: &str = r#"
CREATE TABLE product_variants (
    variant_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(variant_id)) > 0),
    product_id TEXT NOT NULL REFERENCES products(product_id) ON DELETE RESTRICT,
    name TEXT NOT NULL CHECK(length(trim(name)) > 0),
    price_adjustment_vnd INTEGER NOT NULL CHECK(price_adjustment_vnd BETWEEN 0 AND 1000000000),
    is_active INTEGER NOT NULL CHECK(is_active IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX idx_product_variants_product ON product_variants(product_id, variant_id);
"#;

pub const MIGRATION_011_SQL: &str = r#"
CREATE TABLE refund_actions (
    event_id TEXT PRIMARY KEY NOT NULL REFERENCES financial_ledger_entries(event_id),
    order_id TEXT NOT NULL REFERENCES orders(order_id),
    idempotency_key TEXT NOT NULL UNIQUE,
    request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
    actor_id TEXT NOT NULL REFERENCES staff_accounts(staff_id),
    reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 256),
    amount_vnd INTEGER NOT NULL CHECK(amount_vnd > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER refund_actions_no_update BEFORE UPDATE ON refund_actions
BEGIN SELECT RAISE(ABORT, 'refund audit is append-only'); END;
CREATE TRIGGER refund_actions_no_delete BEFORE DELETE ON refund_actions
BEGIN SELECT RAISE(ABORT, 'refund audit is append-only'); END;

DROP TRIGGER no_unbacked_refund;
CREATE TRIGGER no_unbacked_refund BEFORE UPDATE OF status ON orders
WHEN NEW.status='REFUNDED' AND OLD.status<>'REFUNDED'
BEGIN
    SELECT RAISE(ABORT, 'refund requires full compensating ledger and outbox')
    WHERE COALESCE((SELECT SUM(amount_vnd) FROM financial_ledger_entries
                    WHERE order_id=NEW.order_id AND event_type IN ('CASH_REFUND','QR_REFUND')),0) <> OLD.total_vnd
       OR EXISTS (SELECT 1 FROM financial_ledger_entries l
                  LEFT JOIN sync_outbox x ON x.event_id=l.event_id
                  WHERE l.order_id=NEW.order_id AND l.event_type IN ('CASH_REFUND','QR_REFUND')
                    AND x.event_id IS NULL);
END;

DROP TRIGGER paid_order_no_update;
CREATE TRIGGER paid_order_no_update BEFORE UPDATE ON orders
WHEN OLD.status='PAID' AND NOT (
    NEW.status='REFUNDED' AND NEW.revision=OLD.revision+1
    AND NEW.order_id=OLD.order_id AND NEW.order_code=OLD.order_code
    AND NEW.currency=OLD.currency AND NEW.line_count=OLD.line_count
    AND NEW.total_quantity=OLD.total_quantity AND NEW.subtotal_vnd=OLD.subtotal_vnd
    AND NEW.discount_vnd=OLD.discount_vnd AND NEW.total_vnd=OLD.total_vnd
    AND NEW.note=OLD.note AND NEW.client_save_key IS OLD.client_save_key
    AND NEW.created_at=OLD.created_at
)
BEGIN SELECT RAISE(ABORT, 'paid order snapshot is immutable'); END;
"#;

pub const MIGRATION_012_SQL: &str = r#"
CREATE TABLE manual_qr_confirmations (
    payment_id TEXT PRIMARY KEY NOT NULL REFERENCES confirmed_payments(payment_id),
    order_id TEXT NOT NULL REFERENCES orders(order_id),
    actor_id TEXT NOT NULL REFERENCES staff_accounts(staff_id),
    bank_reference TEXT NOT NULL UNIQUE CHECK(length(trim(bank_reference)) BETWEEN 4 AND 128),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER manual_qr_confirmations_no_update BEFORE UPDATE ON manual_qr_confirmations
BEGIN SELECT RAISE(ABORT, 'manual QR confirmation is append-only'); END;
CREATE TRIGGER manual_qr_confirmations_no_delete BEFORE DELETE ON manual_qr_confirmations
BEGIN SELECT RAISE(ABORT, 'manual QR confirmation is append-only'); END;
"#;

pub const MIGRATION_013_SQL: &str = r#"
ALTER TABLE cash_shifts ADD COLUMN shift_code TEXT NOT NULL DEFAULT '';
ALTER TABLE cash_shifts ADD COLUMN shift_type TEXT NOT NULL DEFAULT 'KHAC' CHECK(shift_type IN ('SANG', 'CHIEU', 'TOI', 'KHAC'));
ALTER TABLE cash_shifts ADD COLUMN planned_start_hm TEXT NOT NULL DEFAULT '';
ALTER TABLE cash_shifts ADD COLUMN planned_end_hm TEXT NOT NULL DEFAULT '';
ALTER TABLE cash_shifts ADD COLUMN crosses_midnight INTEGER NOT NULL DEFAULT 0 CHECK(crosses_midnight IN (0, 1));
ALTER TABLE cash_shifts ADD COLUMN opened_by_staff_id TEXT REFERENCES staff_accounts(staff_id);
ALTER TABLE cash_shifts ADD COLUMN opened_by_name_snapshot TEXT NOT NULL DEFAULT '';
ALTER TABLE cash_shifts ADD COLUMN current_staff_id TEXT REFERENCES staff_accounts(staff_id);
ALTER TABLE cash_shifts ADD COLUMN current_staff_name_snapshot TEXT NOT NULL DEFAULT '';
ALTER TABLE cash_shifts ADD COLUMN reference_shift_id TEXT REFERENCES cash_shifts(shift_id);
ALTER TABLE cash_shifts ADD COLUMN reference_handover_vnd INTEGER CHECK(reference_handover_vnd IS NULL OR reference_handover_vnd >= 0);
ALTER TABLE cash_shifts ADD COLUMN opening_variance_vnd INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cash_shifts ADD COLUMN opening_note TEXT NOT NULL DEFAULT '';
ALTER TABLE cash_shifts ADD COLUMN needs_admin_review INTEGER NOT NULL DEFAULT 0 CHECK(needs_admin_review IN (0, 1));
ALTER TABLE cash_shifts ADD COLUMN closed_by_staff_id TEXT REFERENCES staff_accounts(staff_id);
ALTER TABLE cash_shifts ADD COLUMN closed_by_name_snapshot TEXT NOT NULL DEFAULT '';

CREATE TRIGGER cash_shift_opening_meta_immutable
BEFORE UPDATE OF shift_code, shift_type, planned_start_hm, planned_end_hm, crosses_midnight,
                 opened_by_staff_id, opened_by_name_snapshot, reference_shift_id,
                 reference_handover_vnd, opening_variance_vnd, opening_note
ON cash_shifts
BEGIN
    SELECT RAISE(ABORT, 'cash shift opening audit metadata is immutable');
END;

CREATE TABLE cash_shift_handovers (
    handover_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(handover_id)) > 0),
    shift_id TEXT NOT NULL REFERENCES cash_shifts(shift_id),
    idempotency_key TEXT NOT NULL UNIQUE CHECK(length(trim(idempotency_key)) BETWEEN 1 AND 128),
    from_staff_id TEXT REFERENCES staff_accounts(staff_id),
    from_staff_name_snapshot TEXT NOT NULL DEFAULT '',
    to_staff_id TEXT NOT NULL REFERENCES staff_accounts(staff_id),
    to_staff_name_snapshot TEXT NOT NULL CHECK(length(trim(to_staff_name_snapshot)) BETWEEN 1 AND 80),
    expected_cash_vnd INTEGER NOT NULL CHECK(expected_cash_vnd >= 0),
    counted_cash_vnd INTEGER NOT NULL CHECK(counted_cash_vnd >= 0),
    variance_vnd INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    needs_admin_review INTEGER NOT NULL DEFAULT 0 CHECK(needs_admin_review IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX idx_cash_shift_handovers_shift ON cash_shift_handovers(shift_id, created_at);
CREATE TRIGGER cash_shift_handovers_no_update BEFORE UPDATE ON cash_shift_handovers
BEGIN SELECT RAISE(ABORT, 'cash shift handovers are append-only'); END;
CREATE TRIGGER cash_shift_handovers_no_delete BEFORE DELETE ON cash_shift_handovers
BEGIN SELECT RAISE(ABORT, 'cash shift handovers are append-only'); END;
"#;

pub const MIGRATION_014_SQL: &str = r#"
CREATE TABLE dining_tables_cache (
    table_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(table_id)) BETWEEN 1 AND 64),
    table_code TEXT NOT NULL UNIQUE CHECK(length(trim(table_code)) BETWEEN 1 AND 32),
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 60),
    sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order >= 0),
    is_active INTEGER NOT NULL CHECK(is_active IN (0, 1)),
    updated_at_epoch INTEGER NOT NULL DEFAULT 0 CHECK(updated_at_epoch >= 0),
    synced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX idx_dining_tables_cache_sort ON dining_tables_cache(sort_order ASC, table_code ASC);

CREATE TABLE table_cache_state (
    singleton_id INTEGER PRIMARY KEY CHECK(singleton_id = 1),
    last_checked_at TEXT,
    last_synced_at TEXT,
    last_error TEXT NOT NULL DEFAULT ''
) STRICT;

INSERT INTO table_cache_state (singleton_id) VALUES (1);

ALTER TABLE orders ADD COLUMN service_mode TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK(service_mode IN ('DINE_IN', 'TAKEAWAY', 'UNKNOWN'));
ALTER TABLE orders ADD COLUMN table_id TEXT;
ALTER TABLE orders ADD COLUMN table_name_snapshot TEXT NOT NULL DEFAULT '';

INSERT OR REPLACE INTO app_metadata (meta_key, meta_value)
SELECT 'label_queue_cutoff_payment_rowid',
       CAST(COALESCE(MAX(rowid), 0) AS TEXT)
FROM confirmed_payments;

CREATE TABLE label_print_jobs (
    label_job_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(label_job_id)) > 0),
    payment_id TEXT NOT NULL REFERENCES confirmed_payments(payment_id) ON DELETE RESTRICT,
    order_id TEXT NOT NULL REFERENCES orders(order_id) ON DELETE RESTRICT,
    order_line_id TEXT NOT NULL REFERENCES order_lines(order_line_id) ON DELETE RESTRICT,
    unit_index INTEGER NOT NULL CHECK(unit_index >= 1),
    unit_total INTEGER NOT NULL CHECK(unit_total >= 1),
    idempotency_key TEXT NOT NULL UNIQUE CHECK(length(trim(idempotency_key)) BETWEEN 1 AND 192),
    status TEXT NOT NULL DEFAULT 'LABEL_PENDING_PREVIEW' CHECK(status IN ('LABEL_PENDING_PREVIEW', 'LABEL_PREVIEWED', 'LABEL_ERROR')),
    label_width_mm INTEGER NOT NULL DEFAULT 50 CHECK(label_width_mm = 50),
    label_height_mm INTEGER NOT NULL DEFAULT 30 CHECK(label_height_mm = 30),
    payload_json TEXT NOT NULL CHECK(length(payload_json) > 2),
    last_error TEXT NOT NULL DEFAULT '',
    previewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(payment_id, order_line_id, unit_index)
) STRICT;

CREATE INDEX idx_label_print_jobs_created ON label_print_jobs(created_at DESC);
CREATE INDEX idx_label_print_jobs_payment ON label_print_jobs(payment_id, unit_index ASC);

CREATE TRIGGER label_print_jobs_payload_immutable
BEFORE UPDATE OF payment_id, order_id, order_line_id, unit_index, unit_total, idempotency_key,
                 label_width_mm, label_height_mm, payload_json
ON label_print_jobs
BEGIN
    SELECT RAISE(ABORT, 'label snapshot payload is immutable');
END;

CREATE TRIGGER label_print_jobs_no_delete
BEFORE DELETE ON label_print_jobs
BEGIN
    SELECT RAISE(ABORT, 'label print queue is append-only');
END;
"#;

pub const MIGRATION_015_SQL: &str = r#"
CREATE TABLE loyalty_customers (
    customer_id TEXT PRIMARY KEY NOT NULL CHECK(length(customer_id) BETWEEN 8 AND 64),
    phone_e164 TEXT NOT NULL UNIQUE CHECK(length(phone_e164) = 12 AND phone_e164 GLOB '+84[35789][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
    display_name TEXT CHECK(display_name IS NULL OR length(display_name) BETWEEN 1 AND 60),
    marketing_consent INTEGER NOT NULL DEFAULT 0 CHECK(marketing_consent IN (0, 1)),
    created_by TEXT NOT NULL,
    created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE loyalty_rule_cache (
    rule_version INTEGER PRIMARY KEY NOT NULL CHECK(rule_version >= 1),
    earn_unit_vnd INTEGER NOT NULL CHECK(earn_unit_vnd BETWEEN 1000 AND 1000000),
    point_value_vnd INTEGER NOT NULL CHECK(point_value_vnd BETWEEN 1 AND 100000),
    min_redeem_points INTEGER NOT NULL CHECK(min_redeem_points BETWEEN 1 AND 100000),
    max_redeem_percent INTEGER NOT NULL CHECK(max_redeem_percent BETWEEN 0 AND 100),
    expiry_months INTEGER NOT NULL CHECK(expiry_months BETWEEN 0 AND 60),
    is_active INTEGER NOT NULL DEFAULT 0 CHECK(is_active IN (0, 1)),
    fetched_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE UNIQUE INDEX one_active_loyalty_rule ON loyalty_rule_cache(is_active) WHERE is_active = 1;

CREATE TABLE order_loyalty (
    order_id TEXT PRIMARY KEY NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
    customer_id TEXT NOT NULL REFERENCES loyalty_customers(customer_id) ON DELETE RESTRICT,
    redeem_points INTEGER NOT NULL DEFAULT 0 CHECK(redeem_points >= 0),
    redeem_value_vnd INTEGER NOT NULL DEFAULT 0 CHECK(redeem_value_vnd >= 0),
    base_discount_vnd INTEGER NOT NULL DEFAULT 0 CHECK(base_discount_vnd >= 0),
    rule_version INTEGER REFERENCES loyalty_rule_cache(rule_version),
    CHECK((redeem_points = 0 AND redeem_value_vnd = 0) OR (redeem_points > 0 AND redeem_value_vnd > 0 AND rule_version IS NOT NULL))
) STRICT;
CREATE TRIGGER order_loyalty_paid_no_update BEFORE UPDATE ON order_loyalty
WHEN (SELECT status FROM orders WHERE order_id = OLD.order_id) IN ('PAID', 'REFUNDED')
BEGIN SELECT RAISE(ABORT, 'paid order loyalty is immutable'); END;
CREATE TRIGGER order_loyalty_paid_no_delete BEFORE DELETE ON order_loyalty
WHEN (SELECT status FROM orders WHERE order_id = OLD.order_id) IN ('PAID', 'REFUNDED')
BEGIN SELECT RAISE(ABORT, 'paid order loyalty is immutable'); END;

CREATE TABLE loyalty_ledger (
    entry_id TEXT PRIMARY KEY NOT NULL CHECK(length(entry_id) BETWEEN 8 AND 128),
    customer_id TEXT NOT NULL REFERENCES loyalty_customers(customer_id),
    kind TEXT NOT NULL CHECK(kind IN ('EARN','REVERSE','REDEEM','REDEEM_REVERSE')),
    points INTEGER NOT NULL CHECK(points <> 0 AND points BETWEEN -1000000 AND 1000000),
    order_id TEXT NOT NULL REFERENCES orders(order_id),
    reference_id TEXT,
    idempotency_key TEXT NOT NULL UNIQUE CHECK(length(idempotency_key) BETWEEN 4 AND 200),
    rule_version INTEGER REFERENCES loyalty_rule_cache(rule_version),
    actor_principal TEXT NOT NULL,
    occurred_at_epoch INTEGER NOT NULL DEFAULT (unixepoch()),
    CHECK((kind IN ('EARN','REDEEM_REVERSE') AND points > 0) OR (kind IN ('REVERSE','REDEEM') AND points < 0)),
    CHECK(kind NOT IN ('EARN','REDEEM') OR rule_version IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX one_loyalty_earn_per_order ON loyalty_ledger(order_id) WHERE kind='EARN';
CREATE UNIQUE INDEX one_loyalty_redeem_per_order ON loyalty_ledger(order_id) WHERE kind='REDEEM';
CREATE UNIQUE INDEX one_loyalty_redeem_reverse_per_order ON loyalty_ledger(order_id) WHERE kind='REDEEM_REVERSE';
CREATE INDEX idx_loyalty_ledger_customer ON loyalty_ledger(customer_id, occurred_at_epoch DESC);
CREATE TRIGGER loyalty_ledger_no_update BEFORE UPDATE ON loyalty_ledger
BEGIN SELECT RAISE(ABORT, 'loyalty ledger is append-only'); END;
CREATE TRIGGER loyalty_ledger_no_delete BEFORE DELETE ON loyalty_ledger
BEGIN SELECT RAISE(ABORT, 'loyalty ledger is append-only'); END;

CREATE TABLE loyalty_outbox (
    item_id TEXT PRIMARY KEY NOT NULL,
    item_kind TEXT NOT NULL CHECK(item_kind IN ('CUSTOMER','ENTRY')),
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','ACKNOWLEDGED','REJECTED','NEEDS_RECONCILIATION')),
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
    last_code TEXT NOT NULL DEFAULT '',
    created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX idx_loyalty_outbox_pending ON loyalty_outbox(status, item_kind, created_at_epoch);
CREATE TRIGGER loyalty_outbox_payload_immutable BEFORE UPDATE OF item_id, item_kind, payload_json ON loyalty_outbox
BEGIN SELECT RAISE(ABORT, 'loyalty outbox payload is immutable'); END;
CREATE TRIGGER loyalty_outbox_no_delete BEFORE DELETE ON loyalty_outbox
BEGIN SELECT RAISE(ABORT, 'loyalty outbox retains ACK history'); END;

-- A fully redeemed order moves no cash. Keep its Cloud event out of the financial ledger.
CREATE TABLE zero_total_sales (
    event_id TEXT PRIMARY KEY NOT NULL,
    order_id TEXT NOT NULL UNIQUE REFERENCES orders(order_id),
    idempotency_key TEXT NOT NULL UNIQUE,
    request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
    amount_vnd INTEGER NOT NULL DEFAULT 0 CHECK(amount_vnd=0),
    payload_hash TEXT NOT NULL CHECK(length(payload_hash)=64),
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING_SYNC' CHECK(status IN ('PENDING_SYNC','FAILED_SYNC','CLOUD_ACKNOWLEDGED','NEEDS_RECONCILIATION')),
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
    next_retry_at_ms INTEGER NOT NULL DEFAULT 0 CHECK(next_retry_at_ms>=0),
    last_error TEXT NOT NULL DEFAULT '',
    ack_payload_hash TEXT CHECK(ack_payload_hash IS NULL OR length(ack_payload_hash)=64),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX idx_zero_total_sales_retry ON zero_total_sales(status,next_retry_at_ms,created_at);
CREATE TRIGGER zero_total_sales_payload_immutable BEFORE UPDATE OF event_id,order_id,idempotency_key,request_hash,amount_vnd,payload_hash,payload_json ON zero_total_sales
BEGIN SELECT RAISE(ABORT,'zero-total sale is immutable'); END;
CREATE TRIGGER zero_total_sales_no_delete BEFORE DELETE ON zero_total_sales
BEGIN SELECT RAISE(ABORT,'zero-total sale retains ACK history'); END;

CREATE TABLE zero_total_cancellations (
    cancel_id TEXT PRIMARY KEY NOT NULL,
    order_id TEXT NOT NULL UNIQUE REFERENCES orders(order_id),
    actor_id TEXT NOT NULL,
    reason TEXT NOT NULL CHECK(length(reason) BETWEEN 5 AND 256),
    created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TRIGGER zero_total_cancellations_no_update BEFORE UPDATE ON zero_total_cancellations
BEGIN SELECT RAISE(ABORT,'zero-total cancellation is append-only'); END;
CREATE TRIGGER zero_total_cancellations_no_delete BEFORE DELETE ON zero_total_cancellations
BEGIN SELECT RAISE(ABORT,'zero-total cancellation is append-only'); END;

DROP TRIGGER paid_order_requires_financial_records;
CREATE TRIGGER paid_order_requires_financial_records BEFORE UPDATE OF status ON orders
WHEN NEW.status='PAID' AND OLD.status<>'PAID'
BEGIN
    SELECT RAISE(ABORT,'paid order requires financial records or fully redeemed points')
    WHERE NOT EXISTS (
        SELECT 1 FROM confirmed_payments p
        JOIN financial_ledger_entries l ON l.payment_id=p.payment_id AND l.order_id=p.order_id
        JOIN sync_outbox x ON x.event_id=l.event_id
        WHERE p.order_id=NEW.order_id AND p.amount_vnd=NEW.total_vnd
          AND l.amount_vnd=NEW.total_vnd AND l.payload_hash=x.payload_hash
    ) AND NOT EXISTS (
        SELECT 1 FROM zero_total_sales z
        JOIN order_loyalty ol ON ol.order_id=z.order_id
        WHERE z.order_id=NEW.order_id AND NEW.total_vnd=0 AND NEW.subtotal_vnd>0
          AND NEW.discount_vnd=NEW.subtotal_vnd AND ol.redeem_points>0
          AND ol.redeem_value_vnd>0 AND ol.base_discount_vnd+ol.redeem_value_vnd=NEW.subtotal_vnd
    );
END;
"#;

const MIGRATION_016_SQL: &str = r#"
-- Guard new checkouts while preserving completed sales and their audit trail.
CREATE TRIGGER zero_total_paid_requires_points_only
BEFORE UPDATE OF status ON orders
WHEN OLD.status <> 'PAID' AND NEW.status = 'PAID' AND NEW.total_vnd = 0
BEGIN
    SELECT RAISE(ABORT, 'zero-total orders require full redemption without promotions')
    WHERE NOT EXISTS (
        SELECT 1 FROM order_loyalty AS ol
        WHERE ol.order_id = NEW.order_id
          AND NEW.subtotal_vnd > 0 AND NEW.discount_vnd = NEW.subtotal_vnd
          AND ol.base_discount_vnd = 0 AND ol.redeem_points > 0
          AND ol.redeem_value_vnd = NEW.subtotal_vnd
    );
END;
"#;

pub const MIGRATIONS: &[MigrationSpec] = &[
    MigrationSpec {
        version: 1,
        name: "001_initial_storage_foundation",
        sql: MIGRATION_001_SQL,
    },
    MigrationSpec {
        version: 2,
        name: "002_product_catalog",
        sql: MIGRATION_002_SQL,
    },
    MigrationSpec {
        version: 3,
        name: "003_draft_and_open_orders",
        sql: MIGRATION_003_SQL,
    },
    MigrationSpec {
        version: 4,
        name: "004_cash_payment_ledger_outbox",
        sql: MIGRATION_004_SQL,
    },
    MigrationSpec {
        version: 5,
        name: "005_cash_shifts",
        sql: MIGRATION_005_SQL,
    },
    MigrationSpec {
        version: 6,
        name: "006_offline_staff_auth",
        sql: MIGRATION_006_SQL,
    },
    MigrationSpec {
        version: 7,
        name: "007_receipt_print_queue",
        sql: MIGRATION_007_SQL,
    },
    MigrationSpec {
        version: 8,
        name: "008_sync_ack_and_retry",
        sql: MIGRATION_008_SQL,
    },
    MigrationSpec {
        version: 9,
        name: "009_menu_revision_cache",
        sql: MIGRATION_009_SQL,
    },
    MigrationSpec {
        version: 10,
        name: "010_product_variants",
        sql: MIGRATION_010_SQL,
    },
    MigrationSpec {
        version: 11,
        name: "011_refund_audit_and_full_refund_transition",
        sql: MIGRATION_011_SQL,
    },
    MigrationSpec {
        version: 12,
        name: "012_manual_qr_confirmation_audit",
        sql: MIGRATION_012_SQL,
    },
    MigrationSpec {
        version: 13,
        name: "013_shift_ownership_handover_and_opening_audit",
        sql: MIGRATION_013_SQL,
    },
    MigrationSpec {
        version: 14,
        name: "014_dining_tables_and_label_queue",
        sql: MIGRATION_014_SQL,
    },
    MigrationSpec {
        version: 15,
        name: "015_loyalty",
        sql: MIGRATION_015_SQL,
    },
    MigrationSpec {
        version: 16,
        name: "016_zero_total_points_only",
        sql: MIGRATION_016_SQL,
    },
    MigrationSpec {
        version: 17,
        name: "017_daily_order_numbers",
        sql: include_str!("017_daily_order_numbers.sql"),
    },
    MigrationSpec {
        version: 18,
        name: "018_cup_label_dispatch",
        sql: include_str!("018_cup_label_dispatch.sql"),
    },
    MigrationSpec {
        version: 20,
        name: "020_loyalty_cloud_balance",
        sql: "ALTER TABLE loyalty_customers ADD COLUMN cloud_offset INTEGER;
              ALTER TABLE loyalty_customers ADD COLUMN balance_checked_epoch INTEGER;
              ALTER TABLE loyalty_customers ADD COLUMN balance_sync_state TEXT NOT NULL DEFAULT 'STALE'
                CHECK(balance_sync_state IN ('CURRENT','STALE','OFFLINE'));",
    },
];

/// Computes a deterministic 128-bit hex checksum using dual-pass FNV-1a (no external crate required).
pub fn compute_migration_checksum(sql: &str) -> String {
    const FNV_OFFSET: u64 = 0xcbf29ce484222325;
    const FNV_PRIME: u64 = 0x100000001b3;

    let mut h1 = FNV_OFFSET;
    for &byte in sql.as_bytes() {
        h1 ^= u64::from(byte);
        h1 = h1.wrapping_mul(FNV_PRIME);
    }

    let mut h2 = FNV_OFFSET;
    for &byte in sql.as_bytes().iter().rev() {
        h2 ^= u64::from(byte);
        h2 = h2.wrapping_mul(FNV_PRIME);
    }

    format!("{h1:016x}{h2:016x}")
}

fn migration_checksum_matches(sql: &str, stored_checksum: &str) -> bool {
    if stored_checksum == compute_migration_checksum(sql) {
        return true;
    }

    // Git may check out the same SQL as LF or CRLF on different machines.
    // Accept only that byte-level difference; other migration edits still fail.
    let lf = sql.replace("\r\n", "\n");
    if lf != sql && stored_checksum == compute_migration_checksum(&lf) {
        return true;
    }
    let crlf = lf.replace('\n', "\r\n");
    crlf != sql && stored_checksum == compute_migration_checksum(&crlf)
}

pub fn run_migrations(conn: &mut Connection) -> Result<i64, StorageError> {
    run_migrations_with_specs(conn, MIGRATIONS)
}

pub fn run_migrations_with_specs(
    conn: &mut Connection,
    specs: &[MigrationSpec],
) -> Result<i64, StorageError> {
    let max_supported = specs.iter().map(|m| m.version).max().unwrap_or(0);

    let current_user_version: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Read initial PRAGMA user_version"))?;

    if current_user_version > max_supported {
        return Err(StorageError::UnsupportedSchemaVersion {
            current: current_user_version,
            max_supported,
        });
    }

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            checksum TEXT NOT NULL,
            applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        ) STRICT;",
    )
    .map_err(|err| {
        StorageError::MigrationFailed(format!("Failed ensuring schema_migrations table: {err}"))
    })?;

    let mut stmt = conn
        .prepare("SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC")
        .map_err(|err| map_rusqlite_error(err, "Prepare schema_migrations query"))?;

    let applied_rows: Vec<(i64, String, String)> = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .map_err(|err| map_rusqlite_error(err, "Query schema_migrations"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| map_rusqlite_error(err, "Collect schema_migrations"))?;
    drop(stmt);

    for (version, name, stored_checksum) in &applied_rows {
        if *version > max_supported {
            return Err(StorageError::UnsupportedSchemaVersion {
                current: *version,
                max_supported,
            });
        }
        let matching_spec = specs
            .iter()
            .find(|s| s.version == *version)
            .ok_or_else(|| {
                StorageError::ChecksumMismatch(format!(
                    "Applied migration v{version} ('{name}') missing from application binary"
                ))
            })?;
        let expected_checksum = compute_migration_checksum(matching_spec.sql);
        if !migration_checksum_matches(matching_spec.sql, stored_checksum) {
            return Err(StorageError::ChecksumMismatch(format!(
                "Migration v{version} ('{name}') checksum mismatch: DB has {stored_checksum}, binary expects {expected_checksum}"
            )));
        }
    }

    let applied_max = applied_rows.iter().map(|(v, _, _)| *v).max().unwrap_or(0);
    if current_user_version != applied_max {
        conn.pragma_update(None, "user_version", applied_max)
            .map_err(|err| map_rusqlite_error(err, "Synchronize PRAGMA user_version"))?;
    }

    for spec in specs {
        let already_applied = applied_rows.iter().any(|(v, _, _)| *v == spec.version);
        if already_applied {
            continue;
        }

        let checksum = compute_migration_checksum(spec.sql);
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| {
                StorageError::MigrationFailed(format!(
                    "Cannot start transaction for migration v{}: {err}",
                    spec.version
                ))
            })?;

        tx.execute_batch(spec.sql).map_err(|err| {
            StorageError::MigrationFailed(format!(
                "Execution failed for migration v{} ('{}'): {err}",
                spec.version, spec.name
            ))
        })?;

        tx.execute(
            "INSERT INTO schema_migrations (version, name, checksum) VALUES (?1, ?2, ?3)",
            params![spec.version, spec.name, checksum],
        )
        .map_err(|err| {
            StorageError::MigrationFailed(format!(
                "Failed recording migration v{} in schema_migrations: {err}",
                spec.version
            ))
        })?;

        tx.pragma_update(None, "user_version", spec.version)
            .map_err(|err| {
                StorageError::MigrationFailed(format!(
                    "Failed updating user_version to {}: {err}",
                    spec.version
                ))
            })?;

        tx.commit().map_err(|err| {
            StorageError::MigrationFailed(format!(
                "Failed committing migration v{}: {err}",
                spec.version
            ))
        })?;
    }

    let final_version: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|err| map_rusqlite_error(err, "Verify final PRAGMA user_version"))?;

    Ok(final_version)
}
