import { getR2BackupStatus, type R2BackupStatus } from "./backups";

type DeviceStatusRow = {
  device_id: string;
  pending_count: number | null;
  failed_count: number | null;
  conflict_count: number | null;
  reported_at_epoch: number | null;
  last_accepted_at_epoch: number | null;
  backup_status: string | null;
  backup_last_at_epoch: number | null;
  backup_same_volume: number | null;
};

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  } });
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function hcmToday(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((value) => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function addDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateRange(period: string, anchor: string): { start: string; end: string } {
  if (period === "day") return { start: anchor, end: addDays(anchor, 1) };
  if (period === "week") {
    const weekday = new Date(`${anchor}T00:00:00Z`).getUTCDay();
    const start = addDays(anchor, -((weekday + 6) % 7));
    return { start, end: addDays(start, 7) };
  }
  const start = `${anchor.slice(0, 7)}-01`;
  const year = Number(anchor.slice(0, 4));
  const month = Number(anchor.slice(5, 7));
  const end = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  return { start, end };
}

export async function reportDeviceSyncStatus(request: Request, db: D1Database, deviceId: string): Promise<Response> {
  let raw: string;
  try { raw = await request.text(); } catch { return reply({ error: "INVALID_BODY" }, 400); }
  if (raw.length > 1024) return reply({ error: "BODY_TOO_LARGE" }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return reply({ error: "INVALID_JSON" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "INVALID_STATUS" }, 400);
  const values = body as Record<string, unknown>;
  const counts = [values.pending_count, values.failed_count, values.conflict_count];
  if (!counts.every((value) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 1000000)) {
    return reply({ error: "INVALID_STATUS" }, 400);
  }
  const backupStatus = values.backup_status ?? "UNKNOWN";
  const allowedBackup = ["UNKNOWN", "NOT_CONFIGURED", "CONFIGURED_NO_BACKUP", "BACKUP_FAILED",
    "BACKUP_OK_SAME_OR_UNKNOWN_VOLUME", "BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED"];
  const backupEpoch = values.backup_last_at_epoch ?? null;
  const sameVolume = values.backup_same_volume ?? null;
  if (typeof backupStatus !== "string" || !allowedBackup.includes(backupStatus)
    || (backupEpoch !== null && (!Number.isSafeInteger(backupEpoch) || Number(backupEpoch) < 0 || Number(backupEpoch) > 4102444800))
    || (sameVolume !== null && typeof sameVolume !== "boolean")) return reply({ error: "INVALID_BACKUP_STATUS" }, 400);
  await db.prepare(
    `INSERT INTO device_sync_status (device_id, pending_count, failed_count, conflict_count, last_accepted_at_epoch,
       backup_status,backup_last_at_epoch,backup_same_volume)
     VALUES (?1,?2,?3,?4,(SELECT MAX(unixepoch(created_at)) FROM processed_events WHERE device_id=?1),?5,?6,?7)
     ON CONFLICT(device_id) DO UPDATE SET pending_count=excluded.pending_count,
       failed_count=excluded.failed_count, conflict_count=excluded.conflict_count,
       reported_at_epoch=unixepoch(), last_accepted_at_epoch=excluded.last_accepted_at_epoch,
       backup_status=excluded.backup_status,backup_last_at_epoch=excluded.backup_last_at_epoch,
       backup_same_volume=excluded.backup_same_volume`,
  ).bind(deviceId, ...counts, backupStatus, backupEpoch, sameVolume === null ? null : Number(sameVolume)).run();
  return reply({ status: "recorded" });
}

export async function getSyncSummary(
  db: D1Database,
  backupBucket?: R2Bucket,
): Promise<{
  stale: boolean; device_count: number; unknown_device_count: number;
  pending_count: number; failed_count: number; conflict_count: number;
  last_reported_at_epoch: number | null; last_accepted_at_epoch: number | null;
  stale_after_seconds: number;
  backup_warning_count: number; backup_stale_after_seconds: number; r2_status: R2BackupStatus;
  devices: Array<{ device_id: string; backup_status: string; backup_last_at_epoch: number | null;
    backup_same_volume: boolean | null; backup_warning: boolean; reported_at_epoch: number | null }>;
}> {
  const result = await db.prepare(
    `SELECT p.principal_id AS device_id, s.pending_count, s.failed_count, s.conflict_count,
       s.reported_at_epoch, s.last_accepted_at_epoch, s.backup_status,
       s.backup_last_at_epoch,s.backup_same_volume
       FROM principals p LEFT JOIN device_sync_status s ON s.device_id=p.principal_id
      WHERE p.role='DEVICE' AND p.revoked_at_epoch IS NULL ORDER BY p.principal_id`,
  ).all<DeviceStatusRow>();
  const devices = result.results;
  const now = Math.floor(Date.now() / 1000);
  const staleAfter = 120;
  const backupStaleAfter = 26 * 3600;
  const unknown = devices.filter((item) => item.reported_at_epoch === null).length;
  const stale = devices.length === 0 || devices.some((item) => item.reported_at_epoch === null
    || now - item.reported_at_epoch > staleAfter
    || (item.pending_count ?? 0) > 0 || (item.failed_count ?? 0) > 0 || (item.conflict_count ?? 0) > 0);
  const sum = (key: "pending_count" | "failed_count" | "conflict_count") =>
    devices.reduce((total, item) => total + (item[key] ?? 0), 0);
  const max = (key: "reported_at_epoch" | "last_accepted_at_epoch") =>
    devices.reduce<number | null>((latest, item) => item[key] === null ? latest : Math.max(latest ?? 0, item[key]), null);
  const backupDevices = devices.map((item) => ({ device_id: item.device_id,
    backup_status: item.backup_status ?? "UNKNOWN", backup_last_at_epoch: item.backup_last_at_epoch,
    backup_same_volume: item.backup_same_volume === null ? null : item.backup_same_volume === 1,
    backup_warning: !item.backup_status?.startsWith("BACKUP_OK_") || item.backup_last_at_epoch === null
      || now - item.backup_last_at_epoch > backupStaleAfter || item.backup_same_volume !== 0,
    reported_at_epoch: item.reported_at_epoch }));
  const r2Summary = await getR2BackupStatus(db, backupBucket, backupStaleAfter);
  return { stale, device_count: devices.length, unknown_device_count: unknown,
    pending_count: sum("pending_count"), failed_count: sum("failed_count"),
    conflict_count: sum("conflict_count"), last_reported_at_epoch: max("reported_at_epoch"),
    last_accepted_at_epoch: max("last_accepted_at_epoch"), stale_after_seconds: staleAfter,
    backup_warning_count: backupDevices.filter((item) => item.backup_warning).length,
    backup_stale_after_seconds: backupStaleAfter, r2_status: r2Summary.r2_status, devices: backupDevices };
}

export async function getRevenueReport(
  request: Request,
  db: D1Database,
  backupBucket?: R2Bucket,
): Promise<Response> {
  const url = new URL(request.url);
  const period = url.searchParams.get("period") ?? "day";
  const anchor = url.searchParams.get("anchor") ?? hcmToday();
  let unexpectedParameter = false;
  url.searchParams.forEach((_value, key) => {
    if (key !== "period" && key !== "anchor") unexpectedParameter = true;
  });
  if (!["day", "week", "month"].includes(period) || !validDate(anchor)
    || unexpectedParameter) {
    return reply({ error: "INVALID_REPORT_RANGE" }, 400);
  }
  const range = dateRange(period, anchor);
  const result = await db.prepare(
    `SELECT
      COALESCE(SUM(CASE WHEN l.event_type='CASH_SALE' THEN l.amount_vnd ELSE 0 END),0) AS cash_sales_vnd,
      COALESCE(SUM(CASE WHEN l.event_type='QR_SALE' THEN l.amount_vnd ELSE 0 END),0) AS transfer_sales_vnd,
      COALESCE(SUM(CASE WHEN l.event_type='CASH_REFUND' THEN l.amount_vnd ELSE 0 END),0) AS cash_refunds_vnd,
      COALESCE(SUM(CASE WHEN l.event_type='QR_REFUND' THEN l.amount_vnd ELSE 0 END),0) AS transfer_refunds_vnd,
      COALESCE(SUM(CASE WHEN l.event_type IN ('CASH_SALE','QR_SALE') THEN 1 ELSE 0 END),0) AS paid_count,
      COALESCE(SUM(CASE WHEN l.event_type IN ('CASH_REFUND','QR_REFUND') THEN 1 ELSE 0 END),0) AS refund_count
     FROM financial_ledger_entries l JOIN processed_events e ON e.event_id=l.event_id
     WHERE e.business_date >= ?1 AND e.business_date < ?2`,
  ).bind(range.start, range.end).first<Record<string, number>>();
  if (!result) return reply({ error: "REPORT_UNAVAILABLE" }, 503);
  const fields = ["cash_sales_vnd", "transfer_sales_vnd", "cash_refunds_vnd", "transfer_refunds_vnd", "paid_count", "refund_count"] as const;
  if (fields.some((field) => !Number.isSafeInteger(result[field]) || result[field] < 0)) {
    return reply({ error: "REPORT_AMOUNT_OUT_OF_RANGE" }, 503);
  }
  const grossSales = result.cash_sales_vnd + result.transfer_sales_vnd;
  const refunds = result.cash_refunds_vnd + result.transfer_refunds_vnd;
  if (!Number.isSafeInteger(grossSales) || !Number.isSafeInteger(refunds)) {
    return reply({ error: "REPORT_AMOUNT_OUT_OF_RANGE" }, 503);
  }
  const freshness = await getSyncSummary(db, backupBucket);
  return reply({ period, anchor, start_date: range.start, end_date_exclusive: range.end,
    metrics: { ...result, gross_sales_vnd: grossSales, refunds_vnd: refunds,
      net_sales_vnd: grossSales - refunds }, freshness });
}
