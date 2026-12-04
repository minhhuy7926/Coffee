ALTER TABLE device_sync_status ADD COLUMN backup_status TEXT NOT NULL DEFAULT 'UNKNOWN'
  CHECK (backup_status IN ('UNKNOWN','NOT_CONFIGURED','CONFIGURED_NO_BACKUP','BACKUP_FAILED','BACKUP_OK_SAME_OR_UNKNOWN_VOLUME','BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED'));
ALTER TABLE device_sync_status ADD COLUMN backup_last_at_epoch INTEGER;
ALTER TABLE device_sync_status ADD COLUMN backup_same_volume INTEGER CHECK (backup_same_volume IN (0,1));
UPDATE app_schema SET schema_version = 9 WHERE singleton_id = 1;
