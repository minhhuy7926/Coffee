-- Allow 0 ₫ orders (bill fully paid with loyalty points; owner approved 2026-12-16).
--
-- Only processed_events.amount_vnd and synced_orders.total_vnd change. A 0 amount is allowed only for a CASH_SALE
-- whose itemised bill is fully paid with loyalty points (subtotal > 0, discount = subtotal,
-- loyalty_redeem_vnd = subtotal, total = 0), the same rule sync.ts enforces. A promotion plus points that
-- reaches 0 ₫ is refused (owner decision 2026-12-16: 0 ₫ only when points pay 100%). A bare 0 ₫ row without such a bill is still refused by the database (BP16 keeps its expectation).
-- json_extract() of a missing key is NULL, so every comparison below uses IS / COALESCE: a NULL never passes.
-- financial_ledger_entries is NOT touched: a 0 ₫ order moves no money and gets no ledger row, so revenue,
-- ledger reports and cash reconciliation are unchanged. QR sales and refunds still require amount > 0.
--
-- SQLite cannot alter a CHECK in place, so both tables are rebuilt with every row, column and index kept.
-- financial_ledger_entries references processed_events; foreign keys are deferred until the end of this
-- migration and every referenced row is re-inserted before commit (verified by test/zeroTotalMigration.test.mjs).

PRAGMA defer_foreign_keys = on;

CREATE TABLE migration_0018_processed_events AS SELECT * FROM processed_events;
CREATE TABLE migration_0018_synced_orders AS SELECT * FROM synced_orders;

DROP TABLE synced_orders;
DROP TABLE processed_events;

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
  amount_vnd INTEGER NOT NULL CHECK (
    amount_vnd >= 0 AND amount_vnd <= 1000000000 AND (amount_vnd > 0 OR (
      event_type = 'CASH_SALE'
      AND json_extract(payload_json, '$.order_snapshot.total_vnd') IS 0
      AND COALESCE(json_extract(payload_json, '$.order_snapshot.subtotal_vnd'), 0) > 0
      AND json_extract(payload_json, '$.order_snapshot.discount_vnd') IS json_extract(payload_json, '$.order_snapshot.subtotal_vnd')
      AND json_extract(payload_json, '$.order_snapshot.loyalty_redeem_vnd') IS json_extract(payload_json, '$.order_snapshot.subtotal_vnd')
    ))
  ),
  business_date TEXT NOT NULL CHECK (length(business_date) = 10),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

INSERT INTO processed_events
  (event_id, device_id, idempotency_key, payload_hash, payload_json, event_type, amount_vnd, business_date, created_at)
SELECT event_id, device_id, idempotency_key, payload_hash, payload_json, event_type, amount_vnd, business_date, created_at
FROM migration_0018_processed_events;

CREATE INDEX idx_processed_events_business_date ON processed_events(business_date, event_id);

CREATE TABLE synced_orders (
  order_id TEXT PRIMARY KEY NOT NULL,
  order_code TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE REFERENCES processed_events(event_id),
  device_id TEXT NOT NULL,
  business_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('PAID','REFUNDED')),
  payment_method TEXT NOT NULL CHECK(payment_method IN ('CASH','BANK_TRANSFER_QR')),
  total_vnd INTEGER NOT NULL CHECK(total_vnd >= 0 AND total_vnd <= 1000000000 AND (total_vnd > 0 OR (
    payment_method = 'CASH'
    AND COALESCE(json_extract(snapshot_json, '$.subtotal_vnd'), 0) > 0
    AND json_extract(snapshot_json, '$.discount_vnd') IS json_extract(snapshot_json, '$.subtotal_vnd')
    AND json_extract(snapshot_json, '$.loyalty_redeem_vnd') IS json_extract(snapshot_json, '$.subtotal_vnd')
  ))),
  snapshot_json TEXT CHECK(snapshot_json IS NULL OR json_valid(snapshot_json)),
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch()),
  refunded_vnd INTEGER NOT NULL DEFAULT 0 CHECK (refunded_vnd >= 0 AND refunded_vnd <= total_vnd),
  service_mode TEXT NOT NULL DEFAULT 'UNKNOWN',
  table_id TEXT,
  table_name_snapshot TEXT NOT NULL DEFAULT ''
) STRICT;

INSERT INTO synced_orders
  (order_id, order_code, event_id, device_id, business_date, status, payment_method, total_vnd, snapshot_json,
   created_at_epoch, refunded_vnd, service_mode, table_id, table_name_snapshot)
SELECT order_id, order_code, event_id, device_id, business_date, status, payment_method, total_vnd, snapshot_json,
   created_at_epoch, refunded_vnd, service_mode, table_id, table_name_snapshot
FROM migration_0018_synced_orders;

CREATE INDEX idx_synced_orders_date_id ON synced_orders(business_date DESC, order_id DESC);
CREATE INDEX idx_synced_orders_status_date ON synced_orders(status, business_date DESC, order_id DESC);
CREATE INDEX idx_synced_orders_code ON synced_orders(order_code);

DROP TABLE migration_0018_processed_events;
DROP TABLE migration_0018_synced_orders;
