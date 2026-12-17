-- Apple Push Notification Service (APNs) device token registry for Admin iOS alerts.
CREATE TABLE IF NOT EXISTS admin_push_devices (
  device_token TEXT PRIMARY KEY CHECK(length(trim(device_token)) BETWEEN 32 AND 256),
  principal_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'ios' CHECK(platform IN ('ios')),
  apns_environment TEXT NOT NULL DEFAULT 'production' CHECK(apns_environment IN ('sandbox', 'production')),
  bundle_id TEXT NOT NULL DEFAULT 'com.gianghuy.brewpos.admin' CHECK(length(trim(bundle_id)) BETWEEN 3 AND 160),
  alerts_enabled INTEGER NOT NULL DEFAULT 1 CHECK(alerts_enabled IN (0, 1)),
  updated_at_epoch INTEGER NOT NULL,
  last_push_at_epoch INTEGER,
  last_push_error TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS idx_admin_push_devices_enabled
  ON admin_push_devices (alerts_enabled, updated_at_epoch DESC);
