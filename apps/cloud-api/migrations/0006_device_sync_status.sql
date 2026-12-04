CREATE TABLE device_sync_status (
  device_id TEXT PRIMARY KEY NOT NULL REFERENCES principals(principal_id),
  pending_count INTEGER NOT NULL CHECK (pending_count BETWEEN 0 AND 1000000),
  failed_count INTEGER NOT NULL CHECK (failed_count BETWEEN 0 AND 1000000),
  conflict_count INTEGER NOT NULL CHECK (conflict_count BETWEEN 0 AND 1000000),
  reported_at_epoch INTEGER NOT NULL DEFAULT (unixepoch()),
  last_accepted_at_epoch INTEGER
) STRICT;
UPDATE app_schema SET schema_version = 6 WHERE singleton_id = 1;
