-- 0019: Admin review (approval) of cash-shift variances, decided remotely from Admin Web / iPhone.
-- Kept apart from shift_summaries so POS shift sync (which upserts shift_summaries,
-- including needs_admin_review) can never overwrite an Admin's decision.

CREATE TABLE shift_admin_reviews (
  shift_id TEXT PRIMARY KEY NOT NULL CHECK (length(shift_id) BETWEEN 1 AND 128),
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED')),
  review_note TEXT NOT NULL DEFAULT '' CHECK (length(review_note) <= 300),
  reviewed_by TEXT NOT NULL CHECK (length(reviewed_by) BETWEEN 1 AND 160),
  reviewed_at_epoch INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 128)
) STRICT;

-- A decision is final: no edits, no deletes.
CREATE TRIGGER shift_admin_reviews_no_update BEFORE UPDATE ON shift_admin_reviews
BEGIN SELECT RAISE(ABORT, 'shift admin review is immutable'); END;
CREATE TRIGGER shift_admin_reviews_no_delete BEFORE DELETE ON shift_admin_reviews
BEGIN SELECT RAISE(ABORT, 'shift admin review is immutable'); END;

CREATE TABLE shift_review_audit (
  audit_id TEXT PRIMARY KEY NOT NULL,
  shift_id TEXT NOT NULL,
  actor_principal TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('SHIFT_APPROVED')),
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TRIGGER shift_review_audit_no_update BEFORE UPDATE ON shift_review_audit
BEGIN SELECT RAISE(ABORT, 'shift review audit is append-only'); END;
CREATE TRIGGER shift_review_audit_no_delete BEFORE DELETE ON shift_review_audit
BEGIN SELECT RAISE(ABORT, 'shift review audit is append-only'); END;
