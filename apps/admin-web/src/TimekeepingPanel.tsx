import { useMemo, useState } from 'react';
import { AlertTriangle, Download, Search } from 'lucide-react';
import { loadAdminTimekeeping, type AdminTimekeepingResponse } from './api';
import { SYNTHETIC_SHIFTS } from './demoFixtures';
import { buildTimekeepingReport, timekeepingCsv } from './timekeeping';
import { PayrollDraftsPanel } from './PayrollDraftsPanel';

const currentMonth = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 7);
const hours = (seconds: number) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(seconds / 3600);

export function TimekeepingPanel({ demoMode = false }: { demoMode?: boolean }) {
  const [month, setMonth] = useState(demoMode ? '2026-03' : currentMonth);
  const [data, setData] = useState<AdminTimekeepingResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const report = useMemo(() => data ? buildTimekeepingReport(data.shifts) : null, [data]);
  const rows = useMemo(() => {
    const byStaff = new Map<string, { name: string; seconds: number; shifts: Set<string> }>();
    for (const interval of report?.intervals ?? []) {
      if (interval.month !== data?.month) continue;
      const row = byStaff.get(interval.staffId) ?? { name: interval.staffName, seconds: 0, shifts: new Set<string>() };
      row.seconds += interval.seconds;
      row.shifts.add(interval.shiftId);
      byStaff.set(interval.staffId, row);
    }
    return [...byStaff.entries()].map(([id, value]) => ({ id, ...value })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [data?.month, report]);

  async function load() {
    if (loading) return;
    setLoading(true);
    setError('');
    setData(null);
    try {
      if (demoMode) {
        setData({ month, shifts: SYNTHETIC_SHIFTS.shifts, sync: SYNTHETIC_SHIFTS.sync, complete: true });
      } else {
        setData(await loadAdminTimekeeping(month));
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể tải giờ trực.');
    } finally {
      setLoading(false);
    }
  }

  function exportCsv() {
    if (!data || !report || data.sync.stale || report.excludedShiftIds.length > 0 || rows.length === 0) return;
    const blob = new Blob([timekeepingCsv(report, data.month)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `brewpos-gio-truc-${data.month}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const incomplete = Boolean(data?.sync.stale || report?.excludedShiftIds.length || data?.complete !== true);
  return <div className="admin-stack"><section className="admin-section" aria-labelledby="timekeeping-heading">
    <div className="admin-section-heading"><h2 id="timekeeping-heading">Giờ trực theo ca</h2></div>
    <p className="admin-revenue-caption">Tổng hợp từ giờ mở, bàn giao và chốt ca đã nhận trên Cloud. Đây là dữ liệu đối chiếu công; hãy so với sổ ca tại POS trước khi chốt lương vì Cloud không thể biết ca còn nằm trên máy đang offline.</p>
    <div className="admin-orders-filters admin-report-filters">
      <label>Tháng <input type="month" name="timekeepingMonth" autoComplete="off" min="2000-01" max="2099-12" value={month} onChange={(event) => { setMonth(event.target.value); setData(null); }} /></label>
      <button className="admin-secondary-button" type="button" onClick={() => void load()} disabled={loading || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)}>
        <Search size={16} strokeWidth={1.75} aria-hidden="true" /> {loading ? 'Đang tải…' : 'Xem giờ trực'}
      </button>
    </div>
    {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải ca đã chốt trong tháng…</p>}
    {error && <div className="admin-inline-error" role="alert"><AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />{error}</div>}
    {data && report && <>
      {incomplete && <div className="admin-notice" role="status"><AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" /><div>
        <strong>Chưa đủ dữ liệu để chốt công</strong>
        <p>{report.excludedShiftIds.length} ca thiếu định danh hoặc mốc thời gian hợp lệ; {data.sync.stale ? 'POS còn dữ liệu chờ đồng bộ.' : 'Trạng thái đồng bộ hiện tại không báo chậm.'} Kiểm tra lịch sử ca trước khi xuất.</p>
      </div></div>}
      {rows.length === 0 ? <p className="admin-table-state">Chưa có giờ trực hợp lệ trong tháng đã chọn. Hãy chốt ca và đồng bộ từ máy POS.</p>
        : <div className="admin-table-scroll"><table className="admin-menu-table"><thead><tr>
          <th scope="col">Nhân viên</th><th scope="col">Mã nhân viên</th><th scope="col" className="admin-col-num">Số ca</th><th scope="col" className="admin-col-num">Giờ trực thực tế</th>
        </tr></thead><tbody>{rows.map((row) => <tr key={row.id}>
          <td data-label="Nhân viên">{row.name || 'Chưa có tên'}</td><td data-label="Mã nhân viên">{row.id}</td>
          <td data-label="Số ca" className="admin-col-num">{row.shifts.size}</td><td data-label="Giờ trực thực tế" className="admin-col-num">{hours(row.seconds)} giờ</td>
        </tr>)}</tbody></table></div>}
      <div className="admin-report-actions"><button className="admin-secondary-button" type="button" onClick={exportCsv} disabled={incomplete || rows.length === 0}>
        <Download size={16} strokeWidth={1.75} aria-hidden="true" /> Xuất CSV đối chiếu
      </button></div>
    </>}
  </section><PayrollDraftsPanel staff={rows.map((row) => ({ id: row.id, name: row.name }))} month={month} demoMode={demoMode} /></div>;
}
