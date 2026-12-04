-- Admin-only offer setup. Drafts are never applied to POS payments.
CREATE TABLE IF NOT EXISTS promotion_drafts (
  promotion_id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE CHECK(length(code) BETWEEN 4 AND 24),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 100),
  discount_kind TEXT NOT NULL CHECK(discount_kind IN ('PERCENT', 'FIXED')),
  discount_value INTEGER NOT NULL CHECK(discount_value > 0),
  max_discount_vnd INTEGER CHECK(max_discount_vnd IS NULL OR max_discount_vnd > 0),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status = 'DRAFT'),
  updated_at_epoch INTEGER NOT NULL
) STRICT;
