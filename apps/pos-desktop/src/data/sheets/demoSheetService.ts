import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

/**
 * STRICT TARGET GUARD:
 * Only the test copy `demochitieu` may be read.
 * Original `quanLyChiTieu` is NEVER accessed, edited, or swapped in.
 */
export const DEMO_SHEET_ID = '12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8';
export const DEMO_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8/edit';

export const DEMO_SHEET_TABS = {
  INGREDIENTS: 'Sổ mua hàng (Nguyên liệu)',
  SUPPLIES: 'Mua đồ dùng',
  SALARY: 'Bảng tính lương',
  DAILY_SALARY: 'Lương theo ngày',
} as const;

export interface DemoSheetCostItem {
  readonly tab: 'INGREDIENTS' | 'SUPPLIES';
  readonly rowNumber: number;
  readonly category: 'INGREDIENT' | 'CONSUMABLE' | 'ASSET_MULTI_PERIOD';
  readonly date: string;
  readonly itemName: string;
  readonly amountVnd: number;
  readonly note: string;
}

export interface DemoSheetSalaryRow {
  readonly rowNumber: number;
  readonly staffLabel: string;
  readonly netPayableVnd: number;
}

export interface DemoSheetSnapshot {
  readonly spreadsheetId: typeof DEMO_SHEET_ID;
  readonly sourceMode: 'DIRECT_SHEET' | 'CSV_IMPORT';
  readonly syncedAt: string;
  readonly periodLabel: string;
  readonly ingredientPurchasesVnd: number;
  readonly consumableSuppliesVnd: number;
  readonly assetMultiPeriodVnd: number;
  readonly salaryNetPayableVnd: number;
  readonly dailySalaryCrosscheckVnd: number;
  readonly salaryCrosscheckDiffVnd: number;
  readonly costItems: readonly DemoSheetCostItem[];
  readonly salaryRows: readonly DemoSheetSalaryRow[];
  readonly warnings: readonly string[];
}

interface RawDemoSheetCsvBundleDto {
  readonly spreadsheetId: string;
  readonly fetchedAt: string;
  readonly ingredientsCsv: string;
  readonly suppliesCsv: string;
  readonly salaryCsv: string;
  readonly dailySalaryCsv: string;
}

interface DemoSheetCsvResponseDto {
  readonly available: boolean;
  readonly bundle: RawDemoSheetCsvBundleDto | null;
  readonly error: StorageErrorDto | null;
}

interface DemoSheetSnapshotResponseDto {
  readonly available: boolean;
  readonly snapshot: DemoSheetSnapshot | null;
  readonly error: StorageErrorDto | null;
}

const LOCAL_CACHE_KEY = 'brewpos.demochitieu.snapshot.v1';

const ASSET_KEYWORDS = [
  'máy pha',
  'máy xay',
  'máy ép',
  'máy làm đá',
  'máy đánh',
  'máy dập',
  'máy hàn',
  'máy in',
  'máy tính',
  'tủ lạnh',
  'tủ mát',
  'tủ đông',
  'bàn ',
  'ghế',
  'quầy',
  'kệ ',
  'biển hiệu',
  'điều hòa',
  'máy lạnh',
  'camera',
  'loa ',
  'thiết bị',
  'tài sản',
];

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const clean = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

export function parseVndCell(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^-/.test(trimmed)) return null;
  const cleaned = trimmed.replace(/[₫đvnd\s]/gi, '');
  if (!cleaned) return null;
  // Support Vietnamese "1.850.000", US "1,850,000", or plain "1850000"
  if (/^\d{1,3}([.,]\d{3})+$/.test(cleaned)) {
    const num = Number(cleaned.replace(/[.,]/g, ''));
    return Number.isSafeInteger(num) ? num : null;
  }
  if (/^\d+$/.test(cleaned)) {
    const num = Number(cleaned);
    return Number.isSafeInteger(num) ? num : null;
  }
  if (/^\d+[.,]\d{1,2}$/.test(cleaned)) {
    const num = Math.round(Number(cleaned.replace(',', '.')));
    return Number.isSafeInteger(num) ? num : null;
  }
  return null;
}

function normalizeHeader(cell: string): string {
  return cell
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function isSummaryRow(row: readonly string[]): boolean {
  const joined = row.map(normalizeHeader).join(' ');
  return /\b(tong cong|tong chi|tong luong|subtotal|grand total)\b/.test(joined);
}

function classifySupplyCategory(name: string, note: string): 'CONSUMABLE' | 'ASSET_MULTI_PERIOD' {
  const text = `${name} ${note}`.toLowerCase();
  return ASSET_KEYWORDS.some((kw) => text.includes(kw)) ? 'ASSET_MULTI_PERIOD' : 'CONSUMABLE';
}

function findColumnIndex(headers: readonly string[], patterns: readonly RegExp[]): number {
  const normalized = headers.map(normalizeHeader);
  for (const pat of patterns) {
    const idx = normalized.findIndex((h) => pat.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

function parsePurchaseTab(
  csv: string,
  tab: 'INGREDIENTS' | 'SUPPLIES',
): { items: DemoSheetCostItem[]; warnings: string[] } {
  const rows = parseCsvRows(csv);
  if (rows.length < 2) return { items: [], warnings: [] };

  let headerIdx = 0;
  for (let i = 0; i < Math.min(rows.length, 5); i += 1) {
    const h = rows[i].map(normalizeHeader).join(' ');
    if (/(ten|hang|san pham|nguyen lieu|do dung|thanh tien|so tien|ngay)/.test(h)) {
      headerIdx = i;
      break;
    }
  }
  const headers = rows[headerIdx];
  const dateIdx = findColumnIndex(headers, [/ngay/, /date/]);
  const nameIdx = findColumnIndex(headers, [
    /ten/,
    /hang/,
    /nguyen lieu/,
    /do dung/,
    /noi dung/,
    /mat hang/,
    /mo ta/,
  ]);
  const amountIdx = findColumnIndex(headers, [
    /thanh tien/,
    /tong tien/,
    /so tien/,
    /chi phi/,
    /gia tri/,
    /amount/,
  ]);
  const noteIdx = findColumnIndex(headers, [/ghi chu/, /note/, /loai/, /nha cung cap/]);

  const items: DemoSheetCostItem[] = [];
  const warnings: string[] = [];

  for (let r = headerIdx + 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (isSummaryRow(row)) continue;

    const itemName = (nameIdx >= 0 ? row[nameIdx] : row[1] || row[0] || '').trim();
    if (!itemName) continue;

    let amountVnd = amountIdx >= 0 ? parseVndCell(row[amountIdx]) : null;
    if (amountVnd === null) {
      // Fallback: rightmost positive VND-looking cell
      for (let c = row.length - 1; c >= 0; c -= 1) {
        if (c === dateIdx || c === nameIdx) continue;
        const parsed = parseVndCell(row[c]);
        if (parsed !== null && parsed >= 1000) {
          amountVnd = parsed;
          break;
        }
      }
    }
    if (amountVnd === null || amountVnd <= 0) {
      continue;
    }
    const date = (dateIdx >= 0 ? row[dateIdx] : row[0] || '').trim();
    const note = (noteIdx >= 0 ? row[noteIdx] : '').trim();
    const category =
      tab === 'INGREDIENTS' ? 'INGREDIENT' : classifySupplyCategory(itemName, note);

    items.push({
      tab,
      rowNumber: r + 1,
      category,
      date,
      itemName,
      amountVnd,
      note,
    });
  }

  return { items, warnings };
}

function parseSalaryTab(csv: string): { rows: DemoSheetSalaryRow[]; totalVnd: number } {
  const allRows = parseCsvRows(csv);
  if (allRows.length < 2) return { rows: [], totalVnd: 0 };

  let headerIdx = 0;
  for (let i = 0; i < Math.min(allRows.length, 6); i += 1) {
    const h = allRows[i].map(normalizeHeader).join(' ');
    if (/(thuc nhan|nhan vien|ho ten|luong)/.test(h)) {
      headerIdx = i;
      break;
    }
  }
  const headers = allRows[headerIdx];
  const nameIdx = findColumnIndex(headers, [/ho.*ten/, /nhan vien/, /ten/]);
  // Column J (0-based index 9) or header matching "Thực nhận"
  let netIdx = findColumnIndex(headers, [/thuc nhan/, /con lai/, /net/]);
  if (netIdx === -1 && headers.length > 9) {
    netIdx = 9;
  }

  const salaryRows: DemoSheetSalaryRow[] = [];
  let totalVnd = 0;
  for (let r = headerIdx + 1; r < allRows.length; r += 1) {
    const row = allRows[r];
    if (isSummaryRow(row)) continue;
    const rawNet = netIdx >= 0 ? row[netIdx] : undefined;
    const netVnd = parseVndCell(rawNet);
    if (netVnd === null || netVnd <= 0) continue;
    const staffLabel = (nameIdx >= 0 ? row[nameIdx] : row[1] || row[0] || `Nhân sự #${r}`).trim();
    if (!staffLabel) continue;
    salaryRows.push({
      rowNumber: r + 1,
      staffLabel,
      netPayableVnd: netVnd,
    });
    totalVnd += netVnd;
  }
  return { rows: salaryRows, totalVnd };
}

function parseDailySalaryCrosscheck(csv: string): number {
  const allRows = parseCsvRows(csv);
  if (allRows.length < 2) return 0;

  let headerIdx = 0;
  for (let i = 0; i < Math.min(allRows.length, 5); i += 1) {
    const h = allRows[i].map(normalizeHeader).join(' ');
    if (/(luong|thanh tien|so tien|ngay)/.test(h)) {
      headerIdx = i;
      break;
    }
  }
  const headers = allRows[headerIdx];
  const amountIdx = findColumnIndex(headers, [/thanh tien/, /luong ngay/, /tong/, /so tien/]);

  let total = 0;
  for (let r = headerIdx + 1; r < allRows.length; r += 1) {
    const row = allRows[r];
    if (isSummaryRow(row)) continue;
    const val = amountIdx >= 0 ? parseVndCell(row[amountIdx]) : null;
    if (val !== null && val > 0) {
      total += val;
    }
  }
  return total;
}

export function parseDemoSheetCsvTabs(input: {
  readonly ingredientsCsv?: string;
  readonly suppliesCsv?: string;
  readonly salaryCsv?: string;
  readonly dailySalaryCsv?: string;
  readonly sourceMode: 'DIRECT_SHEET' | 'CSV_IMPORT';
  readonly syncedAt?: string;
}): DemoSheetSnapshot {
  const ing = parsePurchaseTab(input.ingredientsCsv ?? '', 'INGREDIENTS');
  const sup = parsePurchaseTab(input.suppliesCsv ?? '', 'SUPPLIES');
  const sal = parseSalaryTab(input.salaryCsv ?? '');
  const dailyTotal = parseDailySalaryCrosscheck(input.dailySalaryCsv ?? '');

  const costItems = [...ing.items, ...sup.items];
  let ingredientPurchasesVnd = 0;
  let consumableSuppliesVnd = 0;
  let assetMultiPeriodVnd = 0;

  for (const item of costItems) {
    if (item.category === 'INGREDIENT') ingredientPurchasesVnd += item.amountVnd;
    else if (item.category === 'CONSUMABLE') consumableSuppliesVnd += item.amountVnd;
    else assetMultiPeriodVnd += item.amountVnd;
  }

  const warnings: string[] = [...ing.warnings, ...sup.warnings];
  const diff = dailyTotal > 0 ? sal.totalVnd - dailyTotal : 0;
  if (dailyTotal > 0 && diff !== 0) {
    warnings.push(
      `Đối chiếu Lương theo ngày lệch ${diff > 0 ? '+' : ''}${new Intl.NumberFormat('vi-VN').format(diff)} ₫ so với Cột J (Thực nhận). BrewPOS chỉ lấy Cột J và không cộng trùng.`,
    );
  }

  return {
    spreadsheetId: DEMO_SHEET_ID,
    sourceMode: input.sourceMode,
    syncedAt: input.syncedAt ?? new Date().toISOString(),
    periodLabel: `Kỳ ${new Intl.DateTimeFormat('vi-VN', { month: '2-digit', year: 'numeric' }).format(new Date())}`,
    ingredientPurchasesVnd,
    consumableSuppliesVnd,
    assetMultiPeriodVnd,
    salaryNetPayableVnd: sal.totalVnd,
    dailySalaryCrosscheckVnd: dailyTotal,
    salaryCrosscheckDiffVnd: diff,
    costItems,
    salaryRows: sal.rows,
    warnings,
  };
}

export function detectDemoSheetTabKind(
  fileName: string,
  csvText: string,
): 'ingredients' | 'supplies' | 'salary' | 'daily_salary' {
  const nameNorm = normalizeHeader(fileName);
  if (nameNorm.includes('luong theo ngay')) return 'daily_salary';
  if (nameNorm.includes('luong')) return 'salary';
  if (nameNorm.includes('do dung')) return 'supplies';
  if (nameNorm.includes('nguyen lieu') || nameNorm.includes('mua hang')) return 'ingredients';

  const head = normalizeHeader(csvText.slice(0, 600));
  if (head.includes('thuc nhan')) return 'salary';
  if (head.includes('luong ngay') || head.includes('luong theo ngay')) return 'daily_salary';
  if (head.includes('do dung') || head.includes('thiet bi')) return 'supplies';
  return 'ingredients';
}

function saveLocalCache(snapshot: DemoSheetSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore quota errors
  }
}

function loadLocalCache(): DemoSheetSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DemoSheetSnapshot;
    return parsed?.spreadsheetId === DEMO_SHEET_ID ? parsed : null;
  } catch {
    return null;
  }
}

export async function loadDemoSheetSnapshot(): Promise<DemoSheetSnapshot | null> {
  const local = loadLocalCache();
  if (!isTauriRuntime()) return local;
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) return local;
  try {
    const resp = await invoke<DemoSheetSnapshotResponseDto>('get_demo_sheet_snapshot', {
      sessionToken,
    });
    if (resp.available && resp.snapshot && resp.snapshot.spreadsheetId === DEMO_SHEET_ID) {
      saveLocalCache(resp.snapshot);
      return resp.snapshot;
    }
  } catch {
    // Fallback to local mirror
  }
  return local;
}

export async function persistDemoSheetSnapshot(
  snapshot: DemoSheetSnapshot,
): Promise<DemoSheetSnapshot> {
  saveLocalCache(snapshot);
  if (!isTauriRuntime()) return snapshot;
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) return snapshot;

  const resp = await invoke<DemoSheetSnapshotResponseDto>('save_demo_sheet_snapshot', {
    sessionToken,
    snapshot,
  });
  if (!resp.available || !resp.snapshot) {
    const detail = typeof resp.error?.detail === 'string' ? resp.error.detail.trim() : '';
    throw new Error(detail || 'Không thể lưu bản đồng bộ demochitieu vào SQLite.');
  }
  saveLocalCache(resp.snapshot);
  return resp.snapshot;
}

export async function syncDemoSheetDirectly(): Promise<DemoSheetSnapshot> {
  if (!isTauriRuntime()) {
    throw new Error(
      'Đồng bộ trực tiếp Google Sheet chỉ chạy trên ứng dụng Windows BrewPOS. Bạn có thể dùng nút Nhập file CSV để thử ngay trên trình duyệt.',
    );
  }
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) {
    throw new Error('Vui lòng đăng nhập lại Quản trị viên trước khi đồng bộ Sheet demochitieu.');
  }
  const resp = await invoke<DemoSheetCsvResponseDto>('fetch_demo_sheet_tabs', {
    sessionToken,
  });
  if (!resp.available || !resp.bundle) {
    const detail = typeof resp.error?.detail === 'string' ? resp.error.detail.trim() : '';
    throw new Error(
      detail ||
        'Không thể tải dữ liệu từ Sheet demochitieu. Hãy bật quyền Người xem (chỉ đọc) hoặc dùng nút Nhập file CSV.',
    );
  }
  const parsed = parseDemoSheetCsvTabs({
    ingredientsCsv: resp.bundle.ingredientsCsv,
    suppliesCsv: resp.bundle.suppliesCsv,
    salaryCsv: resp.bundle.salaryCsv,
    dailySalaryCsv: resp.bundle.dailySalaryCsv,
    sourceMode: 'DIRECT_SHEET',
    syncedAt: new Date().toISOString(),
  });
  return persistDemoSheetSnapshot(parsed);
}

export async function openDemoSheetInBrowser(): Promise<void> {
  if (isTauriRuntime()) {
    const sessionToken = getActiveSessionToken();
    if (sessionToken) {
      await invoke('open_demo_sheet_in_browser', { sessionToken });
      return;
    }
  }
  if (typeof window !== 'undefined') {
    window.open(DEMO_SHEET_URL, '_blank', 'noopener,noreferrer');
  }
}
