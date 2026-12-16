import { useMemo, useState } from 'react';
import { AlertTriangle, Clock, Download, Search } from 'lucide-react';
import { loadAdminTimekeeping, type AdminTimekeepingResponse } from './api';
import { SYNTHETIC_SHIFTS } from './demoFixtures';
import { buildTimekeepingReport, timekeepingCsv } from './timekeeping';

const currentMonth = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 7);
const hours = (seconds: number) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(seconds / 3600);

export function TimekeepingPanel({ demoMode = false }: { demoMode?: boolean }) {
  const [month, setMonth] = useState(demoMode ? '2026-03' : currentMonth);
  const [data, setData] = useState<AdminTimekeepingResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const report = useMemo(() => (data ? buildTimekeepingReport(data.shifts) : null), [data]);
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

  return (
    <section className="admin-section admin-stack" aria-labelledby="timekeeping-heading">
      <div className="admin-section-heading admin-section-heading--tight">
        <h2 id="timekeeping-heading">Chấm công theo ca</h2>
      </div>
      <div className="admin-costs-bar__top">
        <input
          type="month"
          aria-label="Tháng chấm công"
          name="timekeepingMonth"
          autoComplete="off"
          min="2000-01"
          max="2099-12"
          className="admin-date-input"
          value={month}
          onChange={(event) => {
            setMonth(event.target.value);
            setData(null);
          }}
        />
        <button
          className="admin-primary-button"
          type="button"
          onClick={() => void load()}
          disabled={loading || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)}
        >
          <Search size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>{loading ? 'Đang tải…' : 'Xem giờ trực'}</span>
        </button>
      </div>

      {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải ca đã chốt…</p>}
      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {data && report && (
        <>
          {incomplete && (
            <div className="admin-notice admin-notice--compact" role="status">
              <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
              <div>
                <strong>Chưa đủ dữ liệu để xuất công</strong>
                <p>
                  {report.excludedShiftIds.length > 0 ? `${report.excludedShiftIds.length} ca thiếu mốc giờ. ` : ''}
                  {data.sync.stale ? 'POS còn dữ liệu chờ đồng bộ.' : ''}
                </p>
              </div>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="admin-empty-state">
              <Clock size={28} strokeWidth={1.75} aria-hidden="true" />
              <strong>Chưa có giờ trực trong tháng đã chọn</strong>
              <p>Chọn tháng khác hoặc kiểm tra lại ca đã chốt trên POS.</p>
            </div>
          ) : (
            <div className="admin-ios-list">
              {rows.map((row) => (
                <div key={row.id} className="admin-ios-row admin-ios-row--static">
                  <div className="admin-ios-row__main">
                    <div className="admin-ios-row__title-line">
                      <strong>{row.name || row.id}</strong>
                    </div>
                    <div className="admin-ios-row__sub">
                      <span className="tabular-nums">{row.shifts.size} ca</span>
                    </div>
                  </div>
                  <div className="admin-ios-row__aside">
                    <strong className="tabular-nums">{hours(row.seconds)} giờ</strong>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="admin-report-actions">
            <button
              className="admin-secondary-button"
              type="button"
              onClick={exportCsv}
              disabled={incomplete || rows.length === 0}
            >
              <Download size={16} strokeWidth={1.75} aria-hidden="true" /> Xuất CSV
            </button>
          </div>
        </>
      )}
    </section>
  );
}