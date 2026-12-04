import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Download, Printer, Search } from 'lucide-react';
import { fetchLedgerCsv, loadLedgerReport, type LedgerReport, type LedgerReportFilter } from './api';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const localDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const initial = (): LedgerReportFilter => ({ from: localDay(), to: localDay(), method: 'ALL', shift: '' });
const time = (epoch: number | null) => epoch === null ? 'Chưa có' : new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
}).format(epoch * 1000);

export function LedgerReports() {
  const [draft, setDraft] = useState<LedgerReportFilter>(initial);
  const [filter, setFilter] = useState<LedgerReportFilter>(initial);
  const [report, setReport] = useState<LedgerReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try { setReport(await loadLedgerReport(filter)); }
    catch (failure) { setReport(null); setError(failure instanceof Error ? failure.message : 'Không thể tải báo cáo.'); }
    finally { setLoading(false); }
  }, [filter]);
  useEffect(() => { void refresh(); }, [refresh]);

  function apply(event: FormEvent<HTMLFormElement>) { event.preventDefault(); setFilter({ ...draft }); }
  async function downloadCsv() {
    if (!report || exporting) return;
    setExporting(true); setError('');
    try {
      const blob = await fetchLedgerCsv(report.filter);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `brewpos-ledger-${report.filter.from}-${report.filter.to}.csv`;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Không thể xuất CSV.'); }
    finally { setExporting(false); }
  }

  return <div className="admin-ledger-report">
    <p className="admin-revenue-caption">Tổng hợp từ dữ liệu đã đồng bộ từ POS. Đơn chưa gửi lên Cloud sẽ không nằm trong báo cáo.</p>
    <form className="admin-orders-filters admin-report-filters" onSubmit={apply}>
      <label>Từ ngày <input type="date" name="reportFrom" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} required /></label>
      <label>Đến ngày <input type="date" name="reportTo" value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} required /></label>
      <label>Phương thức <select name="reportMethod" value={draft.method} onChange={(event) => setDraft({ ...draft, method: event.target.value as LedgerReportFilter['method'] })}>
        <option value="ALL">Tất cả</option><option value="CASH">Tiền mặt</option><option value="BANK_TRANSFER_QR">QR xác nhận</option>
      </select></label>
      <label>Mã ca <input type="text" name="reportShift" autoComplete="off" spellCheck={false} value={draft.shift} onChange={(event) => setDraft({ ...draft, shift: event.target.value })} placeholder="Tất cả ca…" /></label>
      <button type="submit" className="admin-secondary-button"><Search size={16} strokeWidth={1.75} aria-hidden="true" /> Xem báo cáo</button>
    </form>
    {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tổng hợp báo cáo doanh thu…</p>}
    {error && <div className="admin-inline-error" role="alert"><AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />{error}</div>}
    {report && !loading && <section className="admin-section admin-report-print" aria-label="Báo cáo doanh thu">
      <div className="admin-section-heading"><h2>Báo cáo doanh thu · {report.filter.from} đến {report.filter.to}</h2></div>
      <p>Phương thức: {report.filter.method === 'ALL' ? 'Tất cả' : report.filter.method === 'CASH' ? 'Tiền mặt' : 'QR đã xác nhận'} · Ca: {report.filter.shift || 'Tất cả'}</p>
      {report.freshness.stale && <div className="admin-notice" role="status"><AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" /><div><strong>Số liệu có thể chưa đầy đủ</strong><p>{report.freshness.pending_count} chờ gửi, {report.freshness.failed_count} lỗi, {report.freshness.conflict_count} xung đột. Lần thiết bị báo: {time(report.freshness.last_reported_at_epoch)}.</p></div></div>}
      {!report.freshness.stale && <p className="admin-revenue-caption">Lần thiết bị báo trạng thái: {time(report.freshness.last_reported_at_epoch)}.</p>}
      <div className="admin-revenue-cards admin-report-totals">
        <div className="admin-revenue-card"><h3>Doanh thu bán</h3><strong>{money(report.totals.sales_vnd)}</strong></div>
        <div className="admin-revenue-card"><h3>Hoàn tiền</h3><strong>{money(report.totals.refunds_vnd)}</strong></div>
        <div className="admin-revenue-card"><h3>Doanh thu thuần</h3><strong>{money(report.totals.net_vnd)}</strong></div>
        <div className="admin-revenue-card"><h3>Số giao dịch</h3><strong>{report.totals.paid_count}</strong><p>{report.totals.refund_count} sự kiện hoàn</p></div>
      </div>
      {report.rows.length === 0 ? <p className="admin-table-state">Không có sự kiện bán hoặc hoàn tiền trong khoảng đã chọn.</p>
        : <div className="admin-table-scroll"><table className="admin-menu-table admin-report-table"><thead><tr><th scope="col">Ngày</th><th scope="col">Phương thức</th><th scope="col">Ca</th><th scope="col" className="admin-col-num">Bán</th><th scope="col" className="admin-col-num">Hoàn</th><th scope="col" className="admin-col-num">Thuần</th><th scope="col" className="admin-col-num">Giao dịch</th></tr></thead><tbody>
          {report.rows.map((row) => <tr key={`${row.business_date}:${row.method}:${row.shift_id}`}>
            <td data-label="Ngày">{row.business_date}</td><td data-label="Phương thức">{row.method === 'CASH' ? 'Tiền mặt' : 'QR xác nhận'}</td>
            <td data-label="Ca">{row.shift_id || 'Không gắn ca'}</td><td data-label="Bán" className="admin-col-num">{money(row.sales_vnd)}</td>
            <td data-label="Hoàn" className="admin-col-num">{money(row.refunds_vnd)}</td><td data-label="Thuần" className="admin-col-num">{money(row.net_vnd)}</td>
            <td data-label="Giao dịch" className="admin-col-num">{row.paid_count}</td></tr>)}
        </tbody></table></div>}
      <p className="admin-revenue-caption">Tạo lúc {new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(report.generated_at))}. CSV chứa tối đa 5.000 sự kiện chi tiết; nếu vượt giới hạn hãy thu hẹp khoảng ngày.</p>
      <div className="admin-report-actions"><button type="button" className="admin-secondary-button" onClick={() => void downloadCsv()} disabled={exporting}>
        <Download size={16} strokeWidth={1.75} aria-hidden="true" />{exporting ? 'Đang xuất…' : 'Xuất CSV'}</button>
        <button type="button" className="admin-secondary-button" onClick={() => window.print()}><Printer size={16} strokeWidth={1.75} aria-hidden="true" /> In / lưu PDF</button></div>
    </section>}
  </div>;
}
