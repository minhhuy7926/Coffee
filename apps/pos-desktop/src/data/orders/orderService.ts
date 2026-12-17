import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import type { CartLine, CartState, ModifierOrigin } from '../../domain/cart';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export type OrderStatusDto =
  | 'DRAFT'
  | 'OPEN'
  | 'PAYMENT_PENDING'
  | 'PAID'
  | 'CANCELLED'
  | 'REFUNDED';

export type OrderServiceMode = 'TAKEAWAY' | 'DINE_IN' | 'UNKNOWN';

export interface OrderServiceSelection {
  readonly serviceMode: OrderServiceMode;
  readonly tableId: string | null;
  readonly tableNameSnapshot: string;
}

export interface OrderSummaryDto {
  readonly order_id: string;
  readonly order_code: string;
  readonly display_code?: string;
  readonly order_day?: string;
  readonly status: OrderStatusDto;
  readonly revision: number;
  readonly currency: string;
  readonly line_count: number;
  readonly total_quantity: number;
  readonly subtotal_vnd: number;
  readonly discount_vnd: number;
  readonly total_vnd: number;
  readonly note: string;
  readonly service_mode?: string;
  readonly table_id?: string | null;
  readonly table_name_snapshot?: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface OrderLineModifierDetailDto {
  readonly order_line_modifier_id: string;
  readonly modifier_seq: number;
  readonly modifier_id: string;
  readonly group_id: string;
  readonly name_snapshot: string;
  readonly price_snapshot_vnd: number;
  readonly quantity: number;
  readonly origin: ModifierOrigin;
}

export interface OrderLineDetailDto {
  readonly order_line_id: string;
  readonly line_seq: number;
  readonly product_id: string;
  readonly product_name_snapshot: string;
  readonly image_src_snapshot: string;
  readonly base_price_snapshot_vnd: number;
  readonly size_id_snapshot: string | null;
  readonly size_label_snapshot: string | null;
  readonly size_adjustment_snapshot_vnd: number;
  readonly modifier_total_snapshot_vnd: number;
  readonly unit_price_snapshot_vnd: number;
  readonly quantity: number;
  readonly line_total_vnd: number;
  readonly note: string;
  readonly configuration_key: string;
  readonly modifiers: readonly OrderLineModifierDetailDto[];
}

export interface OrderLoyaltySnapshotDto {
  readonly customer_id?: string | null;
  readonly phone_masked?: string | null;
  readonly display_name?: string | null;
  readonly redeem_points?: number | null;
  readonly redeem_value_vnd?: number | null;
  readonly base_discount_vnd?: number | null;
  readonly rule_version?: number | null;
  readonly earned_points?: number | null;
}

export interface OrderDetailDto {
  readonly order_id: string;
  readonly order_code: string;
  readonly display_code?: string;
  readonly order_day?: string;
  readonly status: OrderStatusDto;
  readonly revision: number;
  readonly currency: string;
  readonly line_count: number;
  readonly total_quantity: number;
  readonly subtotal_vnd: number;
  readonly discount_vnd: number;
  readonly total_vnd: number;
  readonly note: string;
  readonly service_mode?: string;
  readonly table_id?: string | null;
  readonly table_name_snapshot?: string;
  readonly client_save_key: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly lines: readonly OrderLineDetailDto[];
  readonly loyalty?: OrderLoyaltySnapshotDto | null;
}

export interface SaveOrderModifierInputDto {
  readonly modifier_id: string;
  readonly group_id: string;
  readonly name_snapshot: string;
  readonly price_snapshot_vnd: number;
  readonly quantity: number;
  readonly origin: ModifierOrigin;
}

export interface SaveOrderLineInputDto {
  readonly product_id: string;
  readonly product_name_snapshot: string;
  readonly image_src_snapshot: string;
  readonly base_price_snapshot_vnd: number;
  readonly size_id_snapshot: string | null;
  readonly size_label_snapshot: string | null;
  readonly size_adjustment_snapshot_vnd: number;
  readonly quantity: number;
  readonly note: string;
  readonly configuration_key: string;
  readonly modifiers: readonly SaveOrderModifierInputDto[];
}

export interface SaveOrderInputDto {
  readonly order_id: string | null;
  readonly expected_revision: number | null;
  readonly client_save_key: string | null;
  readonly target_status: 'DRAFT' | 'OPEN';
  readonly note: string;
  readonly discount_vnd: number;
  readonly service_mode?: OrderServiceMode;
  readonly table_id?: string | null;
  readonly lines: readonly SaveOrderLineInputDto[];
}

export interface SaveOrderResponseDto {
  readonly available: boolean;
  readonly order: OrderDetailDto | null;
  readonly error: StorageErrorDto | null;
}

export interface UnpaidOrdersResponseDto {
  readonly available: boolean;
  readonly orders: readonly OrderSummaryDto[];
  readonly error: StorageErrorDto | null;
}

export interface CancelUnpaidOrderResponseDto {
  readonly available: boolean;
  readonly error: StorageErrorDto | null;
}

export interface OrderDetailResponseDto {
  readonly available: boolean;
  readonly order: OrderDetailDto | null;
  readonly error: StorageErrorDto | null;
}

export interface ConfirmCashPaymentInputDto {
  readonly order_id: string;
  readonly expected_revision: number;
  readonly tendered_vnd: number;
  readonly idempotency_key: string;
}

export interface ConfirmCashPaymentResultDto {
  readonly payment_id: string;
  readonly order_id: string;
  readonly order_revision: number;
  readonly amount_vnd: number;
  readonly tendered_vnd: number;
  readonly change_vnd: number;
  readonly ledger_event_id: string;
  readonly outbox_status: string;
  readonly auto_print_status?: string | null;
  readonly auto_print_error?: string | null;
  readonly label_count?: number | null;
  readonly label_queue_error?: string | null;
}

export interface CashPaymentResponseDto {
  readonly available: boolean;
  readonly payment: ConfirmCashPaymentResultDto | null;
  readonly error: StorageErrorDto | null;
}

export class OrderStorageError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'OrderStorageError';
    this.code = code;
  }
}

export interface ActivePersistedOrderMeta {
  readonly orderId: string;
  readonly orderCode: string;
  readonly displayCode?: string;
  readonly createdAt?: string;
  readonly status: OrderStatusDto;
  readonly revision: number;
  readonly updatedAt: string;
  readonly serviceMode?: OrderServiceMode;
  readonly tableId?: string | null;
  readonly tableNameSnapshot?: string;
}

export function createClientSaveKey(): string {
  return `pos-save-${crypto.randomUUID()}`;
}

export function createPaymentIdempotencyKey(): string {
  return `pos-pay-${crypto.randomUUID()}`;
}

export function mapCartToSaveOrderInput(params: {
  readonly cart: CartState;
  readonly activeOrder: ActivePersistedOrderMeta | null;
  readonly clientSaveKey: string;
  readonly targetStatus?: 'DRAFT' | 'OPEN';
  readonly serviceSelection?: OrderServiceSelection;
}): SaveOrderInputDto {
  const { cart, activeOrder, clientSaveKey, targetStatus = 'OPEN', serviceSelection } = params;
  const serviceMode = serviceSelection?.serviceMode ?? 'TAKEAWAY';
  const tableId = serviceMode === 'DINE_IN' ? (serviceSelection?.tableId ?? null) : null;
  return {
    order_id: activeOrder ? activeOrder.orderId : null,
    expected_revision: activeOrder ? activeOrder.revision : null,
    client_save_key: activeOrder ? null : clientSaveKey,
    target_status: targetStatus,
    note: '',
    discount_vnd: cart.discount?.amountVnd ?? 0,
    service_mode: serviceMode,
    table_id: tableId,
    lines: cart.lines.map((line) => ({
      product_id: line.productId,
      product_name_snapshot: line.productName,
      image_src_snapshot: line.imageSrc ?? '',
      base_price_snapshot_vnd: line.basePriceVnd,
      size_id_snapshot: line.size ? line.size.id : null,
      size_label_snapshot: line.size ? line.size.label : null,
      size_adjustment_snapshot_vnd: line.size ? line.size.adjustmentVnd : 0,
      quantity: line.quantity,
      note: line.note,
      configuration_key: line.configurationKey,
      modifiers: line.modifiers.map((mod) => ({
        modifier_id: mod.id,
        group_id: mod.groupId,
        name_snapshot: mod.name,
        price_snapshot_vnd: mod.priceVnd,
        quantity: mod.quantity ?? 1,
        origin: mod.origin,
      })),
    })),
  };
}

export function mapOrderDetailToCartState(order: OrderDetailDto): {
  readonly cart: CartState;
  readonly meta: ActivePersistedOrderMeta;
  readonly serviceSelection: OrderServiceSelection;
} {
  const lines: CartLine[] = order.lines.map((line) => ({
    lineId: line.order_line_id,
    productId: line.product_id,
    productName: line.product_name_snapshot,
    imageSrc: line.image_src_snapshot || undefined,
    basePriceVnd: line.base_price_snapshot_vnd,
    quantity: line.quantity,
    size:
      line.size_id_snapshot && line.size_label_snapshot
        ? {
            id: line.size_id_snapshot,
            label: line.size_label_snapshot,
            adjustmentVnd: line.size_adjustment_snapshot_vnd,
            available: true,
            origin: 'SOURCE_DATA',
          }
        : null,
    modifiers: line.modifiers.map((mod) => ({
      id: mod.modifier_id,
      groupId: mod.group_id,
      name: mod.name_snapshot,
      priceVnd: mod.price_snapshot_vnd,
      quantity: mod.quantity,
      origin: mod.origin,
    })),
    note: line.note,
    configurationKey: line.configuration_key,
  }));

  const normalizedMode: OrderServiceMode =
    order.service_mode === 'DINE_IN'
      ? 'DINE_IN'
      : order.service_mode === 'TAKEAWAY'
        ? 'TAKEAWAY'
        : 'UNKNOWN';
  const normalizedTableId = normalizedMode === 'DINE_IN' ? (order.table_id ?? null) : null;
  const normalizedTableName =
    normalizedMode === 'DINE_IN' ? (order.table_name_snapshot ?? '') : '';

  return {
    cart: {
      orderCode: order.display_code ?? order.order_code,
      nextLineSeq: order.lines.length + 1,
      isDemo: false,
      lines,
      discount:
        order.discount_vnd > 0
          ? {
              id: 'persisted-discount',
              label: 'Giảm giá đã lưu',
              amountVnd: order.discount_vnd,
              origin: 'TEST_FIXTURE',
            }
          : null,
    },
    meta: {
      orderId: order.order_id,
      orderCode: order.order_code,
      displayCode: order.display_code ?? order.order_code,
      createdAt: order.created_at,
      status: order.status,
      revision: order.revision,
      updatedAt: order.updated_at,
      serviceMode: normalizedMode,
      tableId: normalizedTableId,
      tableNameSnapshot: normalizedTableName,
    },
    serviceSelection: {
      serviceMode: normalizedMode,
      tableId: normalizedTableId,
      tableNameSnapshot: normalizedTableName,
    },
  };
}

function formatStorageError(err: StorageErrorDto | null, fallback: string): string {
  if (!err) {
    return fallback;
  }
  if (typeof err.detail === 'string' && err.detail.trim().length > 0) {
    return `${err.code}: ${err.detail}`;
  }
  if (err.detail && typeof err.detail === 'object') {
    return `${err.code}: ${JSON.stringify(err.detail)}`;
  }
  return err.code;
}

export async function saveOrderToSqlite(input: SaveOrderInputDto): Promise<OrderDetailDto> {
  if (!isTauriRuntime()) {
    throw new OrderStorageError(
      'TAURI_UNAVAILABLE',
      'Không thể lưu đơn vào SQLite vì ứng dụng không chạy trong Tauri Desktop Runtime.',
    );
  }

  let response: SaveOrderResponseDto;
  try {
    response = await invoke<SaveOrderResponseDto>('save_draft_or_open_order', { input, sessionToken: getActiveSessionToken() });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new OrderStorageError('IPC_ERROR', `Lỗi lưu đơn vào SQLite: ${detail}`);
  }

  if (!response?.available || !response.order) {
    handleAuthError(response?.error ?? null);
    throw new OrderStorageError(
      response?.error?.code ?? 'SAVE_FAILED',
      `Không thể lưu đơn vào SQLite (${formatStorageError(response?.error ?? null, 'Lỗi không xác định')}).`,
    );
  }

  return response.order;
}

export async function listUnpaidOrdersFromSqlite(): Promise<readonly OrderSummaryDto[]> {
  if (!isTauriRuntime()) {
    throw new OrderStorageError(
      'TAURI_UNAVAILABLE',
      'Không thể đọc danh sách đơn chờ ngoài Tauri Desktop Runtime.',
    );
  }

  let response: UnpaidOrdersResponseDto;
  try {
    response = await invoke<UnpaidOrdersResponseDto>('list_unpaid_orders', { sessionToken: getActiveSessionToken() });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new OrderStorageError('IPC_ERROR', `Lỗi tải danh sách đơn chờ: ${detail}`);
  }

  if (!response?.available) {
    handleAuthError(response?.error ?? null);
    throw new OrderStorageError(
      response?.error?.code ?? 'LIST_FAILED',
      `Không thể đọc danh sách đơn chờ (${formatStorageError(response?.error ?? null, 'Lỗi không xác định')}).`,
    );
  }

  return response.orders;
}

export async function cancelUnpaidOrderInSqlite(orderId: string, expectedRevision: number): Promise<void> {
  if (!isTauriRuntime()) {
    throw new OrderStorageError('TAURI_UNAVAILABLE', 'Không thể xóa đơn chờ ngoài Tauri Desktop Runtime.');
  }
  let response: CancelUnpaidOrderResponseDto;
  try {
    response = await invoke<CancelUnpaidOrderResponseDto>('cancel_unpaid_order', {
      orderId,
      expectedRevision,
      sessionToken: getActiveSessionToken(),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new OrderStorageError('IPC_ERROR', `Lỗi xóa đơn chờ: ${detail}`);
  }
  if (!response?.available) {
    handleAuthError(response?.error ?? null);
    throw new OrderStorageError(
      response?.error?.code ?? 'CANCEL_FAILED',
      `Không thể xóa đơn chờ (${formatStorageError(response?.error ?? null, 'Lỗi không xác định')}).`,
    );
  }
}

export async function getOrderDetailFromSqlite(orderId: string): Promise<OrderDetailDto> {
  if (!isTauriRuntime()) {
    throw new OrderStorageError(
      'TAURI_UNAVAILABLE',
      'Không thể mở đơn từ SQLite ngoài Tauri Desktop Runtime.',
    );
  }

  let response: OrderDetailResponseDto;
  try {
    response = await invoke<OrderDetailResponseDto>('get_order_detail', { orderId, sessionToken: getActiveSessionToken() });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new OrderStorageError('IPC_ERROR', `Lỗi đọc chi tiết đơn: ${detail}`);
  }

  if (!response?.available || !response.order) {
    handleAuthError(response?.error ?? null);
    throw new OrderStorageError(
      response?.error?.code ?? 'NOT_FOUND',
      `Không thể khôi phục đơn từ SQLite (${formatStorageError(response?.error ?? null, 'Đơn không tồn tại')}).`,
    );
  }

  return response.order;
}

export async function confirmCashPaymentInSqlite(
  input: ConfirmCashPaymentInputDto,
): Promise<ConfirmCashPaymentResultDto> {
  if (!isTauriRuntime()) {
    throw new OrderStorageError(
      'TAURI_UNAVAILABLE',
      'Không thể ghi nhận thanh toán vào SQLite ngoài ứng dụng BrewPOS Desktop.',
    );
  }

  let response: CashPaymentResponseDto;
  try {
    response = await invoke<CashPaymentResponseDto>('confirm_cash_payment', {
      input,
      sessionToken: getActiveSessionToken(),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new OrderStorageError('IPC_ERROR', `Lỗi ghi nhận thanh toán vào SQLite: ${detail}`);
  }

  if (!response?.available || !response.payment) {
    handleAuthError(response?.error ?? null);
    const code = response?.error?.code ?? 'PAYMENT_FAILED';
    const rawDetail =
      typeof response?.error?.detail === 'string' ? response.error.detail : '';
    if (rawDetail.toLowerCase().includes('cash shift')) {
      throw new OrderStorageError(
        code,
        'Chưa mở ca bán hàng. Vui lòng mở ca tiền mặt trước khi xác nhận thanh toán.',
      );
    }
    throw new OrderStorageError(
      code,
      `Không thể xác nhận thanh toán (${formatStorageError(response?.error ?? null, 'Lỗi không xác định')}).`,
    );
  }

  return response.payment;
}

export async function confirmQrPaymentInSqlite(
  input: ConfirmCashPaymentInputDto,
  bankReference: string,
): Promise<ConfirmCashPaymentResultDto> {
  if (!isTauriRuntime()) {
    throw new OrderStorageError(
      'TAURI_UNAVAILABLE',
      'Không thể ghi nhận thanh toán QR vào SQLite ngoài ứng dụng BrewPOS Desktop.',
    );
  }

  let response: CashPaymentResponseDto;
  try {
    response = await invoke<CashPaymentResponseDto>('confirm_qr_payment', {
      input,
      bankReference,
      sessionToken: getActiveSessionToken(),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new OrderStorageError('IPC_ERROR', `Lỗi ghi nhận thanh toán QR vào SQLite: ${detail}`);
  }

  if (!response?.available || !response.payment) {
    handleAuthError(response?.error ?? null);
    const code = response?.error?.code ?? 'PAYMENT_FAILED';
    const rawDetail =
      typeof response?.error?.detail === 'string' ? response.error.detail : '';
    if (rawDetail.toLowerCase().includes('cash shift')) {
      throw new OrderStorageError(
        code,
        'Chưa mở ca bán hàng. Vui lòng mở ca tiền mặt trước khi xác nhận thanh toán.',
      );
    }
    throw new OrderStorageError(
      code,
      `Không thể xác nhận thanh toán QR (${formatStorageError(response?.error ?? null, 'Lỗi không xác định')}).`,
    );
  }

  return response.payment;
}

export interface PaidOrderRecordDto {
  readonly order_id: string;
  readonly order_code: string;
  readonly display_code?: string;
  readonly order_day?: string;
  readonly status: string;
  readonly total_quantity: number;
  readonly total_vnd: number;
  readonly refunded_vnd: number;
  readonly payment_method: string;
  readonly paid_at: string;
  readonly created_at?: string;
  readonly service_mode?: string;
  readonly table_id?: string | null;
  readonly table_name_snapshot?: string;
  readonly loyalty_cancelled?: boolean;
}

export interface SalesHistorySummaryDto {
  readonly today_best_sellers?: readonly { product_id: string; name: string; quantity: number }[];
  readonly today_gross_sales_vnd: number;
  readonly today_refunds_vnd: number;
  readonly today_net_sales_vnd: number;
  readonly today_order_count: number;
  readonly all_time_net_sales_vnd: number;
  readonly recent_orders: readonly PaidOrderRecordDto[];
}

interface SalesHistoryResponseDto {
  readonly available: boolean;
  readonly summary: SalesHistorySummaryDto | null;
  readonly error: StorageErrorDto | null;
}

export interface RefundPaymentInputDto {
  readonly order_id: string;
  readonly amount_vnd: number;
  readonly reason: string;
  readonly idempotency_key: string;
}

export interface RefundPaymentResultDto {
  readonly event_id: string;
  readonly order_id: string;
  readonly amount_vnd: number;
  readonly remaining_vnd: number;
  readonly outbox_status: string;
}

interface RefundPaymentResponseDto {
  readonly available: boolean;
  readonly refund: RefundPaymentResultDto | null;
  readonly error: StorageErrorDto | null;
}

export async function getSalesHistoryFromSqlite(): Promise<SalesHistorySummaryDto> {
  if (!isTauriRuntime()) {
    throw new OrderStorageError(
      'TAURI_UNAVAILABLE',
      'Lịch sử đơn & báo cáo doanh thu chỉ khả dụng trong BrewPOS Desktop.',
    );
  }
  const response = await invoke<SalesHistoryResponseDto>('get_sales_history', {
    sessionToken: getActiveSessionToken(),
  });
  if (!response?.available || !response.summary) {
    handleAuthError(response?.error ?? null);
    throw new OrderStorageError(
      response?.error?.code ?? 'HISTORY_FAILED',
      `Không thể tải báo cáo doanh thu (${formatStorageError(response?.error ?? null, 'Lỗi không xác định')}).`,
    );
  }
  return response.summary;
}

export async function refundPaymentInSqlite(
  input: RefundPaymentInputDto,
): Promise<RefundPaymentResultDto> {
  if (!isTauriRuntime()) {
    throw new OrderStorageError(
      'TAURI_UNAVAILABLE',
      'Hoàn tiền chỉ khả dụng trong BrewPOS Desktop.',
    );
  }
  const response = await invoke<RefundPaymentResponseDto>('refund_payment', {
    sessionToken: getActiveSessionToken(),
    input,
  });
  if (!response?.available || !response.refund) {
    handleAuthError(response?.error ?? null);
    throw new OrderStorageError(
      response?.error?.code ?? 'REFUND_FAILED',
      `Không thể hoàn tiền (${formatStorageError(response?.error ?? null, 'Lỗi không xác định')}).`,
    );
  }
  return response.refund;
}
