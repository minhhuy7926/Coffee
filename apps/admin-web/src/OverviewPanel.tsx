import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpRight, RefreshCw } from 'lucide-react';
import {
  loadAdminCostsSummary,
  loadAdminShifts,
  loadRevenueReport,
  type AdminConfig,
  type AdminCostsSummary,
  type AdminShiftsResponse,
  type RevenueReport,
} from './api';
import { SYNTHETIC_COSTS, SYNTHETIC_REVENUE, SYNTHETIC_SHIFTS } from './demoFixtures';

export type AdminNavTarget = 'overview' | 'orders' | 'shifts' | 'menu' | 'tables' | 'ingredients' | 'promotions' | 'costs' | 'sync';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;

const localDay = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const formatTime = (epoch: number | null) =>
  epoch === null
    ? 'Chưa có'
    : new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(epoch * 1000);

export function OverviewPanel({
  config,
  onNavigate,
  demoMode = false,
}: {
  config: AdminConfig | null;
  onNavigate: (target: AdminNavTarget) => void;
  demoMode?: boolean;
}) {
  const [period, setPeriod] = useState<RevenueReport['period']>('day');
  const [anchor, setAnchor] = useState(demoMode ? '2026-03-15' : localDay);
  const [revenue, setRevenue] = useState<RevenueReport | null>(demoMode ? SYNTHETIC_REVENUE : null);
  const [shifts, setShifts] = useState<AdminShiftsResponse | null>(demoMode ? SYNTHETIC_SHIFTS : null);
  const [costs, setCosts] = useState<AdminCostsSummary | null>(demoMode ? SYNTHETIC_COSTS : null);
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (demoMode) {
      setRevenue(SYNTHETIC_REVENUE);
      setShifts(SYNTHETIC_SHIFTS);
      setCosts(SYNTHETIC_COSTS);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [revRes, shiftRes, costRes] = await Promise.allSettled([
        loadRevenueReport(period, anchor),
        loadAdminShifts(),
        loadAdminCostsSummary(anchor.slice(0, 7)),
      ]);
      if (revRes.status === 'fulfilled') setRevenue(revRes.value);
      else {
        setRevenue(null);
        setError(revRes.reason instanceof Error ? revRes.reason.message : 'Không thể tải báo cáo doanh thu.');
      }
      setShifts(shiftRes.status === 'fulfilled' ? shiftRes.value : null);
      setCosts(costRes.status === 'fulfilled' ? costRes.value : null);
    } finally {
      setLoading(false);
    }
  }, [anchor, demoMode, period]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const freshness = revenue?.freshness;
  const openShift = shifts?.open_shift ?? null;
  const openVariance = openShift ? openShift.opening_variance_vnd : 0;

  return (
    <div className="admin-stack">
      <div className="admin-revenue-toolbar">
        <div className="admin-menu-tabs" role="group" aria-label="Kỳ báo cáo tổng quan">
          {([
            ['day', 'Hôm nay'],
            ['week', 'Tuần'],
            ['month', 'Tháng'],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={period === value} onClick={() => setPeriod(value)}>
              {label}
            </button>
          ))}
        </div>
        <label className="admin-revenue-date">
          Ngày tham chiếu
          <input type="date" name="anchorDate" value={anchor} onChange={(e) => setAnchor(e.target.value)} />
        </label>
        <button className="admin-secondary-button" type="button" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" /> Làm mới
        </button>
      </div>

      {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tổng hợp số liệu vận hành…</p>}
      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          {error}
        </div>
      )}

      {freshness?.stale && (
        <div className="admin-notice" role="status">
          <AlertTriangle size={20} strokeWidth={1.75} aria-hidden="true" />
          <div>
            <strong>Số liệu Cloud có thể chưa đầy đủ</strong>
            <p>
              {freshness.unknown_device_count > 0 ? `${freshness.unknown_device_count} thiết bị chưa báo trạng thái. ` : ''}
              {freshness.pending_count > 0 ? `${freshness.pending_count} sự kiện chờ đồng bộ. ` : ''}
              {freshness.failed_count > 0 ? `${freshness.failed_count} sự kiện lỗi. ` : ''}
              {freshness.conflict_count > 0 ? `${freshness.conflict_count} xung đột cần xử lý. ` : ''}
              Nếu POS mất kết nối, cảnh báo có thể trễ tối đa {freshness.stale_after_seconds} giây.
            </p>
          </div>
        </div>
      )}

      {costs?.source?.stale && (
        <div className="admin-notice" role="status">
          <AlertTriangle size={20} strokeWidth={1.75} aria-hidden="true" />
          <div>
            <strong>Dữ liệu chi phí mẫu đã cũ</strong>
            <p>Lần đồng bộ gần nhất lỗi hoặc quá 24 giờ. Kiểm tra trong mục Chi phí & lợi nhuận.</p>
          </div>
        </div>
      )}

      {revenue && (
        <div className="admin-kpi-grid">
          <button type="button" className="admin-kpi-card" onClick={() => onNavigate('orders')}>
            <div className="admin-kpi-card__head">
              <span>Doanh thu thuần</span>
              <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </div>
            <strong>{money(revenue.metrics.net_sales_vnd)}</strong>
            <p>
              Gộp {money(revenue.metrics.gross_sales_vnd)} − Hoàn {money(revenue.metrics.refunds_vnd)} ({revenue.metrics.paid_count} đơn)
            </p>
            <small>
              Kỳ {revenue.start_date} · Nguồn: Đã đồng bộ từ POS · Cập nhật {formatTime(revenue.freshness.last_accepted_at_epoch)}
            </small>
          </button>

          <button type="button" className="admin-kpi-card" onClick={() => onNavigate('orders')}>
            <div className="admin-kpi-card__head">
              <span>Tiền mặt / Chuyển khoản QR</span>
              <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </div>
            <strong>
              {money(revenue.metrics.cash_sales_vnd)} / {money(revenue.metrics.transfer_sales_vnd)}
            </strong>
            <p>Hoàn tiền: {money(revenue.metrics.refunds_vnd)} ({revenue.metrics.refund_count} sự kiện)</p>
            <small>Chỉ tính giao dịch tiền mặt &amp; chuyển khoản QR đã đồng bộ từ POS</small>
          </button>

          <button type="button" className="admin-kpi-card" onClick={() => onNavigate('shifts')}>
            <div className="admin-kpi-card__head">
              <span>Ca đang mở &amp; chênh lệch két</span>
              <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </div>
            <strong>{openShift ? `${openShift.shift_code || 'CA'} · ${openShift.current_staff_name_snapshot || 'Đang trực'}` : 'Chưa có ca mở'}</strong>
            <p>
              {openShift
                ? `Kỳ vọng két ${money(openShift.expected_cash_vnd)} · Lệch đầu ca ${openVariance > 0 ? '+' : ''}${money(openVariance)}`
                : 'Chưa có ca mở được POS đồng bộ lên Cloud.'}
            </p>
            <small>
              {(shifts?.review_pending_count ?? 0) > 0
                ? `${shifts?.review_pending_count} ca gắn cờ CẦN ADMIN DUYỆT`
                : 'Nguồn: Đồng bộ ca từ máy POS'}
            </small>
          </button>

          <button type="button" className="admin-kpi-card" onClick={() => onNavigate('costs')}>
            <div className="admin-kpi-card__head">
              <span>Chi phí đã nhập &amp; Lợi nhuận tạm tính</span>
              <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true" />
            </div>
            <strong>
              {costs ? money(costs.provisional_profit.provisional_profit_vnd) : 'Chưa có dữ liệu'}
            </strong>
            <p>
              {costs
                ? `Chi phí kỳ ${money(costs.totals.included_operating_cost_vnd)} · Tài sản tách riêng ${money(costs.totals.asset_multi_period_vnd)}`
                : 'Chưa đồng bộ chi phí từ bảng mẫu.'}
            </p>
            <small>
              {costs
                ? `TẠM TÍNH · Bảng chi phí mẫu (${costs.source.connection_status}) · ${formatTime(costs.source.last_synced_at_epoch)}`
                : 'Dữ liệu mẫu (Tạm tính) · Không phải số kiểm toán'}
            </small>
          </button>
        </div>
      )}

      <div className="admin-split-layout">
        <section className="admin-section" aria-labelledby="sync-overview-heading">
          <div className="admin-section-heading">
            <h2 id="sync-overview-heading">Cảnh báo đồng bộ & sao lưu</h2>
            <button type="button" className="admin-secondary-button" onClick={() => onNavigate('sync')}>
              Xem chi tiết
            </button>
          </div>
          {freshness ? (
            <dl className="admin-detail-list">
              <div>
                <dt>Thiết bị hoạt động</dt>
                <dd className="tabular-nums">{freshness.device_count}</dd>
              </div>
              <div>
                <dt>Chờ đồng bộ / Lỗi / Xung đột</dt>
                <dd className="tabular-nums">
                  {freshness.pending_count} / {freshness.failed_count} / {freshness.conflict_count}
                </dd>
              </div>
              <div>
                <dt>Cảnh báo sao lưu</dt>
                <dd className="tabular-nums">{freshness.backup_warning_count ?? 0} thiết bị cần kiểm tra</dd>
              </div>
              <div>
                <dt>Lần thiết bị báo gần nhất</dt>
                <dd>{formatTime(freshness.last_reported_at_epoch)}</dd>
              </div>
            </dl>
          ) : (
            <p className="admin-table-state">Chưa nhận được trạng thái đồng bộ từ Cloud.</p>
          )}
        </section>

        <section className="admin-section" aria-labelledby="connection-heading">
          <div className="admin-section-heading">
            <h2 id="connection-heading">Kết nối hệ thống</h2>
            <span className="admin-status-tag">
              {demoMode
                ? 'Chế độ xem mẫu'
                : loading
                  ? 'Đang kiểm tra…'
                  : !error && revenue
                    ? 'Đã kết nối'
                    : 'Chưa xác nhận'}
            </span>
          </div>
          <dl className="admin-detail-list">
            <div>
              <dt>Môi trường</dt>
              <dd>{config?.mode === 'development' ? 'Phát triển (không phải sản xuất)' : config?.mode ?? '—'}</dd>
            </div>
            <div>
              <dt>Đồng bộ Cloud</dt>
              <dd>{config?.cloud_sync_enabled ? 'Đang bật' : 'Chưa bật đồng bộ tự động'}</dd>
            </div>
            <div>
              <dt>Nguồn chi phí thử nghiệm</dt>
              <dd>{costs?.source.connection_label ?? 'Chưa kết nối Google Sheets'}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
