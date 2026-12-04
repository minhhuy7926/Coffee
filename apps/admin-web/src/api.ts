export interface AdminConfig {
  readonly mode: string;
  readonly cloud_sync_enabled: boolean;
}

export interface MenuCategory {
  readonly id: string; readonly name: string; readonly is_active: boolean; readonly sort_order: number;
}
export interface MenuProduct {
  readonly id: string; readonly category_id: string; readonly name: string;
  readonly base_price_vnd: number; readonly image_path: string;
  readonly is_active: boolean; readonly is_available: boolean; readonly sort_order: number;
}
export interface MenuVariant {
  readonly id: string; readonly product_id: string; readonly name: string;
  readonly price_adjustment_vnd: number; readonly is_active: boolean;
}
export interface MenuCatalog {
  readonly revision: number;
  readonly categories: readonly MenuCategory[];
  readonly products: readonly MenuProduct[];
  readonly variants: readonly MenuVariant[];
}
export interface MenuChanges {
  readonly categories?: readonly MenuCategory[];
  readonly products?: readonly MenuProduct[];
  readonly variants?: readonly MenuVariant[];
}

export interface RevenueReport {
  readonly period: 'day' | 'week' | 'month'; readonly anchor: string;
  readonly start_date: string; readonly end_date_exclusive: string;
  readonly metrics: {
    readonly cash_sales_vnd: number; readonly transfer_sales_vnd: number;
    readonly cash_refunds_vnd: number; readonly transfer_refunds_vnd: number;
    readonly gross_sales_vnd: number; readonly refunds_vnd: number; readonly net_sales_vnd: number;
    readonly paid_count: number; readonly refund_count: number;
  };
  readonly freshness: {
    readonly stale: boolean; readonly device_count: number; readonly unknown_device_count: number;
    readonly pending_count: number; readonly failed_count: number; readonly conflict_count: number;
    readonly last_reported_at_epoch: number | null; readonly last_accepted_at_epoch: number | null;
    readonly stale_after_seconds: number;
    readonly backup_warning_count?: number; readonly backup_stale_after_seconds?: number;
    readonly r2_status?: 'NOT_CONFIGURED';
    readonly devices?: readonly { readonly device_id: string; readonly backup_status: string;
      readonly backup_last_at_epoch: number | null; readonly backup_same_volume: boolean | null;
      readonly backup_warning: boolean; readonly reported_at_epoch: number | null }[];
  };
}

export interface CloudOrder {
  readonly order_id: string; readonly order_code: string; readonly event_id: string;
  readonly device_id: string; readonly business_date: string; readonly status: string;
  readonly payment_method: string; readonly total_vnd: number; readonly created_at_epoch: number;
  readonly refunded_vnd: number;
  readonly service_mode?: 'DINE_IN' | 'TAKEAWAY' | 'UNKNOWN' | string;
  readonly table_id?: string | null;
  readonly table_name_snapshot?: string;
}

export interface AdminDiningTable {
  readonly table_id: string;
  readonly table_code: string;
  readonly name: string;
  readonly sort_order: number;
  readonly is_active: boolean;
  readonly updated_at_epoch: number;
}
export interface InventoryIngredientDraft {
  readonly ingredient_id: string; readonly name: string; readonly unit: 'g' | 'ml' | 'cai';
  readonly reorder_threshold_milli: number; readonly is_active: boolean; readonly updated_at_epoch: number;
}
export interface InventoryRecipeDraft {
  readonly product_id: string; readonly variant_id: string; readonly ingredient_id: string;
  readonly quantity_milli: number; readonly updated_at_epoch: number;
}
export interface InventoryDraftConfig {
  readonly ingredients: readonly InventoryIngredientDraft[];
  readonly recipes: readonly InventoryRecipeDraft[];
  readonly costing_status: 'NOT_READY'; readonly stock_status: 'NOT_CONFIGURED';
  readonly message: string;
}
export interface PromotionDraft {
  readonly promotion_id: string; readonly code: string; readonly title: string;
  readonly discount_kind: 'PERCENT' | 'FIXED'; readonly discount_value: number;
  readonly max_discount_vnd: number | null; readonly status: 'DRAFT'; readonly updated_at_epoch: number;
}
export interface PromotionDraftConfig {
  readonly promotions: readonly PromotionDraft[]; readonly application_status: 'NOT_ENABLED';
  readonly loyalty_status: 'NOT_CONFIGURED'; readonly message: string;
}
export interface PayrollRateDraft {
  readonly staff_id: string; readonly hourly_rate_vnd: number; readonly effective_month: string;
  readonly note: string; readonly status: 'DRAFT'; readonly updated_at_epoch: number;
}
export interface PayrollDraftConfig {
  readonly rates: readonly PayrollRateDraft[]; readonly payroll_status: 'NOT_ENABLED'; readonly message: string;
}
export interface OrderPage {
  readonly items: readonly CloudOrder[]; readonly total: number; readonly limit: number;
  readonly offset: number; readonly sort: 'newest' | 'oldest'; readonly source: string;
  readonly cancelled_sync_available: boolean;
}
export interface CloudOrderDetail {
  readonly order: CloudOrder & { readonly snapshot_available: boolean; readonly snapshot: {
    readonly subtotal_vnd: number; readonly discount_vnd: number; readonly total_vnd: number;
    readonly lines: readonly { readonly product_name_snapshot: string; readonly quantity: number;
      readonly size_label_snapshot: string | null; readonly unit_price_snapshot_vnd: number;
      readonly line_total_vnd: number; readonly modifiers: readonly { readonly name_snapshot: string }[] }[];
  } | null };
  readonly events: readonly { readonly event_id: string; readonly event_type: string;
    readonly amount_vnd: number; readonly business_date: string }[];
}

export interface LedgerReportFilter {
  readonly from: string; readonly to: string;
  readonly method: 'ALL' | 'CASH' | 'BANK_TRANSFER_QR'; readonly shift: string;
}
export interface LedgerReport {
  readonly filter: LedgerReportFilter;
  readonly rows: readonly { readonly business_date: string; readonly method: string;
    readonly shift_id: string; readonly sales_vnd: number; readonly refunds_vnd: number;
    readonly net_vnd: number; readonly paid_count: number; readonly refund_count: number }[];
  readonly totals: { readonly sales_vnd: number; readonly refunds_vnd: number; readonly net_vnd: number;
    readonly paid_count: number; readonly refund_count: number };
  readonly freshness: RevenueReport['freshness']; readonly generated_at: string;
}

export type CostCategory = 'INGREDIENT' | 'CONSUMABLE' | 'ASSET_MULTI_PERIOD';

export interface SheetCostItem {
  readonly tab_key: string;
  readonly source_row_number: number;
  readonly category: CostCategory;
  readonly business_date: string;
  readonly item_name: string;
  readonly quantity: number | null;
  readonly unit: string;
  readonly unit_price_vnd: number | null;
  readonly amount_vnd: number;
  readonly note: string;
}

export interface SheetSalaryRow {
  readonly source_row_number: number;
  readonly period_label: string;
  readonly staff_name: string;
  readonly role_label: string;
  readonly work_days: number | null;
  readonly base_salary_vnd: number | null;
  readonly advance_vnd: number | null;
  readonly net_payable_vnd: number;
  readonly daily_crosscheck_vnd: number | null;
  readonly crosscheck_diff_vnd: number | null;
}

export interface SheetRowError {
  readonly tab: string;
  readonly row_number: number;
  readonly code: string;
  readonly message: string;
}

export interface SheetImportRun {
  readonly run_id: string;
  readonly status: string;
  readonly synced_at_epoch: number;
  readonly row_count: number;
  readonly error_count: number;
  readonly error_message: string | null;
}

export interface AdminCostsSummary {
  readonly month: string;
  readonly source: {
    readonly spreadsheet_id: string;
    readonly spreadsheet_url: string;
    readonly spreadsheet_label: string;
    readonly access_mode: 'READ_ONLY';
    readonly is_demo_copy: boolean;
    readonly connection_status: 'NOT_CONNECTED' | 'CONNECTED_NO_SYNC' | 'CONNECTED' | 'SYNC_ERROR_STALE';
    readonly connection_label: string;
    readonly stale: boolean;
    readonly last_synced_at_epoch: number | null;
    readonly last_attempt_status: string | null;
    readonly last_error_code: string | null;
    readonly ignored_tabs: readonly string[];
  };
  readonly totals: {
    readonly ingredient_purchases_vnd: number;
    readonly consumable_supplies_vnd: number;
    readonly asset_multi_period_vnd: number;
    readonly salary_net_payable_vnd: number;
    readonly other_operating_vnd: number;
    readonly included_operating_cost_vnd: number;
  };
  readonly provisional_profit: {
    readonly net_sales_vnd: number;
    readonly ingredient_purchases_vnd: number;
    readonly consumable_supplies_vnd: number;
    readonly salary_net_payable_vnd: number;
    readonly other_operating_vnd: number;
    readonly asset_multi_period_excluded_vnd: number;
    readonly provisional_profit_vnd: number;
    readonly is_provisional: boolean;
    readonly formula_label: string;
    readonly excluded_notes: readonly string[];
  };
  readonly items: readonly SheetCostItem[];
  readonly salaries: readonly SheetSalaryRow[];
  readonly row_errors: readonly SheetRowError[];
  readonly import_history: readonly SheetImportRun[];
  readonly pos_sync: RevenueReport['freshness'] | null;
}

export interface AdminIngredientsReport {
  readonly source: {
    readonly spreadsheet_id: string;
    readonly spreadsheet_label: string;
    readonly connection_status: string;
    readonly last_synced_at_epoch: number | null;
  };
  readonly cogs_disclaimer: string;
  readonly total_purchased_vnd: number;
  readonly distinct_items: number;
  readonly catalog_summary: readonly {
    readonly item_name: string;
    readonly unit: string;
    readonly purchase_count: number;
    readonly total_quantity: number;
    readonly total_purchased_vnd: number;
    readonly last_purchase_date: string;
    readonly last_unit_price_vnd: number | null;
  }[];
  readonly purchases: readonly {
    readonly source_row_number: number;
    readonly business_date: string;
    readonly item_name: string;
    readonly quantity: number | null;
    readonly unit: string;
    readonly unit_price_vnd: number | null;
    readonly amount_vnd: number;
  }[];
}

export interface ShiftHandoverSummary {
  readonly handover_id?: string;
  readonly from_staff_id?: string | null;
  readonly from_staff_name_snapshot?: string | null;
  readonly to_staff_id?: string | null;
  readonly to_staff_name_snapshot?: string | null;
  readonly counted_cash_vnd?: number;
  readonly expected_cash_vnd?: number;
  readonly variance_vnd?: number;
  readonly note?: string;
  readonly handed_over_at?: string;
}

export interface AdminShiftSummary {
  readonly shift_id: string;
  readonly device_id: string;
  readonly shift_code: string;
  readonly shift_type: 'SANG' | 'CHIEU' | 'TOI' | 'KHAC';
  readonly planned_start_hm: string | null;
  readonly planned_end_hm: string | null;
  readonly crosses_midnight: boolean;
  readonly status: 'SHIFT_OPEN' | 'SHIFT_CLOSED';
  readonly opened_by_staff_id: string | null;
  readonly opened_by_name_snapshot: string | null;
  readonly current_staff_id: string | null;
  readonly current_staff_name_snapshot: string | null;
  readonly closed_by_staff_id: string | null;
  readonly closed_by_name_snapshot: string | null;
  readonly opening_float_vnd: number;
  readonly reference_handover_vnd: number | null;
  readonly opening_variance_vnd: number;
  readonly opening_note: string;
  readonly expected_cash_vnd: number;
  readonly counted_cash_vnd: number | null;
  readonly closing_variance_vnd: number | null;
  readonly closing_note: string;
  readonly confirmed_qr_vnd: number;
  readonly needs_admin_review: boolean;
  readonly handovers: readonly ShiftHandoverSummary[];
  readonly opened_at: string;
  readonly closed_at: string | null;
  readonly synced_at_epoch: number;
}

export interface AdminShiftsResponse {
  readonly open_shift: AdminShiftSummary | null;
  readonly review_pending_count: number;
  readonly shifts: readonly AdminShiftSummary[];
  readonly sync: RevenueReport['freshness'];
  readonly role_boundary_note: string;
}

export interface AdminTimekeepingResponse {
  readonly month: string;
  readonly shifts: readonly Pick<AdminShiftSummary,
    'shift_id' | 'shift_code' | 'status' | 'opened_by_staff_id' |
    'opened_by_name_snapshot' | 'handovers' | 'opened_at' | 'closed_at'>[];
  readonly sync: RevenueReport['freshness'];
  readonly complete: true;
}

const SESSION_KEY = 'brewpos.admin.access';

export function readSessionToken(): string | null {
  try { return sessionStorage.getItem(SESSION_KEY); }
  catch { return null; }
}

export function clearSessionToken(): void {
  try { sessionStorage.removeItem(SESSION_KEY); }
  catch { /* Storage can be unavailable in private browser modes. */ }
}

export function saveSessionToken(token: string): void {
  sessionStorage.setItem(SESSION_KEY, token);
}

export async function verifyAdminToken(token: string): Promise<AdminConfig> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch('/api/v1/admin/config', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
    if (response.status === 401) throw new Error('Mã truy cập không hợp lệ hoặc đã hết hạn.');
    if (response.status === 403) throw new Error('Tài khoản này không có quyền quản trị.');
    if (!response.ok) throw new Error('Không thể kết nối dịch vụ quản trị. Vui lòng thử lại.');
    const data: unknown = await response.json();
    if (typeof data !== 'object' || data === null || !('mode' in data)
        || typeof data.mode !== 'string' || !('cloud_sync_enabled' in data)
        || typeof data.cloud_sync_enabled !== 'boolean') {
      throw new Error('Phản hồi của dịch vụ quản trị không hợp lệ.');
    }
    return data as AdminConfig;
  } finally {
    clearTimeout(timeout);
  }
}

function adminHeaders(): HeadersInit {
  const token = readSessionToken();
  if (!token) throw new Error('Phiên quản trị đã hết. Vui lòng đăng nhập lại.');
  return { Authorization: `Bearer ${token}` };
}

async function adminResponse(response: Response): Promise<Response> {
  if (response.status === 401 || response.status === 403) {
    clearSessionToken();
    throw new Error('Phiên quản trị đã hết hoặc không có quyền. Vui lòng đăng nhập lại.');
  }
  return response;
}

export async function loadMenuCatalog(): Promise<MenuCatalog> {
  const response = await adminResponse(await fetch('/api/v1/admin/menu/catalog', {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải thực đơn từ Cloud. Vui lòng thử lại.');
  const result = await response.json() as MenuCatalog;
  if (!Number.isSafeInteger(result.revision) || !Array.isArray(result.categories)
    || !Array.isArray(result.products) || !Array.isArray(result.variants)) {
    throw new Error('Dữ liệu thực đơn Cloud không hợp lệ.');
  }
  return result;
}

export async function publishMenuRevision(expectedRevision: number, changes: MenuChanges): Promise<void> {
  const response = await adminResponse(await fetch('/api/v1/admin/menu/revisions', {
    method: 'POST',
    headers: { ...adminHeaders(), 'content-type': 'application/json' },
    cache: 'no-store', credentials: 'omit',
    body: JSON.stringify({ expected_revision: expectedRevision, changes }),
  }));
  if (response.status === 409) throw new Error('Thực đơn đã thay đổi ở phiên khác hoặc dữ liệu không hợp lệ. Tải lại trước khi lưu.');
  if (!response.ok) throw new Error('Không thể lưu phiên bản thực đơn. Vui lòng thử lại.');
}

export async function loadRevenueReport(period: RevenueReport['period'], anchor: string): Promise<RevenueReport> {
  const params = new URLSearchParams({ period, anchor });
  const response = await adminResponse(await fetch(`/api/v1/admin/revenue?${params}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải báo cáo doanh thu. Vui lòng thử lại.');
  const result = await response.json() as RevenueReport;
  const fields = ['cash_sales_vnd', 'transfer_sales_vnd', 'cash_refunds_vnd', 'transfer_refunds_vnd',
    'gross_sales_vnd', 'refunds_vnd', 'net_sales_vnd', 'paid_count', 'refund_count'] as const;
  if (!result.metrics || !fields.every((field) => Number.isSafeInteger(result.metrics[field]))
    || !result.freshness || typeof result.freshness.stale !== 'boolean') {
    throw new Error('Dữ liệu báo cáo không hợp lệ.');
  }
  return result;
}

export async function loadOrders(filters: { search: string; from: string; to: string; status: string;
  sort: 'newest' | 'oldest'; offset: number }): Promise<OrderPage> {
  const params = new URLSearchParams({ ...filters, offset: String(filters.offset), limit: '25' });
  const response = await adminResponse(await fetch(`/api/v1/admin/orders?${params}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải lịch sử đơn từ Cloud.');
  const page = await response.json() as OrderPage;
  if (!Array.isArray(page.items) || !Number.isSafeInteger(page.total)) throw new Error('Dữ liệu lịch sử đơn không hợp lệ.');
  return page;
}

export async function loadOrderDetail(orderId: string): Promise<CloudOrderDetail> {
  const response = await adminResponse(await fetch(`/api/v1/admin/orders/${encodeURIComponent(orderId)}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải chi tiết đơn từ Cloud.');
  return response.json() as Promise<CloudOrderDetail>;
}

function ledgerParams(filter: LedgerReportFilter): URLSearchParams {
  return new URLSearchParams({ ...filter });
}

export async function loadLedgerReport(filter: LedgerReportFilter): Promise<LedgerReport> {
  const response = await adminResponse(await fetch(`/api/v1/admin/reports/ledger?${ledgerParams(filter)}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải báo cáo ledger cho khoảng ngày đã chọn.');
  const data = await response.json() as LedgerReport;
  if (!Array.isArray(data.rows) || !data.totals || !Number.isSafeInteger(data.totals.net_vnd)) {
    throw new Error('Dữ liệu báo cáo không hợp lệ.');
  }
  return data;
}

export async function fetchLedgerCsv(filter: LedgerReportFilter): Promise<Blob> {
  const response = await adminResponse(await fetch(`/api/v1/admin/reports/ledger.csv?${ledgerParams(filter)}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (response.status === 413) throw new Error('Có hơn 5.000 sự kiện. Vui lòng chọn khoảng ngày ngắn hơn để xuất CSV.');
  if (!response.ok) throw new Error('Không thể xuất CSV từ ledger Cloud.');
  return response.blob();
}

export async function loadAdminCostsSummary(month?: string): Promise<AdminCostsSummary> {
  const query = month ? `?month=${encodeURIComponent(month)}` : '';
  const response = await adminResponse(await fetch(`/api/v1/admin/costs/summary${query}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải tổng hợp chi phí từ máy chủ.');
  const data = (await response.json()) as Partial<AdminCostsSummary>;
  if (!data?.source || !data?.totals || !data?.provisional_profit) {
    throw new Error('Dữ liệu tổng hợp chi phí không hợp lệ.');
  }
  return data as AdminCostsSummary;
}

export async function syncAdminCosts(): Promise<{
  status: string;
  row_count: number;
  error_count: number;
  synced_at_epoch: number;
}> {
  const response = await adminResponse(await fetch('/api/v1/admin/costs/sync', {
    method: 'POST',
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  const payload = await response.json().catch(() => ({})) as {
    error?: { message?: string };
    status?: string;
    row_count?: number;
    error_count?: number;
    synced_at_epoch?: number;
  };
  if (!response.ok) {
    throw new Error(payload.error?.message || 'Không thể đồng bộ chi phí từ Google Sheets mẫu.');
  }
  return {
    status: payload.status ?? 'SYNCED',
    row_count: payload.row_count ?? 0,
    error_count: payload.error_count ?? 0,
    synced_at_epoch: payload.synced_at_epoch ?? Math.floor(Date.now() / 1000),
  };
}

export async function loadAdminIngredients(): Promise<AdminIngredientsReport> {
  const response = await adminResponse(await fetch('/api/v1/admin/ingredients', {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải dữ liệu nguyên liệu từ máy chủ.');
  const data = (await response.json()) as Partial<AdminIngredientsReport>;
  if (!data?.source || !Array.isArray(data.catalog_summary)) {
    throw new Error('Dữ liệu nguyên liệu không hợp lệ.');
  }
  return data as AdminIngredientsReport;
}

export async function loadAdminShifts(): Promise<AdminShiftsResponse> {
  const response = await adminResponse(await fetch('/api/v1/admin/shifts', {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải lịch sử ca từ máy chủ.');
  const data = (await response.json()) as Partial<AdminShiftsResponse>;
  if (!Array.isArray(data?.shifts) || !data?.sync) {
    throw new Error('Dữ liệu lịch sử ca không hợp lệ.');
  }
  return data as AdminShiftsResponse;
}

export async function loadAdminTimekeeping(month: string): Promise<AdminTimekeepingResponse> {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Tháng không hợp lệ.');
  const response = await adminResponse(await fetch(`/api/v1/admin/timekeeping?month=${encodeURIComponent(month)}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải bảng công tháng. Hãy kiểm tra kết nối và thử lại.');
  const data = (await response.json()) as Partial<AdminTimekeepingResponse>;
  if (data.month !== month || !Array.isArray(data.shifts) || data.complete !== true || !data.sync) {
    throw new Error('Bảng công trả về chưa đầy đủ; không thể tính giờ.');
  }
  return data as AdminTimekeepingResponse;
}

export async function loadAdminTables(): Promise<readonly AdminDiningTable[]> {
  const response = await adminResponse(await fetch('/api/v1/admin/tables', {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải danh sách bàn từ Cloud.');
  const payload = await response.json() as { tables?: readonly AdminDiningTable[] };
  if (!Array.isArray(payload.tables)) throw new Error('Dữ liệu danh sách bàn không hợp lệ.');
  return payload.tables;
}

export async function createAdminTable(input: {
  table_code: string;
  name: string;
  sort_order: number;
  is_active: boolean;
}): Promise<AdminDiningTable> {
  const response = await adminResponse(await fetch('/api/v1/admin/tables', {
    method: 'POST',
    headers: { ...adminHeaders(), 'content-type': 'application/json' },
    cache: 'no-store', credentials: 'omit',
    body: JSON.stringify(input),
  }));
  if (response.status === 409) throw new Error('Mã bàn đã tồn tại. Vui lòng chọn mã khác.');
  if (!response.ok) {
    const err = await response.json().catch(() => ({})) as { message?: string };
    throw new Error(err.message || 'Không thể tạo bàn mới.');
  }
  const payload = await response.json() as { table?: AdminDiningTable };
  if (!payload.table) throw new Error('Phản hồi tạo bàn không hợp lệ.');
  return payload.table;
}

export async function updateAdminTable(
  tableId: string,
  input: {
    table_code: string;
    name: string;
    sort_order: number;
    is_active: boolean;
  },
): Promise<AdminDiningTable> {
  const response = await adminResponse(await fetch(`/api/v1/admin/tables/${encodeURIComponent(tableId)}`, {
    method: 'PUT',
    headers: { ...adminHeaders(), 'content-type': 'application/json' },
    cache: 'no-store', credentials: 'omit',
    body: JSON.stringify(input),
  }));
  if (response.status === 409) throw new Error('Mã bàn đã tồn tại ở bàn khác.');
  if (response.status === 404) throw new Error('Không tìm thấy bàn cần cập nhật.');
  if (!response.ok) {
    const err = await response.json().catch(() => ({})) as { message?: string };
    throw new Error(err.message || 'Không thể cập nhật bàn.');
  }
  const payload = await response.json() as { table?: AdminDiningTable };
  if (!payload.table) throw new Error('Phản hồi cập nhật bàn không hợp lệ.');
  return payload.table;
}

export async function loadInventoryDraftConfig(): Promise<InventoryDraftConfig> {
  const response = await adminResponse(await fetch('/api/v1/admin/inventory/config', {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không tải được cấu hình nguyên liệu. Kiểm tra mạng rồi thử lại.');
  const payload = await response.json() as Partial<InventoryDraftConfig>;
  if (!Array.isArray(payload.ingredients) || !Array.isArray(payload.recipes) ||
      payload.costing_status !== 'NOT_READY') throw new Error('Dữ liệu cấu hình nguyên liệu không hợp lệ.');
  return payload as InventoryDraftConfig;
}

export async function saveInventoryIngredient(
  input: { name: string; unit: InventoryIngredientDraft['unit']; reorder_threshold_milli: number; is_active: boolean },
  ingredientId?: string,
): Promise<void> {
  const response = await adminResponse(await fetch(
    ingredientId ? `/api/v1/admin/inventory/ingredients/${encodeURIComponent(ingredientId)}` : '/api/v1/admin/inventory/ingredients', {
      method: ingredientId ? 'PUT' : 'POST',
      headers: { ...adminHeaders(), 'content-type': 'application/json' },
      cache: 'no-store', credentials: 'omit', body: JSON.stringify(input),
    },
  ));
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(payload.error === 'DUPLICATE_INGREDIENT'
      ? 'Nguyên liệu cùng tên và đơn vị đã tồn tại.' : 'Không lưu được nguyên liệu. Kiểm tra thông tin rồi thử lại.');
  }
}

export async function saveInventoryRecipe(
  productId: string, variantId: string, lines: readonly { ingredient_id: string; quantity_milli: number }[],
): Promise<void> {
  const response = await adminResponse(await fetch(`/api/v1/admin/inventory/recipes/${encodeURIComponent(productId)}`, {
    method: 'PUT', headers: { ...adminHeaders(), 'content-type': 'application/json' },
    cache: 'no-store', credentials: 'omit', body: JSON.stringify({ variant_id: variantId, lines }),
  }));
  if (!response.ok) throw new Error('Không lưu được công thức. Kiểm tra món, size và nguyên liệu rồi thử lại.');
}

export async function loadPromotionDrafts(): Promise<PromotionDraftConfig> {
  const response = await adminResponse(await fetch('/api/v1/admin/promotions', {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không tải được cấu hình ưu đãi. Kiểm tra mạng rồi thử lại.');
  const payload = await response.json() as Partial<PromotionDraftConfig>;
  if (!Array.isArray(payload.promotions) || payload.application_status !== 'NOT_ENABLED') {
    throw new Error('Dữ liệu ưu đãi không hợp lệ.');
  }
  return payload as PromotionDraftConfig;
}

export async function savePromotionDraft(input: {
  code: string; title: string; discount_kind: PromotionDraft['discount_kind'];
  discount_value: number; max_discount_vnd: number | null;
}, id?: string): Promise<void> {
  const response = await adminResponse(await fetch(
    id ? `/api/v1/admin/promotions/${encodeURIComponent(id)}` : '/api/v1/admin/promotions', {
      method: id ? 'PUT' : 'POST',
      headers: { ...adminHeaders(), 'content-type': 'application/json' },
      cache: 'no-store', credentials: 'omit', body: JSON.stringify(input),
    },
  ));
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(payload.error === 'DUPLICATE_CODE' ? 'Mã ưu đãi đã tồn tại.'
      : 'Không lưu được ưu đãi nháp. Kiểm tra thông tin rồi thử lại.');
  }
}

export async function loadPayrollDrafts(): Promise<PayrollDraftConfig> {
  const response = await adminResponse(await fetch('/api/v1/admin/payroll/drafts', {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không tải được đơn giá lương nháp. Kiểm tra mạng rồi thử lại.');
  const payload = await response.json() as Partial<PayrollDraftConfig>;
  if (!Array.isArray(payload.rates) || payload.payroll_status !== 'NOT_ENABLED') {
    throw new Error('Dữ liệu đơn giá lương không hợp lệ.');
  }
  return payload as PayrollDraftConfig;
}

export async function savePayrollDraft(staffId: string, input: {
  hourly_rate_vnd: number; effective_month: string; note: string;
}): Promise<void> {
  const response = await adminResponse(await fetch(`/api/v1/admin/payroll/drafts/${encodeURIComponent(staffId)}`, {
    method: 'PUT', headers: { ...adminHeaders(), 'content-type': 'application/json' },
    cache: 'no-store', credentials: 'omit', body: JSON.stringify(input),
  }));
  if (!response.ok) throw new Error('Không lưu được đơn giá nháp. Kiểm tra thông tin rồi thử lại.');
}
