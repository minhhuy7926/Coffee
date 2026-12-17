import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken } from './auth/authService';
import { isTauriRuntime, type StorageErrorDto } from './menu';
import type { ProductRecipe } from '../domain/inventory/recipes';
import { RECIPE_SEED, RECIPE_SEED_INVENTORY } from './inventory/recipeSeed';

/**
 * Operational Workspace Store for Inventory & Expense Tracking.
 * - On Windows desktop (Tauri): persisted in SQLite (`brewpos.sqlite`, `app_metadata`) so data
 *   survives restarts and is included in SQLite backups, with `localStorage` mirror cache.
 * - STRICT SAFETY BOUNDARY: never alters SQLite financial_ledger_entries, orders, payments, shifts, or RBAC.
 */

interface WorkspaceOpsSnapshotDto {
  readonly inventory: DemoInventoryItem[] | null;
  readonly movements: DemoStockMovement[] | null;
  readonly expenses: DemoExpenseRecord[] | null;
  readonly recipes?: ProductRecipe[] | null;
}

interface WorkspaceOpsResponseDto {
  readonly available: boolean;
  readonly snapshot: WorkspaceOpsSnapshotDto | null;
  readonly error: StorageErrorDto | null;
}

export interface DemoInventoryItem {
  readonly id: string;
  readonly name: string;
  readonly category:
    | 'Cà phê & Trà'
    | 'Sữa & Topping'
    | 'Đường & Siro'
    | 'Hoa quả tươi'
    | 'Đồ ăn vặt'
    | 'Bao bì tiêu hao';
  readonly unit: string;
  readonly currentStock: number;
  readonly minStock: number;
  readonly maxStock: number;
  readonly lastUnitCostVnd: number;
  readonly supplier: string;
  readonly updatedAt: string;
}

export interface DemoStockMovement {
  readonly id: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly kind: 'IMPORT' | 'USAGE' | 'WASTE';
  readonly quantity: number;
  readonly unit: string;
  readonly unitCostVnd: number;
  readonly totalVnd: number;
  readonly note: string;
  readonly createdAt: string;
  /** Chỉ có ở phiếu tự trừ theo công thức: số lượt đơn đã gộp trong ngày. */
  readonly autoOrderCount?: number;
}

export type DemoExpenseCategory =
  | 'INGREDIENT'
  | 'CONSUMABLE'
  | 'ASSET_MULTI_PERIOD'
  | 'SALARY_COL_J'
  | 'OPERATING_OTHER';

export interface DemoExpenseRecord {
  readonly id: string;
  readonly date: string;
  readonly category: DemoExpenseCategory;
  readonly title: string;
  readonly amountVnd: number;
  readonly note: string;
}

const INVENTORY_KEY = 'brewpos.demo.inventory.v1';
const MOVEMENTS_KEY = 'brewpos.demo.stock_movements.v1';
const EXPENSES_KEY = 'brewpos.demo.expenses.v1';
const RECIPES_KEY = 'brewpos.demo.recipes.v1';

/** Cài mới: dùng bộ nguyên liệu khớp công thức mẫu (tồn đầu = 0, chủ quán nhập tồn đầu kỳ). */
const DEFAULT_INVENTORY: readonly DemoInventoryItem[] = RECIPE_SEED_INVENTORY;

const DEFAULT_MOVEMENTS: readonly DemoStockMovement[] = [];

const DEFAULT_EXPENSES: readonly DemoExpenseRecord[] = [
  {
    id: 'exp-1',
    date: '2026-12-02',
    category: 'INGREDIENT',
    title: 'Nhập cà phê hạt & sữa tươi thanh trùng (mẫu)',
    amountVnd: 1_850_000,
    note: 'Đối chiếu tab Sổ mua hàng (Nguyên liệu)',
  },
  {
    id: 'exp-2',
    date: '2026-12-01',
    category: 'CONSUMABLE',
    title: 'Ly nhựa 500ml, nắp cầu, ống hút giấy (mẫu)',
    amountVnd: 620_000,
    note: 'Đồ tiêu hao trong kỳ — tính vào chi phí kỳ',
  },
  {
    id: 'exp-3',
    date: '2026-12-01',
    category: 'ASSET_MULTI_PERIOD',
    title: 'Máy xay cà phê quầy bar (mẫu)',
    amountVnd: 4_500_000,
    note: 'Thiết bị bền nhiều kỳ — tách riêng, KHÔNG trừ thẳng vào lợi nhuận tạm tính',
  },
  {
    id: 'exp-4',
    date: '2026-12-01',
    category: 'SALARY_COL_J',
    title: 'Lương thực nhận nhân viên (Cột J · mẫu)',
    amountVnd: 5_000_000,
    note: 'Chỉ tính cột Thực nhận (J), không cộng trùng lương theo ngày',
  },
  {
    id: 'exp-5',
    date: '2026-12-01',
    category: 'OPERATING_OTHER',
    title: 'Tiền điện, nước & Internet quầy (mẫu)',
    amountVnd: 950_000,
    note: 'Chi phí vận hành cố định hàng tháng',
  },
];

function safeRead<T>(key: string, fallback: readonly T[]): T[] {
  if (typeof window === 'undefined') return [...fallback];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [...fallback];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [...fallback];
  } catch {
    return [...fallback];
  }
}

function safeWrite<T>(key: string, value: readonly T[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}

export function loadDemoInventory(): DemoInventoryItem[] {
  return safeRead(INVENTORY_KEY, []);
}

export function saveDemoInventory(items: readonly DemoInventoryItem[]): void {
  safeWrite(INVENTORY_KEY, items);
}

export function loadDemoStockMovements(): DemoStockMovement[] {
  return safeRead(MOVEMENTS_KEY, []);
}

export function saveDemoStockMovements(movements: readonly DemoStockMovement[]): void {
  safeWrite(MOVEMENTS_KEY, movements);
}

export function loadDemoRecipes(): ProductRecipe[] {
  return safeRead(RECIPES_KEY, RECIPE_SEED);
}

export function saveDemoRecipes(recipes: readonly ProductRecipe[]): void {
  safeWrite(RECIPES_KEY, recipes);
}

export function loadDemoExpenses(): DemoExpenseRecord[] {
  return safeRead(EXPENSES_KEY, []);
}

export function saveDemoExpenses(expenses: readonly DemoExpenseRecord[]): void {
  safeWrite(EXPENSES_KEY, expenses);
}

export interface WorkspaceRows {
  inventory: DemoInventoryItem[];
  movements: DemoStockMovement[];
  expenses: DemoExpenseRecord[];
}

// Every persisted field must still match. An edited fixture belongs to the shop.
function unchangedFixture<T extends { id: string }>(row: T, fixtures: readonly T[]): boolean {
  const seed = fixtures.find((item) => item.id === row.id);
  return !!seed && Object.keys(seed).length === Object.keys(row).length &&
    (Object.keys(seed) as (keyof T)[]).every((key) => seed[key] === row[key]);
}

export function planSampleCleanup(rows: WorkspaceRows) {
  const movements = rows.movements.filter((row) => !unchangedFixture(row, DEFAULT_MOVEMENTS));
  const usedItems = new Set(movements.map((row) => row.itemId));
  const inventory = rows.inventory.filter((row) => usedItems.has(row.id) || !unchangedFixture(row, DEFAULT_INVENTORY));
  const expenses = rows.expenses.filter((row) => !unchangedFixture(row, DEFAULT_EXPENSES));
  const labels = [
    ...rows.inventory.filter((row) => !inventory.includes(row)).map((row) => 'Kho · ' + row.name),
    ...rows.movements.filter((row) => !movements.includes(row)).map((row) => 'Nhập xuất · ' + row.itemName + ' · ' + row.createdAt),
    ...rows.expenses.filter((row) => !expenses.includes(row)).map((row) => 'Chi phí · ' + row.title),
  ];
  return { remaining: { inventory, movements, expenses }, labels };
}

export async function removeReviewedSamples(expected: WorkspaceRows): Promise<void> {
  const { remaining, labels } = planSampleCleanup(expected);
  if (!labels.length) return;
  const response = await invoke<WorkspaceOpsResponseDto>('save_workspace_ops_data', {
    sessionToken: getActiveSessionToken(),
    input: { ...remaining, expected },
  });
  if (!response.available || !response.snapshot) {
    throw new Error(typeof response.error?.detail === 'string' ? response.error.detail : 'Chưa dọn được dữ liệu. Hãy tải lại.');
  }
  saveDemoInventory(remaining.inventory);
  saveDemoStockMovements(remaining.movements);
  saveDemoExpenses(remaining.expenses);
}

export async function loadWorkspaceOpsFromSqlite(): Promise<{
  readonly inventory: DemoInventoryItem[];
  readonly movements: DemoStockMovement[];
  readonly expenses: DemoExpenseRecord[];
  readonly recipes: ProductRecipe[];
  readonly source: 'sqlite' | 'local';
}> {
  const localInventory = loadDemoInventory();
  const localMovements = loadDemoStockMovements();
  const localExpenses = loadDemoExpenses();
  const localRecipes = loadDemoRecipes();
  const local = {
    inventory: localInventory,
    movements: localMovements,
    expenses: localExpenses,
    recipes: localRecipes,
    source: 'local' as const,
  };

  if (!isTauriRuntime()) return local;
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) return local;

  try {
    const response = await invoke<WorkspaceOpsResponseDto>('get_workspace_ops_data', {
      sessionToken,
    });
    if (response.available && response.snapshot) {
      const hasInv = Array.isArray(response.snapshot.inventory);
      const hasMov = Array.isArray(response.snapshot.movements);
      const hasExp = Array.isArray(response.snapshot.expenses);
      const hasRec = Array.isArray(response.snapshot.recipes);

      const inventory = hasInv ? response.snapshot.inventory! : localInventory;
      const movements = hasMov ? response.snapshot.movements! : localMovements;
      const expenses = hasExp ? response.snapshot.expenses! : localExpenses;
      const recipes = hasRec ? response.snapshot.recipes! : localRecipes;

      saveDemoInventory(inventory);
      saveDemoStockMovements(movements);
      saveDemoExpenses(expenses);
      saveDemoRecipes(recipes);

      if (!hasInv || !hasMov || !hasExp || !hasRec) {
        // Seed initial workspace records into SQLite once so backups include them
        try {
          await invoke<WorkspaceOpsResponseDto>('save_workspace_ops_data', {
            sessionToken,
            input: {
              inventory: hasInv ? null : inventory,
              movements: hasMov ? null : movements,
              expenses: hasExp ? null : expenses,
              recipes: hasRec ? null : recipes,
            },
          });
        } catch {
          // Ignore best-effort initial seed error
        }
      }

      return { inventory, movements, expenses, recipes, source: 'sqlite' };
    }
  } catch {
    // Fallback cleanly to local mirror
  }

  return local;
}

export async function saveWorkspaceOpsToSqlite(input: {
  readonly inventory?: readonly DemoInventoryItem[];
  readonly movements?: readonly DemoStockMovement[];
  readonly expenses?: readonly DemoExpenseRecord[];
  readonly recipes?: readonly ProductRecipe[];
}): Promise<boolean> {
  if (input.inventory) saveDemoInventory(input.inventory);
  if (input.movements) saveDemoStockMovements(input.movements);
  if (input.expenses) saveDemoExpenses(input.expenses);
  if (input.recipes) saveDemoRecipes(input.recipes);

  if (!isTauriRuntime()) return false;
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) return false;

  try {
    const response = await invoke<WorkspaceOpsResponseDto>('save_workspace_ops_data', {
      sessionToken,
      input: {
        inventory: input.inventory ?? null,
        movements: input.movements ?? null,
        expenses: input.expenses ?? null,
        recipes: input.recipes ?? null,
      },
    });
    return response.available;
  } catch {
    return false;
  }
}

export function exportExpensesToCsv(expenses: readonly DemoExpenseRecord[]): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const header = ['Ngày', 'Nhóm chi phí', 'Nội dung', 'Số tiền (VND)', 'Ghi chú'];
  const escape = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
  const lines = [
    header.map(escape).join(','),
    ...expenses.map((e) =>
      [e.date, e.category, e.title, e.amountVnd, e.note].map(escape).join(','),
    ),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `brewpos-chi-phi-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
