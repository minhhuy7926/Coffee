type PromotionRow = {
  promotion_id: string; code: string; title: string;
  discount_kind: 'PERCENT' | 'FIXED'; discount_value: number;
  max_discount_vnd: number | null; status: 'DRAFT'; updated_at_epoch: number;
};
const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
  'x-content-type-options': 'nosniff' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

export async function getPromotionDrafts(db: D1Database): Promise<Response> {
  const data = await db.prepare(`SELECT promotion_id, code, title, discount_kind, discount_value,
    max_discount_vnd, status, updated_at_epoch FROM promotion_drafts ORDER BY updated_at_epoch DESC, code`)
    .all<PromotionRow>();
  return reply({ promotions: data.results, application_status: 'NOT_ENABLED',
    loyalty_status: 'NOT_CONFIGURED',
    message: 'Ưu đãi chỉ là bản nháp; POS chưa áp mã hay cộng điểm. Cần chốt điều kiện, hạn mức STAFF và quy tắc hoàn tiền trước khi bật.' });
}

export async function savePromotionDraft(request: Request, db: D1Database, existingId?: string): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return reply({ error: 'BODY_TOO_LARGE' }, 413);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid');
    body = parsed as Record<string, unknown>;
  } catch { return reply({ error: 'INVALID_JSON' }, 400); }
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const kind = body.discount_kind;
  const value = body.discount_value;
  const cap = body.max_discount_vnd ?? null;
  if (!/^[A-Z0-9_-]{4,24}$/.test(code) || title.length < 1 || title.length > 100 ||
      (kind !== 'PERCENT' && kind !== 'FIXED') || !Number.isSafeInteger(value) ||
      Number(value) < 1 || Number(value) > (kind === 'PERCENT' ? 10000 : 1_000_000_000) ||
      (cap !== null && (!Number.isSafeInteger(cap) || Number(cap) < 1 || Number(cap) > 1_000_000_000))) {
    return reply({ error: 'INVALID_PROMOTION', message: 'Mã, tên và mức giảm không hợp lệ.' }, 400);
  }
  if (existingId) {
    const found = await db.prepare('SELECT promotion_id FROM promotion_drafts WHERE promotion_id = ?1')
      .bind(existingId).first();
    if (!found) return reply({ error: 'PROMOTION_NOT_FOUND' }, 404);
  }
  const id = existingId ?? `promo_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const conflict = await db.prepare('SELECT promotion_id FROM promotion_drafts WHERE code = ?1 AND promotion_id != ?2')
    .bind(code, id).first();
  if (conflict) return reply({ error: 'DUPLICATE_CODE' }, 409);
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(`INSERT INTO promotion_drafts
    (promotion_id, code, title, discount_kind, discount_value, max_discount_vnd, status, updated_at_epoch)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'DRAFT', ?7)
    ON CONFLICT(promotion_id) DO UPDATE SET code=excluded.code, title=excluded.title,
      discount_kind=excluded.discount_kind, discount_value=excluded.discount_value,
      max_discount_vnd=excluded.max_discount_vnd, updated_at_epoch=excluded.updated_at_epoch`)
    .bind(id, code, title, kind, value, cap, now).run();
  return reply({ promotion: { promotion_id: id, code, title, discount_kind: kind,
    discount_value: value, max_discount_vnd: cap, status: 'DRAFT', updated_at_epoch: now } }, existingId ? 200 : 201);
}
