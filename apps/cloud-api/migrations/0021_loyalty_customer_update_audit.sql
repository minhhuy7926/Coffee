CREATE TABLE loyalty_audit_new (
  audit_id TEXT PRIMARY KEY NOT NULL,
  actor_principal TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('PHONE_REVEALED', 'POINTS_ADJUSTED', 'RULES_CHANGED', 'CUSTOMER_UPDATED')),
  customer_id TEXT,
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

INSERT INTO loyalty_audit_new (audit_id, actor_principal, action, customer_id, created_at_epoch)
SELECT audit_id, actor_principal, action, customer_id, created_at_epoch FROM loyalty_audit;

DROP TABLE loyalty_audit;
ALTER TABLE loyalty_audit_new RENAME TO loyalty_audit;

CREATE TRIGGER loyalty_audit_no_update BEFORE UPDATE ON loyalty_audit
BEGIN SELECT RAISE(ABORT, 'loyalty audit is append-only'); END;
CREATE TRIGGER loyalty_audit_no_delete BEFORE DELETE ON loyalty_audit
BEGIN SELECT RAISE(ABORT, 'loyalty audit is append-only'); END;
