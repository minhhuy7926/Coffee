ALTER TABLE synced_orders ADD COLUMN refunded_vnd INTEGER NOT NULL DEFAULT 0
  CHECK (refunded_vnd >= 0 AND refunded_vnd <= total_vnd);
UPDATE app_schema SET schema_version = 8 WHERE singleton_id = 1;
