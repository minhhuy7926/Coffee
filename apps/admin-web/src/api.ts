import { Capacitor } from '@capacitor/core';
import { adminFetch } from './adminTransport';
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
  readonly display_code?: string | null; readonly order_day?: string | null;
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

export interface AdminInventoryStockItem {
  readonly item_id: string;
  readonly name: string;
  readonly category: 'INGREDIENTS' | 'SUPPLIES';
  readonly unit: string;
  readonly current_stock: number;
  readonly max_stock: number;
  readonly last_unit_cost_vnd: number;
  readonly supplier: string;
  readonly updated_at_epoch: number;
  readonly is_low_stock?: boolean;
  readonly stock_percent?: number;
}

export interface AdminInventoryStockMovement {
  readonly movement_id: string;
  readonly item_id: string;
  readonly item_name?: string;
  readonly unit?: string;
  readonly kind: 'IMPORT' | 'USAGE' | 'WASTE';
  readonly quantity: number;
  readonly unit_cost_vnd: number;
  readonly total_vnd: number;
  readonly note: string;
  readonly sheet_updated_range: string | null;
  readonly created_by?: string;
  readonly created_at_epoch: number;
}

export interface AdminInventoryStockResponse {
  readonly low_stock_threshold_percent: number;
  readonly items: readonly AdminInventoryStockItem[];
  readonly movements: readonly AdminInventoryStockMovement[];
}

export interface QuickPurchaseRequest {
  readonly tab: 'INGREDIENTS' | 'SUPPLIES';
  readonly item_name: string;
  readonly quantity: number;
  readonly unit: string;
  readonly amount_vnd: number;
  readonly note: string;
  readonly idempotency_key: string;
}

export interface QuickPurchaseResponse {
  readonly status: 'saved' | 'duplicate';
  readonly tab: 'INGREDIENTS' | 'SUPPLIES';
  readonly range: string | null;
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
  readonly handover_difference_vnd?: number | null;
  readonly handover_withdrawn_vnd?: number | null;
  readonly next_opening_vnd?: number | null;
  readonly next_cashier?: string | null;
  readonly next_opened_at?: string | null;
  readonly closing_note: string;
  readonly confirmed_qr_vnd: number;
  readonly needs_admin_review: boolean;
  readonly review_status?: 'PENDING' | 'APPROVED' | null;
  readonly review_note?: string | null;
  readonly reviewed_at_epoch?: number | null;
  readonly reviewed_by?: string | null;
  readonly handovers: readonly ShiftHandoverSummary[];
  readonly opened_at: string;
  readonly closed_at: string | null;
  readonly synced_at_epoch: number;
}

export interface AdminShiftReviewResult {
  readonly shift_id: string;
  readonly review_status: 'APPROVED';
  readonly already_reviewed?: boolean;
  readonly review_note: string | null;
  readonly reviewed_by: string;
  readonly reviewed_at_epoch: number;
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
const sessionExpiredListeners = new Set<(message: string) => void>();

export function subscribeSessionExpired(listener: (message: string) => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

function notifySessionExpired(message: string): void {
  for (const listener of sessionExpiredListeners) {
    try {
      listener(message);
    } catch {
      /* Ignore listener errors when resetting the UI session. */
    }
  }
}

function isNativeRuntime(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function readSessionToken(): string | null {
  try {
    const token = sessionStorage.getItem(SESSION_KEY);
    if (token) return token;
    if (isNativeRuntime() && typeof localStorage !== 'undefined') {
      const mirrored = localStorage.getItem(SESSION_KEY);
      if (mirrored) {
        sessionStorage.setItem(SESSION_KEY, mirrored);
        return mirrored;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function clearSessionToken(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
    if (isNativeRuntime() && typeof localStorage !== 'undefined') {
      localStorage.removeItem(SESSION_KEY);
    }
  } catch {
    /* Storage can be unavailable in private browser modes. */
  }
}

export function saveSessionToken(token: string): void {
  sessionStorage.setItem(SESSION_KEY, token);
  if (isNativeRuntime() && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SESSION_KEY, token);
    } catch {
      /* Ignore storage quota issues on native WebView. */
    }
  }
}

export async function verifyAdminToken(token: string): Promise<AdminConfig> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await adminFetch('/api/v1/admin/config', {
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

export async function loginAdmin(username: string, password: string): Promise<{ token: string; config: AdminConfig }> {
  const response = await adminFetch('/api/v1/auth/admin-login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }), credentials: 'omit', cache: 'no-store',
  });
  if (response.status === 401) throw new Error('Tên đăng nhập hoặc mật khẩu không đúng.');
  if (response.status === 429) throw new Error('Đã thử đăng nhập quá nhiều lần. Vui lòng chờ 15 phút.');
  if (!response.ok) throw new Error('Không thể đăng nhập. Kiểm tra kết nối rồi thử lại.');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('token' in result) ||
      typeof result.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(result.token)) {
    throw new Error('Phản hồi đăng nhập không hợp lệ.');
  }
  const config = await verifyAdminToken(result.token);
  return { token: result.token, config };
}

export async function configureAdminLogin(username: string, password: string): Promise<void> {
  const response = await adminResponse(await adminFetch('/api/v1/admin/password', {
    method: 'POST',
    headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }), credentials: 'omit', cache: 'no-store',
  }));
  if (response.status === 409) throw new Error('Tài khoản Cloud đã được thiết lập hoặc tên đăng nhập đã được dùng.');
  if (!response.ok) throw new Error('Không thể lưu tài khoản. Kiểm tra kết nối rồi thử lại.');
}

/** Changes the Cloud password; the server ends every other session and returns a new token. */
export async function changeAdminPassword(currentPassword: string, newPassword: string): Promise<void> {
  const response = await adminResponse(await adminFetch('/api/v1/admin/password/change', {
    method: 'POST',
    headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    credentials: 'omit', cache: 'no-store',
  }));
  const code = await errorCode(response);
  if (code === 'CURRENT_PASSWORD_INVALID') throw new Error('Mật khẩu hiện tại không đúng.');
  if (code === 'ACCOUNT_LOCKED') throw new Error('Nhập sai quá nhiều lần. Vui lòng chờ 15 phút rồi thử lại.');
  if (code === 'WEAK_PASSWORD') throw new Error('Mật khẩu mới chưa đủ mạnh.');
  if (code === 'PASSWORD_REUSED') throw new Error('Mật khẩu mới phải khác mật khẩu hiện tại.');
  if (code === 'ACCOUNT_NOT_CONFIGURED') throw new Error('Chưa thiết lập tài khoản Cloud cho phiên này.');
  if (code === 'PASSWORD_CHANGE_CONFLICT') {
    clearSessionToken();
    throw new Error('Mật khẩu vừa được đổi ở phiên khác. Vui lòng đăng nhập lại.');
  }
  if (!response.ok) throw new Error('Không thể đổi mật khẩu. Kiểm tra kết nối rồi thử lại.');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('token' in result) ||
      typeof result.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(result.token)) {
    // The old session was revoked server-side, so there is nothing safe to keep.
    clearSessionToken();
    throw new Error('Đã đổi mật khẩu nhưng phản hồi không hợp lệ. Vui lòng đăng nhập lại bằng mật khẩu mới.');
  }
  saveSessionToken(result.token);
}

/** Revokes the current token on the server; the local session is cleared even if the call fails. */
export async function logoutAdmin(pushDeviceToken?: string): Promise<void> {
  const token = readSessionToken();
  clearSessionToken();
  if (!token) return;
  if (pushDeviceToken) {
    try {
      await adminFetch('/api/v1/admin/push/devices', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        credentials: 'omit',
        cache: 'no-store',
        body: JSON.stringify({ device_token: pushDeviceToken }),
      });
    } catch { /* Ignore push cleanup failures during logout. */ }
  }
  try {
    await adminFetch('/api/v1/auth/logout', {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, credentials: 'omit', cache: 'no-store',
    });
  } catch { /* Offline: the token still expires on the server within 12 hours. */ }
}

async function errorCode(response: Response): Promise<string | null> {
  if (response.ok) return null;
  try {
    const body: unknown = await response.clone().json();
    if (body && typeof body === 'object' && 'error' in body && body.error && typeof body.error === 'object'
        && 'code' in body.error && typeof body.error.code === 'string') return body.error.code;
  } catch { /* Non-JSON error bodies fall through to the generic message. */ }
  return null;
}

function adminHeaders(): HeadersInit {
  const token = readSessionToken();
  if (!token) {
    const message = 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.';
    notifySessionExpired(message);
    throw new Error(message);
  }
  return { Authorization: `Bearer ${token}` };
}

async function adminResponse(response: Response): Promise<Response> {
  if (response.status === 401) {
    clearSessionToken();
    const message = 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.';
    notifySessionExpired(message);
    throw new Error(message);
  }
  if (response.status === 403) throw new Error('Tài khoản này không có quyền thực hiện thao tác.');
  return response;
}

export async function loadMenuCatalog(): Promise<MenuCatalog> {
  const response = await adminResponse(await adminFetch('/api/v1/admin/menu/catalog', {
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
  const response = await adminResponse(await adminFetch('/api/v1/admin/menu/revisions', {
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
  const response = await adminResponse(await adminFetch(`/api/v1/admin/revenue?${params}`, {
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
  const response = await adminResponse(await adminFetch(`/api/v1/admin/orders?${params}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải lịch sử đơn từ Cloud.');
  const page = await response.json() as OrderPage;
  if (!Array.isArray(page.items) || !Number.isSafeInteger(page.total)) throw new Error('Dữ liệu lịch sử đơn không hợp lệ.');
  return page;
}

export async function loadOrderDetail(orderId: string): Promise<CloudOrderDetail> {
  const response = await adminResponse(await adminFetch(`/api/v1/admin/orders/${encodeURIComponent(orderId)}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải chi tiết đơn từ Cloud.');
  return response.json() as Promise<CloudOrderDetail>;
}

function ledgerParams(filter: LedgerReportFilter): URLSearchParams {
  return new URLSearchParams({ ...filter });
}

export async function loadLedgerReport(filter: LedgerReportFilter): Promise<LedgerReport> {
  const response = await adminResponse(await adminFetch(`/api/v1/admin/reports/ledger?${ledgerParams(filter)}`, {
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
  const response = await adminResponse(await adminFetch(`/api/v1/admin/reports/ledger.csv?${ledgerParams(filter)}`, {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (response.status === 413) throw new Error('Có hơn 5.000 sự kiện. Vui lòng chọn khoảng ngày ngắn hơn để xuất CSV.');
  if (!response.ok) throw new Error('Không thể xuất CSV từ ledger Cloud.');
  return response.blob();
}

export async function loadAdminCostsSummary(month?: string): Promise<AdminCostsSummary> {
  const query = month ? `?month=${encodeURIComponent(month)}` : '';
  const response = await adminResponse(await adminFetch(`/api/v1/admin/costs/summary${query}`, {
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
  const response = await adminResponse(await adminFetch('/api/v1/admin/costs/sync', {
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
  const response = await adminResponse(await adminFetch('/api/v1/admin/ingredients', {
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
  const response = await adminResponse(await adminFetch('/api/v1/admin/shifts', {
    headers: adminHeaders(), cache: 'no-store', credentials: 'omit',
  }));
  if (!response.ok) throw new Error('Không thể tải lịch sử ca từ máy chủ.');
  const data = (await response.json()) as Partial<AdminShiftsResponse>;
  if (!Array.isArray(data?.shifts) || !data?.sync) {
    throw new Error('Dữ liệu lịch sử ca không hợp lệ.');
  }
  return data as AdminShiftsResponse;
}

export class ShiftReviewError extends Error {
  constructor(readonly error: string, message: string) {
    super(message);
    this.name = 'ShiftReviewError';
  }
}

export async function approveAdminShift(
  shiftId: string, note: string, idempotencyKey: string,
): Promise<AdminShiftReviewResult> {
  if (note.length > 300) throw new ShiftReviewError('NOTE_TOO_LONG', 'Ghi chú tối đa 300 ký tự.');
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) {
    throw new ShiftReviewError('INVALID_IDEMPOTENCY_KEY', 'Mã yêu cầu không hợp lệ. Vui lòng thử lại.');
  }
  // These limits also bound the JSON body to less than 4 KB, including escaped characters.
  const body = JSON.stringify({ decision: 'APPROVED', note, idempotency_key: idempotencyKey });
  let response: Response | undefined;
  try {
    const headers = { ...adminHeaders(), 'Content-Type': 'application/json' };
    response = await adminFetch('/api/v1/admin/shifts/' + encodeURIComponent(shiftId) + '/review', {
      method: 'POST', headers, credentials: 'omit', cache: 'no-store', body,
    });
    await adminResponse(response);
  } catch (failure) {
    if (response?.status === 403) {
      throw new ShiftReviewError('FORBIDDEN', 'Chỉ Admin được duyệt ca');
    }
    if (response?.status === 401 || !readSessionToken()) {
      throw new ShiftReviewError('UNAUTHORIZED', failure instanceof Error ? failure.message : 'Vui lòng đăng nhập lại.');
    }
    throw new ShiftReviewError('NETWORK_ERROR', 'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.');
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    // Workers may send either { error, message } or { error: { code, message } }.
    const detail = payload?.error;
    const code = typeof detail === 'string' ? detail : detail?.code ?? payload?.code;
    const message = detail?.message ?? payload?.message;
    if (response.status === 404) {
      throw new ShiftReviewError('SHIFT_NOT_FOUND', 'Ca chưa đồng bộ lên Cloud. Hãy tải lại danh sách ca.');
    }
    if (response.status === 409 && code === 'SHIFT_REVIEW_NOT_REQUIRED') {
      throw new ShiftReviewError(code, 'Ca này không cần duyệt. Danh sách ca sẽ được tải lại.');
    }
    if (response.status === 409 && code === 'IDEMPOTENCY_KEY_REUSED') {
      throw new ShiftReviewError(code, 'Mã yêu cầu đã được dùng. Hãy thử lại với mã mới.');
    }
    throw new ShiftReviewError(
      typeof code === 'string' ? code : 'HTTP_' + response.status,
      typeof message === 'string' && message.trim() ? message.trim() : 'Không thể duyệt ca lúc này. Vui lòng thử lại.',
    );
  }
  if (response.status !== 200 || payload?.shift_id !== shiftId || payload.review_status !== 'APPROVED'
    || typeof payload.reviewed_by !== 'string' || !Number.isSafeInteger(payload.reviewed_at_epoch)
    || (payload.review_note !== null && typeof payload.review_note !== 'string')) {
    throw new ShiftReviewError('INVALID_RESPONSE', 'Chưa xác minh được kết quả duyệt ca. Vui lòng thử lại.');
  }
  return payload as AdminShiftReviewResult;
}

export async function loadAdminTimekeeping(month: string): Promise<AdminTimekeepingResponse> {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Tháng không hợp lệ.');
  const response = await adminResponse(await adminFetch(`/api/v1/admin/timekeeping?month=${encodeURIComponent(month)}`, {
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
  const response = await adminResponse(await adminFetch('/api/v1/admin/tables', {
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
  const response = await adminResponse(await adminFetch('/api/v1/admin/tables', {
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
  const response = await adminResponse(await adminFetch(`/api/v1/admin/tables/${encodeURIComponent(tableId)}`, {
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
  const response = await adminResponse(await adminFetch('/api/v1/admin/inventory/config', {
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
  const response = await adminResponse(await adminFetch(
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
  const response = await adminResponse(await adminFetch(`/api/v1/admin/inventory/recipes/${encodeURIComponent(productId)}`, {
    method: 'PUT', headers: { ...adminHeaders(), 'content-type': 'application/json' },
    cache: 'no-store', credentials: 'omit', body: JSON.stringify({ variant_id: variantId, lines }),
  }));
  if (!response.ok) throw new Error('Không lưu được công thức. Kiểm tra món, size và nguyên liệu rồi thử lại.');
}

export interface SeedInventoryRecipesResult {
  readonly status: string;
  readonly added_stock_items: number;
  readonly added_ingredients: number;
  readonly added_recipes: number;
  readonly skipped_recipes: number;
  readonly unmatched_recipes: number;
  readonly total_configured_recipes: number;
}

/** Seeds the 55-ingredient/55-recipe starter set; returns null when the Worker route is 404. */
export async function seedInventoryRecipes(): Promise<SeedInventoryRecipesResult | null> {
  const response = await adminResponse(
    await adminFetch('/api/v1/admin/inventory/seed-recipes', {
      method: 'POST',
      headers: adminHeaders(),
      cache: 'no-store',
      credentials: 'omit',
    }),
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error('Không nạp được bộ công thức mẫu lên Cloud. Vui lòng thử lại.');
  }
  const payload = (await response.json()) as Partial<SeedInventoryRecipesResult>;
  return {
    status: payload.status ?? 'seeded',
    added_stock_items: Number(payload.added_stock_items ?? 0),
    added_ingredients: Number(payload.added_ingredients ?? 0),
    added_recipes: Number(payload.added_recipes ?? 0),
    skipped_recipes: Number(payload.skipped_recipes ?? 0),
    unmatched_recipes: Number(payload.unmatched_recipes ?? 0),
    total_configured_recipes: Number(payload.total_configured_recipes ?? 0),
  };
}

export async function loadPromotionDrafts(): Promise<PromotionDraftConfig> {
  const response = await adminResponse(await adminFetch('/api/v1/admin/promotions', {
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
  const response = await adminResponse(await adminFetch(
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
  const response = await adminResponse(await adminFetch('/api/v1/admin/payroll/drafts', {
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
  const response = await adminResponse(await adminFetch(`/api/v1/admin/payroll/drafts/${encodeURIComponent(staffId)}`, {
    method: 'PUT', headers: { ...adminHeaders(), 'content-type': 'application/json' },
    cache: 'no-store', credentials: 'omit', body: JSON.stringify(input),
  }));
  if (!response.ok) throw new Error('Không lưu được đơn giá nháp. Kiểm tra thông tin rồi thử lại.');
}

// ---------- Loyalty (customers & points ledger) ----------

export interface LoyaltyRule {
  readonly rule_version: number;
  readonly earn_unit_vnd: number;
  readonly point_value_vnd: number;
  readonly min_redeem_points: number;
  readonly max_redeem_percent: number;
  readonly expiry_months: number;
  readonly created_at_epoch: number;
}
export type LoyaltyRuleInput = Omit<LoyaltyRule, 'rule_version' | 'created_at_epoch'>;
export interface LoyaltyCustomerSummary {
  readonly customer_id: string;
  readonly phone_masked: string;
  readonly display_name: string | null;
  readonly balance: number;
  readonly entry_count: number;
  readonly last_activity_epoch: number;
}
export type LoyaltyEntryKind = 'EARN' | 'REVERSE' | 'REDEEM' | 'REDEEM_REVERSE' | 'ADJUST' | 'EXPIRE';
export interface LoyaltyLedgerEntry {
  readonly entry_id: string;
  readonly kind: LoyaltyEntryKind;
  readonly points: number;
  readonly order_id: string | null;
  readonly reason: string | null;
  readonly occurred_at_epoch: number;
}
export interface LoyaltyCustomerDetail {
  readonly customer: { readonly customer_id: string; readonly phone_masked: string; readonly display_name: string | null;
    readonly marketing_consent: boolean; readonly created_at_epoch: number };
  readonly balance: number;
  readonly earned: number;
  readonly redeemed: number;
  readonly balance_value_vnd: number | null;
  readonly ledger: readonly LoyaltyLedgerEntry[];
}

async function loyaltyGet<T>(path: string, failure: string): Promise<T> {
  const response = await adminResponse(await adminFetch(path, { headers: adminHeaders(), cache: 'no-store', credentials: 'omit' }));
  if (!response.ok) throw new Error(failure);
  return await response.json() as T;
}

async function loyaltyPost(path: string, body: unknown): Promise<Response> {
  return adminResponse(await adminFetch(path, {
    method: 'POST', headers: { ...adminHeaders(), 'content-type': 'application/json' },
    cache: 'no-store', credentials: 'omit', body: JSON.stringify(body ?? {}),
  }));
}

export async function loadLoyaltyRules(): Promise<{ active: LoyaltyRule | null; history: readonly LoyaltyRule[] }> {
  const result = await loyaltyGet<{ active: LoyaltyRule | null; history: LoyaltyRule[] }>(
    '/api/v1/admin/loyalty/rules', 'Không tải được quy tắc tích điểm. Kiểm tra mạng rồi thử lại.');
  if (!Array.isArray(result.history)) throw new Error('Dữ liệu quy tắc tích điểm không hợp lệ.');
  return result;
}

export async function saveLoyaltyRules(input: LoyaltyRuleInput): Promise<LoyaltyRule> {
  const response = await loyaltyPost('/api/v1/admin/loyalty/rules', input);
  if (response.status === 409) throw new Error('Quy tắc vừa được đổi ở nơi khác. Tải lại rồi thử lại.');
  if (!response.ok) throw new Error('Không lưu được quy tắc. Kiểm tra các giá trị rồi thử lại.');
  return (await response.json() as { active: LoyaltyRule }).active;
}

export async function searchLoyaltyCustomers(query: string): Promise<{ rules_configured: boolean; customers: readonly LoyaltyCustomerSummary[] }> {
  const result = await loyaltyGet<{ rules_configured: boolean; customers: LoyaltyCustomerSummary[] }>(
    `/api/v1/admin/loyalty/customers?q=${encodeURIComponent(query.trim())}`,
    'Không tìm được khách hàng. Kiểm tra mạng rồi thử lại.');
  if (!Array.isArray(result.customers)) throw new Error('Dữ liệu khách hàng không hợp lệ.');
  return result;
}

export async function loadLoyaltyCustomer(customerId: string): Promise<LoyaltyCustomerDetail> {
  const result = await loyaltyGet<LoyaltyCustomerDetail>(
    `/api/v1/admin/loyalty/customers/${encodeURIComponent(customerId)}`,
    'Không tải được hồ sơ khách. Kiểm tra mạng rồi thử lại.');
  if (!result.customer || !Array.isArray(result.ledger)) throw new Error('Dữ liệu hồ sơ khách không hợp lệ.');
  return result;
}

export async function revealLoyaltyPhone(customerId: string): Promise<string> {
  const response = await loyaltyPost(`/api/v1/admin/loyalty/customers/${encodeURIComponent(customerId)}/reveal`, {});
  if (!response.ok) throw new Error('Không xem được số điện thoại. Thử lại sau.');
  return (await response.json() as { phone: string }).phone;
}

export async function updateLoyaltyCustomer(
  customerId: string,
  displayName: string,
  phone: string,
): Promise<{ readonly customer_id: string; readonly display_name: string | null; readonly phone_masked: string }> {
  const response = await loyaltyPost(`/api/v1/admin/loyalty/customers/${encodeURIComponent(customerId)}`, {
    display_name: displayName,
    phone,
  });
  const payload = (await response.json().catch(() => ({}))) as {
    customer?: { readonly customer_id: string; readonly display_name: string | null; readonly phone_masked: string };
    error?: { code?: string; message?: string };
  };
  if (!response.ok) {
    const code = payload.error?.code;
    throw new Error(
      code === 'PHONE_IN_USE' || code === 'PHONE_ALREADY_REGISTERED'
        ? 'Số điện thoại này đã thuộc về một khách hàng khác.'
        : code === 'INVALID_PHONE' || code === 'INVALID_INPUT'
          ? 'Tên (tối đa 60 ký tự) hoặc số điện thoại di động Việt Nam chưa hợp lệ.'
          : code === 'NOT_FOUND' || code === 'CUSTOMER_NOT_FOUND'
            ? 'Không tìm thấy khách hàng.'
            : 'Không cập nhật được thông tin khách.',
    );
  }
  if (!payload.customer?.customer_id) {
    throw new Error('Phản hồi cập nhật khách không hợp lệ.');
  }
  return payload.customer;
}

export class QuickPurchaseError extends Error {
  readonly uncertain: boolean;
  readonly code: string | null;

  constructor(message: string, options: { uncertain?: boolean; code?: string | null } = {}) {
    super(message);
    this.name = 'QuickPurchaseError';
    this.uncertain = Boolean(options.uncertain);
    this.code = options.code ?? null;
  }
}

export async function submitQuickPurchase(input: QuickPurchaseRequest): Promise<QuickPurchaseResponse> {
  let raw: Response;
  try {
    raw = await adminFetch('/api/v1/admin/costs/quick-purchase', {
      method: 'POST',
      headers: { ...adminHeaders(), 'content-type': 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      body: JSON.stringify(input),
    });
  } catch (failure) {
    if (failure instanceof Error && failure.message.startsWith('Phiên quản trị đã hết')) {
      throw failure;
    }
    throw new QuickPurchaseError(
      'Mất kết nối khi gửi khoản mua. Hãy kiểm tra Sheet trước khi thử lại để tránh ghi trùng.',
      { uncertain: true, code: 'NETWORK_ERROR' },
    );
  }
  const response = await adminResponse(raw);
  const payload = (await response.json().catch(() => ({}))) as Partial<QuickPurchaseResponse> & {
    error?: { code?: string; message?: string };
  };
  if (!response.ok) {
    const code = typeof payload.error?.code === 'string' ? payload.error.code : null;
    const message =
      typeof payload.error?.message === 'string' && payload.error.message.trim()
        ? payload.error.message.trim()
        : null;
    const uncertain =
      code === 'SHEET_WRITE_FAILED' || response.status === 502 || response.status === 504;
    throw new QuickPurchaseError(
      message ||
        (uncertain
          ? 'Chưa rõ Google Sheet đã nhận hay chưa. Hãy kiểm tra Sheet trước khi thử lại.'
          : 'Không ghi được khoản mua vào Google Sheet.'),
      { uncertain, code },
    );
  }
  if ((payload.status !== 'saved' && payload.status !== 'duplicate') || !payload.tab) {
    throw new QuickPurchaseError('Phản hồi ghi Google Sheet không hợp lệ.', {
      uncertain: true,
      code: 'INVALID_RESPONSE',
    });
  }
  return {
    status: payload.status,
    tab: payload.tab,
    range: payload.range ?? null,
  };
}

export async function loadInventoryStock(): Promise<AdminInventoryStockResponse> {
  const response = await adminResponse(
    await adminFetch('/api/v1/admin/inventory/stock', {
      headers: adminHeaders(),
      cache: 'no-store',
      credentials: 'omit',
    }),
  );
  if (!response.ok) throw new Error('Không thể tải dữ liệu kho nguyên liệu từ Cloud.');
  const payload = (await response.json()) as Partial<AdminInventoryStockResponse>;
  if (!Array.isArray(payload.items) || !Array.isArray(payload.movements)) {
    throw new Error('Dữ liệu kho nguyên liệu từ Cloud không hợp lệ.');
  }
  return {
    low_stock_threshold_percent: payload.low_stock_threshold_percent ?? 20,
    items: payload.items,
    movements: payload.movements,
  };
}

export async function fetchAdminAlertSnapshot(): Promise<{
  readonly shifts: AdminShiftsResponse | null;
  readonly stock: AdminInventoryStockResponse | null;
}> {
  const token = readSessionToken();
  if (!token) return { shifts: null, stock: null };
  const init: RequestInit = {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
    credentials: 'omit',
  };
  const [shifts, stock] = await Promise.all([
    adminFetch('/api/v1/admin/shifts', init)
      .then(async (res) => {
        if (!res.ok) return null;
        const body = (await res.json().catch(() => null)) as Partial<AdminShiftsResponse> | null;
        return body && Array.isArray(body.shifts) ? (body as AdminShiftsResponse) : null;
      })
      .catch(() => null),
    adminFetch('/api/v1/admin/inventory/stock', init)
      .then(async (res) => {
        if (!res.ok) return null;
        const body = (await res.json().catch(() => null)) as Partial<AdminInventoryStockResponse> | null;
        if (!body || !Array.isArray(body.items) || !Array.isArray(body.movements)) return null;
        return {
          low_stock_threshold_percent: body.low_stock_threshold_percent ?? 20,
          items: body.items,
          movements: body.movements,
        } satisfies AdminInventoryStockResponse;
      })
      .catch(() => null),
  ]);
  return { shifts, stock };
}

export async function createInventoryStockItem(input: {
  name: string;
  category: 'INGREDIENTS' | 'SUPPLIES';
  unit: string;
  current_stock: number;
  max_stock: number;
  last_unit_cost_vnd: number;
  supplier: string;
}): Promise<AdminInventoryStockItem> {
  const response = await adminResponse(
    await adminFetch('/api/v1/admin/inventory/stock', {
      method: 'POST',
      headers: { ...adminHeaders(), 'content-type': 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      body: JSON.stringify(input),
    }),
  );
  const payload = (await response.json().catch(() => ({}))) as {
    item?: AdminInventoryStockItem;
    error?: { code?: string; message?: string };
  };
  if (!response.ok) {
    throw new Error(payload.error?.message || 'Không thêm được nguyên liệu.');
  }
  if (!payload.item?.item_id) throw new Error('Phản hồi tạo nguyên liệu không hợp lệ.');
  return payload.item;
}

export async function recordInventoryStockMovement(
  itemId: string,
  input: {
    kind: 'IMPORT' | 'USAGE' | 'WASTE';
    quantity: number;
    unit_cost_vnd?: number;
    note: string;
    idempotency_key: string;
  },
): Promise<{
  readonly status: 'saved' | 'duplicate';
  readonly item: AdminInventoryStockItem;
  readonly movement: AdminInventoryStockMovement;
  readonly sheet_range: string | null;
}> {
  const response = await adminResponse(
    await adminFetch(`/api/v1/admin/inventory/stock/${encodeURIComponent(itemId)}/movements`, {
      method: 'POST',
      headers: { ...adminHeaders(), 'content-type': 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      body: JSON.stringify(input),
    }),
  );
  const payload = (await response.json().catch(() => ({}))) as {
    status?: 'saved' | 'duplicate';
    item?: AdminInventoryStockItem;
    movement?: AdminInventoryStockMovement;
    sheet_range?: string | null;
    error?: { code?: string; message?: string };
  };
  if (!response.ok) {
    throw new Error(payload.error?.message || 'Không thể ghi biến động kho.');
  }
  if (!payload.item || !payload.movement || !payload.status) {
    throw new Error('Phản hồi biến động kho không hợp lệ.');
  }
  return {
    status: payload.status,
    item: payload.item,
    movement: payload.movement,
    sheet_range: payload.sheet_range ?? null,
  };
}

export async function adjustLoyaltyPoints(input: { customer_id: string; points: number; reason: string; idempotency_key: string }): Promise<number> {
  const response = await loyaltyPost('/api/v1/admin/loyalty/adjustments', input);
  const payload = await response.json().catch(() => ({})) as { balance?: number; error?: { code?: string } };
  if (!response.ok) {
    const code = payload.error?.code;
    throw new Error(code === 'REASON_REQUIRED' ? 'Nhập lý do điều chỉnh (5–200 ký tự).'
      : code === 'INSUFFICIENT_BALANCE' ? 'Không thể trừ nhiều hơn số điểm khách đang có.'
      : code === 'IDEMPOTENCY_KEY_CONFLICT' ? 'Yêu cầu trùng với một điều chỉnh khác. Tải lại hồ sơ rồi thử lại.'
      : 'Không điều chỉnh được điểm. Kiểm tra thông tin rồi thử lại.');
  }
  return payload.balance ?? 0;
}

export interface AdminPushStatus {
  readonly apns_configured: boolean;
  readonly active_devices: number;
  readonly bundle_id: string;
}

export async function loadAdminPushStatus(): Promise<AdminPushStatus> {
  const response = await adminResponse(
    await adminFetch('/api/v1/admin/push/status', {
      headers: adminHeaders(),
      cache: 'no-store',
      credentials: 'omit',
    }),
  );
  const payload = (await response.json().catch(() => ({}))) as Partial<AdminPushStatus> & {
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(payload.error?.message || 'Không kiểm tra được trạng thái Apple Push.');
  }
  return {
    apns_configured: Boolean(payload.apns_configured),
    active_devices: Number(payload.active_devices ?? 0),
    bundle_id: typeof payload.bundle_id === 'string' ? payload.bundle_id : 'com.gianghuy.brewpos.admin',
  };
}

export async function registerAdminPushDevice(input: {
  device_token: string;
  apns_environment: 'sandbox' | 'production';
  bundle_id: string;
  alerts_enabled: boolean;
}): Promise<{ readonly status: string; readonly apns_configured: boolean; readonly active_devices: number }> {
  const response = await adminResponse(
    await adminFetch('/api/v1/admin/push/devices', {
      method: 'POST',
      headers: { ...adminHeaders(), 'content-type': 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      body: JSON.stringify(input),
    }),
  );
  const payload = (await response.json().catch(() => ({}))) as {
    status?: string;
    apns_configured?: boolean;
    active_devices?: number;
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(payload.error?.message || 'Không đăng ký được thiết bị nhận thông báo.');
  }
  return {
    status: payload.status ?? 'registered',
    apns_configured: Boolean(payload.apns_configured),
    active_devices: Number(payload.active_devices ?? 0),
  };
}

export async function unregisterAdminPushDevice(deviceToken: string): Promise<void> {
  const response = await adminResponse(
    await adminFetch('/api/v1/admin/push/devices', {
      method: 'DELETE',
      headers: { ...adminHeaders(), 'content-type': 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      body: JSON.stringify({ device_token: deviceToken }),
    }),
  );
  if (!response.ok) {
    throw new Error('Không hủy đăng ký được thiết bị nhận thông báo.');
  }
}

export async function sendAdminTestPush(delaySeconds = 5): Promise<{
  readonly ok: boolean;
  readonly apns_configured: boolean;
  readonly sent: number;
  readonly failed: number;
  readonly error?: string;
}> {
  const response = await adminResponse(
    await adminFetch('/api/v1/admin/push/test', {
      method: 'POST',
      headers: { ...adminHeaders(), 'content-type': 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      body: JSON.stringify({ delay_seconds: delaySeconds }),
    }),
  );
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    apns_configured?: boolean;
    sent?: number;
    failed?: number;
    error?: string;
  };
  if (!response.ok) {
    if (payload.error === 'APNS_NOT_CONFIGURED') {
      throw new Error('Cloud Worker chưa cấu hình khóa Apple Push (.p8).');
    }
    if (payload.error === 'NO_REGISTERED_DEVICES') {
      throw new Error('iPhone chưa đăng ký được mã đẩy với Apple.');
    }
    throw new Error(payload.error || 'Không gửi được thông báo thử qua Apple Push.');
  }
  return {
    ok: Boolean(payload.ok),
    apns_configured: Boolean(payload.apns_configured),
    sent: Number(payload.sent ?? 0),
    failed: Number(payload.failed ?? 0),
    error: payload.error,
  };
}
