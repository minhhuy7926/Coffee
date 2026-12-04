import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import { loadAdminCostsSummary, syncAdminCosts, type AdminCostsSummary } from './api';
import { SYNTHETIC_COSTS } from './demoFixtures';
import { LedgerReports } from './LedgerReports';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;

const currentVnMonth = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}`;
};

const formatTime = (epoch: number | null) =>
  epoch === null
    ? 'Chưa có'
    : new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(epoch * 1000);

type CostTab = 'ingredients' | 'consumables' | 'assets' | 'salary' | 'history' | 'ledger';

export function CostsAndProfitPanel({ demoMode = false }: { demoMode?: boolean }) {
  const [month, setMonth] = useState(demoMode ? '2026-03' : currentVnMonth);
  const [tab, setTab] = useState<CostTab>('ingredients');
  const [data, setData] = useState<AdminCostsSummary | null>(demoMode ? SYNTHETIC_COSTS : null);
  const [loading, setLoading] = useState(!demoMode);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [syncNotice, setSyncNotice] = useState('');

  const refresh = useCallback(async (preserveError = false) => {
    if (demoMode) {
      setData(SYNTHETIC_COSTS);
      setLoading(false);
      return;
    }
    setLoading(true);
    if (!preserveError) setError('');
    try {
      setData(await loadAdminCostsSummary(month));
    } catch (failure) {
      setData(null);
      setError(failure instanceof Error ? failure.message : 'Không thể tải báo cáo chi phí.');
    } finally {
      setLoading(false);
    }
  }, [demoMode, month]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleSyncSheet() {
    if (demoMode) {
      setSyncNotice('Đang ở chế độ dữ liệu mẫu kiểm thử giao diện — không gọi Google Sheets thật.');
      return;
    }
    setSyncing(true);
    setError('');
    setSyncNotice('');
    try {
      const result = await syncAdminCosts();
      setSyncNotice(
        `Đã đồng bộ chỉ đọc từ bảng chi phí mẫu: ${result.row_count} dòng hợp lệ${
          result.error_count > 0 ? `, ${result.error_count} dòng lỗi cần kiểm tra` : ''
        }.`,
      );
      await refresh(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Đồng bộ Google Sheets thất bại.');
      await refresh(true);
    } finally {
      setSyncing(false);
    }
  }

  const ingredientItems = (data?.items ?? []).filter((i) => i.category === 'INGREDIENT');
  const consumableItems = (data?.items ?? []).filter((i) => i.category === 'CONSUMABLE');
  const assetItems = (data?.items ?? []).filter((i) => i.category === 'ASSET_MULTI_PERIOD');

  return (
    <div className="admin-stack">
      <div className="admin-notice" role="status">
        <FileSpreadsheet size={18} strokeWidth={1.75} aria-hidden="true" />
        <div>
          <strong>Nguồn chi phí: Bảng chi phí mẫu Google Sheet (Chỉ đọc · Tạm tính)</strong>
        </div>
      </div>

      <div className="admin-toolbar-row">
        <label className="admin-revenue-date">
          Tháng đối chiếu
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </label>

        {data && (
          <span
            className={
              data.source.connection_status === 'CONNECTED' && !data.source.stale
                ? 'admin-status-tag'
                : 'admin-state-warning'
            }
          >
            {data.source.connection_status === 'CONNECTED' && !data.source.stale ? (
              <CheckCircle2 size={14} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <AlertTriangle size={14} strokeWidth={1.75} aria-hidden="true" />
            )}{' '}
            {data.source.connection_label}
          </span>
        )}

        <div className="admin-toolbar-actions">
          <button
            type="button"
            className="admin-secondary-button"
            onClick={() => void refresh()}
            disabled={loading || syncing}
          >
            <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" /> Tải lại
          </button>
          <button
            type="button"
            className="admin-primary-button admin-menu-add"
            onClick={() => void handleSyncSheet()}
            disabled={syncing || loading}
          >
            <FileSpreadsheet size={16} strokeWidth={1.75} aria-hidden="true" />
            {syncing ? 'Đang đồng bộ…' : 'Đồng bộ chi phí'}
          </button>
        </div>
      </div>

      {syncNotice && <p className="admin-inline-success" role="status">{syncNotice}</p>}
      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          {error}
        </div>
      )}
      {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải tổng hợp chi phí & lợi nhuận tạm tính…</p>}

      {data && !loading && (
        <>
          {data.source.stale && (
            <div className="admin-notice" role="status">
              <AlertTriangle size={20} strokeWidth={1.75} aria-hidden="true" />
              <div>
                <strong>Dữ liệu chi phí đã cũ</strong>
                <p>
                  Lần đồng bộ gần nhất không thành công ({data.source.last_error_code || 'SYNC_FAILED'}) hoặc quá 24 giờ.
                  Hệ thống giữ nguyên ảnh chụp chi phí trước đó (đồng bộ lúc {formatTime(data.source.last_synced_at_epoch)}).
                </p>
              </div>
            </div>
          )}

          <div className="admin-revenue-cards">
            <section className="admin-revenue-card">
              <h2>Doanh thu thuần đã đồng bộ</h2>
              <strong>{money(data.provisional_profit.net_sales_vnd)}</strong>
              <p>Kỳ {data.month} · Chỉ tính đơn đã đồng bộ từ POS (trừ hoàn tiền).</p>
            </section>
            <section className="admin-revenue-card">
              <h2>Chi phí kỳ đã nhập (Dữ liệu mẫu)</h2>
              <strong>{money(data.totals.included_operating_cost_vnd)}</strong>
              <p>
                Nguyên liệu {money(data.totals.ingredient_purchases_vnd)} + Tiêu hao{' '}
                {money(data.totals.consumable_supplies_vnd)} + Lương tạm {money(data.totals.salary_net_payable_vnd)}.
              </p>
            </section>
            <section className="admin-revenue-card">
              <h2>Đồ dùng / tài sản nhiều kỳ (tách riêng)</h2>
              <strong>{money(data.totals.asset_multi_period_vnd)}</strong>
              <p>Máy móc, bàn ghế, thiết bị bền — KHÔNG trừ thẳng vào lợi nhuận tạm tính kỳ này.</p>
            </section>
            <section className="admin-revenue-card admin-card-highlight">
              <h2>Lợi nhuận tạm tính (thử nghiệm)</h2>
              <strong>{money(data.provisional_profit.provisional_profit_vnd)}</strong>
              <p>
                Cập nhật chi phí: {formatTime(data.source.last_synced_at_epoch)}. Chưa gồm tồn kho, BOM, khấu hao, mặt bằng.
              </p>
            </section>
          </div>

          <section className="admin-section" aria-labelledby="profit-formula-heading">
            <div className="admin-section-heading">
              <h2 id="profit-formula-heading">
                <Wallet size={18} strokeWidth={1.75} aria-hidden="true" /> Phân biệt Doanh thu · Dòng tiền · Lợi nhuận tạm tính
              </h2>
              <span className="admin-state-warning">Số liệu tạm tính · Chưa kiểm toán</span>
            </div>
            <p className="admin-revenue-caption">
              <strong>Công thức:</strong> {data.provisional_profit.formula_label}
            </p>
            <ul className="admin-disclaimer-list">
              {data.provisional_profit.excluded_notes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </section>

          <div className="admin-menu-tabs" role="group" aria-label="Nhóm chi phí và báo cáo">
            <button type="button" aria-pressed={tab === 'ingredients'} onClick={() => setTab('ingredients')}>
              Nguyên liệu ({ingredientItems.length})
            </button>
            <button type="button" aria-pressed={tab === 'consumables'} onClick={() => setTab('consumables')}>
              Đồ tiêu hao ({consumableItems.length})
            </button>
            <button type="button" aria-pressed={tab === 'assets'} onClick={() => setTab('assets')}>
              Tài sản nhiều kỳ ({assetItems.length})
            </button>
            <button type="button" aria-pressed={tab === 'salary'} onClick={() => setTab('salary')}>
              Bảng lương kỳ ({data.salaries.length})
            </button>
            <button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>
              Lỗi dòng & lịch sử ({data.row_errors.length})
            </button>
            <button type="button" aria-pressed={tab === 'ledger'} onClick={() => setTab('ledger')}>
              Sổ cái & CSV
            </button>
          </div>

          {(tab === 'ingredients' || tab === 'consumables' || tab === 'assets') && (
            <section className="admin-section">
              <div className="admin-section-heading">
                <h2>
                  {tab === 'ingredients'
                    ? 'Hóa đơn mua nguyên liệu'
                    : tab === 'consumables'
                      ? 'Đồ dùng tiêu hao trong kỳ (tính vào chi phí kỳ)'
                      : 'Đồ dùng & thiết bị bền nhiều kỳ (tách riêng, chưa khấu hao)'}
                </h2>
                <span className="tabular-nums">
                  Tổng:{' '}
                  {money(
                    tab === 'ingredients'
                      ? data.totals.ingredient_purchases_vnd
                      : tab === 'consumables'
                        ? data.totals.consumable_supplies_vnd
                        : data.totals.asset_multi_period_vnd,
                  )}
                </span>
              </div>

              {(tab === 'ingredients' ? ingredientItems : tab === 'consumables' ? consumableItems : assetItems).length ===
              0 ? (
                <p className="admin-table-state">
                  Chưa có dòng dữ liệu cho nhóm này. Nếu trạng thái là "Chưa kết nối Google Sheets", hãy kiểm tra kết nối bảng chi phí mẫu.
                </p>
              ) : (
                <div className="admin-table-scroll">
                  <table className="admin-menu-table">
                    <thead>
                      <tr>
                        <th scope="col">Mặt hàng (Dòng Sheet)</th>
                        <th scope="col">Ngày</th>
                        <th scope="col" className="admin-col-num">SL</th>
                        <th scope="col">Đơn vị</th>
                        <th scope="col" className="admin-col-num">Đơn giá</th>
                        <th scope="col" className="admin-col-num">Thành tiền</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(tab === 'ingredients'
                        ? ingredientItems
                        : tab === 'consumables'
                          ? consumableItems
                          : assetItems
                      ).map((row) => (
                        <tr key={`${row.tab_key}-${row.source_row_number}`}>
                          <td>
                            <strong>{row.item_name}</strong>
                            <code>Dòng #{row.source_row_number}</code>
                          </td>
                          <td data-label="Ngày">{row.business_date}</td>
                          <td data-label="SL" className="admin-col-num">
                            {row.quantity ?? '—'}
                          </td>
                          <td data-label="Đơn vị">{row.unit || '—'}</td>
                          <td data-label="Đơn giá" className="admin-col-num">
                            {row.unit_price_vnd === null ? '—' : money(row.unit_price_vnd)}
                          </td>
                          <td data-label="Thành tiền" className="admin-col-num">
                            {money(row.amount_vnd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {tab === 'salary' && (
            <section className="admin-section">
              <div className="admin-section-heading">
                <h2>Bảng lương kỳ — Nguồn chính cột Thực nhận (J)</h2>
                <span className="admin-status-tag">
                  <ShieldCheck size={14} strokeWidth={1.75} aria-hidden="true" /> Chỉ Quản trị viên
                </span>
              </div>
              <p className="admin-revenue-caption">
                Theo quyết định chủ quán: chỉ cộng cột <strong>Thực nhận (J)</strong> vào chi phí lương kỳ (tổng{' '}
                <strong className="tabular-nums">{money(data.totals.salary_net_payable_vnd)}</strong>). Không cộng trùng cột F/H/K/L; tab{' '}
                <code>Lương theo ngày</code> chỉ dùng để đối chiếu chênh lệch bên dưới.
              </p>

              {data.salaries.length === 0 ? (
                <p className="admin-table-state">Chưa có dòng lương kỳ nào được đồng bộ từ bảng chi phí mẫu.</p>
              ) : (
                <div className="admin-table-scroll">
                  <table className="admin-menu-table">
                    <thead>
                      <tr>
                        <th scope="col">Nhân viên</th>
                        <th scope="col" className="admin-col-num">Ngày công</th>
                        <th scope="col" className="admin-col-num">Tạm ứng (H · tham khảo)</th>
                        <th scope="col" className="admin-col-num">Thực nhận (J · tính chi phí)</th>
                        <th scope="col" className="admin-col-num">Đối chiếu lương ngày</th>
                        <th scope="col" className="admin-col-num">Chênh lệch</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.salaries.map((row) => (
                        <tr key={row.source_row_number}>
                          <td>
                            <strong>{row.staff_name}</strong>
                            <code>{row.role_label || row.period_label} · Dòng #{row.source_row_number}</code>
                          </td>
                          <td data-label="Ngày công" className="admin-col-num">
                            {row.work_days ?? '—'}
                          </td>
                          <td data-label="Tạm ứng" className="admin-col-num">
                            {row.advance_vnd === null ? '—' : money(row.advance_vnd)}
                          </td>
                          <td data-label="Thực nhận (J)" className="admin-col-num">
                            <strong>{money(row.net_payable_vnd)}</strong>
                          </td>
                          <td data-label="Đối chiếu ngày" className="admin-col-num">
                            {row.daily_crosscheck_vnd === null ? 'Chưa có' : money(row.daily_crosscheck_vnd)}
                          </td>
                          <td data-label="Chênh lệch" className="admin-col-num">
                            {row.crosscheck_diff_vnd === null ? (
                              '—'
                            ) : (
                              <span className={row.crosscheck_diff_vnd === 0 ? 'admin-state-active' : 'admin-state-warning'}>
                                {row.crosscheck_diff_vnd > 0 ? '+' : ''}
                                {money(row.crosscheck_diff_vnd)}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {tab === 'history' && (
            <div className="admin-split-layout">
              <section className="admin-section">
                <div className="admin-section-heading">
                  <h2>Dòng dữ liệu lỗi cần kiểm tra trên Sheet</h2>
                  <span className="tabular-nums">{data.row_errors.length} lỗi</span>
                </div>
                {data.row_errors.length === 0 ? (
                  <p className="admin-table-state">Không có lỗi đọc dòng ở lần đồng bộ gần nhất.</p>
                ) : (
                  <ul className="admin-disclaimer-list">
                    {data.row_errors.map((err, idx) => (
                      <li key={idx}>
                        <strong>{err.tab} · Dòng {err.row_number}</strong> ({err.code}): {err.message}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="admin-revenue-caption">
                  Các tab chỉ phục vụ trình bày in ấn đã bỏ qua cố ý: {data.source.ignored_tabs.join(', ')}.
                </p>
              </section>

              <section className="admin-section">
                <div className="admin-section-heading">
                  <h2>Lịch sử các lần đồng bộ</h2>
                  <span className="tabular-nums">{data.import_history.length} lần</span>
                </div>
                {data.import_history.length === 0 ? (
                  <p className="admin-table-state">Chưa có lần đồng bộ nào được ghi nhận.</p>
                ) : (
                  <div className="admin-table-scroll">
                    <table className="admin-menu-table">
                      <thead>
                        <tr>
                          <th scope="col">Thời điểm</th>
                          <th scope="col">Trạng thái</th>
                          <th scope="col" className="admin-col-num">Dòng hợp lệ</th>
                          <th scope="col" className="admin-col-num">Lỗi dòng</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.import_history.map((run) => (
                          <tr key={run.run_id}>
                            <td>
                              <strong>{formatTime(run.synced_at_epoch)}</strong>
                              <code>{run.error_message || run.run_id.slice(0, 8)}</code>
                            </td>
                            <td data-label="Trạng thái">
                              <span className={run.status === 'SYNCED' ? 'admin-state-active' : 'admin-state-warning'}>
                                {run.status}
                              </span>
                            </td>
                            <td data-label="Dòng hợp lệ" className="admin-col-num">
                              {run.row_count}
                            </td>
                            <td data-label="Lỗi dòng" className="admin-col-num">
                              {run.error_count}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'ledger' && <LedgerReports />}
        </>
      )}
    </div>
  );
}
