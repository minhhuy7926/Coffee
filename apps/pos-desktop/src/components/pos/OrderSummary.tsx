import type { CartTotals } from '../../domain/cart';
import { formatVnd } from '../../utils/formatMoney';

export interface OrderSummaryProps {
  readonly totals: CartTotals;
}

export function OrderSummary({ totals }: OrderSummaryProps) {
  return (
    <div className="pos-order-summary" aria-label="Tóm tắt đơn hàng">
      <div className="pos-order-summary__row">
        <span>Tổng số lượng</span>
        <span className="tabular-nums">{totals.totalQuantity} món</span>
      </div>
      <div className="pos-order-summary__row">
        <span>Tạm tính</span>
        <span className="tabular-nums">{formatVnd(totals.subtotalVnd)}</span>
      </div>
      <div className="pos-order-summary__row pos-order-summary__row--muted">
        <span>Giảm giá</span>
        <span>
          {totals.discountVnd > 0 ? `-${formatVnd(totals.discountVnd)}` : 'Chưa áp dụng'}
        </span>
      </div>

      <hr className="pos-order-summary__divider" />

      <div className="pos-order-summary__total-row">
        <span className="pos-order-summary__total-label">Tổng cộng</span>
        <span className="pos-order-summary__total-value">{formatVnd(totals.totalVnd)}</span>
      </div>
    </div>
  );
}
