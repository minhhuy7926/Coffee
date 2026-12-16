import type { CartTotals } from '../../domain/cart';
import { formatVnd } from '../../utils/formatMoney';

export interface OrderLoyaltyRedeemSummary {
  readonly points: number;
  readonly valueVnd: number;
  readonly label?: string | null;
}

export interface OrderSummaryProps {
  readonly totals: CartTotals;
  readonly loyaltyRedeem?: OrderLoyaltyRedeemSummary | null;
  readonly effectiveTotalVnd?: number;
}

export function OrderSummary({
  totals,
  loyaltyRedeem = null,
  effectiveTotalVnd,
}: OrderSummaryProps) {
  const hasLoyaltyRedeem = Boolean(loyaltyRedeem && loyaltyRedeem.points > 0);
  const displayTotalVnd = effectiveTotalVnd ?? totals.totalVnd;

  return (
    <div className="pos-order-summary" aria-label="Tóm tắt đơn hàng">

      {(hasLoyaltyRedeem || totals.discountVnd > 0) && <div className="pos-order-summary__row">
        <span>Tạm tính</span>
        <span className="tabular-nums">{formatVnd(totals.subtotalVnd)}</span>
      </div>}
      {hasLoyaltyRedeem && loyaltyRedeem ? (
        <div className="pos-order-summary__row pos-order-summary__row--loyalty">
          <span>
            {loyaltyRedeem.label || 'Đổi điểm'} ({loyaltyRedeem.points.toLocaleString('vi-VN')}{' '}
            điểm)
          </span>
          <span className="tabular-nums">−{formatVnd(loyaltyRedeem.valueVnd)}</span>
        </div>
      ) : totals.discountVnd > 0 && (
        <div className="pos-order-summary__row pos-order-summary__row--muted">
          <span>Giảm giá</span>
          <span className="tabular-nums">
            −{formatVnd(totals.discountVnd)}
          </span>
        </div>
      )}

      {(hasLoyaltyRedeem || totals.discountVnd > 0) && <hr className="pos-order-summary__divider" />}

      <div className="pos-order-summary__total-row">
        <span className="pos-order-summary__total-label">Tổng cộng</span>
        <span className="pos-order-summary__total-value">{formatVnd(displayTotalVnd)}</span>
      </div>
    </div>
  );
}
