type OrderRow = { order_id: string; order_code: string; event_id: string; device_id: string;
  business_date: string; status: string; payment_method: string; total_vnd: number;
  snapshot_json: string | null; created_at_epoch: number; refunded_vnd: number;
  service_mode: string; table_id: string | null; table_name_snapshot: string;
  display_code?: string | null; order_day?: string | null };

const displayCodeSql = "COALESCE(NULLIF(CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json,'$.display_code') END,''),order_code)";
const orderDaySql = "COALESCE(NULLIF(CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json,'$.order_day') END,''),business_date)";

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

export async function getAdminOrders(request: Request, db: D1Database): Promise<Response> {
  const p = new URL(request.url).searchParams;
  let invalidKey = false;
  p.forEach((_value, key) => { if (!["search", "from", "to", "status", "limit", "offset", "sort"].includes(key)) invalidKey = true; });
  const search = (p.get("search") ?? "").trim();
  const from = p.get("from") ?? "";
  const to = p.get("to") ?? "";
  const status = p.get("status") ?? "";
  const limit = Number(p.get("limit") ?? "25");
  const offset = Number(p.get("offset") ?? "0");
  const sort = p.get("sort") ?? "newest";
  if (invalidKey || search.length > 128 || (from && !validDate(from)) || (to && !validDate(to))
    || (from && to && from > to) || !["", "PAID", "REFUNDED", "CANCELLED"].includes(status)
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 50
    || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000
    || !["newest", "oldest"].includes(sort)) return reply({ error: "INVALID_FILTER" }, 400);
  const where = `WHERE (?1='' OR order_id LIKE '%'||?1||'%' OR order_code LIKE '%'||?1||'%' OR ${displayCodeSql} LIKE '%'||?1||'%')
    AND (?2='' OR business_date>=?2) AND (?3='' OR business_date<=?3)
    AND (?4='' OR status=?4)`;
  const params = [search.replace(/[%_\\]/g, ""), from, to, status];
  const count = await db.prepare(`SELECT COUNT(*) AS n FROM synced_orders ${where}`)
    .bind(...params).first<{ n: number }>();
  const direction = sort === "newest" ? "DESC" : "ASC";
  const rows = await db.prepare(`SELECT order_id,order_code,event_id,device_id,business_date,status,
    payment_method,total_vnd,refunded_vnd,created_at_epoch,
    service_mode,table_id,table_name_snapshot,
    ${displayCodeSql} AS display_code, ${orderDaySql} AS order_day FROM synced_orders ${where}
    ORDER BY business_date ${direction}, created_at_epoch ${direction}, order_id ${direction} LIMIT ?5 OFFSET ?6`)
    .bind(...params, limit, offset).all<Omit<OrderRow, "snapshot_json">>();
  return reply({ items: rows.results, total: count?.n ?? 0, limit, offset, sort,
    source: "ACKNOWLEDGED_CLOUD_EVENTS", cancelled_sync_available: false });
}

export async function getAdminOrderDetail(db: D1Database, orderId: string): Promise<Response> {
  const row = await db.prepare("SELECT * FROM synced_orders WHERE order_id=?1")
    .bind(orderId).first<OrderRow>();
  if (!row) return reply({ error: "ORDER_NOT_FOUND" }, 404);
  const events = await db.prepare(
    `SELECT event_id,event_type,amount_vnd,business_date,created_at FROM processed_events
      WHERE event_id=?1 OR json_extract(payload_json,'$.order_id')=?2
      ORDER BY created_at,event_id`,
  ).bind(row.event_id, orderId).all();
  const snapshot = row.snapshot_json ? JSON.parse(row.snapshot_json) as Record<string, unknown> : null;
  return reply({ order: { ...row, snapshot_json: undefined,
    display_code: typeof snapshot?.display_code === "string" && snapshot.display_code ? snapshot.display_code : row.order_code,
    order_day: typeof snapshot?.order_day === "string" && snapshot.order_day ? snapshot.order_day : row.business_date,
    snapshot_available: row.snapshot_json !== null,
    snapshot },
    events: events.results, source: "ACKNOWLEDGED_CLOUD_EVENTS" });
}
