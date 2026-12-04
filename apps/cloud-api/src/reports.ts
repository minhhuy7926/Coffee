import { getSyncSummary } from "./revenue";

type Filter = { from: string; to: string; method: "ALL" | "CASH" | "BANK_TRANSFER_QR"; shift: string };
type GroupRow = { business_date: string; method: string; shift_id: string;
  sales_vnd: number; refunds_vnd: number; paid_count: number; refund_count: number };
type DetailRow = { event_id: string; business_date: string; event_type: string;
  amount_vnd: number; payload_json: string; shift_id: string };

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

function parseFilter(request: Request): Filter | null {
  const p = new URL(request.url).searchParams;
  let unknown = false;
  p.forEach((_value, key) => { if (!["from", "to", "method", "shift"].includes(key)) unknown = true; });
  const from = p.get("from") ?? "";
  const to = p.get("to") ?? "";
  const method = p.get("method") ?? "ALL";
  const shift = p.get("shift") ?? "";
  if (unknown || !validDate(from) || !validDate(to) || from > to
    || !["ALL", "CASH", "BANK_TRANSFER_QR"].includes(method)
    || (shift !== "" && !/^[A-Za-z0-9_-]{1,128}$/.test(shift))) return null;
  const duration = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
  if (duration > 366) return null;
  return { from, to, method: method as Filter["method"], shift };
}

const methodExpression = "CASE WHEN e.event_type IN ('CASH_SALE','CASH_REFUND') THEN 'CASH' ELSE 'BANK_TRANSFER_QR' END";
const shiftExpression = "COALESCE(json_extract(e.payload_json,'$.shift_id'),'')";
const where = `WHERE e.business_date BETWEEN ?1 AND ?2
  AND e.event_type IN ('CASH_SALE','CASH_REFUND','QR_SALE','QR_REFUND')
  AND (?3='ALL' OR ${methodExpression}=?3)
  AND (?4='' OR ${shiftExpression}=?4)`;

export async function getLedgerReport(request: Request, db: D1Database): Promise<Response> {
  const filter = parseFilter(request);
  if (!filter) return reply({ error: "INVALID_REPORT_FILTER" }, 400);
  const data = await db.prepare(
    `SELECT e.business_date, ${methodExpression} AS method, ${shiftExpression} AS shift_id,
      COALESCE(SUM(CASE WHEN e.event_type IN ('CASH_SALE','QR_SALE') THEN l.amount_vnd ELSE 0 END),0) AS sales_vnd,
      COALESCE(SUM(CASE WHEN e.event_type IN ('CASH_REFUND','QR_REFUND') THEN l.amount_vnd ELSE 0 END),0) AS refunds_vnd,
      COALESCE(SUM(CASE WHEN e.event_type IN ('CASH_SALE','QR_SALE') THEN 1 ELSE 0 END),0) AS paid_count,
      COALESCE(SUM(CASE WHEN e.event_type IN ('CASH_REFUND','QR_REFUND') THEN 1 ELSE 0 END),0) AS refund_count
     FROM financial_ledger_entries l JOIN processed_events e ON e.event_id=l.event_id
     ${where} GROUP BY e.business_date,method,shift_id ORDER BY e.business_date,method,shift_id`,
  ).bind(filter.from, filter.to, filter.method, filter.shift).all<GroupRow>();
  const rows = data.results.map((row) => ({ ...row, net_vnd: row.sales_vnd - row.refunds_vnd }));
  const totals = { sales_vnd: 0, refunds_vnd: 0, net_vnd: 0, paid_count: 0, refund_count: 0 };
  for (const row of rows) {
    if (![row.sales_vnd, row.refunds_vnd, row.net_vnd, row.paid_count, row.refund_count]
      .every(Number.isSafeInteger)) return reply({ error: "REPORT_AMOUNT_OUT_OF_RANGE" }, 503);
    totals.sales_vnd += row.sales_vnd;
    totals.refunds_vnd += row.refunds_vnd;
    totals.net_vnd += row.net_vnd;
    totals.paid_count += row.paid_count;
    totals.refund_count += row.refund_count;
  }
  if (!Object.values(totals).every(Number.isSafeInteger)) return reply({ error: "REPORT_AMOUNT_OUT_OF_RANGE" }, 503);
  return reply({ filter, rows, totals, freshness: await getSyncSummary(db),
    source: "IMMUTABLE_CLOUD_LEDGER", generated_at: new Date().toISOString() });
}

function csvText(value: string): string {
  const guarded = /^[\s\uFEFF]*[=+\-@]/u.test(value) ? `'${value}` : value;
  return `"${guarded.replaceAll('"', '""')}"`;
}

export async function getLedgerCsv(request: Request, db: D1Database): Promise<Response> {
  const filter = parseFilter(request);
  if (!filter) return reply({ error: "INVALID_REPORT_FILTER" }, 400);
  const data = await db.prepare(
    `SELECT e.event_id,e.business_date,e.event_type,l.amount_vnd,e.payload_json,
      ${shiftExpression} AS shift_id
     FROM financial_ledger_entries l JOIN processed_events e ON e.event_id=l.event_id
     ${where} ORDER BY e.business_date,e.event_id LIMIT 5001`,
  ).bind(filter.from, filter.to, filter.method, filter.shift).all<DetailRow>();
  if (data.results.length > 5000) return reply({ error: "EXPORT_TOO_LARGE", limit: 5000 }, 413);
  const lines = ["ngay_kinh_doanh,phuong_thuc,ma_ca,loai_su_kien,so_tien_vnd,thu_thuan_vnd,ma_don,ma_don_hien_thi,ten_mon,ma_su_kien"];
  for (const row of data.results) {
    if (!Number.isSafeInteger(row.amount_vnd) || row.amount_vnd <= 0) return reply({ error: "REPORT_AMOUNT_OUT_OF_RANGE" }, 503);
    const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    const snapshot = payload.order_snapshot as { order_code?: string; lines?: { product_name_snapshot?: string }[] } | undefined;
    const names = Array.isArray(snapshot?.lines) ? snapshot.lines.map((item) => item.product_name_snapshot ?? "").join(" | ") : "";
    const isRefund = row.event_type.endsWith("_REFUND");
    const net = isRefund ? -row.amount_vnd : row.amount_vnd;
    lines.push([
      csvText(row.business_date), csvText(row.event_type.startsWith("CASH") ? "CASH" : "BANK_TRANSFER_QR"),
      csvText(row.shift_id), csvText(row.event_type), String(row.amount_vnd), String(net),
      csvText(typeof payload.order_id === "string" ? payload.order_id : ""),
      csvText(snapshot?.order_code ?? ""), csvText(names), csvText(row.event_id),
    ].join(","));
  }
  return new Response(`\uFEFF${lines.join("\r\n")}\r\n`, { headers: {
    "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-disposition": `attachment; filename="brewpos-ledger-${filter.from}-${filter.to}.csv"`,
  } });
}
