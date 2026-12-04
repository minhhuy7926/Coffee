import { ClipboardList, CreditCard, Lock, Plus, ReceiptText, Save, ShoppingBag, UtensilsCrossed } from 'lucide-react';
import type { ActivePersistedOrderMeta, OrderServiceMode, OrderServiceSelection } from '../../data/orders';
import type { DiningTableDto } from '../../data/tables/tableService';
import { calculateCartTotal, type CartLine, type CartState } from '../../domain/cart';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Dialog, EmptyState } from '../ui';
import { OrderItem } from './OrderItem';
import { OrderSummary } from './OrderSummary';

export interface OrderSaveNotice {
  readonly type: 'success' | 'error';
  readonly message: string;
}

export interface OrderPanelProps {
  readonly cart: CartState;
  readonly activeOrder?: ActivePersistedOrderMeta | null;
  readonly serviceSelection?: OrderServiceSelection;
  readonly tables?: readonly DiningTableDto[];
  readonly tablesStale?: boolean;
  readonly onChangeServiceSelection?: (next: OrderServiceSelection) => void;
  readonly hasUnsavedChanges?: boolean;
  readonly unpaidCount?: number;
  readonly isSavingOrder?: boolean;
  readonly saveNotice?: OrderSaveNotice | null;
  readonly onSaveOrder?: () => void;
  readonly onOpenUnpaidOrders?: () => void;
  readonly onRequestNewOrder?: () => void;
  readonly clearDialogOpen: boolean;
  readonly onOpenClearDialog: () => void;
  readonly onCloseClearDialog: () => void;
  readonly onConfirmClearCart: () => void;
  readonly onOpenCheckout: () => void;
  readonly onIncrementLine: (lineId: string) => void;
  readonly onDecrementLine: (lineId: string) => void;
  readonly onEditLine: (line: CartLine) => void;
  readonly onRemoveLine: (lineId: string) => void;
}

export function OrderPanel({
  cart,
  activeOrder = null,
  serviceSelection = { serviceMode: 'TAKEAWAY', tableId: null, tableNameSnapshot: '' },
  tables = [],
  tablesStale = false,
  onChangeServiceSelection,
  hasUnsavedChanges = false,
  unpaidCount = 0,
  isSavingOrder = false,
  saveNotice = null,
  onSaveOrder,
  onOpenUnpaidOrders,
  onRequestNewOrder,
  clearDialogOpen,
  onOpenClearDialog,
  onCloseClearDialog,
  onConfirmClearCart,
  onOpenCheckout,
  onIncrementLine,
  onDecrementLine,
  onEditLine,
  onRemoveLine,
}: OrderPanelProps) {
  const totals = calculateCartTotal(cart.lines, cart.discount);
  const isEmpty = cart.lines.length === 0;
  const activeTables = tables.filter((t) => t.is_active);
  const preservedDisabledTable =
    activeOrder?.serviceMode === 'DINE_IN' &&
    activeOrder.tableId &&
    activeOrder.tableId === serviceSelection.tableId &&
    !activeTables.some((t) => t.table_id === activeOrder.tableId)
      ? {
          tableId: activeOrder.tableId,
          label: activeOrder.tableNameSnapshot || serviceSelection.tableNameSnapshot || activeOrder.tableId,
        }
      : null;
  const serviceSelectionIncomplete =
    serviceSelection.serviceMode === 'UNKNOWN' ||
    (serviceSelection.serviceMode === 'DINE_IN' && !serviceSelection.tableId);
  const canOpenCheckout =
    !isEmpty &&
    !serviceSelectionIncomplete &&
    Number.isSafeInteger(totals.totalVnd) &&
    totals.totalVnd > 0;
  const displayOrderCode = activeOrder ? activeOrder.orderCode : cart.orderCode;
  const canSaveOrder =
    !isEmpty &&
    !serviceSelectionIncomplete &&
    !isSavingOrder &&
    (!activeOrder || hasUnsavedChanges) &&
    Boolean(onSaveOrder);

  const handleSelectMode = (nextMode: OrderServiceMode) => {
    if (!onChangeServiceSelection) return;
    if (nextMode === 'TAKEAWAY') {
      onChangeServiceSelection({
        serviceMode: 'TAKEAWAY',
        tableId: null,
        tableNameSnapshot: '',
      });
      return;
    }
    const currentStillValid =
      serviceSelection.tableId &&
      (activeTables.some((t) => t.table_id === serviceSelection.tableId) ||
        preservedDisabledTable?.tableId === serviceSelection.tableId);
    const selectedTable = currentStillValid
      ? activeTables.find((t) => t.table_id === serviceSelection.tableId)
      : undefined;
    onChangeServiceSelection({
      serviceMode: 'DINE_IN',
      tableId: currentStillValid ? serviceSelection.tableId : null,
      tableNameSnapshot: currentStillValid
        ? (serviceSelection.tableNameSnapshot || selectedTable?.name || '')
        : '',
    });
  };

  const statusBadge = activeOrder ? (
    hasUnsavedChanges ? (
      <Badge variant="warning">Chưa lưu thay đổi</Badge>
    ) : (
      <Badge variant="success">{`Đã lưu · ${activeOrder.status}`}</Badge>
    )
  ) : !isEmpty ? (
    <Badge variant="warning">Chưa lưu</Badge>
  ) : (
    <Badge variant="neutral">Đơn nháp</Badge>
  );

  return (
    <aside className="pos-order-panel" aria-label="Giỏ hàng" data-tour="pos-order-panel">
      <div className="pos-order-panel__header">
        <div className="pos-order-panel__title-row">
          <div className="pos-order-panel__title-group">
            <h2 className="pos-order-panel__title">Đơn hàng</h2>
            <span className="pos-order-panel__code">{displayOrderCode}</span>
          </div>
          {statusBadge}
        </div>

        <div className="pos-order-panel__meta">
          <span>
            {activeOrder
              ? `${totals.totalQuantity} món · Đã lưu (lần ${activeOrder.revision})`
              : `${totals.totalQuantity} món · Đơn mới`}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={isEmpty}
            className="pos-order-panel__clear-btn"
            title={isEmpty ? 'Giỏ hàng đang trống' : 'Xóa toàn bộ món trong giỏ'}
            onClick={() => {
              if (!isEmpty) {
                onOpenClearDialog();
              }
            }}
          >
            Xóa đơn
          </Button>
        </div>

        {(onSaveOrder || onOpenUnpaidOrders) && (
          <div className="pos-order-panel__persistence">
            {onOpenUnpaidOrders && (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<ClipboardList size={15} strokeWidth={1.75} />}
                onClick={onOpenUnpaidOrders}
              >
                {`Đơn chờ (${unpaidCount})`}
              </Button>
            )}
            {onSaveOrder && (
              <Button
                variant="secondary"
                size="sm"
                disabled={!canSaveOrder}
                loading={isSavingOrder}
                loadingText="Đang lưu…"
                leadingIcon={<Save size={15} strokeWidth={1.75} />}
                onClick={onSaveOrder}
              >
                Lưu đơn
              </Button>
            )}
            {activeOrder && onRequestNewOrder && (
              <Button
                variant="ghost"
                size="sm"
                leadingIcon={<Plus size={15} strokeWidth={1.75} />}
                title="Bắt đầu đơn mới"
                onClick={onRequestNewOrder}
              >
                Đơn mới
              </Button>
            )}
          </div>
        )}

        {onChangeServiceSelection && (
          <div className="pos-service-selector" aria-label="Hình thức phục vụ và chọn bàn">
            <div className="pos-service-selector__modes" role="group" aria-label="Hình thức phục vụ">
              <button
                type="button"
                className={`pos-service-mode-btn ${serviceSelection.serviceMode === 'TAKEAWAY' ? 'is-selected' : ''}`}
                aria-pressed={serviceSelection.serviceMode === 'TAKEAWAY'}
                onClick={() => handleSelectMode('TAKEAWAY')}
              >
                <ShoppingBag size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>Mang đi</span>
              </button>
              <button
                type="button"
                className={`pos-service-mode-btn ${serviceSelection.serviceMode === 'DINE_IN' ? 'is-selected' : ''}`}
                aria-pressed={serviceSelection.serviceMode === 'DINE_IN'}
                onClick={() => handleSelectMode('DINE_IN')}
              >
                <UtensilsCrossed size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>Tại quán</span>
              </button>
            </div>

            {serviceSelection.serviceMode === 'DINE_IN' && (
              <div className="pos-service-selector__table">
                <label htmlFor="pos-table-select" className="pos-service-selector__label">
                  Bàn phục vụ {tablesStale ? '(đang dùng cache offline)' : ''}
                </label>
                <select
                  id="pos-table-select"
                  className="pos-service-selector__select"
                  value={serviceSelection.tableId ?? ''}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    if (!nextId) {
                      onChangeServiceSelection({
                        serviceMode: 'DINE_IN',
                        tableId: null,
                        tableNameSnapshot: '',
                      });
                      return;
                    }
                    if (preservedDisabledTable && preservedDisabledTable.tableId === nextId) {
                      onChangeServiceSelection({
                        serviceMode: 'DINE_IN',
                        tableId: preservedDisabledTable.tableId,
                        tableNameSnapshot: preservedDisabledTable.label,
                      });
                      return;
                    }
                    const found = activeTables.find((t) => t.table_id === nextId);
                    onChangeServiceSelection({
                      serviceMode: 'DINE_IN',
                      tableId: nextId,
                      tableNameSnapshot: found?.name ?? '',
                    });
                  }}
                >
                  <option value="">— Chọn bàn đang bật —</option>
                  {preservedDisabledTable && (
                    <option value={preservedDisabledTable.tableId}>
                      {preservedDisabledTable.label} (đã tắt · giữ đơn cũ)
                    </option>
                  )}
                  {activeTables.map((table) => (
                    <option key={table.table_id} value={table.table_id}>
                      {table.name} ({table.table_code})
                    </option>
                  ))}
                </select>
                {activeTables.length === 0 && !preservedDisabledTable && (
                  <p className="pos-service-selector__hint">
                    Chưa có bàn nào đang bật từ Admin Web. Có thể chuyển sang Mang đi để bán ngay.
                  </p>
                )}
                {serviceSelectionIncomplete && (
                  <p className="pos-service-selector__error" role="status">
                    Vui lòng chọn bàn đang bật trước khi lưu hoặc thanh toán đơn Tại quán.
                  </p>
                )}
              </div>
            )}
            {serviceSelection.serviceMode === 'UNKNOWN' && (
              <p className="pos-service-selector__error" role="status">
                Đơn cũ trước cập nhật — chưa ghi nhận hình thức phục vụ. Vui lòng chọn Mang đi hoặc Tại quán trước khi lưu.
              </p>
            )}
          </div>
        )}

        {saveNotice && (
          <div className="pos-order-panel__save-notice">
            <Alert
              variant={saveNotice.type}
              title={saveNotice.type === 'error' ? 'Không thể lưu đơn' : 'Lưu đơn thành công'}
              message={saveNotice.message}
            />
          </div>
        )}
      </div>

      <div className="pos-order-panel__list" tabIndex={0} aria-label="Danh sách món trong giỏ">
        {isEmpty ? (
          <EmptyState
            icon={<ReceiptText size={26} strokeWidth={1.75} />}
            title="Chưa có món trong đơn"
            description="Chạm vào ảnh món bên trái để chọn kích cỡ, đường/đá, topping hoặc bấm Đơn chờ để mở đơn đã lưu."
          />
        ) : (
          cart.lines.map((line) => (
            <OrderItem
              key={line.lineId}
              line={line}
              onIncrement={onIncrementLine}
              onDecrement={onDecrementLine}
              onEdit={onEditLine}
              onRemove={onRemoveLine}
            />
          ))
        )}
      </div>

      <div className="pos-order-panel__footer">
        <OrderSummary totals={totals} />

        <Button
          variant="primary"
          size="lg"
          disabled={!canOpenCheckout}
          leadingIcon={
            canOpenCheckout ? (
              <CreditCard size={17} strokeWidth={1.75} />
            ) : (
              <Lock size={16} strokeWidth={1.75} />
            )
          }
          className="pos-order-panel__cta"
          title={
            canOpenCheckout
              ? 'Mở thanh toán tiền mặt'
              : 'Thêm món vào đơn để mở thanh toán'
          }
          onClick={() => {
            if (canOpenCheckout) {
              onOpenCheckout();
            }
          }}
        >
          {canOpenCheckout
            ? `Thanh toán (${formatVnd(totals.totalVnd)})`
            : 'Thanh toán'}
        </Button>
        <p className="pos-order-panel__cta-hint">
          Lưu đơn &amp; ghi nhận doanh thu trên máy
        </p>
      </div>

      <Dialog
        open={clearDialogOpen}
        onClose={onCloseClearDialog}
        title="Xóa toàn bộ đơn hàng?"
        description={`Thao tác này sẽ xóa toàn bộ ${totals.totalQuantity} món đang có trên màn hình và đưa tổng tiền về ${formatVnd(0)}.`}
        secondaryAction={{
          label: 'Hủy',
          onClick: onCloseClearDialog,
          variant: 'secondary',
        }}
        primaryAction={{
          label: 'Xóa tất cả',
          onClick: onConfirmClearCart,
          variant: 'destructive',
        }}
      />
    </aside>
  );
}
