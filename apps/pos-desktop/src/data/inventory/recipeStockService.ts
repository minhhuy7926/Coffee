import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken } from '../auth/authService';
import {
  applyUsage,
  computeConsumption,
  isLowStock,
  roundStock,
  type SoldLine,
} from '../../domain/inventory/recipes';
import {
  loadDemoInventory,
  loadDemoRecipes,
  loadDemoStockMovements,
  saveDemoInventory,
  saveDemoStockMovements,
  type DemoStockMovement,
} from '../demoWorkspaceStore';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export interface LowStockAlertDto {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
  readonly currentStock: number;
  readonly minStock: number;
}

export interface RecipeConsumptionResultDto {
  readonly recipesConfigured: boolean;
  readonly processedOrders: number;
  readonly missingRecipeProducts: readonly string[];
  readonly lowStock: readonly LowStockAlertDto[];
}

interface RecipeConsumptionResponseDto {
  readonly available: boolean;
  readonly result: RecipeConsumptionResultDto | null;
  readonly error: StorageErrorDto | null;
}

function lowStockFrom(items: ReturnType<typeof loadDemoInventory>): LowStockAlertDto[] {
  return items.filter(isLowStock).map((item) => ({
    id: item.id,
    name: item.name,
    unit: item.unit,
    currentStock: item.currentStock,
    minStock: roundStock(item.maxStock * 0.2),
  }));
}

function vnStamp(date: Date): { readonly day: string; readonly stamp: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  const stamp = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  return { day: parts, stamp };
}

/**
 * Chế độ xem thử trên trình duyệt (không có SQLite): trừ kho ngay từ giỏ vừa thanh toán.
 * Bản chạy thật trên Windows dùng lệnh Rust `apply_recipe_stock_consumption`.
 */
function applyLocally(soldLines: readonly SoldLine[]): RecipeConsumptionResultDto {
  const recipes = loadDemoRecipes();
  const before = loadDemoInventory();
  const { usage, missingRecipes } = computeConsumption(soldLines, recipes, before);
  if (soldLines.length === 0 || usage.size === 0) {
    return {
      recipesConfigured: recipes.length > 0,
      processedOrders: 0,
      missingRecipeProducts: missingRecipes,
      lowStock: lowStockFrom(before),
    };
  }
  const after = applyUsage(before, usage);
  const { day, stamp } = vnStamp(new Date());
  const movements: DemoStockMovement[] = [...loadDemoStockMovements()];
  for (const item of before) {
    const used = usage.get(item.id);
    if (!used) continue;
    const id = `auto-usage-${day.replace(/-/g, '')}-${item.id}`;
    const index = movements.findIndex((m) => m.id === id);
    const prev = index >= 0 ? movements[index] : null;
    const quantity = roundStock((prev?.quantity ?? 0) + used);
    const orders = ((prev as { autoOrderCount?: number } | null)?.autoOrderCount ?? 0) + 1;
    const next = {
      id,
      itemId: item.id,
      itemName: item.name,
      kind: 'USAGE' as const,
      quantity,
      unit: item.unit,
      unitCostVnd: item.lastUnitCostVnd,
      totalVnd: Math.round(quantity * item.lastUnitCostVnd),
      note: `Tự trừ theo công thức món trong ngày (${orders} lượt đơn)`,
      createdAt: stamp,
      autoOrderCount: orders,
    };
    if (index >= 0) movements[index] = next;
    else movements.unshift(next);
  }
  saveDemoInventory(after);
  saveDemoStockMovements(movements.slice(0, 200));
  return {
    recipesConfigured: recipes.length > 0,
    processedOrders: 1,
    missingRecipeProducts: missingRecipes,
    lowStock: lowStockFrom(after),
  };
}

/**
 * Trừ kho theo công thức cho các đơn đã thanh toán (gọi lại bao nhiêu lần cũng không trừ trùng).
 * `soldLines` chỉ dùng cho chế độ trình duyệt; trên Tauri Rust tự đọc đơn từ SQLite.
 */
export async function applyRecipeStockConsumption(
  soldLines: readonly SoldLine[] = [],
): Promise<RecipeConsumptionResultDto | null> {
  if (!isTauriRuntime()) return applyLocally(soldLines);
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) return null;
  try {
    const response = await invoke<RecipeConsumptionResponseDto>('apply_recipe_stock_consumption', {
      sessionToken,
    });
    return response.available ? response.result : null;
  } catch {
    return null;
  }
}

const DISMISSED_LOW_STOCK_KEY = 'brewpos.lowStock.dismissed';

/**
 * Nguyên liệu sắp hết mà thu ngân đã bấm "Đã biết". Giữ trong sessionStorage: chuyển qua lại
 * Quản trị ↔ bán hàng không báo lại, nhưng mở lại app vẫn được nhắc.
 */
export function loadDismissedLowStock(): Set<string> {
  try {
    const raw = window.sessionStorage.getItem(DISMISSED_LOW_STOCK_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveDismissedLowStock(ids: ReadonlySet<string>): void {
  try {
    window.sessionStorage.setItem(DISMISSED_LOW_STOCK_KEY, JSON.stringify([...ids]));
  } catch {
    // sessionStorage unavailable: the warning just shows again next time.
  }
}
