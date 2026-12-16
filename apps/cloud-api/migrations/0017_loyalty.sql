-- Loyalty by phone number (owner approved schema change 2026-12-16; local only until deployed with owner approval).
-- Points are an append-only ledger. The balance is always SUM(points); nothing stores a mutable total.
-- Separate from financial sync: no existing table, query or constraint is changed here.

CREATE TABLE loyalty_rules (
  rule_version INTEGER PRIMARY KEY NOT NULL CHECK (rule_version >= 1),
  earn_unit_vnd INTEGER NOT NULL CHECK (earn_unit_vnd BETWEEN 1000 AND 1000000),
  point_value_vnd INTEGER NOT NULL CHECK (point_value_vnd BETWEEN 1 AND 100000),
  min_redeem_points INTEGER NOT NULL CHECK (min_redeem_points BETWEEN 1 AND 100000),
  max_redeem_percent INTEGER NOT NULL CHECK (max_redeem_percent BETWEEN 0 AND 100),
  expiry_months INTEGER NOT NULL CHECK (expiry_months BETWEEN 0 AND 60),
  created_by TEXT NOT NULL,
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TRIGGER loyalty_rules_no_update BEFORE UPDATE ON loyalty_rules
BEGIN SELECT RAISE(ABORT, 'loyalty rules are versioned and append-only'); END;
CREATE TRIGGER loyalty_rules_no_delete BEFORE DELETE ON loyalty_rules
BEGIN SELECT RAISE(ABORT, 'loyalty rules are versioned and append-only'); END;

CREATE TABLE loyalty_customers (
  customer_id TEXT PRIMARY KEY NOT NULL CHECK (length(customer_id) BETWEEN 8 AND 64),
  -- Vietnamese mobile in E.164: +84 then 9 digits starting 3/5/7/8/9.
  phone_e164 TEXT NOT NULL UNIQUE
    CHECK (length(phone_e164) = 12 AND phone_e164 GLOB '+84[35789][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  display_name TEXT CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 60),
  -- Loyalty consent is not marketing consent. SMS/marketing stays off until asked separately.
  marketing_consent INTEGER NOT NULL DEFAULT 0 CHECK (marketing_consent IN (0, 1)),
  created_by TEXT NOT NULL,
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE loyalty_ledger (
  entry_id TEXT PRIMARY KEY NOT NULL CHECK (length(entry_id) BETWEEN 8 AND 128),
  customer_id TEXT NOT NULL REFERENCES loyalty_customers(customer_id),
  kind TEXT NOT NULL CHECK (kind IN ('EARN', 'REVERSE', 'REDEEM', 'REDEEM_REVERSE', 'ADJUST', 'EXPIRE')),
  points INTEGER NOT NULL CHECK (points <> 0 AND points BETWEEN -1000000 AND 1000000),
  order_id TEXT,
  reference_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 4 AND 200),
  rule_version INTEGER REFERENCES loyalty_rules(rule_version),
  reason TEXT,
  actor_principal TEXT NOT NULL,
  occurred_at_epoch INTEGER NOT NULL,
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((kind IN ('EARN', 'REDEEM_REVERSE') AND points > 0)
      OR (kind IN ('REVERSE', 'REDEEM', 'EXPIRE') AND points < 0)
      OR kind = 'ADJUST'),
  CHECK ((kind IN ('EARN', 'REVERSE', 'REDEEM', 'REDEEM_REVERSE')) = (order_id IS NOT NULL)),
  CHECK (kind <> 'ADJUST' OR (reason IS NOT NULL AND length(reason) BETWEEN 5 AND 200)),
  CHECK (kind NOT IN ('EARN', 'REDEEM') OR rule_version IS NOT NULL)
) STRICT;

-- At most one EARN and one REDEEM per order, whatever key a client sends.
CREATE UNIQUE INDEX idx_loyalty_one_earn_per_order ON loyalty_ledger(order_id) WHERE kind = 'EARN';
CREATE UNIQUE INDEX idx_loyalty_one_redeem_per_order ON loyalty_ledger(order_id) WHERE kind = 'REDEEM';
CREATE UNIQUE INDEX idx_loyalty_one_redeem_reverse_per_order ON loyalty_ledger(order_id) WHERE kind = 'REDEEM_REVERSE';
CREATE INDEX idx_loyalty_ledger_customer ON loyalty_ledger(customer_id, created_at_epoch DESC);

CREATE TRIGGER loyalty_ledger_no_update BEFORE UPDATE ON loyalty_ledger
BEGIN SELECT RAISE(ABORT, 'loyalty ledger is append-only'); END;
CREATE TRIGGER loyalty_ledger_no_delete BEFORE DELETE ON loyalty_ledger
BEGIN SELECT RAISE(ABORT, 'loyalty ledger is append-only'); END;

CREATE TABLE loyalty_audit (
  audit_id TEXT PRIMARY KEY NOT NULL,
  actor_principal TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('PHONE_REVEALED', 'POINTS_ADJUSTED', 'RULES_CHANGED')),
  customer_id TEXT,
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TRIGGER loyalty_audit_no_update BEFORE UPDATE ON loyalty_audit
BEGIN SELECT RAISE(ABORT, 'loyalty audit is append-only'); END;
CREATE TRIGGER loyalty_audit_no_delete BEFORE DELETE ON loyalty_audit
BEGIN SELECT RAISE(ABORT, 'loyalty audit is append-only'); END;
