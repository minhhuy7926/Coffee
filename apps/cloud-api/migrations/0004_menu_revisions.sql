CREATE TABLE menu_revisions (
  revision INTEGER PRIMARY KEY NOT NULL CHECK (revision > 0),
  previous_revision INTEGER NOT NULL UNIQUE CHECK (previous_revision >= 0 AND revision = previous_revision + 1),
  changes_json TEXT NOT NULL CHECK (json_valid(changes_json)),
  payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64 AND payload_hash NOT GLOB '*[^0-9a-f]*'),
  created_at_epoch INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TRIGGER menu_revision_requires_predecessor BEFORE INSERT ON menu_revisions
WHEN NEW.revision > 1 AND NOT EXISTS (
  SELECT 1 FROM menu_revisions WHERE revision = NEW.previous_revision
)
BEGIN SELECT RAISE(ABORT, 'missing previous menu revision'); END;
CREATE TRIGGER menu_revision_no_update BEFORE UPDATE ON menu_revisions
BEGIN SELECT RAISE(ABORT, 'menu revision is immutable'); END;
CREATE TRIGGER menu_revision_no_delete BEFORE DELETE ON menu_revisions
BEGIN SELECT RAISE(ABORT, 'menu revision is immutable'); END;
UPDATE app_schema SET schema_version = 4 WHERE singleton_id = 1;
