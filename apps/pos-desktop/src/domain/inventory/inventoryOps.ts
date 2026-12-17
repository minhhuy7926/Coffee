/**
 * Thao tác trên sổ kho ở màn Quản trị → Kho nguyên liệu (Claude, 17/12/2026).
 * Chỉ đụng dữ liệu kho trong `app_metadata` (JSON); không tạo chi phí, không đổi đơn hay thanh toán.
 */
import { recipeUnitFor, type ProductRecipe } from './recipes';

/** Phiếu do lệnh trừ kho theo công thức tạo ra (`recipe_stock.rs`): chỉ xem, không sửa. */
export const AUTO_USAGE_PREFIX = 'auto-usage-';
/** Số phiếu tay giữ lại trong lịch sử khi lưu. */
export const MANUAL_MOVEMENT_LIMIT = 50;

export const INVENTORY_CATEGORIES = [
  'Cà phê & Trà',
  'Sữa & Topping',
  'Đường & Siro',
  'Hoa quả tươi',
  'Đồ ăn vặt',
  'Bao bì tiêu hao',
] as const;

export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];

interface MovementLike {
  readonly id: string;
}

export function isAutoMovement(movement: MovementLike): boolean {
  return movement.id.startsWith(AUTO_USAGE_PREFIX);
}

/** YYYYMMDD theo giờ Việt Nam, giống `day_key` của `recipe_stock.rs`. */
export function vnDayKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${pick('year')}${pick('month')}${pick('day')}`;
}

/**
 * Cắt lịch sử còn `limit` phiếu mới nhất, nhưng không bao giờ bỏ phiếu tự trừ của hôm nay:
 * lệnh trừ kho cộng dồn vào đúng phiếu đó, mất phiếu thì lượng đã trừ trong ngày không còn dấu vết.
 */
export function trimMovements<T extends MovementLike>(
  movements: readonly T[],
  todayKey: string = vnDayKey(),
  limit: number = MANUAL_MOVEMENT_LIMIT,
): T[] {
  const todayPrefix = `${AUTO_USAGE_PREFIX}${todayKey}-`;
  return movements.filter((movement, index) => index < limit || movement.id.startsWith(todayPrefix));
}

export interface ProductNameLike {
  readonly id: string;
  readonly name: string;
}

/** Tên các món có nguyên liệu này trong công thức (định lượng > 0), theo thứ tự thực đơn. */
export function dishesUsingItem(
  itemId: string,
  recipes: readonly ProductRecipe[],
  products: readonly ProductNameLike[],
): string[] {
  const using = new Set(
    recipes
      .filter((recipe) => recipe.lines.some((line) => line.itemId === itemId && line.quantity > 0))
      .map((recipe) => recipe.productId),
  );
  const names = products.filter((p) => using.has(p.id)).map((p) => p.name);
  const known = new Set(products.map((p) => p.id));
  for (const id of using) if (!known.has(id)) names.push(id);
  return names;
}

/**
 * Đổi đơn vị kho của nguyên liệu: định lượng trong công thức được hiểu theo đơn vị pha chế của
 * đơn vị kho (kg → g, lít → ml, còn lại giữ nguyên), nên mọi lần đổi đơn vị đều có thể đổi nghĩa.
 * Trả về đơn vị pha chế trước/sau để báo cho chủ quán, hoặc null nếu không đổi.
 */
export function recipeUnitChange(
  oldUnit: string,
  newUnit: string,
): { readonly before: string; readonly after: string } | null {
  if (oldUnit.trim().toLowerCase() === newUnit.trim().toLowerCase()) return null;
  return { before: recipeUnitFor(oldUnit).unit, after: recipeUnitFor(newUnit).unit };
}

export interface EditableItem {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly unit: string;
  readonly minStock: number;
  readonly maxStock: number;
  readonly lastUnitCostVnd: number;
  readonly supplier: string;
}

export interface ItemDraft {
  readonly name: string;
  readonly category: string;
  readonly unit: string;
  readonly minStock: string;
  readonly maxStock: string;
  readonly lastUnitCostVnd: string;
  readonly supplier: string;
}

export function toItemDraft(item: EditableItem): ItemDraft {
  return {
    name: item.name,
    category: item.category,
    unit: item.unit,
    minStock: String(item.minStock),
    maxStock: String(item.maxStock),
    lastUnitCostVnd: String(item.lastUnitCostVnd),
    supplier: item.supplier,
  };
}

function parseDecimal(raw: string): number {
  return Number(raw.trim().replace(',', '.'));
}

export type DraftResult =
  | { readonly ok: true; readonly value: Omit<EditableItem, 'id'> }
  | { readonly ok: false; readonly error: string };

/** Kiểm tra và đổi bản nháp thành dữ liệu lưu được. `otherNames` dùng để chặn trùng tên. */
export function validateItemDraft(draft: ItemDraft, otherNames: readonly string[]): DraftResult {
  const name = draft.name.trim();
  if (!name) return { ok: false, error: 'Nhập tên nguyên liệu.' };
  if (name.length > 80) return { ok: false, error: 'Tên nguyên liệu tối đa 80 ký tự.' };
  if (otherNames.some((n) => n.trim().toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: `Đã có nguyên liệu tên "${name}".` };
  }
  if (!(INVENTORY_CATEGORIES as readonly string[]).includes(draft.category)) {
    return { ok: false, error: 'Chọn nhóm nguyên liệu.' };
  }
  const unit = draft.unit.trim();
  if (!unit || unit.length > 16) return { ok: false, error: 'Nhập đơn vị (tối đa 16 ký tự).' };
  const minStock = parseDecimal(draft.minStock);
  const maxStock = parseDecimal(draft.maxStock);
  if (!Number.isFinite(minStock) || minStock < 0) return { ok: false, error: 'Ngưỡng tối thiểu phải là số không âm.' };
  if (!Number.isFinite(maxStock) || maxStock <= 0) return { ok: false, error: 'Ngưỡng tối đa phải lớn hơn 0.' };
  if (minStock > maxStock) return { ok: false, error: 'Ngưỡng tối thiểu không được lớn hơn tối đa.' };
  const cost = Number(draft.lastUnitCostVnd.replace(/[^\d]/g, ''));
  if (!Number.isSafeInteger(cost) || cost < 0 || cost > 100_000_000) {
    return { ok: false, error: 'Đơn giá không hợp lệ.' };
  }
  return {
    ok: true,
    value: {
      name,
      category: draft.category,
      unit,
      minStock,
      maxStock,
      lastUnitCostVnd: cost,
      supplier: draft.supplier.trim() || 'Tự nhập',
    },
  };
}

export interface OpeningRowInput {
  readonly quantity: string;
  readonly unitCostVnd: string;
}

interface StockItem {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
  readonly currentStock: number;
  readonly lastUnitCostVnd: number;
  readonly updatedAt: string;
}

export interface OpeningMovement {
  readonly id: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly kind: 'IMPORT';
  readonly quantity: number;
  readonly unit: string;
  readonly unitCostVnd: number;
  readonly totalVnd: number;
  readonly note: string;
  readonly createdAt: string;
}

export type OpeningResult<T> =
  | { readonly ok: true; readonly items: T[]; readonly movements: OpeningMovement[] }
  | { readonly ok: false; readonly error: string };

/**
 * Nhập tồn đầu kỳ cho nhiều nguyên liệu trong một lần lưu. Mỗi dòng có số lượng > 0 thành một phiếu
 * IMPORT và được cộng vào tồn. Không tạo chi phí: tồn đầu kỳ không phải khoản mua mới.
 * Dòng để trống được bỏ qua; dòng sai thì không lưu gì cả.
 */
export function applyOpeningStock<T extends StockItem>(
  items: readonly T[],
  rows: Readonly<Record<string, OpeningRowInput>>,
  stamp: string,
  today: string,
  idSeed: string,
): OpeningResult<T> {
  const movements: OpeningMovement[] = [];
  const updates = new Map<string, { quantity: number; cost: number }>();
  for (const item of items) {
    const row = rows[item.id];
    if (!row || row.quantity.trim() === '') continue;
    const quantity = parseDecimal(row.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
      return { ok: false, error: `Số lượng của "${item.name}" phải lớn hơn 0.` };
    }
    const costRaw = row.unitCostVnd.replace(/[^\d]/g, '');
    const cost = costRaw === '' ? item.lastUnitCostVnd : Number(costRaw);
    if (!Number.isSafeInteger(cost) || cost < 0 || cost > 100_000_000) {
      return { ok: false, error: `Đơn giá của "${item.name}" không hợp lệ.` };
    }
    updates.set(item.id, { quantity, cost });
    movements.push({
      id: `mov-opening-${idSeed}-${item.id}`,
      itemId: item.id,
      itemName: item.name,
      kind: 'IMPORT',
      quantity,
      unit: item.unit,
      unitCostVnd: cost,
      totalVnd: Math.round(quantity * cost),
      note: 'Tồn đầu kỳ',
      createdAt: stamp,
    });
  }
  if (!movements.length) return { ok: false, error: 'Nhập số lượng cho ít nhất một nguyên liệu.' };
  const nextItems = items.map((item) => {
    const update = updates.get(item.id);
    if (!update) return item;
    return {
      ...item,
      currentStock: Math.round((item.currentStock + update.quantity) * 1000) / 1000,
      lastUnitCostVnd: update.cost,
      updatedAt: today,
    };
  });
  return { ok: true, items: nextItems, movements };
}
