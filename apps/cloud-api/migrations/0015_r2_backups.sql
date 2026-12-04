-- Optional encrypted backup index stored in D1 when R2 is enabled.
-- Keeps app_schema.schema_version at 9.
CREATE TABLE IF NOT EXISTS cloud_backups (
  backup_id TEXT PRIMARY KEY CHECK(length(backup_id) BETWEEN 8 AND 64),
  device_id TEXT NOT NULL REFERENCES principals(principal_id),
  r2_key TEXT NOT NULL UNIQUE CHECK(length(r2_key) BETWEEN 1 AND 255),
  encryption_algorithm TEXT NOT NULL CHECK(
    encryption_algorithm IN ('AES-256-GCM', 'XCHACHA20-POLY1305', 'CHACHA20-POLY1305')
  ),
  kdf_algorithm TEXT NOT NULL CHECK(
    kdf_algorithm IN ('ARGON2ID', 'PBKDF2-SHA256')
  ),
  format_version INTEGER NOT NULL CHECK(format_version BETWEEN 1 AND 10),
  ciphertext_sha256 TEXT NOT NULL CHECK(length(ciphertext_sha256) = 64),
  ciphertext_bytes INTEGER NOT NULL CHECK(ciphertext_bytes BETWEEN 32 AND 99614720),
  plaintext_sha256 TEXT NOT NULL CHECK(length(plaintext_sha256) = 64),
  plaintext_bytes INTEGER NOT NULL CHECK(plaintext_bytes >= 1),
  ledger_count INTEGER NOT NULL CHECK(ledger_count >= 0),
  ledger_amount_vnd INTEGER NOT NULL,
  outbox_count INTEGER NOT NULL CHECK(outbox_count >= 0),
  backup_created_at TEXT NOT NULL CHECK(length(backup_created_at) BETWEEN 10 AND 64),
  uploaded_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX IF NOT EXISTS idx_cloud_backups_device_uploaded
  ON cloud_backups (device_id, uploaded_at_epoch DESC);

CREATE INDEX IF NOT EXISTS idx_cloud_backups_uploaded
  ON cloud_backups (uploaded_at_epoch DESC);
