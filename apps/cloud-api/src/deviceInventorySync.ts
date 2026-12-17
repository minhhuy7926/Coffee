import { isLowStockItem, stockPercent } from "./inventoryStock";
import {
  isApnsConfigured,
  schedulePushWork,
  sendApnsAlertToAdminDevices,
  type PushNotificationEnv,
} from "./pushNotifications";

const MAX_SYNC_BODY_BYTES = 1_048_576;
const MAX_SYNC_ITEMS = 500;
const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const utf8Encoder = new TextEncoder();

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function normalizeVnKey(value: string): string {
  return value.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function mapStockUnitToRecipeUnit(unit: string): "g" | "ml" | "cai" {
  const normalized = normalizeVnKey(unit);
  if (normalized === "kg" || normalized === "kí" || normalized === "ký" || normalized === "kilogram") {
    return "g";
  }
  if (normalized === "lít" || normalized === "lit" || normalized === "l" || normalized === "liter" || normalized === "litre") {
    return "ml";
  }
  return "cai";
}

function mapStockCategory(category: unknown): "INGREDIENTS" | "SUPPLIES" {
  if (category === "SUPPLIES") return "SUPPLIES";
  if (typeof category === "string" && normalizeVnKey(category) === "bao bì tiêu hao") {
    return "SUPPLIES";
  }
  return "INGREDIENTS";
}

interface ExistingStockRow {
  item_id: string;
  name: string;
  unit: string;
  current_stock: number;
  max_stock: number;
}

interface ExistingIngredientRow {
  ingredient_id: string;
  name: string;
  unit: "g" | "ml" | "cai";
}

/**
 * POST /api/v1/devices/self/inventory — Sync real Kho nguyên liệu & Công thức món from Windows POS SQLite.
 */
export async function syncDeviceInventorySnapshot(
  request: Request,
  db: D1Database,
  deviceId: string,
  env?: PushNotificationEnv,
  ctx?: ExecutionContext,
  fetcher?: typeof fetch,
): Promise<Response> {
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return reply({ error: { code: "INVALID_BODY", message: "Không đọc được dữ liệu đồng bộ." } }, 400);
  }

  const bytes = utf8Encoder.encode(raw).byteLength;
  if (bytes > MAX_SYNC_BODY_BYTES) {
    return reply(
      { error: { code: "BODY_TOO_LARGE", message: "Dữ liệu kho/công thức vượt quá 1 MB." } },
      413,
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return reply({ error: { code: "INVALID_PAYLOAD", message: "Dữ liệu đồng bộ không hợp lệ." } }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: { code: "INVALID_JSON", message: "JSON đồng bộ không hợp lệ." } }, 400);
  }

  const hasInventory = body.inventory !== undefined;
  const hasRecipes = body.recipes !== undefined;
  if (!hasInventory && !hasRecipes) {
    return reply({ error: { code: "INVALID_PAYLOAD", message: "Thiếu dữ liệu inventory hoặc recipes." } }, 400);
  }
  if (hasInventory && (!Array.isArray(body.inventory) || body.inventory.length > MAX_SYNC_ITEMS)) {
    return reply({ error: { code: "INVALID_INVENTORY", message: "Danh sách nguyên liệu không hợp lệ." } }, 400);
  }
  if (hasRecipes && (!Array.isArray(body.recipes) || body.recipes.length > MAX_SYNC_ITEMS)) {
    return reply({ error: { code: "INVALID_RECIPES", message: "Danh sách công thức không hợp lệ." } }, 400);
  }

  const [existingStockRes, existingIngRes, productsRes, configuredRes] = await Promise.all([
    db
      .prepare("SELECT item_id, name, unit, current_stock, max_stock FROM inventory_stock_items")
      .all<ExistingStockRow>(),
    db
      .prepare("SELECT ingredient_id, name, unit FROM inventory_ingredients")
      .all<ExistingIngredientRow>(),
    db.prepare("SELECT product_id, name FROM menu_products").all<{ product_id: string; name: string }>(),
    db
      .prepare("SELECT DISTINCT product_id FROM inventory_recipe_drafts WHERE variant_id = ''")
      .all<{ product_id: string }>(),
  ]);

  const hadExistingStock = existingStockRes.results.length > 0;
  const prevLowByItemId = new Map<string, boolean>();
  const stockById = new Map<string, ExistingStockRow>();
  const stockByNameUnit = new Map<string, ExistingStockRow>();
  for (const row of existingStockRes.results) {
    prevLowByItemId.set(row.item_id, isLowStockItem(row.current_stock, row.max_stock));
    stockById.set(row.item_id, row);
    stockByNameUnit.set(`${normalizeVnKey(row.name)}::${normalizeVnKey(row.unit)}`, row);
  }

  const ingById = new Map<string, ExistingIngredientRow>();
  const ingByNameUnit = new Map<string, ExistingIngredientRow>();
  for (const row of existingIngRes.results) {
    ingById.set(row.ingredient_id, row);
    ingByNameUnit.set(`${normalizeVnKey(row.name)}::${row.unit}`, row);
  }

  const now = Math.floor(Date.now() / 1000);
  const statements: D1PreparedStatement[] = [];
  const posIdToIngId = new Map<string, string>();
  const keptStockIds = new Set<string>();
  const keptIngIds = new Set<string>();
  const newlyLowItems: { name: string; unit: string; current_stock: number; max_stock: number }[] = [];
  let syncedStockItems = 0;
  let syncedIngredients = 0;

  if (hasInventory) {
    for (const rawItem of body.inventory as unknown[]) {
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
        return reply({ error: { code: "INVALID_INVENTORY", message: "Mục nguyên liệu không hợp lệ." } }, 400);
      }
      const item = rawItem as Record<string, unknown>;
      const rawId = typeof item.id === "string" ? item.id.trim() : "";
      const name = typeof item.name === "string" ? item.name.normalize("NFC").trim().slice(0, 120) : "";
      const unit = typeof item.unit === "string" ? item.unit.normalize("NFC").trim().slice(0, 30) : "";
      const currentStockRaw = Number(item.currentStock ?? item.current_stock ?? 0);
      const maxStockRaw = Number(item.maxStock ?? item.max_stock ?? 0);
      const costRaw = Number(item.lastUnitCostVnd ?? item.last_unit_cost_vnd ?? 0);
      const supplier = typeof item.supplier === "string" ? item.supplier.normalize("NFC").trim().slice(0, 120) : "";

      if (
        !name ||
        !unit ||
        !Number.isFinite(currentStockRaw) ||
        currentStockRaw < 0 ||
        currentStockRaw > 1_000_000 ||
        !Number.isFinite(maxStockRaw) ||
        maxStockRaw <= 0 ||
        maxStockRaw > 1_000_000 ||
        !Number.isFinite(costRaw) ||
        costRaw < 0 ||
        costRaw > 1_000_000_000
      ) {
        continue;
      }

      const currentStock = round3(currentStockRaw);
      const maxStock = round3(maxStockRaw);
      const unitCostVnd = Math.round(costRaw);
      const category = mapStockCategory(item.category);
      const recipeUnit = mapStockUnitToRecipeUnit(unit);
      const nameKey = normalizeVnKey(name);

      const matchedStock =
        stockByNameUnit.get(`${nameKey}::${normalizeVnKey(unit)}`) ??
        (rawId ? stockById.get(rawId) : undefined);
      const stockItemId =
        matchedStock?.item_id ??
        (rawId && SAFE_ID_PATTERN.test(rawId) && !keptStockIds.has(rawId)
          ? rawId
          : `stk-${crypto.randomUUID()}`);

      keptStockIds.add(stockItemId);
      syncedStockItems += 1;
      statements.push(
        db
          .prepare(
            `INSERT INTO inventory_stock_items (
               item_id, name, category, unit, current_stock, max_stock,
               last_unit_cost_vnd, supplier, updated_at_epoch
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(item_id) DO UPDATE SET
               name = excluded.name,
               category = excluded.category,
               unit = excluded.unit,
               current_stock = excluded.current_stock,
               max_stock = excluded.max_stock,
               last_unit_cost_vnd = excluded.last_unit_cost_vnd,
               supplier = excluded.supplier,
               updated_at_epoch = excluded.updated_at_epoch`,
          )
          .bind(stockItemId, name, category, unit, currentStock, maxStock, unitCostVnd, supplier, now),
      );

      if (hadExistingStock && isLowStockItem(currentStock, maxStock) && prevLowByItemId.get(stockItemId) === false) {
        newlyLowItems.push({ name, unit, current_stock: currentStock, max_stock: maxStock });
      }

      const ingName = name.slice(0, 100);
      const matchedIng =
        ingByNameUnit.get(`${normalizeVnKey(ingName)}::${recipeUnit}`) ??
        (rawId ? ingById.get(rawId) : undefined);
      const ingId =
        matchedIng?.ingredient_id ??
        (rawId && SAFE_ID_PATTERN.test(rawId) && !keptIngIds.has(rawId)
          ? rawId
          : `ing_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`);

      if (rawId) posIdToIngId.set(rawId, ingId);
      keptIngIds.add(ingId);
      syncedIngredients += 1;
      statements.push(
        db
          .prepare(
            `INSERT INTO inventory_ingredients (
               ingredient_id, name, unit, reorder_threshold_milli, is_active, updated_at_epoch
             ) VALUES (?1, ?2, ?3, 0, 1, ?4)
             ON CONFLICT(ingredient_id) DO UPDATE SET
               name = excluded.name,
               unit = excluded.unit,
               is_active = 1,
               updated_at_epoch = excluded.updated_at_epoch`,
          )
          .bind(ingId, ingName, recipeUnit, now),
      );
    }

    for (const row of existingStockRes.results) {
      if (!keptStockIds.has(row.item_id)) {
        statements.push(
          db
            .prepare(
              `DELETE FROM inventory_stock_items
                WHERE item_id = ?1
                  AND NOT EXISTS (SELECT 1 FROM inventory_stock_movements WHERE item_id = ?1)`,
            )
            .bind(row.item_id),
        );
      }
    }
    for (const row of existingIngRes.results) {
      if (!keptIngIds.has(row.ingredient_id)) {
        statements.push(
          db
            .prepare(
              `UPDATE inventory_ingredients
                  SET is_active = 0, updated_at_epoch = ?2
                WHERE ingredient_id = ?1`,
            )
            .bind(row.ingredient_id, now),
        );
      }
    }
  }

  let syncedRecipes = 0;
  let skippedUnknownProducts = 0;

  if (hasRecipes) {
    const productIds = new Set(productsRes.results.map((p) => p.product_id));
    const productByName = new Map<string, string>();
    for (const p of productsRes.results) {
      const key = normalizeVnKey(p.name);
      if (!productByName.has(key)) productByName.set(key, p.product_id);
    }
    const syncedProductIds = new Set<string>();

    for (const rawRecipe of body.recipes as unknown[]) {
      if (!rawRecipe || typeof rawRecipe !== "object" || Array.isArray(rawRecipe)) {
        return reply({ error: { code: "INVALID_RECIPES", message: "Công thức không hợp lệ." } }, 400);
      }
      const recipe = rawRecipe as Record<string, unknown>;
      const rawPid = typeof recipe.productId === "string"
        ? recipe.productId.trim()
        : typeof recipe.product_id === "string"
          ? recipe.product_id.trim()
          : "";
      const rawName = typeof recipe.productName === "string" ? normalizeVnKey(recipe.productName) : "";
      const targetProductId = productIds.has(rawPid)
        ? rawPid
        : rawName
          ? productByName.get(rawName)
          : undefined;
      if (!targetProductId) {
        skippedUnknownProducts += 1;
        continue;
      }

      const rawLines = Array.isArray(recipe.lines) ? recipe.lines : [];
      const mergedByIng = new Map<string, number>();
      for (const rawLine of rawLines) {
        if (!rawLine || typeof rawLine !== "object" || Array.isArray(rawLine)) continue;
        const line = rawLine as Record<string, unknown>;
        const rawItemId =
          typeof line.itemId === "string"
            ? line.itemId.trim()
            : typeof line.ingredient_id === "string"
              ? line.ingredient_id.trim()
              : "";
        const qtyNum = Number(line.quantity ?? 0);
        if (!rawItemId || !Number.isFinite(qtyNum) || qtyNum <= 0) continue;

        const targetIngId =
          posIdToIngId.get(rawItemId) ??
          (ingById.has(rawItemId) ? rawItemId : undefined);
        if (!targetIngId) continue;

        const qtyMilli = Math.round(qtyNum * 1000);
        if (qtyMilli <= 0 || qtyMilli > 1_000_000_000_000) continue;
        mergedByIng.set(targetIngId, (mergedByIng.get(targetIngId) ?? 0) + qtyMilli);
      }

      syncedProductIds.add(targetProductId);
      statements.push(
        db
          .prepare("DELETE FROM inventory_recipe_drafts WHERE product_id = ?1 AND variant_id = ''")
          .bind(targetProductId),
      );
      if (mergedByIng.size > 0) {
        syncedRecipes += 1;
        for (const [ingId, quantityMilli] of mergedByIng.entries()) {
          statements.push(
            db
              .prepare(
                `INSERT INTO inventory_recipe_drafts
                   (product_id, variant_id, ingredient_id, quantity_milli, updated_at_epoch)
                 VALUES (?1, '', ?2, ?3, ?4)`,
              )
              .bind(targetProductId, ingId, quantityMilli, now),
          );
        }
      }
    }

    for (const prev of configuredRes.results) {
      if (!syncedProductIds.has(prev.product_id)) {
        statements.push(
          db
            .prepare("DELETE FROM inventory_recipe_drafts WHERE product_id = ?1 AND variant_id = ''")
            .bind(prev.product_id),
        );
      }
    }
  }

  const CHUNK_SIZE = 40;
  for (let offset = 0; offset < statements.length; offset += CHUNK_SIZE) {
    await db.batch(statements.slice(offset, offset + CHUNK_SIZE));
  }

  if (newlyLowItems.length > 0 && env && isApnsConfigured(env)) {
    const first = newlyLowItems[0]!;
    const alertBody =
      newlyLowItems.length === 1
        ? `${first.name} còn ${first.current_stock} ${first.unit} (${stockPercent(first.current_stock, first.max_stock)}%)`
        : `${newlyLowItems.length} nguyên liệu vừa xuống dưới 20%`;
    schedulePushWork(ctx, () =>
      sendApnsAlertToAdminDevices(
        db,
        env,
        {
          title: "Nguyên liệu sắp hết",
          body: alertBody,
          collapseId: `stock-sync-${deviceId}`,
          kind: "low_stock",
          target: "inventory",
        },
        fetcher,
      ),
    );
  }

  return reply({
    status: "synced",
    device_id: deviceId,
    synced_stock_items: syncedStockItems,
    synced_ingredients: syncedIngredients,
    synced_recipes: syncedRecipes,
    skipped_unknown_products: skippedUnknownProducts,
    synced_at_epoch: now,
  });
}
