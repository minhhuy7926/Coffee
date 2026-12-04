-- Admin-only reference rates. They never create salary expense or payroll entries.
CREATE TABLE IF NOT EXISTS payroll_rate_drafts (
  staff_id TEXT NOT NULL,
  hourly_rate_vnd INTEGER NOT NULL CHECK(hourly_rate_vnd BETWEEN 1 AND 10000000),
  effective_month TEXT NOT NULL CHECK(length(effective_month) = 7),
  note TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 500),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status = 'DRAFT'),
  updated_at_epoch INTEGER NOT NULL,
  PRIMARY KEY (staff_id, effective_month)
) STRICT;
