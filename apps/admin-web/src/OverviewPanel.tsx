import { useEffect, useState } from 'react';
import {
  AlertTriangle, CalendarDays, ChevronRight, Clock3, Cloud, FileSpreadsheet, Package, ReceiptText, RefreshCw, Search, ShieldCheck, Wallet,
} from 'lucide-react';
import {
  loadAdminCostsSummary, loadAdminShifts, loadInventoryStock, loadRevenueReport,
  type AdminConfig, type AdminCostsSummary, type AdminInventoryStockResponse, type AdminShiftsResponse, type AdminShiftSummary,
  type OrderPage, type RevenueReport,
} from './api';
import { BestSellers } from './BestSellers';
import { OverviewChart } from './OverviewChart';
import { ShiftDetailSheet } from './ShiftsAndStaffPanel';
import { BottomSheet } from './components/BottomSheet';
import { SYNTHETIC_COSTS, SYNTHETIC_INVENTORY_STOCK, SYNTHETIC_REVENUE, SYNTHETIC_SHIFTS } from './demoFixtures';
import { isLowStock } from './inventoryStock';
import { overviewDemo } from './overviewDemo';
import {
  daily, dateLabel, fetchPage, hourly, money, previousRange, rangeOf, today, zone,
  type Period, type Range, type Series,
} from './overviewData';
import './overview.css';

export type AdminNavTarget = 'overview' | 'orders' | 'shifts' | 'menu' | 'customers' | 'costs' | 'inventory' | 'sync' | 'guide';
type Navigate = (target: AdminNavTarget, range?: Range) => void;
type Result<T> = T | null | undefined;
const clock = new Intl.DateTimeFormat('vi-VN', { timeZone: zone, hour: '2-digit', minute: '2-digit' });
const arrow = <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />;

export function OverviewPanel({ onNavigate, onOpenReview, onQuickPurchase, onFindCustomer, demoMode = false }: {
  config?: AdminConfig | null;
  onNavigate: Navigate;
  onOpenReview?: () => void;
  onQuickPurchase?: () => void;
  onFindCustomer?: () => void;
  demoMode?: boolean;
}) {
  const [period, setPeriod] = useState<Period>('day');
  const [anchor, setAnchor] = useState(() => demoMode ? SYNTHETIC_REVENUE.anchor : today());
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(!demoMode);

  return (
    <div className="ov">
      <div className="ov-toolbar">
        <div className="admin-menu-tabs" role="group" aria-label="Kỳ báo cáo tổng quan">
          {([['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={period === value} onClick={() => setPeriod(value)}>
              {label}
            </button>
          ))}
        </div>
        <label className="ov-date">
          <CalendarDays size={20} strokeWidth={1.75} aria-hidden="true" />
          <input type="date" name="anchorDate" aria-label="Ngày tham chiếu" className="admin-date-input"
            value={anchor} disabled={demoMode} max={today()}
            onChange={e => {
              const day = e.currentTarget.value;
              if (day && e.currentTarget.validity.valid) setAnchor(day);
            }} />
        </label>
        <button className="admin-secondary-button admin-icon-button" type="button" aria-label="Làm mới" disabled={loading}
          onClick={() => setRevision(n => n + 1)}>
          <RefreshCw className={loading ? 'admin-spin' : undefined} size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      <OverviewContent key={[period, anchor, revision, demoMode].join('/')}
        period={period} anchor={anchor} demoMode={demoMode} navigate={onNavigate}
        onOpenReview={onOpenReview} onQuickPurchase={onQuickPurchase} onFindCustomer={onFindCustomer}
        setLoading={setLoading} />
    </div>
  );
}

function OverviewContent({ period, anchor, demoMode, navigate, onOpenReview, onQuickPurchase, onFindCustomer, setLoading }: {
  period: Period;
  anchor: string;
  demoMode: boolean;
  navigate: Navigate;
  onOpenReview?: () => void;
  onQuickPurchase?: () => void;
  onFindCustomer?: () => void;
  setLoading: (busy: boolean) => void;
}) {
  const [demo] = useState(() => demoMode ? overviewDemo(period) : undefined);
  const [report, setReport] = useState<Result<RevenueReport>>(demo?.report);
  const [shifts, setShifts] = useState<Result<AdminShiftsResponse>>(demo ? SYNTHETIC_SHIFTS : undefined);
  const [costs, setCosts] = useState<Result<AdminCostsSummary>>(demo ? SYNTHETIC_COSTS : undefined);
  const [stockData, setStockData] = useState<Result<AdminInventoryStockResponse>>(
    demoMode ? SYNTHETIC_INVENTORY_STOCK : undefined,
  );
  const [quickShift, setQuickShift] = useState<AdminShiftSummary | null>(null);
  const [current, setCurrent] = useState<Result<Series>>(demo?.current);
  const [previous, setPrevious] = useState<Result<Series>>(demo?.previous);
  const [page, setPage] = useState<Result<OrderPage>>();
  const [breakdown, setBreakdown] = useState(false);
  const [reportError, setReportError] = useState('');

  useEffect(() => {
    setLoading(!demoMode);
    if (demoMode) return;
    const controller = new AbortController();
    const signal = controller.signal;
    function read<T>(request: Promise<T>, save: (value: T | null) => void) {
      void request.then(data => { if (!signal.aborted) save(data); })
        .catch(() => { if (!signal.aborted) save(null); });
    }
    read(loadAdminShifts(), setShifts);
    read(loadAdminCostsSummary(anchor.slice(0, 7)), setCosts);
    read(loadInventoryStock(), setStockData);
    void loadRevenueReport(period, anchor).then(data => {
      if (signal.aborted) return;
      const range = rangeOf(data);
      const before = previousRange(period, range);
      setReport(data);
      // Reuse the same first page for the chart and product ranking.
      const first = fetchPage(range);
      read(first, setPage);
      if (period === 'day') {
        const cutoff = range.from === today() ? Math.floor(Date.now() / 1000) - 7 * 86400 : Infinity;
        read(hourly(range, first, signal), setCurrent);
        read(hourly(before, fetchPage(before), signal, cutoff), setPrevious);
      } else {
        read(daily(range), setCurrent);
        read(daily(before), setPrevious);
      }
    }).catch((error: unknown) => {
      if (signal.aborted) return;
      setReport(null);
      if (error instanceof Error && /^(Phiên quản trị|Tài khoản này|Không thể kết nối|Dữ liệu báo cáo)/.test(error.message)) {
        setReportError(error.message);
      }
    })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [anchor, period, demoMode, setLoading]);

  const range = report && rangeOf(report);
  const metrics = report?.metrics;
  const freshness = report?.freshness;
  const last = freshness?.last_reported_at_epoch;
  const disconnected = costs?.source.connection_status === 'NOT_CONNECTED' ||
    costs?.source.connection_status === 'CONNECTED_NO_SYNC';
  const reasons = freshness && [
    freshness.pending_count && freshness.pending_count + ' chờ gửi',
    freshness.failed_count && freshness.failed_count + ' lỗi',
    freshness.conflict_count && freshness.conflict_count + ' xung đột',
    freshness.unknown_device_count && freshness.unknown_device_count + ' máy chưa báo',
  ].filter(Boolean).join(' · ');

  const lowStockCount = stockData
    ? stockData.items.filter((item) => item.is_low_stock ?? isLowStock(item.current_stock, item.max_stock)).length
    : null;
  const openShiftItem = shifts?.open_shift;
  const pendingShifts = shifts
    ? shifts.shifts.filter(s => s.needs_admin_review && s.review_status !== 'APPROVED' && s.shift_id !== openShiftItem?.shift_id)
    : [];
  if (openShiftItem?.needs_admin_review && openShiftItem.review_status !== 'APPROVED') {
    pendingShifts.unshift(openShiftItem);
  }

  return (
    <>
      {(freshness?.stale || reasons) && (
        <button
          className={reasons ? 'admin-alert-action' : 'admin-alert-action admin-alert-action--quiet'}
          type="button"
          onClick={() => navigate('sync')}
        >
          <AlertTriangle size={reasons ? 18 : 15} strokeWidth={1.75} aria-hidden="true" />
          <span>Chưa đồng bộ đủ{reasons && ' · ' + reasons}</span>{arrow}
        </button>
      )}
      <div className="ov-grid">
        <div className="ov-column">
          <section className="ov-card ov-sales" aria-label="Báo cáo doanh thu">
            <div className="ov-line">
              <h2>Doanh thu thuần</h2>
              {range && <span>{demoMode && 'Mẫu · '}{dateLabel(range)}/{range.to.slice(0, 4)}</span>}
            </div>
            {report === undefined && <p className="ov-state" role="status">Đang tải số liệu…</p>}
            {report === null && <p className="ov-state" role="alert">
              {reportError || 'Không tải được doanh thu. Hãy thử làm mới.'}
            </p>}
            {report && metrics && range && (
              <>
                <strong className="ov-total">{money(metrics.net_sales_vnd)}</strong>
                <OverviewChart report={report} current={current} previous={previous} asOf={demo?.report.anchor} />
                <div className="ov-stats">
                  <div>Đơn có thu tiền<b>{metrics.paid_count} đơn</b></div>
                  <div>Trung bình mỗi đơn<b>{metrics.paid_count > 0
                    ? money(Math.round(metrics.net_sales_vnd / metrics.paid_count)) : '—'}</b></div>
                </div>
                <button type="button" className="ov-row ov-receipts" onClick={() => setBreakdown(true)}>
                  <ReceiptText size={20} strokeWidth={1.75} aria-hidden="true" />
                  <strong>Đối chiếu đơn</strong>
                  <span>{metrics.refunds_vnd ? 'Hoàn ' + money(metrics.refunds_vnd) : 'Tiền mặt / QR'}</span>{arrow}
                </button>
                <BottomSheet open={breakdown} onClose={() => setBreakdown(false)}
                  title="Đối chiếu đơn" subtitle={dateLabel(range)}>
                  <dl className="admin-detail-list">
                    <div><dt>Tiền mặt</dt><dd>{money(metrics.cash_sales_vnd)}</dd></div>
                    <div><dt>Chuyển khoản QR</dt><dd>{money(metrics.transfer_sales_vnd)}</dd></div>
                    <div><dt>Trước hoàn tiền</dt><dd>{money(metrics.gross_sales_vnd)}</dd></div>
                    <div><dt>Hoàn tiền ({metrics.refund_count})</dt><dd>{money(metrics.refunds_vnd)}</dd></div>
                    <div><dt>Doanh thu thuần</dt><dd>{money(metrics.net_sales_vnd)}</dd></div>
                  </dl>
                  {!demoMode && <button type="button" className="ov-link" onClick={() => navigate('orders', range)}>
                    Xem đơn trong kỳ {arrow}
                  </button>}
                </BottomSheet>
              </>
            )}
          </section>
          <div className="ov-quick-actions" role="group" aria-label="Thao tác nhanh">
            <button
              type="button"
              className="ov-quick-btn"
              onClick={() => (onQuickPurchase ? onQuickPurchase() : navigate('costs'))}
            >
              <span className="ov-quick-btn__icon" aria-hidden="true">
                <FileSpreadsheet size={18} strokeWidth={1.75} />
              </span>
              <span>Ghi mua</span>
            </button>
            <button
              type="button"
              className="ov-quick-btn"
              onClick={() => {
                if (pendingShifts.length === 1 && pendingShifts[0]) {
                  setQuickShift(pendingShifts[0]);
                } else if (onOpenReview) {
                  onOpenReview();
                } else {
                  navigate('shifts');
                }
              }}
            >
              <span className="ov-quick-btn__icon" aria-hidden="true">
                <ShieldCheck size={18} strokeWidth={1.75} />
              </span>
              <span>Duyệt ca</span>
            </button>
            <button
              type="button"
              className="ov-quick-btn"
              onClick={() => (onFindCustomer ? onFindCustomer() : navigate('customers'))}
            >
              <span className="ov-quick-btn__icon" aria-hidden="true">
                <Search size={18} strokeWidth={1.75} />
              </span>
              <span>Tìm khách</span>
            </button>
            <button
              type="button"
              className="ov-quick-btn"
              onClick={() => navigate('orders')}
            >
              <span className="ov-quick-btn__icon" aria-hidden="true">
                <ReceiptText size={18} strokeWidth={1.75} />
              </span>
              <span>Xem đơn</span>
            </button>
            <button
              type="button"
              className="ov-quick-btn"
              onClick={() => navigate('inventory')}
            >
              <span className="ov-quick-btn__icon" aria-hidden="true">
                <Package size={18} strokeWidth={1.75} />
              </span>
              <span>Nhập kho</span>
            </button>
          </div>
        </div>
        <div className="ov-column">
          <ShiftStatus shifts={shifts} navigate={navigate} demoMode={demoMode} onOpenReview={onOpenReview} onRefresh={async () => setShifts(await loadAdminShifts())} />
          {range && <BestSellers page={page} range={range} demo={demo?.ranking} />}
          <section className="ov-card ov-other" aria-label="Chi phí và đồng bộ">
            <button type="button" className="ov-row" onClick={() => navigate('costs')}>
              <Wallet size={20} strokeWidth={1.75} aria-hidden="true" />
              <span><strong>Lợi nhuận tạm tính</strong>
                {costs && <small>{costs.month.split('-').reverse().join('/')}
                  {costs.source.is_demo_copy && ' · Dữ liệu mẫu'}
                  {costs.source.stale && ' · Chi phí đã cũ'}</small>}
              </span>
              <b>{disconnected ? 'Chưa đồng bộ' : costs ? money(costs.provisional_profit.provisional_profit_vnd)
                : costs === null ? 'Lỗi tải' : 'Đang tải…'}</b>{arrow}
            </button>
            <button type="button" className="ov-row" onClick={() => navigate('inventory')}>
              <Package size={20} strokeWidth={1.75} aria-hidden="true" />
              <span><strong>Kho tồn thấp</strong>
                <small>{lowStockCount === null
                  ? 'Cảnh báo dưới 20 phần trăm tối đa'
                  : lowStockCount > 0
                    ? 'Dưới 20 phần trăm mức tối đa'
                    : 'Tồn kho ổn định'}</small>
              </span>
              <b className={lowStockCount !== null && lowStockCount > 0 ? 'ov-warning' : undefined}>
                {lowStockCount === null
                  ? 'Mở kho'
                  : lowStockCount > 0
                    ? `${lowStockCount} mặt hàng`
                    : '0 cảnh báo'}
              </b>{arrow}
            </button>
            <button type="button" className="ov-row" onClick={() => navigate('sync')}>
              <Cloud size={20} strokeWidth={1.75} aria-hidden="true" />
              <span><strong>Đồng bộ POS</strong>
                {freshness && <small>{freshness.device_count} máy · {freshness.pending_count} chờ</small>}</span>
              <b className={freshness?.stale || reasons ? 'ov-warning' : last ? 'ov-up' : undefined}>
                {freshness?.stale || reasons ? 'Cần kiểm tra' : last ? clock.format(last * 1000)
                  : report === undefined ? 'Đang tải…' : 'Chưa có'}</b>{arrow}
            </button>
          </section>
        </div>
      </div>
      <ShiftDetailSheet
        selected={quickShift}
        onClose={() => setQuickShift(null)}
        demoMode={demoMode}
        onReload={async () => setShifts(await loadAdminShifts())}
        onApproved={async () => {
          setQuickShift(null);
          try {
            setShifts(await loadAdminShifts());
          } catch {
            /* Keep current overview visible if refresh fails temporarily. */
          }
        }}
      />
    </>
  );
}

function ShiftStatus({ shifts, navigate, demoMode, onOpenReview, onRefresh }: {
  shifts: Result<AdminShiftsResponse>; navigate: Navigate; demoMode: boolean; onOpenReview?: () => void; onRefresh: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<AdminShiftSummary | null>(null);
  const [notice, setNotice] = useState('');
  const [outdated, setOutdated] = useState(false);
  if (outdated) return <p className="ov-card" role="status">{notice}</p>;
  if (!shifts) return <p className="ov-card" role="status">{shifts === null ? 'Không tải được ca làm.' : 'Đang tải ca làm…'}</p>;
  const active = shifts.open_shift;
  const pending = shifts.shifts.filter(s => s.needs_admin_review && s.review_status !== 'APPROVED' && s.shift_id !== active?.shift_id);
  if (active?.needs_admin_review && active.review_status !== 'APPROVED') pending.unshift(active);
  const count = Math.max(shifts.review_pending_count ?? 0, pending.length);
  const flagged = pending[0];
  const review = count === 1 ? flagged : undefined;
  const atClose = Boolean(review?.closing_variance_vnd);
  const variance = atClose ? review?.closing_variance_vnd : review?.opening_variance_vnd;
  const staff = atClose ? review?.closed_by_name_snapshot : review?.opened_by_name_snapshot;
  const varianceLabel = variance ? (variance < 0 ? 'Thiếu ' : 'Dư ') + money(Math.abs(variance)) : 'Cần đối chiếu';
  return (
    <div className="ov-shifts">
      {notice && <p role="status">{notice}</p>}
      {count > 0 && (
        <button className="admin-alert-action" type="button"
          onClick={() => review ? setSelected(review) : (onOpenReview ?? (() => navigate('shifts')))()}>
          <AlertTriangle size={20} strokeWidth={1.75} aria-hidden="true" />
          <span><strong>{review ? (review.shift_code || 'Ca làm') + ' · ' + varianceLabel : count + ' ca cần duyệt'}</strong>
            <small>{review ? (atClose ? 'Cuối ca' : 'Đầu ca') + ' · ' + (staff || 'Cần kiểm tra')
              : 'Xem danh sách ca làm'}{shifts.sync?.stale && ' · Chưa đồng bộ đủ'}</small></span>
          {arrow}
        </button>
      )}
      {(!count || (active && active.shift_id !== review?.shift_id)) && (
        <button className="ov-row ov-card" type="button"
          onClick={() => active ? setSelected(active) : navigate('shifts')}>
          <Clock3 size={20} strokeWidth={1.75} aria-hidden="true" />
          <span><strong>{active ? 'Đang mở · ' + active.shift_code : 'Chưa mở ca'}</strong>
            <small>{shifts.sync?.stale ? 'Chưa đồng bộ đủ' : active?.current_staff_name_snapshot || 'Xem ca làm'}</small></span>
          {active && <b>Két {money(active.expected_cash_vnd)}</b>}{arrow}
        </button>
      )}
      <ShiftDetailSheet
        selected={selected}
        onClose={() => setSelected(null)}
        demoMode={demoMode}
        onReload={onRefresh}
        onApproved={async result => {
          setSelected(null);
          const code = selected?.shift_code || result.shift_id.slice(0, 8);
          const message = result.already_reviewed ? 'Ca ' + code + ' đã được duyệt trước đó.' : 'Đã duyệt ca ' + code + '.';
          setNotice(message);
          try {
            await onRefresh();
          } catch {
            setNotice(message + ' Chưa tải được danh sách mới. Hãy làm mới Tổng quan.');
            setOutdated(true);
          }
        }}
      />
    </div>
  );
}
