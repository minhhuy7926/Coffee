type RateRow = { staff_id: string; hourly_rate_vnd: number; effective_month: string;
  note: string; status: 'DRAFT'; updated_at_epoch: number };
const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
  'x-content-type-options': 'nosniff' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

export async function getPayrollDrafts(db: D1Database): Promise<Response> {
  const rows = await db.prepare(`SELECT staff_id, hourly_rate_vnd, effective_month, note, status,
    updated_at_epoch FROM payroll_rate_drafts ORDER BY staff_id, effective_month DESC`).all<RateRow>();
  return reply({ rates: rows.results, payroll_status: 'NOT_ENABLED',
    message: 'Đây là đơn giá nháp để chuẩn bị đối chiếu. Chưa tính lương, tăng ca, làm tròn hoặc ghi chi phí từ giờ trực.' });
}

export async function savePayrollDraft(request: Request, db: D1Database, staffId: string): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 2048) return reply({ error: 'BODY_TOO_LARGE' }, 413);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid');
    body = parsed as Record<string, unknown>;
  } catch { return reply({ error: 'INVALID_JSON' }, 400); }
  const rate = body.hourly_rate_vnd;
  const month = body.effective_month;
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (!Number.isSafeInteger(rate) || Number(rate) < 1 || Number(rate) > 10_000_000 ||
      typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || note.length > 500) {
    return reply({ error: 'INVALID_PAYROLL_DRAFT' }, 400);
  }
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(`INSERT INTO payroll_rate_drafts
    (staff_id, hourly_rate_vnd, effective_month, note, status, updated_at_epoch)
    VALUES (?1, ?2, ?3, ?4, 'DRAFT', ?5)
    ON CONFLICT(staff_id, effective_month) DO UPDATE SET hourly_rate_vnd=excluded.hourly_rate_vnd,
      note=excluded.note,
      updated_at_epoch=excluded.updated_at_epoch`)
    .bind(staffId, rate, month, note, now).run();
  return reply({ rate: { staff_id: staffId, hourly_rate_vnd: rate,
    effective_month: month, note, status: 'DRAFT', updated_at_epoch: now } });
}
