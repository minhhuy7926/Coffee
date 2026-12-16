CREATE TABLE admin_password_accounts (
  principal_id TEXT PRIMARY KEY NOT NULL REFERENCES principals(principal_id),
  username TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until_epoch INTEGER NOT NULL DEFAULT 0,
  updated_at_epoch INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (length(username) BETWEEN 3 AND 32),
  CHECK (length(password_salt) = 32),
  CHECK (length(password_hash) = 64),
  CHECK (password_iterations BETWEEN 10000 AND 1000000)
) STRICT;

CREATE TABLE admin_login_limits (
  ip_hash TEXT PRIMARY KEY NOT NULL,
  window_started_epoch INTEGER NOT NULL,
  attempts INTEGER NOT NULL
) STRICT;

CREATE TABLE admin_password_audit (
  audit_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('SETUP', 'LOGIN_OK', 'LOGIN_DENIED', 'PASSWORD_CHANGED')),
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TRIGGER admin_password_audit_no_update BEFORE UPDATE ON admin_password_audit
BEGIN SELECT RAISE(ABORT, 'admin password audit is append-only'); END;
CREATE TRIGGER admin_password_audit_no_delete BEFORE DELETE ON admin_password_audit
BEGIN SELECT RAISE(ABORT, 'admin password audit is append-only'); END;
