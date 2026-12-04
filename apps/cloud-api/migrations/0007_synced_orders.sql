CREATE TABLE synced_orders (
  order_id TEXT PRIMARY KEY NOT NULL,
  order_code TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE REFERENCES processed_events(event_id),
  device_id TEXT NOT NULL,
  business_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('PAID','REFUNDED')),
  payment_method TEXT NOT NULL CHECK(payment_method IN ('CASH','BANK_TRANSFER_QR')),
  total_vnd INTEGER NOT NULL CHECK(total_vnd > 0 AND total_vnd <= 1000000000),
  snapshot_json TEXT CHECK(snapshot_json IS NULL OR json_valid(snapshot_json)),
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX idx_synced_orders_date_id ON synced_orders(business_date DESC, order_id DESC);
CREATE INDEX idx_synced_orders_status_date ON synced_orders(status, business_date DESC, order_id DESC);
CREATE INDEX idx_synced_orders_code ON synced_orders(order_code);
UPDATE app_schema SET schema_version = 7 WHERE singleton_id = 1;
