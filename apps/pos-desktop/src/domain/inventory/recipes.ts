/**
 * Công thức định lượng (BOM) cho từng món và phép tính trừ kho theo công thức.
 *
 * - Định lượng trong công thức ghi theo "đơn vị pha chế": g nếu kho tính kg/g, ml nếu kho
 *   tính lít/l/ml, còn lại dùng đúng đơn vị kho (quả, cái, hũ, gói…).
 * - Topping chọn kèm món (modifier `demo-topping-<productId>`) được trừ theo công thức của
 *   chính món topping đó, nhân với số lượng món.
 * - Logic này phải khớp với `src-tauri/src/storage/recipe_stock.rs` (bản chạy thật trên SQLite).
 */

export interface RecipeLine {
  /** `id` của nguyên liệu trong kho (`DemoInventoryItem.id`). */
  readonly itemId: string;
  /** Định lượng cho 1 phần, theo đơn vị pha chế (xem `recipeUnitFor`). */
  readonly quantity: number;
}

export interface ProductRecipe {
  readonly productId: string;
  readonly lines: readonly RecipeLine[];
  readonly note?: string;
  readonly updatedAt: string;
}

export interface StockItemLike {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
  readonly currentStock: number;
  readonly minStock: number;
  readonly maxStock: number;
  readonly lastUnitCostVnd: number;
}

export interface SoldLine {
  readonly productId: string;
  readonly quantity: number;
  /** Modifier đã chọn (topping), `quantity` là số lượng trên 1 phần. */
  readonly modifiers: readonly { readonly id: string; readonly quantity?: number }[];
}

export const TOPPING_MODIFIER_PREFIX = 'demo-topping-';

const WEIGHT_UNITS = new Set(['kg', 'kí', 'ký', 'kilogram']);
const VOLUME_UNITS = new Set(['lít', 'lit', 'l', 'liter', 'litre']);

/** Đơn vị dùng khi nhập định lượng và hệ số quy đổi về đơn vị kho. */
export function recipeUnitFor(stockUnit: string): { readonly unit: string; readonly toStock: number } {
  const u = stockUnit.trim().toLowerCase();
  if (WEIGHT_UNITS.has(u)) return { unit: 'g', toStock: 0.001 };
  if (VOLUME_UNITS.has(u)) return { unit: 'ml', toStock: 0.001 };
  return { unit: stockUnit.trim() || 'đơn vị', toStock: 1 };
}

/** Làm tròn 3 chữ số thập phân để tồn kho không bị trôi số do dấu phẩy động. */
export function roundStock(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function recipeKeyForModifier(modifierId: string): string | null {
  return modifierId.startsWith(TOPPING_MODIFIER_PREFIX)
    ? modifierId.slice(TOPPING_MODIFIER_PREFIX.length)
    : null;
}

/** Giá vốn nguyên liệu cho 1 phần (VND, làm tròn). Nguyên liệu không còn trong kho bị bỏ qua. */
export function recipeCostVnd(
  recipe: Pick<ProductRecipe, 'lines'> | undefined,
  items: readonly StockItemLike[],
): number {
  if (!recipe) return 0;
  const byId = new Map(items.map((item) => [item.id, item]));
  let total = 0;
  for (const line of recipe.lines) {
    const item = byId.get(line.itemId);
    if (!item) continue;
    total += line.quantity * recipeUnitFor(item.unit).toStock * item.lastUnitCostVnd;
  }
  return Math.round(total);
}

/**
 * Tổng lượng cần trừ theo đơn vị kho, gom theo nguyên liệu.
 * Món chưa có công thức được trả về trong `missingRecipes` để báo cho chủ quán.
 */
export function computeConsumption(
  soldLines: readonly SoldLine[],
  recipes: readonly ProductRecipe[],
  items: readonly StockItemLike[],
): { readonly usage: ReadonlyMap<string, number>; readonly missingRecipes: readonly string[] } {
  const recipeById = new Map(recipes.map((r) => [r.productId, r]));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const usage = new Map<string, number>();
  const missing = new Set<string>();

  const addRecipe = (productId: string, portions: number) => {
    const recipe = recipeById.get(productId);
    if (!recipe || recipe.lines.length === 0) {
      missing.add(productId);
      return;
    }
    for (const line of recipe.lines) {
      const item = itemById.get(line.itemId);
      if (!item || !(line.quantity > 0)) continue;
      const delta = line.quantity * recipeUnitFor(item.unit).toStock * portions;
      usage.set(item.id, roundStock((usage.get(item.id) ?? 0) + delta));
    }
  };

  for (const sold of soldLines) {
    if (!(sold.quantity > 0)) continue;
    addRecipe(sold.productId, sold.quantity);
    for (const modifier of sold.modifiers) {
      const toppingId = recipeKeyForModifier(modifier.id);
      if (toppingId) addRecipe(toppingId, sold.quantity * Math.max(1, modifier.quantity ?? 1));
    }
  }
  return { usage, missingRecipes: [...missing] };
}

export function isLowStock(item: Pick<StockItemLike, 'currentStock' | 'maxStock'>): boolean {
  if (!Number.isFinite(item.currentStock) || !Number.isFinite(item.maxStock) || item.maxStock <= 0) return false;
  return Math.round(item.currentStock * 1000) * 5 < Math.round(item.maxStock * 1000);
}

/** Áp lượng dùng vào tồn kho (không cho âm), trả về danh sách mới. */
export function applyUsage<T extends StockItemLike>(
  items: readonly T[],
  usage: ReadonlyMap<string, number>,
): T[] {
  return items.map((item) => {
    const used = usage.get(item.id);
    if (!used) return item;
    return { ...item, currentStock: Math.max(0, roundStock(item.currentStock - used)) };
  });
}

/** Nguyên liệu vừa rơi xuống dưới ngưỡng sau lần trừ kho này. */
export function newlyLowItems<T extends StockItemLike>(before: readonly T[], after: readonly T[]): T[] {
  const wasLow = new Set(before.filter(isLowStock).map((i) => i.id));
  return after.filter((i) => isLowStock(i) && !wasLow.has(i.id));
}
