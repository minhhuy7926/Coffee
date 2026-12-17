import {
  isApnsConfigured,
  schedulePushWork,
  sendApnsAlertToAdminDevices,
  type PushNotificationEnv,
} from "./pushNotifications";
import { writeQuickPurchaseToSheet, type SheetsImporterEnv } from "./sheetsImporter";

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

const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9:_-]{8,128}$/;

export function isLowStockItem(currentStock: number, maxStock: number): boolean {
  if (!Number.isFinite(currentStock) || !Number.isFinite(maxStock) || maxStock <= 0) {
    return false;
  }
  return Math.round(currentStock * 1000) * 5 < Math.round(maxStock * 1000);
}

export function stockPercent(currentStock: number, maxStock: number): number {
  if (!Number.isFinite(currentStock) || !Number.isFinite(maxStock) || maxStock <= 0) {
    return 0;
  }
  return Math.round((currentStock / maxStock) * 1000) / 10;
}

interface StockItemRow {
  item_id: string;
  name: string;
  category: "INGREDIENTS" | "SUPPLIES";
  unit: string;
  current_stock: number;
  max_stock: number;
  last_unit_cost_vnd: number;
  supplier: string;
  updated_at_epoch: number;
}

interface StockMovementRow {
  movement_id: string;
  item_id: string;
  item_name?: string;
  unit?: string;
  kind: "IMPORT" | "USAGE" | "WASTE";
  quantity: number;
  unit_cost_vnd: number;
  total_vnd: number;
  note: string;
  idempotency_key: string | null;
  sheet_updated_range: string | null;
  created_by: string;
  created_at_epoch: number;
}

function presentItem(row: StockItemRow) {
  return {
    ...row,
    is_low_stock: isLowStockItem(row.current_stock, row.max_stock),
    stock_percent: stockPercent(row.current_stock, row.max_stock),
  };
}

export async function getAdminInventoryStock(db: D1Database): Promise<Response> {
  const [itemsResult, movementsResult] = await Promise.all([
    db
      .prepare(
        `SELECT item_id, name, category, unit, current_stock, max_stock,
                last_unit_cost_vnd, supplier, updated_at_epoch
           FROM inventory_stock_items
          ORDER BY name COLLATE NOCASE ASC`,
      )
      .all<StockItemRow>(),
    db
      .prepare(
        `SELECT m.movement_id, m.item_id, i.name AS item_name, i.unit AS unit,
                m.kind, m.quantity, m.unit_cost_vnd, m.total_vnd, m.note,
                m.sheet_updated_range, m.created_by, m.created_at_epoch
           FROM inventory_stock_movements AS m
           JOIN inventory_stock_items AS i ON i.item_id = m.item_id
          ORDER BY m.created_at_epoch DESC, m.rowid DESC
          LIMIT 50`,
      )
      .all<StockMovementRow>(),
  ]);

  return reply({
    low_stock_threshold_percent: 20,
    items: itemsResult.results.map(presentItem),
    movements: movementsResult.results,
  });
}

export async function createAdminInventoryStockItem(
  request: Request,
  db: D1Database,
  env?: PushNotificationEnv,
  ctx?: ExecutionContext,
  fetcher?: typeof fetch,
): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) throw new Error();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: { code: "INVALID_INPUT", message: "Dữ liệu nguyên liệu không hợp lệ." } }, 400);
  }

  const name = typeof body.name === "string" ? body.name.normalize("NFC").trim() : "";
  const category = body.category === "INGREDIENTS" ? "INGREDIENTS" : body.category === "SUPPLIES" ? "SUPPLIES" : null;
  const unit = typeof body.unit === "string" ? body.unit.normalize("NFC").trim() : "";
  const currentStock = typeof body.current_stock === "number" ? body.current_stock : NaN;
  const maxStock = typeof body.max_stock === "number" ? body.max_stock : NaN;
  const lastUnitCostVnd =
    typeof body.last_unit_cost_vnd === "number" ? body.last_unit_cost_vnd : 0;
  const supplier = typeof body.supplier === "string" ? body.supplier.normalize("NFC").trim().slice(0, 120) : "";

  if (
    !name ||
    name.length > 120 ||
    !category ||
    !unit ||
    unit.length > 30 ||
    !Number.isFinite(currentStock) ||
    currentStock < 0 ||
    currentStock > 1_000_000 ||
    !Number.isFinite(maxStock) ||
    maxStock <= 0 ||
    maxStock > 1_000_000 ||
    !Number.isSafeInteger(lastUnitCostVnd) ||
    lastUnitCostVnd < 0 ||
    lastUnitCostVnd > 1_000_000_000
  ) {
    return reply(
      { error: { code: "INVALID_INPUT", message: "Kiểm tra tên, đơn vị, tồn hiện tại và mức tối đa (> 0)." } },
      400,
    );
  }

  const itemId = `stk-${crypto.randomUUID()}`;
  const now = Math.floor(Date.now() / 1000);
  const roundedCurrent = Math.round(currentStock * 1000) / 1000;
  const roundedMax = Math.round(maxStock * 1000) / 1000;

  try {
    await db
      .prepare(
        `INSERT INTO inventory_stock_items (
          item_id, name, category, unit, current_stock, max_stock,
          last_unit_cost_vnd, supplier, updated_at_epoch
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
      )
      .bind(itemId, name, category, unit, roundedCurrent, roundedMax, lastUnitCostVnd, supplier, now)
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/UNIQUE|constraint/i.test(msg)) {
      return reply(
        { error: { code: "DUPLICATE_INGREDIENT", message: "Nguyên liệu cùng tên và đơn vị đã tồn tại." } },
        409,
      );
    }
    throw err;
  }

  const created = await db
    .prepare(
      `SELECT item_id, name, category, unit, current_stock, max_stock,
              last_unit_cost_vnd, supplier, updated_at_epoch
         FROM inventory_stock_items
        WHERE item_id = ?1`,
    )
    .bind(itemId)
    .first<StockItemRow>();

  if (created && isLowStockItem(created.current_stock, created.max_stock) && env && isApnsConfigured(env)) {
    schedulePushWork(ctx, () =>
      sendApnsAlertToAdminDevices(
        db,
        env,
        {
          title: "Nguyên liệu sắp hết",
          body: `${created.name} còn ${created.current_stock} ${created.unit} (${stockPercent(created.current_stock, created.max_stock)}%)`,
          collapseId: `stock-${created.item_id}`,
          kind: "low_stock",
          target: "inventory",
          entityId: created.item_id,
        },
        fetcher,
      ),
    );
  }

  return reply({ item: created ? presentItem(created) : null }, 201);
}

export async function recordAdminInventoryMovement(
  request: Request,
  db: D1Database,
  env: SheetsImporterEnv & PushNotificationEnv,
  principalId: string,
  itemId: string,
  fetcher?: typeof fetch,
  ctx?: ExecutionContext,
): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) throw new Error();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: { code: "INVALID_INPUT", message: "Dữ liệu phiếu kho không hợp lệ." } }, 400);
  }

  const kind =
    body.kind === "IMPORT" ? "IMPORT" : body.kind === "USAGE" ? "USAGE" : body.kind === "WASTE" ? "WASTE" : null;
  const quantity = typeof body.quantity === "number" ? body.quantity : NaN;
  const unitCostInput =
    typeof body.unit_cost_vnd === "number" ? body.unit_cost_vnd : null;
  const note = typeof body.note === "string" ? body.note.normalize("NFC").trim().slice(0, 240) : "";
  const idempotencyKey =
    typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";

  if (
    !kind ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 100_000 ||
    (unitCostInput !== null && (!Number.isSafeInteger(unitCostInput) || unitCostInput < 0 || unitCostInput > 1_000_000_000))
  ) {
    return reply({ error: { code: "INVALID_INPUT", message: "Kiểm tra số lượng và đơn giá." } }, 400);
  }
  if (idempotencyKey && !IDEMPOTENCY_PATTERN.test(idempotencyKey)) {
    return reply({ error: { code: "INVALID_IDEMPOTENCY_KEY", message: "Mã chống trùng không hợp lệ." } }, 400);
  }

  const item = await db
    .prepare(
      `SELECT item_id, name, category, unit, current_stock, max_stock,
              last_unit_cost_vnd, supplier, updated_at_epoch
         FROM inventory_stock_items
        WHERE item_id = ?1`,
    )
    .bind(itemId)
    .first<StockItemRow>();

  if (!item) {
    return reply({ error: { code: "NOT_FOUND", message: "Không tìm thấy nguyên liệu." } }, 404);
  }

  const effectiveUnitCost = kind === "IMPORT" ? (unitCostInput ?? item.last_unit_cost_vnd) : item.last_unit_cost_vnd;
  const totalVnd = kind === "IMPORT" ? Math.round(quantity * effectiveUnitCost) : 0;

  if (kind === "IMPORT" && totalVnd > 0 && !idempotencyKey) {
    return reply(
      { error: { code: "IDEMPOTENCY_KEY_REQUIRED", message: "Thiếu mã chống trùng cho phiếu nhập có giá tiền." } },
      400,
    );
  }

  if (idempotencyKey) {
    const existing = await db
      .prepare(
        `SELECT movement_id, item_id, kind, quantity, unit_cost_vnd, total_vnd, note,
                idempotency_key, sheet_updated_range, created_by, created_at_epoch
           FROM inventory_stock_movements
          WHERE idempotency_key = ?1`,
      )
      .bind(idempotencyKey)
      .first<StockMovementRow>();
    if (existing) {
      if (
        existing.item_id !== itemId ||
        existing.kind !== kind ||
        Math.round(existing.quantity * 1000) !== Math.round(quantity * 1000) ||
        existing.total_vnd !== totalVnd
      ) {
        return reply(
          { error: { code: "IDEMPOTENCY_CONFLICT", message: "Mã giao dịch đã được dùng cho phiếu kho khác." } },
          409,
        );
      }
      return reply({
        status: "duplicate",
        item: presentItem(item),
        movement: { ...existing, item_name: item.name, unit: item.unit },
        sheet_range: existing.sheet_updated_range ?? null,
      });
    }
  }

  // Requirement 3: stock import with price MUST be confirmed written to Sheet BEFORE updating D1 stock/reporting success.
  let sheetRange: string | null = null;
  if (kind === "IMPORT" && totalVnd > 0) {
    const sheetOutcome = await writeQuickPurchaseToSheet({
      env,
      db,
      principalId,
      tab: item.category,
      itemName: item.name,
      quantity,
      unit: item.unit,
      amountVnd: totalVnd,
      note: note || "Nhập kho",
      idempotencyKey: `inv-${idempotencyKey}`,
      fetcher,
    });
    if (!sheetOutcome.ok) {
      return reply({ error: { code: sheetOutcome.code, message: sheetOutcome.message } }, sheetOutcome.statusCode);
    }
    sheetRange = sheetOutcome.range;
  }

  const wasLow = isLowStockItem(item.current_stock, item.max_stock);
  const delta = kind === "IMPORT" ? quantity : -quantity;
  const nextStock = Math.max(0, Math.round((item.current_stock + delta) * 1000) / 1000);
  const nextCost = kind === "IMPORT" ? effectiveUnitCost : item.last_unit_cost_vnd;
  const now = Math.floor(Date.now() / 1000);
  const movementId = `mov-${crypto.randomUUID()}`;

  await db.batch([
    db
      .prepare(
        `UPDATE inventory_stock_items
            SET current_stock = ?2,
                last_unit_cost_vnd = ?3,
                updated_at_epoch = ?4
          WHERE item_id = ?1`,
      )
      .bind(itemId, nextStock, nextCost, now),
    db
      .prepare(
        `INSERT INTO inventory_stock_movements (
          movement_id, item_id, kind, quantity, unit_cost_vnd, total_vnd,
          note, idempotency_key, sheet_updated_range, created_by, created_at_epoch
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
      )
      .bind(
        movementId,
        itemId,
        kind,
        quantity,
        effectiveUnitCost,
        totalVnd,
        note || (kind === "IMPORT" ? "Nhập kho" : kind === "WASTE" ? "Hao hụt" : "Xuất dùng"),
        idempotencyKey || null,
        sheetRange,
        principalId,
        now,
      ),
  ]);

  const isNowLow = isLowStockItem(nextStock, item.max_stock);
  if (!wasLow && isNowLow && isApnsConfigured(env)) {
    schedulePushWork(ctx, () =>
      sendApnsAlertToAdminDevices(
        db,
        env,
        {
          title: "Nguyên liệu sắp hết",
          body: `${item.name} còn ${nextStock} ${item.unit} (${stockPercent(nextStock, item.max_stock)}%)`,
          collapseId: `stock-${itemId}`,
          kind: "low_stock",
          target: "inventory",
          entityId: itemId,
        },
        fetcher,
      ),
    );
  }

  const [updatedItem, movement] = await Promise.all([
    db
      .prepare(
        `SELECT item_id, name, category, unit, current_stock, max_stock,
                last_unit_cost_vnd, supplier, updated_at_epoch
           FROM inventory_stock_items
          WHERE item_id = ?1`,
      )
      .bind(itemId)
      .first<StockItemRow>(),
    db
      .prepare(
        `SELECT movement_id, item_id, kind, quantity, unit_cost_vnd, total_vnd, note,
                sheet_updated_range, created_by, created_at_epoch
           FROM inventory_stock_movements
          WHERE movement_id = ?1`,
      )
      .bind(movementId)
      .first<StockMovementRow>(),
  ]);

  return reply(
    {
      status: "saved",
      item: updatedItem ? presentItem(updatedItem) : null,
      movement: movement ? { ...movement, item_name: item.name, unit: item.unit } : null,
      sheet_range: sheetRange,
    },
    201,
  );
}
