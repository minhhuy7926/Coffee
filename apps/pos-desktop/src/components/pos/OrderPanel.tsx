import {
  ClipboardList,
  CreditCard,
  Lock,
  Plus,
  ReceiptText,
  Save,
  Sparkles,
} from 'lucide-react';
import type {
  LoyaltyCustomerDto,
  LoyaltyOrderSelectionDto,
  LoyaltyRuleDto,
} from '../../data/loyalty';
import type { ActivePersistedOrderMeta } from '../../data/orders';
import { calculateCartTotal, type CartLine, type CartState } from '../../domain/cart';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Dialog, EmptyState } from '../ui';
import { LoyaltyRedeemControl } from './LoyaltyRedeemControl';
import { OrderLoyaltyPhone } from './OrderLoyaltyPhone';
import { OrderItem } from './OrderItem';
import { OrderSummary } from './OrderSummary';

export interface OrderSaveNotice {
  readonly type: 'success' | 'error';
  readonly message: string;
}

export interface OrderPanelProps {
  readonly cart: CartState;
  readonly activeOrder?: ActivePersistedOrderMeta | null;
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
  readonly rulesNotice?: string | null;
  readonly loyaltyRules?: LoyaltyRuleDto | null;
  readonly loyaltyCustomer?: LoyaltyCustomerDto | null;
  readonly loyaltySelection?: LoyaltyOrderSelectionDto | null;
  readonly loyaltyBusy?: boolean;
  readonly loyaltyError?: string | null;
  readonly onOpenLoyaltyLookup?: () => void;
  readonly onApplyLoyaltyRedeem?: (points: number) => Promise<void>;
  readonly onClearLoyaltyRedeem?: () => Promise<void>;
  readonly onOpenMemberCard?: (customerId: string) => void;
  readonly onRemoveLoyaltyCustomer?: () => Promise<void>;
  readonly onLookupLoyaltyCustomer?: (phone: string) => Promise<LoyaltyCustomerDto | null>;
  readonly onCreateLoyaltyCustomer?: (phone: string, displayName?: string | null) => Promise<LoyaltyCustomerDto>;
  readonly onAttachLoyaltyCustomer?: (customer: LoyaltyCustomerDto) => Promise<void>;
}

export function OrderPanel({
  cart,
  activeOrder = null,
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
  rulesNotice,
  loyaltyRules = null,
  loyaltyCustomer = null,
  loyaltySelection = null,
  loyaltyBusy = false,
  loyaltyError = null,
  onOpenLoyaltyLookup,
  onApplyLoyaltyRedeem,
  onClearLoyaltyRedeem,
  onOpenMemberCard,
  onRemoveLoyaltyCustomer,
  onLookupLoyaltyCustomer,
  onCreateLoyaltyCustomer,
  onAttachLoyaltyCustomer,
}: OrderPanelProps) {
  const totals = calculateCartTotal(cart.lines, cart.discount);
  const isEmpty = cart.lines.length === 0;

  const effectiveTotalVnd = loyaltySelection ? loyaltySelection.total_vnd : totals.totalVnd;
  const isZeroTotalLoyalty = Boolean(
    loyaltySelection &&
      loyaltySelection.redeem_points > 0 &&
      loyaltySelection.total_vnd === 0 &&
      totals.subtotalVnd > 0,
  );
  const canOpenCheckout =
    !isEmpty &&
    Number.isSafeInteger(effectiveTotalVnd) &&
    (effectiveTotalVnd > 0 || isZeroTotalLoyalty);

  const displayOrderCode = activeOrder?.displayCode ?? activeOrder?.orderCode ?? cart.orderCode;
  const canSaveOrder =
    !isEmpty &&
    !isSavingOrder &&
    (!activeOrder || hasUnsavedChanges) &&
    Boolean(onSaveOrder);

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

  const showPhoneLoyalty =
    !isEmpty && !loyaltyCustomer && Boolean(onLookupLoyaltyCustomer && onCreateLoyaltyCustomer && onAttachLoyaltyCustomer);

  const showLoyaltySection =
    !isEmpty && Boolean(onApplyLoyaltyRedeem && onClearLoyaltyRedeem) && Boolean(loyaltyCustomer);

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
        {showPhoneLoyalty && onLookupLoyaltyCustomer && onCreateLoyaltyCustomer && onAttachLoyaltyCustomer && (
          <OrderLoyaltyPhone
            enabled={loyaltyRules !== null}
            disabledReason={rulesNotice}
            busy={loyaltyBusy}
            onLookupCustomer={onLookupLoyaltyCustomer}
            onCreateCustomer={onCreateLoyaltyCustomer}
            onAttachCustomer={onAttachLoyaltyCustomer}
          />
        )}
        {!isEmpty && rulesNotice && !(showPhoneLoyalty && loyaltyRules === null) && (
          <p role="status" className="pos-order-panel__cta-hint">{rulesNotice}</p>
        )}
        {showLoyaltySection && onApplyLoyaltyRedeem && onClearLoyaltyRedeem && (
          <LoyaltyRedeemControl
            variant="rail"
            rules={loyaltyRules}
            customer={loyaltyCustomer}
            selection={loyaltySelection}
            busy={loyaltyBusy}
            error={loyaltyError}
            onOpenLookup={onOpenLoyaltyLookup}
            onApplyRedeem={onApplyLoyaltyRedeem}
            onClearRedeem={onClearLoyaltyRedeem}
            onOpenMemberCard={onOpenMemberCard}
            onRemoveCustomer={onRemoveLoyaltyCustomer}
          />
        )}

        <OrderSummary
          totals={totals}
          loyaltyRedeem={
            loyaltySelection && loyaltySelection.redeem_points > 0
              ? {
                  points: loyaltySelection.redeem_points,
                  valueVnd: loyaltySelection.redeem_value_vnd,
                  label: loyaltySelection.discount_label,
                }
              : null
          }
          effectiveTotalVnd={effectiveTotalVnd}
        />

        <Button
          variant="primary"
          size="lg"
          disabled={!canOpenCheckout}
          leadingIcon={
            canOpenCheckout ? (
              isZeroTotalLoyalty ? (
                <Sparkles size={17} strokeWidth={1.75} />
              ) : (
                <CreditCard size={17} strokeWidth={1.75} />
              )
            ) : (
              <Lock size={16} strokeWidth={1.75} />
            )
          }
          className="pos-order-panel__cta"
          title={
            canOpenCheckout
              ? isZeroTotalLoyalty
                ? 'Chốt đơn 0 ₫ (trả bằng điểm)'
                : 'Mở thanh toán'
              : 'Thêm món vào đơn để mở thanh toán'
          }
          onClick={() => {
            if (canOpenCheckout) {
              onOpenCheckout();
            }
          }}
        >
          {canOpenCheckout
            ? isZeroTotalLoyalty
              ? 'Chốt đơn 0 ₫ (trả bằng điểm)'
              : `Thanh toán (${formatVnd(effectiveTotalVnd)})`
            : 'Thanh toán'}
        </Button>
        <p className="pos-order-panel__cta-hint">
          {isZeroTotalLoyalty
            ? 'Trả toàn bộ bằng điểm · Chốt tiền mặt 0 ₫ trên SQLite'
            : 'Lưu đơn & ghi nhận doanh thu trên máy'}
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
