/**
 * STRICT TARGET GUARD:
 * Only the test copy `demochitieu` may be accessed.
 * Original `quanLyChiTieu` must NEVER be accessed, edited, deleted, or swapped automatically.
 */
export const DEMO_SPREADSHEET_ID = "12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8";
export const DEMO_SPREADSHEET_URL =
  "https://docs.google.com/spreadsheets/d/12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8/edit";
export const DEMO_SPREADSHEET_LABEL = "demochitieu (Bản sao thử nghiệm)";
export const GOOGLE_SHEETS_READONLY_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const GOOGLE_SHEETS_WRITE_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export const SHEET_TABS = {
  INGREDIENTS: "Sổ mua hàng (Nguyên liệu)",
  SUPPLIES: "Mua đồ dùng",
  SALARY: "Bảng tính lương",
  DAILY_SALARY: "Lương theo ngày",
} as const;

export const IGNORED_PDF_TABS = [
  "Hóa đơn nguyên liệu PDF",
  "Hóa đơn đồ dùng PDF",
] as const;

export interface SheetsImporterEnv {
  GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?: string;
  GOOGLE_SHEETS_SPREADSHEET_ID?: string;
}

const QUICK_PURCHASE_IDEMPOTENCY_PATTERN = /^[A-Za-z0-9:_-]{8,128}$/;

async function sha256HexText(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface WriteQuickPurchaseParams {
  env: SheetsImporterEnv;
  db?: D1Database;
  principalId?: string;
  tab: "INGREDIENTS" | "SUPPLIES";
  itemName: string;
  quantity: number;
  unit: string;
  amountVnd: number;
  note: string;
  idempotencyKey?: string | null;
  fetcher?: typeof fetch;
}

export type WriteQuickPurchaseResult =
  | { ok: true; status: "saved" | "duplicate"; tab: "INGREDIENTS" | "SUPPLIES"; range: string | null }
  | { ok: false; statusCode: number; code: string; message: string };

export async function writeQuickPurchaseToSheet(
  params: WriteQuickPurchaseParams,
): Promise<WriteQuickPurchaseResult> {
  const configuredId = params.env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim();
  if (configuredId && configuredId !== DEMO_SPREADSHEET_ID) {
    return { ok: false, statusCode: 403, code: "FORBIDDEN_SPREADSHEET_TARGET", message: "Sai bảng Google Sheet." };
  }
  const email = params.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const key = params.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.trim();
  if (!email || !key) {
    return { ok: false, statusCode: 503, code: "GOOGLE_SHEETS_NOT_CONNECTED", message: "Chưa kết nối Google Sheet." };
  }

  const tabName = params.tab === "INGREDIENTS" ? SHEET_TABS.INGREDIENTS : SHEET_TABS.SUPPLIES;
  const itemName = params.itemName.normalize("NFC").trim();
  const unit = params.unit.normalize("NFC").trim();
  const note = params.note.normalize("NFC").trim();
  if (
    !itemName ||
    itemName.length > 120 ||
    unit.length > 30 ||
    note.length > 240 ||
    !Number.isFinite(params.quantity) ||
    params.quantity <= 0 ||
    params.quantity > 100000 ||
    !Number.isSafeInteger(params.amountVnd) ||
    params.amountVnd <= 0 ||
    params.amountVnd > 1_000_000_000
  ) {
    return { ok: false, statusCode: 400, code: "INVALID_INPUT", message: "Kiểm tra tên, số lượng và số tiền." };
  }

  const rawKey = typeof params.idempotencyKey === "string" ? params.idempotencyKey.trim() : "";
  if (rawKey && !QUICK_PURCHASE_IDEMPOTENCY_PATTERN.test(rawKey)) {
    return { ok: false, statusCode: 400, code: "INVALID_IDEMPOTENCY_KEY", message: "Mã chống trùng không hợp lệ." };
  }

  const payloadHash = await sha256HexText(
    JSON.stringify({
      tab: params.tab,
      itemName,
      quantity: Math.round(params.quantity * 1000) / 1000,
      unit,
      amountVnd: params.amountVnd,
      note,
    }),
  );

  if (params.db && rawKey) {
    const existing = await params.db
      .prepare(
        `SELECT payload_hash, tab_key, updated_range
           FROM sheet_quick_purchases
          WHERE idempotency_key = ?1`,
      )
      .bind(rawKey)
      .first<{ payload_hash: string; tab_key: "INGREDIENTS" | "SUPPLIES"; updated_range: string | null }>();
    if (existing) {
      if (existing.payload_hash !== payloadHash) {
        return {
          ok: false,
          statusCode: 409,
          code: "IDEMPOTENCY_CONFLICT",
          message: "Mã giao dịch đã được dùng cho khoản mua khác.",
        };
      }
      return {
        ok: true,
        status: "duplicate",
        tab: existing.tab_key,
        range: existing.updated_range ?? null,
      };
    }
  }

  const fetchImpl = params.fetcher ?? fetch;
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());
  const range = encodeURIComponent(`'${tabName}'!A4:F`);
  const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${DEMO_SPREADSHEET_ID}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
  try {
    const token = await mintGoogleReadOnlyAccessToken(email, key, fetchImpl, GOOGLE_SHEETS_WRITE_SCOPE);
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ majorDimension: "ROWS", values: [[date, itemName, params.quantity, unit, params.amountVnd, note]] }),
    });
    if (!response.ok) {
      return {
        ok: false,
        statusCode: 502,
        code: "SHEET_WRITE_FAILED",
        message:
          response.status === 403
            ? "Tài khoản kết nối chưa có quyền sửa Sheet."
            : "Không ghi được vào Google Sheet. Hãy kiểm tra Sheet trước khi thử lại.",
      };
    }
    const result = (await response.json()) as { updates?: { updatedRange?: string } };
    const updatedRange = result.updates?.updatedRange ?? null;
    if (params.db && rawKey) {
      await params.db
        .prepare(
          `INSERT OR IGNORE INTO sheet_quick_purchases (
            idempotency_key, payload_hash, tab_key, item_name, quantity, unit,
            amount_vnd, updated_range, created_by, created_at_epoch
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
        .bind(
          rawKey,
          payloadHash,
          params.tab,
          itemName,
          params.quantity,
          unit,
          params.amountVnd,
          updatedRange,
          params.principalId ?? "admin",
          Math.floor(Date.now() / 1000),
        )
        .run();
    }
    return { ok: true, status: "saved", tab: params.tab, range: updatedRange };
  } catch {
    return {
      ok: false,
      statusCode: 502,
      code: "SHEET_WRITE_FAILED",
      message: "Chưa rõ kết quả ghi. Hãy kiểm tra Sheet trước khi thử lại.",
    };
  }
}

export async function appendQuickPurchase(
  request: Request,
  env: SheetsImporterEnv,
  db?: D1Database,
  principalId?: string,
  fetcher?: typeof fetch,
): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) throw new Error();
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return reply({ error: { code: "INVALID_INPUT", message: "Thông tin khoản mua không hợp lệ." } }, 400);
  }
  const tab = body.tab === "INGREDIENTS" ? "INGREDIENTS" : body.tab === "SUPPLIES" ? "SUPPLIES" : null;
  if (!tab) {
    return reply({ error: { code: "INVALID_INPUT", message: "Kiểm tra tên, số lượng và số tiền." } }, 400);
  }
  const name = typeof body.item_name === "string" ? body.item_name : "";
  const unit = typeof body.unit === "string" ? body.unit : "";
  const note = typeof body.note === "string" ? body.note : "";
  const quantity = body.quantity;
  const amount = body.amount_vnd;
  const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key : null;
  if (typeof quantity !== "number" || typeof amount !== "number") {
    return reply({ error: { code: "INVALID_INPUT", message: "Kiểm tra tên, số lượng và số tiền." } }, 400);
  }
  const outcome = await writeQuickPurchaseToSheet({
    env,
    db,
    principalId,
    tab,
    itemName: name,
    quantity,
    unit,
    amountVnd: amount,
    note,
    idempotencyKey,
    fetcher,
  });
  if (!outcome.ok) {
    return reply({ error: { code: outcome.code, message: outcome.message } }, outcome.statusCode);
  }
  return reply({ status: outcome.status, tab: outcome.tab, range: outcome.range });
}

export type CostCategory = "INGREDIENT" | "CONSUMABLE" | "ASSET_MULTI_PERIOD";

export interface ParsedCostItem {
  tab_key: "INGREDIENTS" | "SUPPLIES";
  source_row_number: number;
  category: CostCategory;
  business_date: string;
  item_name: string;
  quantity: number | null;
  unit: string;
  unit_price_vnd: number | null;
  amount_vnd: number;
  note: string;
  source_row_hash: string;
}

export interface ParsedSalaryRow {
  source_row_number: number;
  period_label: string;
  staff_name: string;
  role_label: string;
  work_days: number | null;
  base_salary_vnd: number | null;
  advance_vnd: number | null;
  /** Column J (`Thực nhận`) — single source of truth for period salary expense. */
  net_payable_vnd: number;
  /** Cross-check sum from `Lương theo ngày` — NEVER added to expense. */
  daily_crosscheck_vnd: number | null;
  crosscheck_diff_vnd: number | null;
  source_row_hash: string;
}

export interface SheetRowError {
  tab: string;
  row_number: number;
  code: string;
  message: string;
}

export interface RawSheetTabsPayload {
  ingredientsRows: unknown[][];
  suppliesRows: unknown[][];
  salaryRows: unknown[][];
  dailySalaryRows: unknown[][];
  periodLabel?: string;
}

export interface ParsedDemoSheetResult {
  spreadsheet_id: string;
  spreadsheet_label: string;
  period_label: string;
  cost_items: ParsedCostItem[];
  salary_rows: ParsedSalaryRow[];
  daily_crosscheck_total_vnd: number;
  errors: SheetRowError[];
  totals: {
    ingredient_purchases_vnd: number;
    consumable_supplies_vnd: number;
    asset_multi_period_vnd: number;
    salary_net_payable_vnd: number;
    other_operating_vnd: number;
    included_operating_cost_vnd: number;
  };
}

export interface ProvisionalProfitBreakdown {
  net_sales_vnd: number;
  ingredient_purchases_vnd: number;
  consumable_supplies_vnd: number;
  salary_net_payable_vnd: number;
  other_operating_vnd: number;
  asset_multi_period_excluded_vnd: number;
  provisional_profit_vnd: number;
  is_provisional: true;
  formula_label: string;
  excluded_notes: string[];
}

const ASSET_KEYWORDS = [
  "máy pha",
  "máy xay",
  "máy ép",
  "máy làm đá",
  "máy đánh",
  "máy dập",
  "máy hàn",
  "máy in",
  "máy tính",
  "tủ lạnh",
  "tủ mát",
  "tủ đông",
  "bàn ",
  "ghế",
  "quầy",
  "kệ ",
  "tủ ",
  "quạt",
  "điều hòa",
  "máy lạnh",
  "camera",
  "wifi",
  "router",
  "loa ",
  "biển hiệu",
  "bảng hiệu",
  "cân điện tử",
  "cân tiểu ly",
  "ca đánh sữa",
  "ấm đun",
  "ấm siêu tốc",
  "phích",
  "bình giữ nhiệt",
  "bình lắc",
  "shaker",
  "két tiền",
  "nồi",
  "chảo",
  "bếp",
  "đèn",
  "khay inox",
  "thớt",
  "dao ",
  "kéo ",
  "dụng cụ",
];

const CONSUMABLE_KEYWORDS = [
  "ly ",
  "cốc",
  "nắp",
  "ống hút",
  "túi",
  "bịch",
  "giấy",
  "khăn",
  "muỗng",
  "thìa",
  "que khuấy",
  "đá viên",
  "nước rửa",
  "xà phòng",
  "nước lau",
  "găng tay",
  "màng bọc",
  "tem",
  "bill",
  "giấy in",
  "hộp giấy",
  "khay giấy",
  "lót ly",
  "tăm",
  "rác",
  "cồn",
  "khẩu trang",
];

const TOTAL_ROW_MARKERS = [
  "tổng",
  "tong cong",
  "tổng cộng",
  "cộng",
  "total",
  "subtotal",
];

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

function normalizeVietnameseKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ");
}

function isSummaryOrTotalLabel(raw: string): boolean {
  const normalized = normalizeVietnameseKey(raw);
  if (!normalized) return false;
  return TOTAL_ROW_MARKERS.some(
    (marker) =>
      normalized === normalizeVietnameseKey(marker) ||
      normalized.startsWith(`${normalizeVietnameseKey(marker)} `),
  );
}

/**
 * Converts Google Sheets date cell (serial number, ISO UTC timestamp, dd/mm/yyyy, yyyy-mm-dd)
 * into Vietnam business date (`YYYY-MM-DD`, `Asia/Ho_Chi_Minh`) without off-by-one UTC drift.
 */
export function parseSheetDateToVn(cell: unknown): string | null {
  if (cell === null || cell === undefined) return null;

  if (typeof cell === "number" && Number.isFinite(cell)) {
    // Google Sheets serial date epoch: 1899-12-30 UTC.
    // Valid modern range roughly 1990..2100 -> 32874..73050.
    if (cell < 30000 || cell > 80000) return null;
    const wholeDays = Math.floor(cell);
    const fractionalDay = cell - wholeDays;
    // If fractional time is present (timestamp serial), convert via +07:00;
    // if pure integer date serial (e.g. 46025), interpret directly as calendar date.
    if (fractionalDay > 0.0001) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.round(cell * 86_400_000);
      return formatInstantInVnDate(new Date(utcMs));
    }
    const dt = new Date(Date.UTC(1899, 11, 30 + wholeDays));
    return dt.toISOString().slice(0, 10);
  }

  const text = String(cell).trim();
  if (!text) return null;

  // ISO timestamp with time/timezone (e.g. 2026-03-01T18:30:00Z -> 2026-03-02 in Asia/Ho_Chi_Minh)
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return null;
    return formatInstantInVnDate(parsed);
  }

  // Plain YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (isoMatch) {
    return buildValidatedDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // Vietnamese DD/MM/YYYY or DD-MM-YYYY (with optional HH:MM suffix)
  const vnMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(text);
  if (vnMatch) {
    const day = Number(vnMatch[1]);
    const month = Number(vnMatch[2]);
    const rawYear = Number(vnMatch[3]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    return buildValidatedDate(year, month, day);
  }

  return null;
}

function buildValidatedDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatInstantInVnDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Parses integer VND amounts strictly (`>= 0`).
 * Supports raw integer numbers, Vietnamese thousands dot/comma formatting (`450.000`, `450,000 ₫`, `450.000 VND`).
 * Rejects fractional VND, NaN, negative values, or overflow.
 */
export function parseVndCell(cell: unknown): { ok: true; value: number } | { ok: false; reason: string } {
  if (cell === null || cell === undefined) {
    return { ok: false, reason: "Ô số tiền đang trống" };
  }
  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) return { ok: false, reason: "Số tiền không hợp lệ" };
    if (cell < 0) return { ok: false, reason: "Số tiền VND không được âm" };
    if (!Number.isInteger(cell)) {
      return { ok: false, reason: "Số tiền VND phải là số nguyên (không lẻ thập phân)" };
    }
    if (!Number.isSafeInteger(cell) || cell > 10_000_000_000) {
      return { ok: false, reason: "Số tiền vượt giới hạn an toàn" };
    }
    return { ok: true, value: cell };
  }

  const raw = String(cell)
    .trim()
    .replace(/\u00a0/g, " ")
    .replace(/(?:₫|đ|vnd|vnđ)$/i, "")
    .trim();
  if (!raw) return { ok: false, reason: "Ô số tiền đang trống" };
  if (raw.startsWith("-")) return { ok: false, reason: "Số tiền VND không được âm" };

  // Accept pure digits or grouped thousands (`1.250.000` or `1,250,000` or `1 250 000`)
  if (/^\d+$/.test(raw)) {
    const val = Number(raw);
    return Number.isSafeInteger(val) && val <= 10_000_000_000
      ? { ok: true, value: val }
      : { ok: false, reason: "Số tiền vượt giới hạn an toàn" };
  }
  if (/^\d{1,3}(?:[.,\s]\d{3})+$/.test(raw)) {
    const val = Number(raw.replace(/[.,\s]/g, ""));
    return Number.isSafeInteger(val) && val <= 10_000_000_000
      ? { ok: true, value: val }
      : { ok: false, reason: "Số tiền vượt giới hạn an toàn" };
  }
  return { ok: false, reason: `Không đọc được số nguyên VND từ "${raw}"` };
}

function parseOptionalNumber(cell: unknown): number | null {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  const text = String(cell).trim().replace(",", ".");
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseOptionalVnd(cell: unknown): number | null {
  if (cell === null || cell === undefined || String(cell).trim() === "") return null;
  const parsed = parseVndCell(cell);
  return parsed.ok ? parsed.value : null;
}

/**
 * Classifies an item from `Mua đồ dùng` into Consumable vs Multi-period Equipment/Asset
 * per Owner Decision #5.
 */
export function classifySupplyItem(itemName: string): "CONSUMABLE" | "ASSET_MULTI_PERIOD" {
  const lower = ` ${itemName.trim().toLowerCase()} `;
  if (CONSUMABLE_KEYWORDS.some((kw) => lower.includes(kw))) {
    return "CONSUMABLE";
  }
  if (ASSET_KEYWORDS.some((kw) => lower.includes(kw))) {
    return "ASSET_MULTI_PERIOD";
  }
  // Default unknown supply items to CONSUMABLE only if clearly small/disposable;
  // otherwise keep explicit CONSUMABLE default while preserving item name for Admin review.
  return "CONSUMABLE";
}

function simpleDeterministicHash(input: string): string {
  // FNV-1a 64-bit hex (deterministic, sync, zero-dependency, safe for row change tracking)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function isRowCompletelyEmpty(row: unknown[]): boolean {
  return !row || row.every((cell) => cell === null || cell === undefined || String(cell).trim() === "");
}

/**
 * Pure deterministic parser for the 4 authorized tabs of `demochitieu`.
 * - Header is on row 4; data starts at row 5 (`rowIndex + 5` if callers pass rows starting from row 5).
 * - Ignores columns G/H pre-summed totals on purchase tabs.
 * - Uses Column J (`Thực nhận`, index 9) on `Bảng tính lương` without double-counting F/K/L/H.
 * - Uses `Lương theo ngày` strictly for cross-checking (NEVER added to total cost).
 */
export function parseDemoSheetTabs(payload: RawSheetTabsPayload): ParsedDemoSheetResult {
  const costItems: ParsedCostItem[] = [];
  const salaryRows: ParsedSalaryRow[] = [];
  const errors: SheetRowError[] = [];

  const parsePurchaseTab = (
    tabKey: "INGREDIENTS" | "SUPPLIES",
    tabTitle: string,
    rows: unknown[][],
  ) => {
    let lastValidDate: string | null = null;
    for (let idx = 0; idx < rows.length; idx += 1) {
      const row = rows[idx] ?? [];
      const rowNumber = idx + 5; // Data starts at Sheet row 5
      if (isRowCompletelyEmpty(row.slice(0, 6))) continue;

      const rawDate = row[0];
      const itemName = String(row[1] ?? "").trim();
      const rawQty = row[2];
      const unit = String(row[3] ?? "").trim();
      // The live sheet uses E for total cost and F for the purchase note.
      const rawAmount = row[4];
      const note = String(row[5] ?? "").trim();

      // Skip total/summary footer rows (and ignore cols G/H completely)
      if (isSummaryOrTotalLabel(String(rawDate ?? "")) || isSummaryOrTotalLabel(itemName)) {
        continue;
      }

      if (!itemName) {
        // Date-only spacer rows are used in the live purchase tab. They carry
        // the date forward but are not incomplete purchases.
        if (isRowCompletelyEmpty([rawQty, unit, rawAmount, note])) {
          const parsedDate = parseSheetDateToVn(rawDate);
          if (parsedDate) lastValidDate = parsedDate;
          continue;
        }
        errors.push({
          tab: tabTitle,
          row_number: rowNumber,
          code: "MISSING_ITEM_NAME",
          message: `Dòng ${rowNumber}: thiếu tên mặt hàng.`,
        });
        continue;
      }

      // Handle carried-forward blank date cells cleanly
      let businessDate: string | null = null;
      const dateIsBlank =
        rawDate === null || rawDate === undefined || String(rawDate).trim() === "";
      if (dateIsBlank) {
        if (lastValidDate) {
          businessDate = lastValidDate;
        } else {
          errors.push({
            tab: tabTitle,
            row_number: rowNumber,
            code: "MISSING_INITIAL_DATE",
            message: `Dòng ${rowNumber}: ô ngày trống và chưa có ngày hợp lệ ở dòng phía trên.`,
          });
          continue;
        }
      } else {
        businessDate = parseSheetDateToVn(rawDate);
        if (!businessDate) {
          errors.push({
            tab: tabTitle,
            row_number: rowNumber,
            code: "INVALID_DATE",
            message: `Dòng ${rowNumber}: không đọc được định dạng ngày.`,
          });
          continue;
        }
        lastValidDate = businessDate;
      }

      const amountParsed = parseVndCell(rawAmount);
      if (!amountParsed.ok) {
        errors.push({
          tab: tabTitle,
          row_number: rowNumber,
          code: "INVALID_AMOUNT_VND",
          message: `Dòng ${rowNumber}: ${amountParsed.reason}.`,
        });
        continue;
      }

      const category: CostCategory =
        tabKey === "INGREDIENTS" ? "INGREDIENT" : classifySupplyItem(itemName);
      const quantity = parseOptionalNumber(rawQty);
      const unitPriceVnd = quantity && quantity > 0
        ? Math.round(amountParsed.value / quantity) : null;
      const rowHash = simpleDeterministicHash(
        `${tabKey}|${rowNumber}|${businessDate}|${itemName}|${quantity ?? ""}|${unit}|${unitPriceVnd ?? ""}|${amountParsed.value}|${note}`,
      );

      costItems.push({
        tab_key: tabKey,
        source_row_number: rowNumber,
        category,
        business_date: businessDate,
        item_name: itemName,
        quantity,
        unit,
        unit_price_vnd: unitPriceVnd,
        amount_vnd: amountParsed.value,
        note,
        source_row_hash: rowHash,
      });
    }
  };

  parsePurchaseTab("INGREDIENTS", SHEET_TABS.INGREDIENTS, payload.ingredientsRows);
  parsePurchaseTab("SUPPLIES", SHEET_TABS.SUPPLIES, payload.suppliesRows);

  // Parse `Lương theo ngày` strictly as cross-check map (staff_name -> total VND). NEVER added to cost!
  const dailyCrossCheckByStaff = new Map<string, number>();
  let dailyCrossCheckTotalVnd = 0;
  let lastDailyDate: string | null = null;
  for (let idx = 0; idx < payload.dailySalaryRows.length; idx += 1) {
    const row = payload.dailySalaryRows[idx] ?? [];
    const rowNumber = idx + 5;
    if (isRowCompletelyEmpty(row.slice(0, 5))) continue;

    const rawDate = row[0];
    // Live layout: A=date, B=period, C=staff, D=amount, E=note.
    const period = String(row[1] ?? "").trim();
    const staffName = String(row[2] ?? "").trim();
    if (isSummaryOrTotalLabel(String(rawDate ?? "")) || isSummaryOrTotalLabel(period) || isSummaryOrTotalLabel(staffName)) {
      continue;
    }
    if (rawDate !== null && rawDate !== undefined && String(rawDate).trim() !== "") {
      const parsedDate = parseSheetDateToVn(rawDate);
      if (parsedDate) lastDailyDate = parsedDate;
    }
    if (!staffName) continue;
    const parsedAmount = parseVndCell(row[3]);
    if (!parsedAmount.ok) {
      errors.push({
        tab: SHEET_TABS.DAILY_SALARY,
        row_number: rowNumber,
        code: "INVALID_DAILY_SALARY_VND",
        message: `Dòng ${rowNumber}: không đọc được số tiền lương ngày để đối chiếu.`,
      });
      continue;
    }
    const key = normalizeVietnameseKey(staffName);
    dailyCrossCheckByStaff.set(key, (dailyCrossCheckByStaff.get(key) ?? 0) + parsedAmount.value);
    dailyCrossCheckTotalVnd += parsedAmount.value;
    void lastDailyDate;
  }

  // Parse `Bảng tính lương` (cols A..M, header row 4, data row 5).
  // Owner Decision #4: Column J (index 9 = `Thực nhận`) is the ONLY salary expense column.
  const periodLabel = payload.periodLabel?.trim() || "Kỳ lương trên demochitieu";
  for (let idx = 0; idx < payload.salaryRows.length; idx += 1) {
    const row = payload.salaryRows[idx] ?? [];
    const rowNumber = idx + 5;
    if (isRowCompletelyEmpty(row.slice(0, 13))) continue;

    const colA = String(row[0] ?? "").trim();
    const colB = String(row[1] ?? "").trim();
    const staffName = colB || colA;
    if (!staffName || isSummaryOrTotalLabel(colA) || isSummaryOrTotalLabel(colB)) {
      continue;
    }

    const roleLabel = String(row[2] ?? "").trim();
    const workDays = parseOptionalNumber(row[3]);
    const baseSalaryVnd = parseOptionalVnd(row[5]); // Col F (reference only, NOT summed!)
    const advanceVnd = parseOptionalVnd(row[7]); // Col H (reference only, NOT summed!)
    const netPayableParsed = parseVndCell(row[9]); // Col J (`Thực nhận`)

    if (!netPayableParsed.ok) {
      errors.push({
        tab: SHEET_TABS.SALARY,
        row_number: rowNumber,
        code: "INVALID_NET_SALARY_J",
        message: `Dòng ${rowNumber}: cột Thực nhận (J) không hợp lệ (${netPayableParsed.reason}).`,
      });
      continue;
    }

    const staffKey = normalizeVietnameseKey(staffName);
    const dailySum = dailyCrossCheckByStaff.has(staffKey)
      ? (dailyCrossCheckByStaff.get(staffKey) ?? 0)
      : null;
    const diff = dailySum === null ? null : netPayableParsed.value - dailySum;

    salaryRows.push({
      source_row_number: rowNumber,
      period_label: periodLabel,
      staff_name: staffName,
      role_label: roleLabel,
      work_days: workDays,
      base_salary_vnd: baseSalaryVnd,
      advance_vnd: advanceVnd,
      net_payable_vnd: netPayableParsed.value,
      daily_crosscheck_vnd: dailySum,
      crosscheck_diff_vnd: diff,
      source_row_hash: simpleDeterministicHash(
        `SAL|${rowNumber}|${staffName}|${workDays ?? ""}|${netPayableParsed.value}|${dailySum ?? ""}`,
      ),
    });
  }

  let ingredientPurchasesVnd = 0;
  let consumableSuppliesVnd = 0;
  let assetMultiPeriodVnd = 0;
  for (const item of costItems) {
    if (item.category === "INGREDIENT") ingredientPurchasesVnd += item.amount_vnd;
    else if (item.category === "CONSUMABLE") consumableSuppliesVnd += item.amount_vnd;
    else assetMultiPeriodVnd += item.amount_vnd;
  }
  const salaryNetPayableVnd = salaryRows.reduce((sum, row) => sum + row.net_payable_vnd, 0);
  const otherOperatingVnd = 0;
  const includedOperatingCostVnd =
    ingredientPurchasesVnd + consumableSuppliesVnd + salaryNetPayableVnd + otherOperatingVnd;

  return {
    spreadsheet_id: DEMO_SPREADSHEET_ID,
    spreadsheet_label: DEMO_SPREADSHEET_LABEL,
    period_label: periodLabel,
    cost_items: costItems,
    salary_rows: salaryRows,
    daily_crosscheck_total_vnd: dailyCrossCheckTotalVnd,
    errors,
    totals: {
      ingredient_purchases_vnd: ingredientPurchasesVnd,
      consumable_supplies_vnd: consumableSuppliesVnd,
      asset_multi_period_vnd: assetMultiPeriodVnd,
      salary_net_payable_vnd: salaryNetPayableVnd,
      other_operating_vnd: otherOperatingVnd,
      included_operating_cost_vnd: includedOperatingCostVnd,
    },
  };
}

export function computeProvisionalProfit(
  netSalesVnd: number,
  totals: ParsedDemoSheetResult["totals"],
): ProvisionalProfitBreakdown {
  const provisional =
    netSalesVnd -
    totals.ingredient_purchases_vnd -
    totals.consumable_supplies_vnd -
    totals.salary_net_payable_vnd -
    totals.other_operating_vnd;
  return {
    net_sales_vnd: netSalesVnd,
    ingredient_purchases_vnd: totals.ingredient_purchases_vnd,
    consumable_supplies_vnd: totals.consumable_supplies_vnd,
    salary_net_payable_vnd: totals.salary_net_payable_vnd,
    other_operating_vnd: totals.other_operating_vnd,
    asset_multi_period_excluded_vnd: totals.asset_multi_period_vnd,
    provisional_profit_vnd: provisional,
    is_provisional: true,
    formula_label:
      "Lợi nhuận tạm tính = Doanh thu thuần − Mua nguyên liệu − Đồ dùng tiêu hao − Lương thực nhận (cột J) − Chi phí vận hành khác",
    excluded_notes: [
      "Nguồn chi phí là bản sao thử nghiệm demochitieu — không phải báo cáo tài chính đã kiểm toán.",
      "Đồ dùng / thiết bị bền nhiều kỳ được tách riêng, chưa tính khấu hao vào lợi nhuận tạm tính.",
      "Chi phí mua nguyên liệu là dòng tiền mua vào, chưa phải giá vốn tiêu thụ (COGS) vì chưa có tồn kho đầu/cuối kỳ và định lượng BOM.",
    ],
  };
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const normalized = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function mintGoogleReadOnlyAccessToken(
  email: string,
  privateKeyPem: string,
  fetchImpl: typeof fetch = fetch,
  scope: string = GOOGLE_SHEETS_READONLY_SCOPE,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: email,
      scope,
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 300,
      iat: now,
    }),
  );
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput),
  );
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenResp = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!tokenResp.ok) {
    throw new Error(`GOOGLE_TOKEN_HTTP_${tokenResp.status}`);
  }
  const tokenJson = (await tokenResp.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error("GOOGLE_TOKEN_MISSING");
  }
  return tokenJson.access_token;
}

export async function fetchDemoSheetTabsFromGoogle(
  env: SheetsImporterEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<RawSheetTabsPayload> {
  const configuredId = env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim();
  if (configuredId && configuredId !== DEMO_SPREADSHEET_ID) {
    throw new Error("FORBIDDEN_SPREADSHEET_TARGET");
  }
  const email = env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const privateKey = env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.trim();
  if (!email || !privateKey) {
    throw new Error("GOOGLE_SHEETS_NOT_CONNECTED");
  }

  const accessToken = await mintGoogleReadOnlyAccessToken(email, privateKey, fetchImpl);
  const ranges = [
    `'${SHEET_TABS.INGREDIENTS}'!A5:F5000`,
    `'${SHEET_TABS.SUPPLIES}'!A5:F5000`,
    `'${SHEET_TABS.SALARY}'!A5:M500`,
    `'${SHEET_TABS.DAILY_SALARY}'!A5:E5000`,
  ];
  const params = new URLSearchParams({
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER",
  });
  for (const range of ranges) {
    params.append("ranges", range);
  }
  const endpoint = `https://sheets.googleapis.com/v4/spreadsheets/${DEMO_SPREADSHEET_ID}/values:batchGet?${params.toString()}`;
  const resp = await fetchImpl(endpoint, {
    method: "GET",
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok) {
    throw new Error(`GOOGLE_SHEETS_HTTP_${resp.status}`);
  }
  const body = (await resp.json()) as {
    valueRanges?: Array<{ values?: unknown[][] }>;
  };
  const vr = body.valueRanges ?? [];
  return {
    ingredientsRows: vr[0]?.values ?? [],
    suppliesRows: vr[1]?.values ?? [],
    salaryRows: vr[2]?.values ?? [],
    dailySalaryRows: vr[3]?.values ?? [],
  };
}

/**
 * Persists a parsed `demochitieu` snapshot idempotently in D1 (separate from `financial_ledger_entries`).
 * Re-running on unchanged/edited/deleted rows cleanly converges to the latest Sheet rows with zero duplicates.
 */
export async function persistParsedSheetSnapshot(
  db: D1Database,
  parsed: ParsedDemoSheetResult,
  nowEpoch = Math.floor(Date.now() / 1000),
): Promise<{ run_id: string; synced_at_epoch: number; row_count: number; error_count: number }> {
  const runId = crypto.randomUUID();
  const statements: D1PreparedStatement[] = [
    db
      .prepare("DELETE FROM sheet_cost_items WHERE spreadsheet_id = ?1")
      .bind(parsed.spreadsheet_id),
    db
      .prepare("DELETE FROM sheet_salary_rows WHERE spreadsheet_id = ?1")
      .bind(parsed.spreadsheet_id),
  ];

  for (const item of parsed.cost_items) {
    statements.push(
      db
        .prepare(
          `INSERT INTO sheet_cost_items (
            spreadsheet_id, tab_key, source_row_number, category, business_date,
            item_name, quantity, unit, unit_price_vnd, amount_vnd, note, source_row_hash, last_run_id
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
        )
        .bind(
          parsed.spreadsheet_id,
          item.tab_key,
          item.source_row_number,
          item.category,
          item.business_date,
          item.item_name,
          item.quantity,
          item.unit,
          item.unit_price_vnd,
          item.amount_vnd,
          item.note,
          item.source_row_hash,
          runId,
        ),
    );
  }

  for (const sal of parsed.salary_rows) {
    statements.push(
      db
        .prepare(
          `INSERT INTO sheet_salary_rows (
            spreadsheet_id, source_row_number, period_label, staff_name, role_label,
            work_days, base_salary_vnd, advance_vnd, net_payable_vnd,
            daily_crosscheck_vnd, crosscheck_diff_vnd, source_row_hash, last_run_id
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
        )
        .bind(
          parsed.spreadsheet_id,
          sal.source_row_number,
          sal.period_label,
          sal.staff_name,
          sal.role_label,
          sal.work_days,
          sal.base_salary_vnd,
          sal.advance_vnd,
          sal.net_payable_vnd,
          sal.daily_crosscheck_vnd,
          sal.crosscheck_diff_vnd,
          sal.source_row_hash,
          runId,
        ),
    );
  }

  const rowCount = parsed.cost_items.length + parsed.salary_rows.length;
  const summaryJson = JSON.stringify({
    period_label: parsed.period_label,
    totals: parsed.totals,
    daily_crosscheck_total_vnd: parsed.daily_crosscheck_total_vnd,
  });

  statements.push(
    db
      .prepare(
        `INSERT INTO sheet_sync_runs (
          run_id, spreadsheet_id, spreadsheet_label, status, synced_at_epoch,
          row_count, error_count, error_message, summary_json, errors_json
        ) VALUES (?1, ?2, ?3, 'SYNCED', ?4, ?5, ?6, NULL, ?7, ?8)`,
      )
      .bind(
        runId,
        parsed.spreadsheet_id,
        parsed.spreadsheet_label,
        nowEpoch,
        rowCount,
        parsed.errors.length,
        summaryJson,
        JSON.stringify(parsed.errors.slice(0, 100)),
      ),
  );

  await db.batch(statements);
  return {
    run_id: runId,
    synced_at_epoch: nowEpoch,
    row_count: rowCount,
    error_count: parsed.errors.length,
  };
}

export async function recordFailedSheetSync(
  db: D1Database,
  code: string,
  nowEpoch = Math.floor(Date.now() / 1000),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO sheet_sync_runs (
        run_id, spreadsheet_id, spreadsheet_label, status, synced_at_epoch,
        row_count, error_count, error_message, summary_json, errors_json
      ) VALUES (?1, ?2, ?3, 'FAILED', ?4, 0, 1, ?5, '{}', '[]')`,
    )
    .bind(crypto.randomUUID(), DEMO_SPREADSHEET_ID, DEMO_SPREADSHEET_LABEL, nowEpoch, code)
    .run();
}

export async function syncDemoSheetSnapshot(
  db: D1Database,
  env: SheetsImporterEnv,
  fetcher: (env: SheetsImporterEnv) => Promise<RawSheetTabsPayload> = fetchDemoSheetTabsFromGoogle,
): Promise<Response> {
  const configuredId = env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim();
  if (configuredId && configuredId !== DEMO_SPREADSHEET_ID) {
    return reply(
      {
        error: {
          code: "FORBIDDEN_SPREADSHEET_TARGET",
          message:
            "Chỉ cho phép kết nối đọc bản sao thử nghiệm demochitieu. Từ chối đọc spreadsheet khác.",
        },
      },
      403,
    );
  }

  const hasSecrets = Boolean(
    env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() && env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.trim(),
  );
  if (!hasSecrets && fetcher === fetchDemoSheetTabsFromGoogle) {
    return reply(
      {
        error: {
          code: "GOOGLE_SHEETS_NOT_CONNECTED",
          message:
            "Chưa kết nối Google Sheets. Vui lòng cấu hình Service Account (chỉ đọc) cho bản sao thử nghiệm demochitieu trên Cloudflare Worker Secrets.",
        },
        connection_status: "NOT_CONNECTED",
        spreadsheet_id: DEMO_SPREADSHEET_ID,
        spreadsheet_label: DEMO_SPREADSHEET_LABEL,
      },
      503,
    );
  }

  try {
    const rawTabs = await fetcher(env);
    const parsed = parseDemoSheetTabs(rawTabs);
    const saved = await persistParsedSheetSnapshot(db, parsed);
    return reply({
      status: "SYNCED",
      spreadsheet_id: DEMO_SPREADSHEET_ID,
      spreadsheet_label: DEMO_SPREADSHEET_LABEL,
      run_id: saved.run_id,
      synced_at_epoch: saved.synced_at_epoch,
      row_count: saved.row_count,
      error_count: saved.error_count,
      totals: parsed.totals,
      errors: parsed.errors.slice(0, 50),
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : "GOOGLE_SHEETS_SYNC_FAILED";
    await recordFailedSheetSync(db, code);
    return reply(
      {
        error: {
          code: "GOOGLE_SHEETS_SYNC_FAILED",
          message:
            "Không thể đọc dữ liệu mới từ Google Sheets demochitieu. Dữ liệu chi phí cũ (nếu có) vẫn được giữ nguyên và gắn nhãn đã cũ.",
        },
        stale: true,
      },
      502,
    );
  }
}

async function loadCurrentMonthNetSalesVnd(db: D1Database, monthPrefix: string): Promise<number> {
  const start = `${monthPrefix}-01`;
  const year = Number(monthPrefix.slice(0, 4));
  const month = Number(monthPrefix.slice(5, 7));
  const end = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const row = await db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN l.event_type IN ('CASH_SALE','QR_SALE') THEN l.amount_vnd ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN l.event_type IN ('CASH_REFUND','QR_REFUND') THEN l.amount_vnd ELSE 0 END), 0)
        AS net_sales_vnd
       FROM financial_ledger_entries l
       JOIN processed_events e ON e.event_id = l.event_id
      WHERE e.business_date >= ?1 AND e.business_date < ?2`,
    )
    .bind(start, end)
    .first<{ net_sales_vnd: number }>();
  return Number(row?.net_sales_vnd ?? 0);
}

function currentHcmMonth(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}`;
}

export async function getAdminCostsSummary(
  request: Request,
  db: D1Database,
  env: SheetsImporterEnv,
  posSync: unknown = null,
): Promise<Response> {
  const url = new URL(request.url);
  const month = url.searchParams.get("month") ?? currentHcmMonth();
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return reply({ error: { code: "INVALID_MONTH", message: "Month must be YYYY-MM" } }, 400);
  }

  const configured = Boolean(
    env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() && env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.trim(),
  );

  const [latestRun, lastSuccessRun, itemsResult, salaryResult, runsHistory, netSalesVnd] =
    await Promise.all([
      db
        .prepare(
          `SELECT run_id, status, synced_at_epoch, row_count, error_count, error_message, summary_json, errors_json
             FROM sheet_sync_runs
            WHERE spreadsheet_id = ?1
            ORDER BY synced_at_epoch DESC, rowid DESC LIMIT 1`,
        )
        .bind(DEMO_SPREADSHEET_ID)
        .first<{
          run_id: string;
          status: string;
          synced_at_epoch: number;
          row_count: number;
          error_count: number;
          error_message: string | null;
          summary_json: string;
          errors_json: string;
        }>(),
      db
        .prepare(
          `SELECT run_id, synced_at_epoch, row_count, error_count, summary_json, errors_json
             FROM sheet_sync_runs
            WHERE spreadsheet_id = ?1 AND status = 'SYNCED'
            ORDER BY synced_at_epoch DESC, rowid DESC LIMIT 1`,
        )
        .bind(DEMO_SPREADSHEET_ID)
        .first<{
          run_id: string;
          synced_at_epoch: number;
          row_count: number;
          error_count: number;
          summary_json: string;
          errors_json: string;
        }>(),
      db
        .prepare(
          `SELECT tab_key, source_row_number, category, business_date, item_name,
                  quantity, unit, unit_price_vnd, amount_vnd, note
             FROM sheet_cost_items
            WHERE spreadsheet_id = ?1
            ORDER BY business_date DESC, source_row_number ASC
            LIMIT 500`,
        )
        .bind(DEMO_SPREADSHEET_ID)
        .all<{
          tab_key: string;
          source_row_number: number;
          category: CostCategory;
          business_date: string;
          item_name: string;
          quantity: number | null;
          unit: string;
          unit_price_vnd: number | null;
          amount_vnd: number;
          note: string;
        }>(),
      db
        .prepare(
          `SELECT source_row_number, period_label, staff_name, role_label, work_days,
                  base_salary_vnd, advance_vnd, net_payable_vnd, daily_crosscheck_vnd, crosscheck_diff_vnd
             FROM sheet_salary_rows
            WHERE spreadsheet_id = ?1
            ORDER BY source_row_number ASC
            LIMIT 100`,
        )
        .bind(DEMO_SPREADSHEET_ID)
        .all<{
          source_row_number: number;
          period_label: string;
          staff_name: string;
          role_label: string;
          work_days: number | null;
          base_salary_vnd: number | null;
          advance_vnd: number | null;
          net_payable_vnd: number;
          daily_crosscheck_vnd: number | null;
          crosscheck_diff_vnd: number | null;
        }>(),
      db
        .prepare(
          `SELECT run_id, status, synced_at_epoch, row_count, error_count, error_message
             FROM sheet_sync_runs
            WHERE spreadsheet_id = ?1
            ORDER BY synced_at_epoch DESC, rowid DESC LIMIT 10`,
        )
        .bind(DEMO_SPREADSHEET_ID)
        .all<{
          run_id: string;
          status: string;
          synced_at_epoch: number;
          row_count: number;
          error_count: number;
          error_message: string | null;
        }>(),
      loadCurrentMonthNetSalesVnd(db, month),
    ]);

  const items = itemsResult.results;
  const salaries = salaryResult.results;

  let ingredientPurchasesVnd = 0;
  let consumableSuppliesVnd = 0;
  let assetMultiPeriodVnd = 0;
  for (const item of items) {
    if (item.category === "INGREDIENT") ingredientPurchasesVnd += item.amount_vnd;
    else if (item.category === "CONSUMABLE") consumableSuppliesVnd += item.amount_vnd;
    else assetMultiPeriodVnd += item.amount_vnd;
  }
  const salaryNetPayableVnd = salaries.reduce((sum, row) => sum + row.net_payable_vnd, 0);
  const totals: ParsedDemoSheetResult["totals"] = {
    ingredient_purchases_vnd: ingredientPurchasesVnd,
    consumable_supplies_vnd: consumableSuppliesVnd,
    asset_multi_period_vnd: assetMultiPeriodVnd,
    salary_net_payable_vnd: salaryNetPayableVnd,
    other_operating_vnd: 0,
    included_operating_cost_vnd:
      ingredientPurchasesVnd + consumableSuppliesVnd + salaryNetPayableVnd,
  };

  const now = Math.floor(Date.now() / 1000);
  const lastSyncedAt = lastSuccessRun?.synced_at_epoch ?? null;
  const latestFailed = latestRun?.status === "FAILED";
  const staleByAge = lastSyncedAt !== null && now - lastSyncedAt > 24 * 3600;
  const stale = Boolean(latestFailed || staleByAge);

  const connectionStatus = !configured && !lastSuccessRun
    ? "NOT_CONNECTED"
    : latestFailed
      ? "SYNC_ERROR_STALE"
      : lastSuccessRun
        ? "CONNECTED"
        : "CONNECTED_NO_SYNC";

  const connectionLabel =
    connectionStatus === "NOT_CONNECTED"
      ? "Chưa kết nối Google Sheets"
      : connectionStatus === "SYNC_ERROR_STALE"
        ? "Dữ liệu chi phí đã cũ (lần đồng bộ gần nhất lỗi)"
        : connectionStatus === "CONNECTED_NO_SYNC"
          ? "Đã cấu hình · Chưa đồng bộ lần nào"
          : staleByAge
            ? "Dữ liệu chi phí đã cũ (> 24 giờ)"
            : "Đã đồng bộ chỉ đọc từ demochitieu";

  let rowErrors: SheetRowError[] = [];
  if (lastSuccessRun?.errors_json) {
    try {
      rowErrors = JSON.parse(lastSuccessRun.errors_json) as SheetRowError[];
    } catch {
      rowErrors = [];
    }
  }

  return reply({
    month,
    source: {
      spreadsheet_id: DEMO_SPREADSHEET_ID,
      spreadsheet_url: DEMO_SPREADSHEET_URL,
      spreadsheet_label: DEMO_SPREADSHEET_LABEL,
      access_mode: "READ_ONLY",
      is_demo_copy: true,
      connection_status: connectionStatus,
      connection_label: connectionLabel,
      stale,
      last_synced_at_epoch: lastSyncedAt,
      last_attempt_status: latestRun?.status ?? null,
      last_error_code: latestFailed ? latestRun?.error_message ?? "SYNC_FAILED" : null,
      ignored_tabs: IGNORED_PDF_TABS,
    },
    totals,
    provisional_profit: computeProvisionalProfit(netSalesVnd, totals),
    items,
    salaries,
    row_errors: rowErrors,
    import_history: runsHistory.results,
    pos_sync: posSync,
  });
}

export async function getAdminIngredientsReport(
  db: D1Database,
  env: SheetsImporterEnv,
): Promise<Response> {
  const configured = Boolean(
    env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() && env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.trim(),
  );
  const [lastRun, rowsResult] = await Promise.all([
    db
      .prepare(
        `SELECT status, synced_at_epoch, error_count FROM sheet_sync_runs
          WHERE spreadsheet_id = ?1 ORDER BY synced_at_epoch DESC, rowid DESC LIMIT 1`,
      )
      .bind(DEMO_SPREADSHEET_ID)
      .first<{ status: string; synced_at_epoch: number; error_count: number }>(),
    db
      .prepare(
        `SELECT source_row_number, business_date, item_name, quantity, unit, unit_price_vnd, amount_vnd
           FROM sheet_cost_items
          WHERE spreadsheet_id = ?1 AND category = 'INGREDIENT'
          ORDER BY business_date DESC, source_row_number ASC
          LIMIT 500`,
      )
      .bind(DEMO_SPREADSHEET_ID)
      .all<{
        source_row_number: number;
        business_date: string;
        item_name: string;
        quantity: number | null;
        unit: string;
        unit_price_vnd: number | null;
        amount_vnd: number;
      }>(),
  ]);

  const rows = rowsResult.results;
  const catalogMap = new Map<
    string,
    {
      item_name: string;
      unit: string;
      purchase_count: number;
      total_quantity: number;
      total_purchased_vnd: number;
      last_purchase_date: string;
      last_unit_price_vnd: number | null;
    }
  >();

  for (const row of rows) {
    const key = `${normalizeVietnameseKey(row.item_name)}|${normalizeVietnameseKey(row.unit)}`;
    const existing = catalogMap.get(key);
    if (!existing) {
      catalogMap.set(key, {
        item_name: row.item_name,
        unit: row.unit || "Đơn vị chưa chuẩn hóa",
        purchase_count: 1,
        total_quantity: row.quantity ?? 0,
        total_purchased_vnd: row.amount_vnd,
        last_purchase_date: row.business_date,
        last_unit_price_vnd: row.unit_price_vnd,
      });
    } else {
      existing.purchase_count += 1;
      existing.total_quantity += row.quantity ?? 0;
      existing.total_purchased_vnd += row.amount_vnd;
      if (row.business_date > existing.last_purchase_date) {
        existing.last_purchase_date = row.business_date;
        existing.last_unit_price_vnd = row.unit_price_vnd;
      }
    }
  }

  return reply({
    source: {
      spreadsheet_id: DEMO_SPREADSHEET_ID,
      spreadsheet_label: DEMO_SPREADSHEET_LABEL,
      connection_status: !configured && !lastRun ? "NOT_CONNECTED" : lastRun?.status ?? "CONNECTED_NO_SYNC",
      last_synced_at_epoch: lastRun?.synced_at_epoch ?? null,
    },
    cogs_disclaimer:
      "Số liệu dưới đây là tổng tiền mua nguyên liệu ghi nhận trên hóa đơn nhập từ bản sao thử nghiệm demochitieu — CHƯA phải giá vốn tiêu thụ (COGS) vì hệ thống chưa cấu hình tồn kho đầu/cuối kỳ và định lượng (BOM) cho từng món.",
    total_purchased_vnd: rows.reduce((s, r) => s + r.amount_vnd, 0),
    distinct_items: catalogMap.size,
    catalog_summary: Array.from(catalogMap.values()).sort(
      (a, b) => b.total_purchased_vnd - a.total_purchased_vnd,
    ),
    purchases: rows,
  });
}
