CREATE TABLE principals (
  principal_id TEXT PRIMARY KEY NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'STAFF', 'DEVICE')),
  revoked_at_epoch INTEGER,
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE api_tokens (
  token_id TEXT PRIMARY KEY NOT NULL,
  principal_id TEXT NOT NULL REFERENCES principals(principal_id),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  expires_at_epoch INTEGER NOT NULL,
  revoked_at_epoch INTEGER,
  rotated_from TEXT UNIQUE REFERENCES api_tokens(token_id),
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX idx_api_tokens_principal ON api_tokens(principal_id, revoked_at_epoch);

CREATE TABLE auth_audit (
  audit_id TEXT PRIMARY KEY NOT NULL,
  actor_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('TOKEN_ROTATED', 'DEVICE_REVOKED')),
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TRIGGER auth_audit_no_update BEFORE UPDATE ON auth_audit
BEGIN SELECT RAISE(ABORT, 'auth audit is append-only'); END;
CREATE TRIGGER auth_audit_no_delete BEFORE DELETE ON auth_audit
BEGIN SELECT RAISE(ABORT, 'auth audit is append-only'); END;

UPDATE app_schema SET schema_version = 2 WHERE singleton_id = 1;
