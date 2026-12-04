import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { loadRevenueReport, type RevenueReport } from './api';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const localDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const time = (epoch: number | null) => epoch === null ? 'Chưa có' : new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium',
}).format(epoch * 1000);
const backupLabel = (status: string) => ({
  NOT_CONFIGURED: 'Chưa cấu hình đích sao lưu', CONFIGURED_NO_BACKUP: 'Đã chọn đích, chưa có bản sao',
  BACKUP_FAILED: 'Lần sao lưu gần nhất thất bại', BACKUP_OK_SAME_OR_UNKNOWN_VOLUME: 'Bản sao hợp lệ; chưa tách ổ vật lý',
  BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED: 'Bản sao hợp lệ ở volume khác; ổ vật lý chưa xác minh',
}[status] ?? 'Chưa có trạng thái sao lưu');

export function RevenueDashboard({ mode }: { mode: 'overview' | 'sync' }) {
  const [period, setPeriod] = useState<RevenueReport['period']>('day');
  const [anchor, setAnchor] = useState(localDay);
  const [report, setReport] = useState<RevenueReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try { setReport(await loadRevenueReport(period, anchor)); }
    catch (failure) { setReport(null); setError(failure instanceof Error ? failure.message : 'Không thể tải báo cáo.'); }
    finally { setLoading(false); }
  }, [period, anchor]);
  useEffect(() => { void refresh(); }, [refresh]);

  const freshness = report?.freshness;
  return <div className="admin-revenue">
    <div className="admin-revenue-toolbar">
      <div className="admin-menu-tabs" role="group" aria-label="Kỳ báo cáo">
        {([['day', 'Hôm nay'], ['week', 'Tuần'], ['month', 'Tháng']] as const).map(([value, label]) =>
          <button key={value} type="button" aria-pressed={period === value} onClick={() => setPeriod(value)}>{label}</button>)}
      </div>
      <label className="admin-revenue-date">Ngày tham chiếu <input type="date" name="anchorDate" value={anchor} onChange={(event) => setAnchor(event.target.value)} /></label>
      <button className="admin-secondary-button" type="button" onClick={() => void refresh()} disabled={loading}>
        <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" /> Làm mới</button>
    </div>
    {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải số liệu doanh thu…</p>}
    {error && <div className="admin-inline-error" role="alert"><AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />{error}</div>}
    {report && freshness && <>
      {freshness.stale && <div className="admin-notice" role="status"><AlertTriangle size={20} strokeWidth={1.75} aria-hidden="true" />
        <div><strong>Số liệu Cloud có thể chưa đầy đủ</strong><p>
          {freshness.unknown_device_count > 0 ? `${freshness.unknown_device_count} thiết bị chưa báo trạng thái. ` : ''}
          {freshness.pending_count > 0 ? `${freshness.pending_count} đơn còn chờ gửi. ` : ''}
          {freshness.failed_count > 0 ? `${freshness.failed_count} đơn gửi lỗi. ` : ''}
          {freshness.conflict_count > 0 ? `${freshness.conflict_count} xung đột cần xử lý. ` : ''}
          Nếu POS mất kết nối, cảnh báo có thể trễ tối đa {freshness.stale_after_seconds} giây sau lần báo cuối.
        </p></div></div>}
      {mode === 'overview' && <>
        <p className="admin-revenue-caption">Theo ngày kinh doanh Việt Nam: {report.start_date} đến trước {report.end_date_exclusive}. Chỉ gồm đơn đã đồng bộ từ POS.</p>
        <div className="admin-revenue-cards">
          <section className="admin-revenue-card"><h2>Doanh thu thuần</h2><strong>{money(report.metrics.net_sales_vnd)}</strong><p>Doanh thu gộp {money(report.metrics.gross_sales_vnd)} trừ hoàn tiền {money(report.metrics.refunds_vnd)}</p></section>
          <section className="admin-revenue-card"><h2>Tiền mặt đã bán</h2><strong>{money(report.metrics.cash_sales_vnd)}</strong><p>{report.metrics.paid_count} đơn đã ghi nhận</p></section>
          <section className="admin-revenue-card"><h2>Chuyển khoản xác nhận</h2><strong>{money(report.metrics.transfer_sales_vnd)}</strong><p>Chỉ tính giao dịch QR đã xác nhận và đồng bộ</p></section>
          <section className="admin-revenue-card"><h2>Hoàn tiền</h2><strong>{money(report.metrics.refunds_vnd)}</strong><p>{report.metrics.refund_count} lần hoàn tiền</p></section>
        </div>
      </>}
      <section className="admin-section" aria-labelledby="sync-status-heading"><div className="admin-section-heading"><h2 id="sync-status-heading">Tình trạng đồng bộ</h2>
        <span className={freshness.stale ? 'admin-state-warning' : 'admin-status-tag'}>{freshness.stale ? 'Cần kiểm tra' : 'Báo cáo thiết bị mới'}</span></div>
        <dl className="admin-detail-list">
          <div><dt>Thiết bị hoạt động</dt><dd className="tabular-nums">{freshness.device_count}</dd></div>
          <div><dt>Chờ đồng bộ / lỗi / xung đột</dt><dd className="tabular-nums">{freshness.pending_count} / {freshness.failed_count} / {freshness.conflict_count}</dd></div>
          <div><dt>Lần thiết bị báo trạng thái</dt><dd>{time(freshness.last_reported_at_epoch)}</dd></div>
          <div><dt>Đơn Cloud nhận gần nhất</dt><dd>{time(freshness.last_accepted_at_epoch)}</dd></div>
        </dl>
      </section>
      {mode === 'sync' && <section className="admin-section" aria-labelledby="backup-status-heading">
        <div className="admin-section-heading"><h2 id="backup-status-heading">Sao lưu và phục hồi</h2>
          <span className={(freshness.backup_warning_count ?? 0) > 0 ? 'admin-state-warning' : 'admin-status-tag'}>
            {(freshness.backup_warning_count ?? 0) > 0 ? 'Cần kiểm tra' : 'Chưa xác minh ổ rời'}</span></div>
        <p className="admin-revenue-caption">Sao lưu Cloud (R2): chưa cấu hình. POS vẫn bán bình thường khi mất mạng.</p>
        {(freshness.devices?.length ?? 0) === 0 && <p className="admin-table-state">Chưa có thiết bị báo tình trạng sao lưu.</p>}
        {freshness.devices?.map((device) => <div key={device.device_id} className="admin-notice" role="status">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" /><div><strong>{device.device_id}: {backupLabel(device.backup_status)}</strong>
            <p>Lần sao lưu: {time(device.backup_last_at_epoch)}. Lần thiết bị báo: {time(device.reported_at_epoch)}.
              {device.backup_same_volume === true ? ' Bản sao cùng phân vùng có rủi ro khi hỏng ổ đĩa.' : ' Cần xác minh ổ đĩa rời thứ hai.'}</p></div>
        </div>)}
      </section>}
    </>}
  </div>;
}
