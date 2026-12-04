-- Admin-owned inventory setup. No sale or refund changes are made by this migration.
-- Quantities use thousandths of the named unit to avoid floating point stock drift.
CREATE TABLE IF NOT EXISTS inventory_ingredients (
  ingredient_id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
  unit TEXT NOT NULL CHECK(unit IN ('g', 'ml', 'cai')),
  reorder_threshold_milli INTEGER NOT NULL DEFAULT 0 CHECK(reorder_threshold_milli >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
  updated_at_epoch INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_ingredients_name_unit
  ON inventory_ingredients (name COLLATE NOCASE, unit);

CREATE TABLE IF NOT EXISTS inventory_recipe_drafts (
  product_id TEXT NOT NULL REFERENCES menu_products(product_id),
  variant_id TEXT NOT NULL DEFAULT '',
  ingredient_id TEXT NOT NULL REFERENCES inventory_ingredients(ingredient_id),
  quantity_milli INTEGER NOT NULL CHECK(quantity_milli > 0),
  updated_at_epoch INTEGER NOT NULL,
  PRIMARY KEY (product_id, variant_id, ingredient_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_inventory_recipe_ingredient
  ON inventory_recipe_drafts (ingredient_id, product_id);
