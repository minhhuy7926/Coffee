import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, BookOpen, Download, Printer, Search } from 'lucide-react';
import { fetchLedgerCsv, loadLedgerReport, type LedgerReport, type LedgerReportFilter } from './api';
import { SYNTHETIC_LEDGER } from './demoFixtures';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const localDay = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const initial = (): LedgerReportFilter => ({ from: localDay(), to: localDay(), method: 'ALL', shift: '' });

export function LedgerReports({ demoMode = false }: { demoMode?: boolean }) {
  const [draft, setDraft] = useState<LedgerReportFilter>(() => (demoMode ? SYNTHETIC_LEDGER.filter : initial()));
  const [filter, setFilter] = useState<LedgerReportFilter>(() => (demoMode ? SYNTHETIC_LEDGER.filter : initial()));
  const [report, setReport] = useState<LedgerReport | null>(demoMode ? SYNTHETIC_LEDGER : null);
  const [loading, setLoading] = useState(!demoMode);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (demoMode) {
      const filteredRows = SYNTHETIC_LEDGER.rows.filter((row) => {
        if (filter.method !== 'ALL' && row.method !== filter.method) return false;
        const shiftQuery = filter.shift.trim().toLowerCase();
        if (shiftQuery && !row.shift_id.toLowerCase().includes(shiftQuery)) return false;
        return true;
      });
      setReport({
        ...SYNTHETIC_LEDGER,
        filter,
        rows: filteredRows,
        totals: {
          sales_vnd: filteredRows.reduce((sum, row) => sum + row.sales_vnd, 0),
          refunds_vnd: filteredRows.reduce((sum, row) => sum + row.refunds_vnd, 0),
          net_vnd: filteredRows.reduce((sum, row) => sum + row.net_vnd, 0),
          paid_count: filteredRows.reduce((sum, row) => sum + row.paid_count, 0),
          refund_count: filteredRows.reduce((sum, row) => sum + row.refund_count, 0),
        },
      });
      setLoading(false);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      setReport(await loadLedgerReport(filter));
    } catch (failure) {
      setReport(null);
      setError(failure instanceof Error ? failure.message : 'Không thể tải báo cáo.');
    } finally {
      setLoading(false);
    }
  }, [demoMode, filter]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilter({ ...draft });
  }

  async function downloadCsv() {
    if (!report || exporting) return;
    setExporting(true);
    setError('');
    try {
      const blob = await fetchLedgerCsv(report.filter);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `brewpos-ledger-${report.filter.from}-${report.filter.to}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể xuất CSV.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="admin-ledger-report">
      <form className="admin-filter-drawer admin-report-filters" onSubmit={apply}>
        <label>
          Từ ngày
          <input
            type="date"
            name="reportFrom"
            value={draft.from}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })}
            required
          />
        </label>
        <label>
          Đến ngày
          <input
            type="date"
            name="reportTo"
            value={draft.to}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })}
            required
          />
        </label>
        <label>
          Phương thức
          <select
            name="reportMethod"
            value={draft.method}
            onChange={(event) => setDraft({ ...draft, method: event.target.value as LedgerReportFilter['method'] })}
          >
            <option value="ALL">Tất cả</option>
            <option value="CASH">Tiền mặt</option>
            <option value="BANK_TRANSFER_QR">QR</option>
          </select>
        </label>
        <label>
          Mã ca
          <input
            type="text"
            name="reportShift"
            autoComplete="off"
            spellCheck={false}
            value={draft.shift}
            onChange={(event) => setDraft({ ...draft, shift: event.target.value })}
            placeholder="Tất cả ca…"
          />
        </label>
        <div className="admin-filter-drawer__actions">
          <button type="submit" className="admin-primary-button">
            <Search size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Xem</span>
          </button>
        </div>
      </form>

      {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải sổ cái…</p>}
      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {report && !loading && (
        <section className="admin-section admin-report-print" aria-label="Báo cáo doanh thu">
          <div className="admin-section-heading">
            <h2>
              Sổ cái · {report.filter.from} → {report.filter.to}
            </h2>
          </div>

          {report.freshness.stale && (
            <div className="admin-notice admin-notice--compact" role="status">
              <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
              <div>
                <strong>Số liệu có thể chưa đầy đủ</strong>
                <p>
                  {report.freshness.pending_count} chờ gửi · {report.freshness.failed_count} lỗi ·{' '}
                  {report.freshness.conflict_count} xung đột
                </p>
              </div>
            </div>
          )}

          <div className="admin-compact-stats admin-report-totals">
            <div className="admin-revenue-card">
              <h2>Doanh thu bán</h2>
              <strong>{money(report.totals.sales_vnd)}</strong>
            </div>
            <div className="admin-revenue-card">
              <h2>Hoàn tiền</h2>
              <strong>{money(report.totals.refunds_vnd)}</strong>
            </div>
            <div className="admin-revenue-card">
              <h2>Doanh thu thuần</h2>
              <strong>{money(report.totals.net_vnd)}</strong>
            </div>
            <div className="admin-revenue-card">
              <h2>Giao dịch</h2>
              <strong>{report.totals.paid_count}</strong>
              {report.totals.refund_count > 0 && <p>{report.totals.refund_count} hoàn</p>}
            </div>
          </div>

          {report.rows.length === 0 ? (
            <div className="admin-empty-state">
              <BookOpen size={28} strokeWidth={1.75} aria-hidden="true" />
              <strong>Không có giao dịch trong khoảng đã chọn</strong>
              <p>Thử mở rộng khoảng ngày hoặc bỏ lọc theo mã ca.</p>
            </div>
          ) : (
            <div className="admin-ios-list">
              {report.rows.map((row) => (
                <div key={`${row.business_date}:${row.method}:${row.shift_id}`} className="admin-ios-row admin-ios-row--static">
                  <div className="admin-ios-row__main">
                    <div className="admin-ios-row__title-line">
                      <strong className="tabular-nums">{row.business_date}</strong>
                      <span className={row.method === 'CASH' ? 'admin-state-active' : 'admin-state-hidden'}>
                        {row.method === 'CASH' ? 'Tiền mặt' : 'QR'}
                      </span>
                    </div>
                    <div className="admin-ios-row__sub">
                      <span>{row.shift_id || 'Tất cả ca'}</span>
                      <span>·</span>
                      <span className="tabular-nums">{row.paid_count} đơn</span>
                      {row.refunds_vnd > 0 && (
                        <>
                          <span>·</span>
                          <span className="tabular-nums admin-text-warning">Hoàn {money(row.refunds_vnd)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="admin-ios-row__aside">
                    <strong className="tabular-nums">{money(row.net_vnd)}</strong>
                    <span className="admin-ios-row__sub tabular-nums">Bán {money(row.sales_vnd)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="admin-report-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={() => void downloadCsv()}
              disabled={exporting || demoMode}
            >
              <Download size={16} strokeWidth={1.75} aria-hidden="true" />
              {exporting ? 'Đang xuất…' : 'Xuất CSV'}
            </button>
            <button type="button" className="admin-secondary-button" onClick={() => window.print()}>
              <Printer size={16} strokeWidth={1.75} aria-hidden="true" /> In / PDF
            </button>
          </div>
        </section>
      )}
    </div>
  );
}