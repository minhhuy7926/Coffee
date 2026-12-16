import { BarChart3, PieChart, TrendingUp } from 'lucide-react';
import type { MenuCategory, MenuItem } from '../../data/menu';
import type { PaidOrderRecordDto } from '../../data/orders';
import { formatVnd } from '../../utils/formatMoney';

export interface DailyTrendPoint {
  readonly label: string;
  readonly netVnd: number;
  readonly orders: number;
}

function shortVndLabel(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}tr`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`;
  return `${value}`;
}

export function RevenueAreaChart({ points }: { readonly points: readonly DailyTrendPoint[] }) {
  if (points.length === 0) {
    return (
      <div className="dadmin-chart-empty">
        <TrendingUp size={24} strokeWidth={1.75} aria-hidden="true" />
        <p>Chưa có giao dịch đã thanh toán để vẽ biểu đồ xu hướng.</p>
      </div>
    );
  }

  const width = 620;
  const height = 224;
  const padLeft = 58;
  const padRight = 22;
  const padTop = 20;
  const padBottom = 34;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;
  const maxVal = Math.max(100_000, ...points.map((p) => p.netVnd));

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1
        ? padLeft + innerW / 2
        : padLeft + (idx / (points.length - 1)) * innerW;
    const y = padTop + innerH - (p.netVnd / maxVal) * innerH;
    return { ...p, x, y };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x} ${padTop + innerH} L ${coords[0].x} ${padTop + innerH} Z`
      : '';

  const ticks = [0, 0.5, 1];

  return (
    <div className="dadmin-chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="dadmin-chart-svg"
        role="img"
        aria-label="Biểu đồ xu hướng doanh thu thuần theo ngày"
      >
        {ticks.map((t) => {
          const y = padTop + innerH - t * innerH;
          return (
            <g key={t}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                className="dadmin-chart-grid"
              />
              <text x={padLeft - 10} y={y + 4} textAnchor="end" className="dadmin-chart-axis">
                {shortVndLabel(Math.round(maxVal * t))}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} className="dadmin-chart-area" />}
        {coords.length > 1 && <path d={linePath} className="dadmin-chart-line" />}

        {coords.map((c) => (
          <g key={c.label}>
            <circle cx={c.x} cy={c.y} r={5} className="dadmin-chart-dot">
              <title>{`${c.label}: ${formatVnd(c.netVnd)} (${c.orders} đơn)`}</title>
            </circle>
            <text x={c.x} y={height - 10} textAnchor="middle" className="dadmin-chart-axis">
              {c.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export function PaymentDonutChart({
  cashVnd,
  qrVnd,
}: {
  readonly cashVnd: number;
  readonly qrVnd: number;
}) {
  const total = Math.max(0, cashVnd) + Math.max(0, qrVnd);
  if (total === 0) {
    return (
      <div className="dadmin-chart-empty">
        <PieChart size={24} strokeWidth={1.75} aria-hidden="true" />
        <p>Chưa có giao dịch để thống kê tỷ trọng thanh toán.</p>
      </div>
    );
  }

  const cashPct = Math.round((cashVnd / total) * 100);
  const qrPct = 100 - cashPct;
  const radius = 48;
  const circumference = 2 * Math.PI * radius;
  const cashArc = (cashVnd / total) * circumference;

  return (
    <div className="dadmin-donut">
      <div className="dadmin-donut__visual">
        <svg viewBox="0 0 132 132" className="dadmin-donut__svg" role="img" aria-label="Biểu đồ tỷ trọng tiền mặt và chuyển khoản">
          <circle cx="66" cy="66" r={radius} className="dadmin-donut__track" />
          <circle
            cx="66"
            cy="66"
            r={radius}
            className="dadmin-donut__qr"
            strokeDasharray={`${circumference} ${circumference}`}
            transform="rotate(-90 66 66)"
          />
          <circle
            cx="66"
            cy="66"
            r={radius}
            className="dadmin-donut__cash"
            strokeDasharray={`${cashArc} ${circumference}`}
            transform="rotate(-90 66 66)"
          />
        </svg>
        <div className="dadmin-donut__center">
          <strong className="tabular-nums">{cashPct}%</strong>
          <span>Tiền mặt</span>
        </div>
      </div>

      <div className="dadmin-donut__legend">
        <div className="dadmin-donut__legend-item">
          <span className="dadmin-donut__swatch dadmin-donut__swatch--cash" aria-hidden="true" />
          <div>
            <strong>Tiền mặt ({cashPct}%)</strong>
            <span className="tabular-nums">{formatVnd(cashVnd)}</span>
          </div>
        </div>
        <div className="dadmin-donut__legend-item">
          <span className="dadmin-donut__swatch dadmin-donut__swatch--qr" aria-hidden="true" />
          <div>
            <strong>Chuyển khoản QR ({qrPct}%)</strong>
            <span className="tabular-nums">{formatVnd(qrVnd)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function HourlySalesBarChart({
  orders,
}: {
  readonly orders: readonly PaidOrderRecordDto[];
}) {
  if (orders.length === 0) {
    return (
      <div className="dadmin-chart-empty">
        <BarChart3 size={24} strokeWidth={1.75} aria-hidden="true" />
        <p>Chưa có dữ liệu đơn theo khung giờ.</p>
      </div>
    );
  }

  const buckets = new Map<number, { netVnd: number; count: number }>();
  for (let h = 7; h <= 22; h += 1) {
    buckets.set(h, { netVnd: 0, count: 0 });
  }

  for (const order of orders) {
    const dt = new Date(order.paid_at);
    if (Number.isNaN(dt.getTime())) continue;
    const hourStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      hour12: false,
    }).format(dt);
    const hour = Number(hourStr);
    const clamped = Math.min(22, Math.max(7, Number.isFinite(hour) ? hour : 12));
    const bucket = buckets.get(clamped);
    if (bucket) {
      bucket.netVnd += Math.max(0, order.total_vnd - order.refunded_vnd);
      bucket.count += 1;
    }
  }

  const entries = Array.from(buckets.entries()).map(([hour, data]) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}h`,
    ...data,
  }));
  const maxVal = Math.max(50_000, ...entries.map((e) => e.netVnd));

  const width = 560;
  const height = 190;
  const padLeft = 48;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 30;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;
  const step = innerW / entries.length;
  const barW = Math.max(14, step * 0.56);

  return (
    <div className="dadmin-chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="dadmin-chart-svg"
        role="img"
        aria-label="Biểu đồ doanh thu theo khung giờ trong ngày"
      >
        {[0, 0.5, 1].map((t) => {
          const y = padTop + innerH - t * innerH;
          return (
            <g key={t}>
              <line x1={padLeft} y1={y} x2={width - padRight} y2={y} className="dadmin-chart-grid" />
              <text x={padLeft - 8} y={y + 4} textAnchor="end" className="dadmin-chart-axis">
                {shortVndLabel(Math.round(maxVal * t))}
              </text>
            </g>
          );
        })}

        {entries.map((entry, idx) => {
          const h = Math.max(entry.netVnd > 0 ? 6 : 2, (entry.netVnd / maxVal) * innerH);
          const x = padLeft + idx * step + (step - barW) / 2;
          const y = padTop + innerH - h;
          const isPeak = entry.netVnd > 0 && entry.netVnd >= maxVal * 0.75;
          return (
            <g key={entry.hour}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={h}
                rx={6}
                className={
                  entry.netVnd === 0
                    ? 'dadmin-bar dadmin-bar--empty'
                    : isPeak
                      ? 'dadmin-bar dadmin-bar--peak'
                      : 'dadmin-bar'
                }
              >
                <title>{`Khung ${entry.label}: ${formatVnd(entry.netVnd)} (${entry.count} đơn)`}</title>
              </rect>
              {entry.hour % 2 === 1 && (
                <text x={x + barW / 2} y={height - 8} textAnchor="middle" className="dadmin-chart-axis">
                  {entry.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function CategoryShowcaseCard({
  categories,
  items,
}: {
  readonly categories: readonly MenuCategory[];
  readonly items: readonly MenuItem[];
}) {
  if (categories.length === 0 || items.length === 0) {
    return (
      <div className="dadmin-chart-empty">
        <p>Đang tải danh mục và hình ảnh đồ uống…</p>
      </div>
    );
  }

  const maxCount = Math.max(1, ...categories.map((c) => c.count));
  const topCategories = [...categories].sort((a, b) => b.count - a.count).slice(0, 5);

  return (
    <div className="dadmin-cat-perf">
      {topCategories.map((cat) => {
        const sampleItem = items.find((item) => item.categoryId === cat.id);
        const pct = Math.round((cat.count / maxCount) * 100);
        return (
          <div key={cat.id} className="dadmin-cat-perf__row">
            {sampleItem ? (
              <img
                src={sampleItem.imageSrc}
                alt={cat.name}
                className="dadmin-cat-perf__thumb"
              />
            ) : null}
            <div className="dadmin-cat-perf__info">
              <div className="dadmin-cat-perf__top">
                <strong>{cat.name}</strong>
                <span className="tabular-nums">{cat.count} món</span>
              </div>
              <div className="dadmin-cat-perf__track" aria-hidden="true">
                <div className="dadmin-cat-perf__fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
