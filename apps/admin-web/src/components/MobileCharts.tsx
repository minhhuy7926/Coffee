import type { RevenueReport } from '../api';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;

export function MobilePaymentSplitChart({ revenue }: { readonly revenue: RevenueReport }) {
  const cash = Math.max(0, revenue.metrics.cash_sales_vnd);
  const qr = Math.max(0, revenue.metrics.transfer_sales_vnd);
  const total = cash + qr;
  const cashPct = total > 0 ? Math.round((cash / total) * 100) : 0;
  const qrPct = total > 0 ? 100 - cashPct : 0;

  return (
    <div className="admin-mobile-split">
      <div className="admin-mobile-split__head">
        <span>Cơ cấu thanh toán</span>
        <strong className="tabular-nums">{total > 0 ? `${cashPct}% TM · ${qrPct}% QR` : 'Chưa có đơn'}</strong>
      </div>
      <div className="admin-mobile-split__bar" aria-hidden="true">
        <div className="admin-mobile-split__cash" style={{ width: `${total > 0 ? cashPct : 50}%` }} />
        <div className="admin-mobile-split__qr" style={{ width: `${total > 0 ? qrPct : 50}%` }} />
      </div>
      <div className="admin-mobile-split__legend">
        <div>
          <span className="admin-mobile-dot admin-mobile-dot--cash" aria-hidden="true" />
          <span>Tiền mặt</span>
          <strong className="tabular-nums">{money(cash)}</strong>
        </div>
        <div>
          <span className="admin-mobile-dot admin-mobile-dot--qr" aria-hidden="true" />
          <span>Chuyển khoản QR</span>
          <strong className="tabular-nums">{money(qr)}</strong>
        </div>
      </div>
    </div>
  );
}

export function MobileRevenueBars({ revenue }: { readonly revenue: RevenueReport }) {
  const items = [
    { label: 'Gộp', value: Math.max(0, revenue.metrics.gross_sales_vnd), tone: 'sage' },
    { label: 'Tiền mặt', value: Math.max(0, revenue.metrics.cash_sales_vnd), tone: 'primary' },
    { label: 'QR', value: Math.max(0, revenue.metrics.transfer_sales_vnd), tone: 'butter' },
    { label: 'Hoàn', value: Math.max(0, revenue.metrics.refunds_vnd), tone: 'danger' },
  ] as const;

  const maxVal = Math.max(10_000, ...items.map((item) => item.value));

  return (
    <div className="admin-mobile-bars" role="img" aria-label="Biểu đồ doanh thu theo loại giao dịch">
      {items.map((item) => {
        const pct = Math.max(item.value > 0 ? 12 : 4, Math.round((item.value / maxVal) * 100));
        return (
          <div key={item.label} className="admin-mobile-bars__col">
            <div className="admin-mobile-bars__track">
              <div
                className={`admin-mobile-bars__fill admin-mobile-bars__fill--${item.tone}`}
                style={{ height: `${pct}%` }}
                title={`${item.label}: ${money(item.value)}`}
              />
            </div>
            <span className="admin-mobile-bars__label">{item.label}</span>
          </div>
        );
      })}
    </div>
  );
}
