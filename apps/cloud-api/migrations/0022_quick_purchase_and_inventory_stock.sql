-- Shared Cloud quick-purchase idempotency + inventory stock tracking (< 20% alert rule).
CREATE TABLE IF NOT EXISTS sheet_quick_purchases (
  idempotency_key TEXT PRIMARY KEY CHECK(length(trim(idempotency_key)) BETWEEN 8 AND 128),
  payload_hash TEXT NOT NULL,
  tab_key TEXT NOT NULL CHECK(tab_key IN ('INGREDIENTS', 'SUPPLIES')),
  item_name TEXT NOT NULL,
  quantity REAL NOT NULL CHECK(quantity > 0),
  unit TEXT NOT NULL,
  amount_vnd INTEGER NOT NULL CHECK(amount_vnd > 0),
  updated_range TEXT,
  created_by TEXT NOT NULL,
  created_at_epoch INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS inventory_stock_items (
  item_id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
  category TEXT NOT NULL CHECK(category IN ('INGREDIENTS', 'SUPPLIES')),
  unit TEXT NOT NULL CHECK(length(trim(unit)) BETWEEN 1 AND 30),
  current_stock REAL NOT NULL DEFAULT 0 CHECK(current_stock >= 0),
  max_stock REAL NOT NULL CHECK(max_stock > 0),
  last_unit_cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK(last_unit_cost_vnd >= 0),
  supplier TEXT NOT NULL DEFAULT '',
  updated_at_epoch INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_stock_items_name_unit
  ON inventory_stock_items (name COLLATE NOCASE, unit COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS inventory_stock_movements (
  movement_id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES inventory_stock_items(item_id),
  kind TEXT NOT NULL CHECK(kind IN ('IMPORT', 'USAGE', 'WASTE')),
  quantity REAL NOT NULL CHECK(quantity > 0),
  unit_cost_vnd INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_vnd >= 0),
  total_vnd INTEGER NOT NULL DEFAULT 0 CHECK(total_vnd >= 0),
  note TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT,
  sheet_updated_range TEXT,
  created_by TEXT NOT NULL,
  created_at_epoch INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_stock_movements_idempotency
  ON inventory_stock_movements (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_inventory_stock_movements_created
  ON inventory_stock_movements (created_at_epoch DESC);
