-- BP16 development schema. No live orders or payment credentials belong here.
CREATE TABLE app_schema (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  schema_version INTEGER NOT NULL CHECK (schema_version >= 1)
) STRICT;
INSERT INTO app_schema (singleton_id, schema_version) VALUES (1, 1);

CREATE TABLE processed_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  device_id TEXT NOT NULL CHECK (length(trim(device_id)) > 0),
  idempotency_key TEXT NOT NULL UNIQUE CHECK (length(trim(idempotency_key)) > 0),
  payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64 AND payload_hash NOT GLOB '*[^0-9a-f]*'),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'CASH_SALE', 'QR_SALE', 'CASH_REFUND', 'QR_REFUND',
    'CASH_IN', 'CASH_OUT', 'RECONCILIATION_ADJUSTMENT'
  )),
  amount_vnd INTEGER NOT NULL CHECK (amount_vnd > 0 AND amount_vnd <= 1000000000),
  business_date TEXT NOT NULL CHECK (length(business_date) = 10),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE INDEX idx_processed_events_business_date ON processed_events(business_date, event_id);

CREATE TABLE financial_ledger_entries (
  event_id TEXT PRIMARY KEY NOT NULL REFERENCES processed_events(event_id),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'CASH_SALE', 'QR_SALE', 'CASH_REFUND', 'QR_REFUND',
    'CASH_IN', 'CASH_OUT', 'RECONCILIATION_ADJUSTMENT'
  )),
  amount_vnd INTEGER NOT NULL CHECK (amount_vnd > 0 AND amount_vnd <= 1000000000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TRIGGER financial_ledger_no_update BEFORE UPDATE ON financial_ledger_entries
BEGIN SELECT RAISE(ABORT, 'financial ledger is append-only'); END;
CREATE TRIGGER financial_ledger_no_delete BEFORE DELETE ON financial_ledger_entries
BEGIN SELECT RAISE(ABORT, 'financial ledger is append-only'); END;
