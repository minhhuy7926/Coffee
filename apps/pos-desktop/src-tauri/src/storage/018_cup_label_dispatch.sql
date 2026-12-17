ALTER TABLE label_print_jobs RENAME TO label_jobs_before_dispatch;
CREATE TABLE label_print_jobs (
    label_job_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(label_job_id)) > 0),
    zero_event_id TEXT REFERENCES zero_total_sales(event_id) ON DELETE RESTRICT,
    payment_id TEXT REFERENCES confirmed_payments(payment_id) ON DELETE RESTRICT,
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
    CHECK ((payment_id IS NULL) != (zero_event_id IS NULL)),
    UNIQUE(zero_event_id, order_line_id, unit_index),
    UNIQUE(payment_id, order_line_id, unit_index)
) STRICT;

INSERT INTO label_print_jobs(rowid,label_job_id,payment_id,order_id,order_line_id,unit_index,unit_total,idempotency_key,status,label_width_mm,label_height_mm,payload_json,last_error,previewed_at,created_at,updated_at)
SELECT rowid,label_job_id,payment_id,order_id,order_line_id,unit_index,unit_total,idempotency_key,status,label_width_mm,label_height_mm,payload_json,last_error,previewed_at,created_at,updated_at FROM label_jobs_before_dispatch;
DROP TABLE label_jobs_before_dispatch;

CREATE INDEX idx_label_print_jobs_created ON label_print_jobs(created_at DESC);
CREATE INDEX idx_label_print_jobs_payment ON label_print_jobs(payment_id, unit_index ASC);

CREATE TRIGGER label_print_jobs_payload_immutable
BEFORE UPDATE OF zero_event_id, payment_id, order_id, order_line_id, unit_index, unit_total, idempotency_key,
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

ALTER TABLE label_print_jobs ADD COLUMN dispatch_status TEXT NOT NULL DEFAULT 'ARCHIVED'
    CHECK(dispatch_status IN ('ARCHIVED','PENDING','SENDING','SPOOLED','UNKNOWN','PDF','FAILED'));
ALTER TABLE label_print_jobs ADD COLUMN dispatch_attempt INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_label_pending ON label_print_jobs(dispatch_status) WHERE dispatch_status = 'PENDING';

-- Suppress historical labels, including old snapshots recovered after this upgrade.
INSERT INTO app_metadata(meta_key,meta_value)
VALUES ('label_dispatch_cutoff', CAST((SELECT COALESCE(MAX(rowid),0) FROM confirmed_payments) AS TEXT));
INSERT INTO app_metadata(meta_key,meta_value)
VALUES ('label_zero_cutoff', CAST((SELECT COALESCE(MAX(rowid),0) FROM zero_total_sales) AS TEXT));
CREATE TRIGGER label_dispatch_after_insert AFTER INSERT ON label_print_jobs
WHEN (SELECT rowid FROM confirmed_payments WHERE payment_id = NEW.payment_id) >
     (SELECT CAST(meta_value AS INTEGER) FROM app_metadata WHERE meta_key = 'label_dispatch_cutoff')
  OR (SELECT rowid FROM zero_total_sales WHERE event_id = NEW.zero_event_id) >
     (SELECT CAST(meta_value AS INTEGER) FROM app_metadata WHERE meta_key = 'label_zero_cutoff')
BEGIN
    UPDATE label_print_jobs SET dispatch_status = 'PENDING' WHERE label_job_id = NEW.label_job_id;
END;
