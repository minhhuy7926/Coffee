-- Additive P1 tables for read-only demochitieu cost snapshots and synced POS shift summaries.
-- NOTE: Intentionally keeps app_schema.schema_version = 9 and never touches financial_ledger_entries.

CREATE TABLE IF NOT EXISTS sheet_sync_runs (
  run_id TEXT PRIMARY KEY,
  spreadsheet_id TEXT NOT NULL,
  spreadsheet_label TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SYNCED', 'FAILED', 'NOT_CONNECTED')),
  synced_at_epoch INTEGER NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  error_message TEXT,
  summary_json TEXT NOT NULL DEFAULT '{}',
  errors_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_sheet_sync_runs_latest
  ON sheet_sync_runs (spreadsheet_id, synced_at_epoch DESC);

CREATE TABLE IF NOT EXISTS sheet_cost_items (
  spreadsheet_id TEXT NOT NULL,
  tab_key TEXT NOT NULL CHECK (tab_key IN ('INGREDIENTS', 'SUPPLIES')),
  source_row_number INTEGER NOT NULL CHECK (source_row_number >= 5),
  category TEXT NOT NULL CHECK (category IN ('INGREDIENT', 'CONSUMABLE', 'ASSET_MULTI_PERIOD')),
  business_date TEXT NOT NULL,
  item_name TEXT NOT NULL,
  quantity REAL,
  unit TEXT NOT NULL DEFAULT '',
  unit_price_vnd INTEGER,
  amount_vnd INTEGER NOT NULL CHECK (amount_vnd >= 0),
  note TEXT NOT NULL DEFAULT '',
  source_row_hash TEXT NOT NULL,
  last_run_id TEXT NOT NULL,
  PRIMARY KEY (spreadsheet_id, tab_key, source_row_number)
);

CREATE INDEX IF NOT EXISTS idx_sheet_cost_items_date_cat
  ON sheet_cost_items (spreadsheet_id, category, business_date DESC);

CREATE TABLE IF NOT EXISTS sheet_salary_rows (
  spreadsheet_id TEXT NOT NULL,
  source_row_number INTEGER NOT NULL CHECK (source_row_number >= 5),
  period_label TEXT NOT NULL DEFAULT '',
  staff_name TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT '',
  work_days REAL,
  base_salary_vnd INTEGER,
  advance_vnd INTEGER,
  net_payable_vnd INTEGER NOT NULL CHECK (net_payable_vnd >= 0),
  daily_crosscheck_vnd INTEGER,
  crosscheck_diff_vnd INTEGER,
  source_row_hash TEXT NOT NULL,
  last_run_id TEXT NOT NULL,
  PRIMARY KEY (spreadsheet_id, source_row_number)
);

CREATE TABLE IF NOT EXISTS shift_summaries (
  shift_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  shift_code TEXT NOT NULL DEFAULT '',
  shift_type TEXT NOT NULL DEFAULT 'KHAC' CHECK (shift_type IN ('SANG', 'CHIEU', 'TOI', 'KHAC')),
  planned_start_hm TEXT,
  planned_end_hm TEXT,
  crosses_midnight INTEGER NOT NULL DEFAULT 0 CHECK (crosses_midnight IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('SHIFT_OPEN', 'SHIFT_CLOSED')),
  opened_by_staff_id TEXT,
  opened_by_name_snapshot TEXT,
  current_staff_id TEXT,
  current_staff_name_snapshot TEXT,
  closed_by_staff_id TEXT,
  closed_by_name_snapshot TEXT,
  opening_float_vnd INTEGER NOT NULL CHECK (opening_float_vnd >= 0),
  reference_handover_vnd INTEGER,
  opening_variance_vnd INTEGER NOT NULL DEFAULT 0,
  opening_note TEXT NOT NULL DEFAULT '',
  expected_cash_vnd INTEGER NOT NULL DEFAULT 0,
  counted_cash_vnd INTEGER,
  closing_variance_vnd INTEGER,
  closing_note TEXT NOT NULL DEFAULT '',
  confirmed_qr_vnd INTEGER NOT NULL DEFAULT 0 CHECK (confirmed_qr_vnd >= 0),
  needs_admin_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_admin_review IN (0, 1)),
  handovers_json TEXT NOT NULL DEFAULT '[]',
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  synced_at_epoch INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shift_summaries_opened
  ON shift_summaries (opened_at DESC);
