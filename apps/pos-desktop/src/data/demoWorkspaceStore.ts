import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken } from './auth/authService';
import { isTauriRuntime, type StorageErrorDto } from './menu';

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
}

interface WorkspaceOpsResponseDto {
  readonly available: boolean;
  readonly snapshot: WorkspaceOpsSnapshotDto | null;
  readonly error: StorageErrorDto | null;
}

export interface DemoInventoryItem {
  readonly id: string;
  readonly name: string;
  readonly category: 'Cà phê & Trà' | 'Sữa & Topping' | 'Bao bì tiêu hao';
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

const DEFAULT_INVENTORY: readonly DemoInventoryItem[] = [
  {
    id: 'inv-coffee-bean',
    name: 'Cà phê hạt rang mộc Arabica/Robusta',
    category: 'Cà phê & Trà',
    unit: 'kg',
    currentStock: 3.5,
    minStock: 5,
    maxStock: 25,
    lastUnitCostVnd: 235_000,
    supplier: 'Rang xay Đà Lạt',
    updatedAt: '2026-12-02',
  },
  {
    id: 'inv-fresh-milk',
    name: 'Sữa tươi thanh trùng không đường',
    category: 'Sữa & Topping',
    unit: 'lít',
    currentStock: 4,
    minStock: 10,
    maxStock: 40,
    lastUnitCostVnd: 34_000,
    supplier: 'NPP Sữa tươi',
    updatedAt: '2026-12-02',
  },
  {
    id: 'inv-condensed-milk',
    name: 'Sữa đặc có đường lon 1kg',
    category: 'Sữa & Topping',
    unit: 'lon',
    currentStock: 14,
    minStock: 8,
    maxStock: 30,
    lastUnitCostVnd: 58_000,
    supplier: 'NPP Nguyên liệu pha chế',
    updatedAt: '2026-12-01',
  },
  {
    id: 'inv-matcha',
    name: 'Bột Matcha Nhật nguyên chất',
    category: 'Cà phê & Trà',
    unit: 'gói',
    currentStock: 2,
    minStock: 4,
    maxStock: 15,
    lastUnitCostVnd: 340_000,
    supplier: 'Kho trà Nhật',
    updatedAt: '2026-12-01',
  },
  {
    id: 'inv-oolong',
    name: 'Trà Ô Long rang nguyên lá',
    category: 'Cà phê & Trà',
    unit: 'kg',
    currentStock: 6,
    minStock: 3,
    maxStock: 12,
    lastUnitCostVnd: 260_000,
    supplier: 'Trà Bảo Lộc',
    updatedAt: '2026-11-30',
  },
  {
    id: 'inv-syrup',
    name: 'Siro đường mía pha chế',
    category: 'Sữa & Topping',
    unit: 'chai',
    currentStock: 9,
    minStock: 5,
    maxStock: 20,
    lastUnitCostVnd: 95_000,
    supplier: 'NPP Nguyên liệu pha chế',
    updatedAt: '2026-11-30',
  },
  {
    id: 'inv-cups',
    name: 'Ly nhựa 500ml kèm nắp cầu',
    category: 'Bao bì tiêu hao',
    unit: 'lốc 50 cái',
    currentStock: 4,
    minStock: 10,
    maxStock: 50,
    lastUnitCostVnd: 42_000,
    supplier: 'Bao bì Minh Phát',
    updatedAt: '2026-12-02',
  },
  {
    id: 'inv-straws',
    name: 'Ống hút giấy bọc màng',
    category: 'Bao bì tiêu hao',
    unit: 'hộp 200 cái',
    currentStock: 12,
    minStock: 5,
    maxStock: 25,
    lastUnitCostVnd: 36_000,
    supplier: 'Bao bì Minh Phát',
    updatedAt: '2026-11-29',
  },
];

const DEFAULT_MOVEMENTS: readonly DemoStockMovement[] = [
  {
    id: 'mov-1',
    itemId: 'inv-coffee-bean',
    itemName: 'Cà phê hạt rang mộc Arabica/Robusta',
    kind: 'IMPORT',
    quantity: 5,
    unit: 'kg',
    unitCostVnd: 235_000,
    totalVnd: 1_175_000,
    note: 'Nhập đợt đầu tuần',
    createdAt: '2026-12-01 08:30',
  },
  {
    id: 'mov-2',
    itemId: 'inv-fresh-milk',
    itemName: 'Sữa tươi thanh trùng không đường',
    kind: 'USAGE',
    quantity: 6,
    unit: 'lít',
    unitCostVnd: 34_000,
    totalVnd: 204_000,
    note: 'Xuất pha chế ca sáng & chiều',
    createdAt: '2026-12-02 14:10',
  },
];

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
  readonly source: 'sqlite' | 'local';
}> {
  const localInventory = loadDemoInventory();
  const localMovements = loadDemoStockMovements();
  const localExpenses = loadDemoExpenses();

  if (!isTauriRuntime()) {
    return {
      inventory: localInventory,
      movements: localMovements,
      expenses: localExpenses,
      source: 'local',
    };
  }
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) {
    return {
      inventory: localInventory,
      movements: localMovements,
      expenses: localExpenses,
      source: 'local',
    };
  }

  try {
    const response = await invoke<WorkspaceOpsResponseDto>('get_workspace_ops_data', {
      sessionToken,
    });
    if (response.available && response.snapshot) {
      const hasInv = Array.isArray(response.snapshot.inventory);
      const hasMov = Array.isArray(response.snapshot.movements);
      const hasExp = Array.isArray(response.snapshot.expenses);

      const inventory = hasInv ? response.snapshot.inventory! : localInventory;
      const movements = hasMov ? response.snapshot.movements! : localMovements;
      const expenses = hasExp ? response.snapshot.expenses! : localExpenses;

      saveDemoInventory(inventory);
      saveDemoStockMovements(movements);
      saveDemoExpenses(expenses);

      if (!hasInv || !hasMov || !hasExp) {
        // Seed initial workspace records into SQLite once so backups include them
        try {
          await invoke<WorkspaceOpsResponseDto>('save_workspace_ops_data', {
            sessionToken,
            input: {
              inventory: hasInv ? null : inventory,
              movements: hasMov ? null : movements,
              expenses: hasExp ? null : expenses,
            },
          });
        } catch {
          // Ignore best-effort initial seed error
        }
      }

      return { inventory, movements, expenses, source: 'sqlite' };
    }
  } catch {
    // Fallback cleanly to local mirror
  }

  return {
    inventory: localInventory,
    movements: localMovements,
    expenses: localExpenses,
    source: 'local',
  };
}

export async function saveWorkspaceOpsToSqlite(input: {
  readonly inventory?: readonly DemoInventoryItem[];
  readonly movements?: readonly DemoStockMovement[];
  readonly expenses?: readonly DemoExpenseRecord[];
}): Promise<boolean> {
  if (input.inventory) saveDemoInventory(input.inventory);
  if (input.movements) saveDemoStockMovements(input.movements);
  if (input.expenses) saveDemoExpenses(input.expenses);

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
