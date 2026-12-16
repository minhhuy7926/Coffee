import { useState } from 'react';
import { ChevronDown, ChevronUp, TrendingDown, TrendingUp } from 'lucide-react';
import type { RevenueReport } from './api';
import { dateLabel, money, previousRange, rangeOf, shiftDate, shortDate, sum, today, type Series } from './overviewData';

type Props = { report: RevenueReport; current?: Series | null; previous?: Series | null; asOf?: string };
const tickFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const scaleLabel = (n: number) => n >= 1e6 ? tickFormat.format(n / 1e6) + ' tr'
  : n >= 1000 ? tickFormat.format(n / 1000) + 'k' : tickFormat.format(n);

export function OverviewChart({ report, current, previous, asOf = today() }: Props) {
  const [expanded, setExpanded] = useState(false);
  const range = rangeOf(report);
  const before = previousRange(report.period, range);
  const hourly = report.period === 'day';
  const basis = hourly ? 'Theo giờ tạo đơn' : 'Theo ngày bán';
  if (current === undefined) return <p role="status" className="ov-state">Đang tải biểu đồ…</p>;
  if (!current) return <p role="alert" className="ov-state">Không tải được biểu đồ. Hãy thử làm mới.</p>;

  const values = current.values;
  const past = previous?.partial || previous?.stale ? undefined : previous?.values;
  const incomplete = current.partial || current.stale || sum(values) !== report.metrics.gross_sales_vnd;
  const peak = Math.max(...values);
  const max = Math.max(peak, ...(past ?? []));
  const steps = 3;
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(max / steps)));
  const ceiling = Math.ceil(max / steps / unit) * unit * steps;
  const length = Math.max(values.length, past?.length ?? 0);
  let start = 0;
  let end = length - 1;
  if (hourly && max > 0) {
    while (!values[start] && !past?.[start] && start < end) start++;
    while (!values[end] && !past?.[end] && end > start) end--;
    // Keep context around a lone sale, even at midnight.
    if (end - start < 5) {
      start = Math.min(18, Math.max(0, start - 2));
      end = start + 5;
    }
  }
  const indices = Array.from({ length: end - start + 1 }, (_, i) => start + i);
  const interval = (i: number) => hourly ? i + '–' + (i + 1) + 'h' : shortDate(shiftDate(range.from, i));
  const tick = (i: number) => hourly ? i + 'h' : report.period === 'week'
    ? ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(shiftDate(range.from, i)).getUTCDay()]
    : String(i + 1);
  const stride = report.period === 'week' ? 1 : Math.ceil(indices.length / 6);
  const prior = report.period === 'month' ? 'Tháng trước' : dateLabel(before);
  const comparable = past && sum(past) > 0 && !incomplete && !report.freshness.stale &&
    (hourly || range.to < asOf);
  const delta = comparable ? (sum(values) / sum(past) - 1) * 100 : null;
  const Trend = delta !== null && delta < 0 ? TrendingDown : TrendingUp;
  const summary = peak > 0 && !incomplete ? 'Đỉnh ' + interval(values.indexOf(peak)) : '';

  return (
    <div className="ov-chart">
      <div className="ov-line">
        <span>{basis} · trước hoàn tiền</span>
        {delta !== null && <strong className={delta < 0 ? 'ov-down' : 'ov-up'}
          title={'Trước hoàn tiền so với ' + prior + (hourly && range.from === asOf ? ' đến cùng giờ' : '')}>
          <Trend size={16} strokeWidth={1.75} aria-hidden="true" />
          {delta > 0 ? '+' : ''}{tickFormat.format(delta)}%
        </strong>}
      </div>
      {incomplete && <p className="ov-warning" role="status">Biểu đồ chưa đủ dữ liệu hoặc chưa khớp với báo cáo.</p>}
      {!peak && !incomplete && max > 0 && <p>Chưa phát sinh doanh thu trong kỳ.</p>}
      {max > 0 ? (
        <>
          <div className="ov-plot" role="img" aria-label={basis + ' trước hoàn tiền. ' + (summary ? summary + ', ' + money(peak) : '')}>
            {[3, 2, 1, 0].map(n => (
              <div key={n} className="ov-guide" style={{ bottom: n / steps * 100 + '%' }}>
                <span>{scaleLabel(ceiling * n / steps)}</span>
              </div>
            ))}
            {indices.map((i, j) => (
              <div key={i} className="ov-pair">
                <i style={{ height: (values[i] ?? 0) / ceiling * 100 + '%' }} />
                {past && <i className="ov-past" style={{ height: (past[i] ?? 0) / ceiling * 100 + '%' }} />}
                {j % stride === 0 && <span>{tick(i)}</span>}
              </div>
            ))}
          </div>
          <div className="ov-key">
            <span><i />{hourly ? shortDate(range.from) : 'Kỳ chọn'}</span>
            {past && <span><i className="ov-past" />{report.period === 'week' ? 'Tuần trước' : prior}</span>}
            <b>{summary}</b>
          </div>
          {past && hourly && range.from === asOf && <p>So với cùng thứ tuần trước đến cùng giờ.</p>}
          <button type="button" className="ov-link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Thu gọn' : 'Xem số liệu'} {hourly ? 'theo giờ' : 'theo ngày'}
            {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
          </button>
          {expanded && (
            <table aria-label={basis + ' trước hoàn tiền'}>
              <thead><tr><th scope="col">{hourly ? 'Giờ' : 'Ngày'}</th>
                <th scope="col">{dateLabel(range)}</th>{past && <th scope="col">{dateLabel(before)}</th>}</tr></thead>
              <tbody>{indices.map(i => <tr key={i}>
                <th scope="row">{hourly ? interval(i) : tick(i) + (report.period === 'week' ? ' ' + interval(i) : '')}</th>
                <td>{values[i] === undefined ? '—' : money(values[i])}</td>
                {past && <td>{past[i] === undefined ? '—' : money(past[i])}</td>}
              </tr>)}</tbody>
            </table>
          )}
        </>
      ) : <p className="ov-state">{incomplete ? 'Chưa có số liệu để vẽ biểu đồ.' : 'Chưa phát sinh doanh thu trong kỳ.'}</p>}
      {previous === undefined ? <p role="status">Đang tải kỳ so sánh…</p>
        : !past && <p role="status">Chưa đủ dữ liệu kỳ so sánh.</p>}
    </div>
  );
}
