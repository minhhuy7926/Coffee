import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { loadRevenueReport, type RevenueReport } from './api';
import { SYNTHETIC_REVENUE } from './demoFixtures';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const localDay = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const time = (epoch: number | null) =>
  epoch === null
    ? 'Chưa có'
    : new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(epoch * 1000);
const backupLabel = (status: string) =>
  ({
    NOT_CONFIGURED: 'Chưa cấu hình sao lưu',
    CONFIGURED_NO_BACKUP: 'Chưa có bản sao lưu',
    BACKUP_FAILED: 'Sao lưu gần nhất lỗi',
    BACKUP_OK_SAME_OR_UNKNOWN_VOLUME: 'Đã sao lưu (cùng ổ đĩa)',
    BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED: 'Đã sao lưu (khác volume)',
  }[status] ?? 'Chưa có trạng thái');

export function RevenueDashboard({ mode, demoMode = false }: { mode: 'overview' | 'sync'; demoMode?: boolean }) {
  const [period, setPeriod] = useState<RevenueReport['period']>('day');
  const [anchor, setAnchor] = useState(localDay);
  const [report, setReport] = useState<RevenueReport | null>(demoMode ? SYNTHETIC_REVENUE : null);
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (demoMode) {
      setReport(SYNTHETIC_REVENUE);
      setLoading(false);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      setReport(await loadRevenueReport(period, anchor));
    } catch (failure) {
      setReport(null);
      setError(failure instanceof Error ? failure.message : 'Không thể tải trạng thái.');
    } finally {
      setLoading(false);
    }
  }, [anchor, demoMode, period]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const freshness = report?.freshness;

  return (
    <div className="admin-revenue">
      {mode === 'overview' ? (
        <div className="admin-revenue-toolbar">
          <div className="admin-menu-tabs" role="group" aria-label="Kỳ báo cáo">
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
          <input
            type="date"
            name="anchorDate"
            aria-label="Ngày tham chiếu"
            className="admin-date-input"
            value={anchor}
            onChange={(event) => setAnchor(event.target.value)}
          />
          <button
            className="admin-secondary-button admin-icon-button"
            type="button"
            aria-label="Làm mới"
            onClick={() => void refresh()}
            disabled={loading}
          >
            <RefreshCw size={17} strokeWidth={1.75} className={loading ? 'admin-spin' : undefined} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="admin-toolbar-row">
          <span className="admin-revenue-caption">Trạng thái đồng bộ từ máy POS</span>
          <button className="admin-secondary-button" type="button" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw size={16} strokeWidth={1.75} className={loading ? 'admin-spin' : undefined} aria-hidden="true" />{' '}
            Làm mới
          </button>
        </div>
      )}

      {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải…</p>}
      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {report && freshness && (
        <>
          {freshness.stale && (
            <div className="admin-notice admin-notice--compact" role="status">
              <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
              <div>
                <strong>Chưa đồng bộ đủ</strong>
                <p>
                  {freshness.pending_count} chờ gửi · {freshness.failed_count} lỗi · {freshness.conflict_count} xung đột
                </p>
              </div>
            </div>
          )}

          {mode === 'overview' && (
            <div className="admin-revenue-cards">
              <section className="admin-revenue-card">
                <h2>Doanh thu thuần</h2>
                <strong>{money(report.metrics.net_sales_vnd)}</strong>
                <p>Hoàn {money(report.metrics.refunds_vnd)}</p>
              </section>
              <section className="admin-revenue-card">
                <h2>Tiền mặt</h2>
                <strong>{money(report.metrics.cash_sales_vnd)}</strong>
                <p>{report.metrics.paid_count} đơn</p>
              </section>
              <section className="admin-revenue-card">
                <h2>QR xác nhận</h2>
                <strong>{money(report.metrics.transfer_sales_vnd)}</strong>
              </section>
              <section className="admin-revenue-card">
                <h2>Hoàn tiền</h2>
                <strong>{money(report.metrics.refunds_vnd)}</strong>
                <p>{report.metrics.refund_count} lần</p>
              </section>
            </div>
          )}

          {mode === 'sync' && (
            <div className="admin-compact-stats">
              <section className="admin-revenue-card">
                <h2>Thiết bị POS</h2>
                <strong className="tabular-nums">{freshness.device_count} thiết bị</strong>
                <p>Nhận đơn {time(freshness.last_accepted_at_epoch)}</p>
              </section>
              <section className="admin-revenue-card">
                <h2>Hàng đợi đồng bộ</h2>
                <strong className="tabular-nums">
                  {freshness.pending_count + freshness.failed_count + freshness.conflict_count} mục
                </strong>
                <p>{freshness.stale ? 'Cần kiểm tra' : 'Đã khớp dữ liệu'}</p>
              </section>
            </div>
          )}

          <section className="admin-section" aria-labelledby="sync-status-heading">
            <div className="admin-section-heading">
              <h2 id="sync-status-heading">Đồng bộ POS</h2>
              <span className={freshness.stale ? 'admin-state-warning' : 'admin-status-tag'}>
                {freshness.stale ? 'Cần kiểm tra' : 'Ổn định'}
              </span>
            </div>
            <dl className="admin-detail-list">
              <div>
                <dt>Thiết bị hoạt động</dt>
                <dd className="tabular-nums">{freshness.device_count}</dd>
              </div>
              <div>
                <dt>Chờ gửi / lỗi / xung đột</dt>
                <dd className="tabular-nums">
                  {freshness.pending_count} / {freshness.failed_count} / {freshness.conflict_count}
                </dd>
              </div>
              <div>
                <dt>Báo trạng thái gần nhất</dt>
                <dd>{time(freshness.last_reported_at_epoch)}</dd>
              </div>
              <div>
                <dt>Nhận đơn gần nhất</dt>
                <dd>{time(freshness.last_accepted_at_epoch)}</dd>
              </div>
            </dl>
          </section>

          {mode === 'sync' && (
            <section className="admin-section" aria-labelledby="backup-status-heading">
              <div className="admin-section-heading">
                <h2 id="backup-status-heading">Sao lưu máy POS</h2>
                <span className={(freshness.backup_warning_count ?? 0) > 0 ? 'admin-state-warning' : 'admin-status-tag'}>
                  {(freshness.backup_warning_count ?? 0) > 0 ? 'Cần kiểm tra' : 'Ổn định'}
                </span>
              </div>
              {(freshness.devices?.length ?? 0) === 0 ? (
                <p className="admin-table-state">Chưa có thiết bị báo trạng thái sao lưu.</p>
              ) : (
                <dl className="admin-detail-list">
                  {freshness.devices?.map((device) => (
                    <div key={device.device_id}>
                      <dt>{device.device_id}</dt>
                      <dd>
                        {backupLabel(device.backup_status)} · {time(device.backup_last_at_epoch)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}