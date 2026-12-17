import {
  normalizeVnKey,
  RECIPE_SEED_INGREDIENTS,
  RECIPE_SEED_RECIPES,
} from './recipeSeed';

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

export async function seedInventoryRecipes(db: D1Database): Promise<Response> {
  const [productsRes, ingredientsRes, stockRes, configuredRes] = await Promise.all([
    db.prepare('SELECT product_id, name FROM menu_products').all<{ product_id: string; name: string }>(),
    db.prepare('SELECT ingredient_id, name, unit FROM inventory_ingredients').all<{
      ingredient_id: string;
      name: string;
      unit: string;
    }>(),
    db.prepare('SELECT item_id, name, unit FROM inventory_stock_items').all<{
      item_id: string;
      name: string;
      unit: string;
    }>(),
    db
      .prepare("SELECT DISTINCT product_id FROM inventory_recipe_drafts WHERE variant_id = ''")
      .all<{ product_id: string }>(),
  ]);

  const now = Math.floor(Date.now() / 1000);
  const existingIngById = new Map<string, string>();
  const existingIngByNameUnit = new Map<string, string>();
  const existingIngByName = new Map<string, string>();
  for (const row of ingredientsRes.results) {
    existingIngById.set(row.ingredient_id, row.ingredient_id);
    existingIngByNameUnit.set(`${normalizeVnKey(row.name)}::${row.unit}`, row.ingredient_id);
    if (!existingIngByName.has(normalizeVnKey(row.name))) {
      existingIngByName.set(normalizeVnKey(row.name), row.ingredient_id);
    }
  }

  const existingStockKeys = new Set<string>();
  const existingStockNames = new Set<string>();
  for (const row of stockRes.results) {
    existingStockKeys.add(`${normalizeVnKey(row.name)}::${normalizeVnKey(row.unit)}`);
    existingStockNames.add(normalizeVnKey(row.name));
  }

  const statements: D1PreparedStatement[] = [];
  const seedToIngredientId = new Map<string, string>();
  let addedIngredients = 0;
  let addedStockItems = 0;

  for (const seed of RECIPE_SEED_INGREDIENTS) {
    const nameKey = normalizeVnKey(seed.name);
    const matchedIngId =
      existingIngById.get(seed.id) ??
      existingIngByNameUnit.get(`${nameKey}::${seed.recipeUnit}`) ??
      existingIngByName.get(nameKey);

    if (matchedIngId) {
      seedToIngredientId.set(seed.id, matchedIngId);
    } else {
      seedToIngredientId.set(seed.id, seed.id);
      addedIngredients += 1;
      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO inventory_ingredients
               (ingredient_id, name, unit, reorder_threshold_milli, is_active, updated_at_epoch)
             VALUES (?1, ?2, ?3, ?4, 1, ?5)`,
          )
          .bind(seed.id, seed.name, seed.recipeUnit, 0, now),
      );
    }

    const stockKey = `${nameKey}::${normalizeVnKey(seed.stockUnit)}`;
    if (!existingStockKeys.has(stockKey) && !existingStockNames.has(nameKey)) {
      addedStockItems += 1;
      existingStockKeys.add(stockKey);
      existingStockNames.add(nameKey);
      const stockItemId = `stk-${seed.id.replace(/^ing-/, '')}`;
      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO inventory_stock_items
               (item_id, name, category, unit, current_stock, max_stock, last_unit_cost_vnd, supplier, updated_at_epoch)
             VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, '', ?7)`,
          )
          .bind(stockItemId, seed.name, seed.stockCategory, seed.stockUnit, seed.maxStock, seed.unitCostVnd, now),
      );
    }
  }

  const productById = new Set(productsRes.results.map((p) => p.product_id));
  const productByName = new Map<string, string>();
  for (const p of productsRes.results) {
    const key = normalizeVnKey(p.name);
    if (!productByName.has(key)) productByName.set(key, p.product_id);
  }

  const configuredProducts = new Set(configuredRes.results.map((r) => r.product_id));
  let addedRecipes = 0;
  let skippedRecipes = 0;
  let unmatchedRecipes = 0;

  for (const recipe of RECIPE_SEED_RECIPES) {
    const matchedProductId = productById.has(recipe.productId)
      ? recipe.productId
      : productByName.get(normalizeVnKey(recipe.productName));

    if (!matchedProductId) {
      unmatchedRecipes += 1;
      continue;
    }
    if (configuredProducts.has(matchedProductId)) {
      skippedRecipes += 1;
      continue;
    }

    configuredProducts.add(matchedProductId);
    addedRecipes += 1;
    for (const [seedIngId, quantity] of recipe.lines) {
      const targetIngId = seedToIngredientId.get(seedIngId) ?? seedIngId;
      const quantityMilli = Math.round(quantity * 1000);
      if (quantityMilli <= 0) continue;
      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO inventory_recipe_drafts
               (product_id, variant_id, ingredient_id, quantity_milli, updated_at_epoch)
             VALUES (?1, '', ?2, ?3, ?4)`,
          )
          .bind(matchedProductId, targetIngId, quantityMilli, now),
      );
    }
  }

  const CHUNK_SIZE = 40;
  for (let offset = 0; offset < statements.length; offset += CHUNK_SIZE) {
    await db.batch(statements.slice(offset, offset + CHUNK_SIZE));
  }

  return reply({
    status: 'seeded',
    added_stock_items: addedStockItems,
    added_ingredients: addedIngredients,
    added_recipes: addedRecipes,
    skipped_recipes: skippedRecipes,
    unmatched_recipes: unmatchedRecipes,
    total_configured_recipes: configuredProducts.size,
  });
}
