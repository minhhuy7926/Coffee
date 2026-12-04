CREATE TABLE menu_categories (
  category_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  updated_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE menu_products (
  product_id TEXT PRIMARY KEY NOT NULL,
  category_id TEXT NOT NULL REFERENCES menu_categories(category_id),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  base_price_vnd INTEGER NOT NULL CHECK (base_price_vnd BETWEEN 1 AND 1000000000),
  image_path TEXT NOT NULL CHECK (length(image_path) BETWEEN 1 AND 160),
  is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  is_available INTEGER NOT NULL CHECK (is_available IN (0, 1)),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  updated_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX idx_menu_products_category ON menu_products(category_id, sort_order, product_id);

CREATE TABLE menu_variants (
  variant_id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES menu_products(product_id),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  price_adjustment_vnd INTEGER NOT NULL CHECK (price_adjustment_vnd BETWEEN 0 AND 1000000000),
  is_active INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  updated_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX idx_menu_variants_product ON menu_variants(product_id, variant_id);

UPDATE app_schema SET schema_version = 5 WHERE singleton_id = 1;
