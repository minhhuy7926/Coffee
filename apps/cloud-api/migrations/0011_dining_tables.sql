-- Slice 1C: Admin-configurable dining tables + synced order service mode & table snapshot.
-- NOTE: Intentionally keeps app_schema.schema_version = 9 and never alters financial_ledger_entries.

CREATE TABLE IF NOT EXISTS dining_tables (
  table_id TEXT PRIMARY KEY,
  table_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  updated_at_epoch INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dining_tables_order
  ON dining_tables (sort_order ASC, table_code ASC);

ALTER TABLE synced_orders ADD COLUMN service_mode TEXT NOT NULL DEFAULT 'UNKNOWN';
ALTER TABLE synced_orders ADD COLUMN table_id TEXT;
ALTER TABLE synced_orders ADD COLUMN table_name_snapshot TEXT NOT NULL DEFAULT '';
