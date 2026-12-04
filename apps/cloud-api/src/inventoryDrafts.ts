type IngredientRow = {
  ingredient_id: string; name: string; unit: 'g' | 'ml' | 'cai';
  reorder_threshold_milli: number; is_active: number; updated_at_epoch: number;
};

const headers = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

async function parseBody(request: Request): Promise<Record<string, unknown> | Response> {
  const raw = await request.text();
  if (raw.length > 8192) return reply({ error: 'BODY_TOO_LARGE' }, 413);
  try {
    const body: unknown = JSON.parse(raw);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch { /* handled below */ }
  return reply({ error: 'INVALID_JSON' }, 400);
}

export async function getInventoryDrafts(db: D1Database): Promise<Response> {
  const [ingredients, recipes] = await Promise.all([
    db.prepare(`SELECT ingredient_id, name, unit, reorder_threshold_milli, is_active, updated_at_epoch
                  FROM inventory_ingredients ORDER BY name COLLATE NOCASE, ingredient_id`).all<IngredientRow>(),
    db.prepare(`SELECT product_id, variant_id, ingredient_id, quantity_milli, updated_at_epoch
                  FROM inventory_recipe_drafts ORDER BY product_id, variant_id, ingredient_id`).all(),
  ]);
  return reply({
    ingredients: ingredients.results.map((row) => ({ ...row, is_active: row.is_active === 1 })),
    recipes: recipes.results,
    costing_status: 'NOT_READY',
    stock_status: 'NOT_CONFIGURED',
    message: 'Công thức đang là bản nháp. Chưa có tồn đầu kỳ, giá nhập đã đối chiếu và bút toán trừ kho nên chưa tính COGS hay lợi nhuận thực tế.',
  });
}

export async function saveIngredientDraft(request: Request, db: D1Database, ingredientId?: string): Promise<Response> {
  const body = await parseBody(request);
  if (body instanceof Response) return body;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const unit = body.unit;
  const threshold = body.reorder_threshold_milli ?? 0;
  const active = body.is_active ?? true;
  if (name.length < 1 || name.length > 100 || !['g', 'ml', 'cai'].includes(String(unit)) ||
      !Number.isSafeInteger(threshold) || Number(threshold) < 0 || Number(threshold) > 1_000_000_000_000 ||
      typeof active !== 'boolean') {
    return reply({ error: 'INVALID_INGREDIENT', message: 'Tên, đơn vị và ngưỡng cảnh báo phải hợp lệ.' }, 400);
  }
  const id = ingredientId ?? `ing_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = Math.floor(Date.now() / 1000);
  if (ingredientId) {
    const found = await db.prepare('SELECT ingredient_id, unit FROM inventory_ingredients WHERE ingredient_id = ?1')
      .bind(id).first<{ ingredient_id: string; unit: string }>();
    if (!found) return reply({ error: 'INGREDIENT_NOT_FOUND' }, 404);
    if (found.unit !== unit) {
      const referenced = await db.prepare('SELECT ingredient_id FROM inventory_recipe_drafts WHERE ingredient_id = ?1 LIMIT 1')
        .bind(id).first();
      if (referenced) return reply({ error: 'INGREDIENT_UNIT_IN_USE',
        message: 'Đơn vị đang được dùng trong công thức. Hãy tạo nguyên liệu mới để tránh đổi ý nghĩa định lượng cũ.' }, 409);
    }
  }
  const duplicate = await db.prepare(`SELECT ingredient_id FROM inventory_ingredients
    WHERE name = ?1 COLLATE NOCASE AND unit = ?2 AND ingredient_id != ?3`)
    .bind(name, unit, id).first();
  if (duplicate) return reply({ error: 'DUPLICATE_INGREDIENT' }, 409);
  await db.prepare(`INSERT INTO inventory_ingredients
    (ingredient_id, name, unit, reorder_threshold_milli, is_active, updated_at_epoch)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6)
    ON CONFLICT(ingredient_id) DO UPDATE SET name=excluded.name, unit=excluded.unit,
      reorder_threshold_milli=excluded.reorder_threshold_milli,
      is_active=excluded.is_active, updated_at_epoch=excluded.updated_at_epoch`)
    .bind(id, name, unit, threshold, active ? 1 : 0, now).run();
  return reply({ ingredient: { ingredient_id: id, name, unit, reorder_threshold_milli: threshold,
    is_active: active, updated_at_epoch: now } }, ingredientId ? 200 : 201);
}

export async function saveRecipeDraft(request: Request, db: D1Database, productId: string): Promise<Response> {
  const body = await parseBody(request);
  if (body instanceof Response) return body;
  const variantId = body.variant_id ?? '';
  const lines = body.lines;
  if (typeof variantId !== 'string' || variantId.length > 64 ||
      !Array.isArray(lines) || lines.length > 100) {
    return reply({ error: 'INVALID_RECIPE' }, 400);
  }
  const product = await db.prepare('SELECT product_id FROM menu_products WHERE product_id = ?1')
    .bind(productId).first();
  if (!product) return reply({ error: 'PRODUCT_NOT_FOUND' }, 404);
  if (variantId) {
    const variant = await db.prepare('SELECT variant_id FROM menu_variants WHERE variant_id = ?1 AND product_id = ?2')
      .bind(variantId, productId).first();
    if (!variant) return reply({ error: 'VARIANT_NOT_FOUND' }, 404);
  }
  const seen = new Set<string>();
  const parsed: { ingredient_id: string; quantity_milli: number }[] = [];
  for (const line of lines) {
    if (!line || typeof line !== 'object' || Array.isArray(line)) return reply({ error: 'INVALID_RECIPE_LINE' }, 400);
    const item = line as Record<string, unknown>;
    if (typeof item.ingredient_id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(item.ingredient_id) ||
        !Number.isSafeInteger(item.quantity_milli) || Number(item.quantity_milli) <= 0 ||
        Number(item.quantity_milli) > 1_000_000_000_000 || seen.has(item.ingredient_id)) {
      return reply({ error: 'INVALID_RECIPE_LINE' }, 400);
    }
    seen.add(item.ingredient_id);
    parsed.push({ ingredient_id: item.ingredient_id, quantity_milli: Number(item.quantity_milli) });
  }
  if (parsed.length) {
    const known = await db.prepare(`SELECT ingredient_id, unit FROM inventory_ingredients WHERE is_active = 1
      AND ingredient_id IN (${parsed.map(() => '?').join(',')})`)
      .bind(...parsed.map((line) => line.ingredient_id)).all<{ ingredient_id: string; unit: string }>();
    if (known.results.length !== parsed.length) return reply({ error: 'INGREDIENT_INACTIVE_OR_MISSING' }, 400);
    const units = new Map(known.results.map((item) => [item.ingredient_id, item.unit]));
    if (parsed.some((line) => units.get(line.ingredient_id) === 'cai' && line.quantity_milli % 1000 !== 0)) {
      return reply({ error: 'PIECE_QUANTITY_MUST_BE_WHOLE' }, 400);
    }
  }
  const now = Math.floor(Date.now() / 1000);
  const statements = [db.prepare('DELETE FROM inventory_recipe_drafts WHERE product_id = ?1 AND variant_id = ?2')
    .bind(productId, variantId), ...parsed.map((line) => db.prepare(`INSERT INTO inventory_recipe_drafts
    (product_id, variant_id, ingredient_id, quantity_milli, updated_at_epoch) VALUES (?1, ?2, ?3, ?4, ?5)`)
    .bind(productId, variantId, line.ingredient_id, line.quantity_milli, now))];
  await db.batch(statements);
  return reply({ product_id: productId, variant_id: variantId, lines: parsed,
    costing_status: 'NOT_READY' });
}
