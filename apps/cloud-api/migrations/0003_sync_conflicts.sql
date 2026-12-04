CREATE TABLE sync_conflicts (
  conflict_id TEXT PRIMARY KEY NOT NULL,
  incoming_event_id TEXT NOT NULL,
  existing_event_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  incoming_hash TEXT NOT NULL CHECK (length(incoming_hash) = 64),
  existing_hash TEXT NOT NULL CHECK (length(existing_hash) = 64),
  reason TEXT NOT NULL CHECK (reason IN ('EVENT_ID_CONFLICT', 'IDEMPOTENCY_KEY_CONFLICT', 'DEVICE_CONFLICT')),
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(incoming_event_id, incoming_hash)
) STRICT;
CREATE TRIGGER sync_conflict_no_update BEFORE UPDATE ON sync_conflicts
BEGIN SELECT RAISE(ABORT, 'sync conflict is append-only'); END;
CREATE TRIGGER sync_conflict_no_delete BEFORE DELETE ON sync_conflicts
BEGIN SELECT RAISE(ABORT, 'sync conflict is append-only'); END;
UPDATE app_schema SET schema_version = 3 WHERE singleton_id = 1;
