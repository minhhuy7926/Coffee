import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, PlusCircle, RefreshCw, Wallet } from 'lucide-react';
import { loadAdminCostsSummary, submitQuickPurchase, syncAdminCosts, type AdminCostsSummary } from './api';
import { SYNTHETIC_COSTS } from './demoFixtures';
import { LedgerReports } from './LedgerReports';
import { parseQuickPurchase } from './quickPurchase';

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

type CostTab = 'ingredients' | 'consumables' | 'salary' | 'ledger' | 'history';

export function CostsAndProfitPanel({ demoMode = false }: { demoMode?: boolean }) {
  const [month, setMonth] = useState(demoMode ? '2026-03' : currentVnMonth);
  const [tab, setTab] = useState<CostTab>('ingredients');
  const [data, setData] = useState<AdminCostsSummary | null>(demoMode ? SYNTHETIC_COSTS : null);
  const [loading, setLoading] = useState(!demoMode);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [syncNotice, setSyncNotice] = useState('');
  const [quickText, setQuickText] = useState('');
  const [quickTab, setQuickTab] = useState<'INGREDIENTS' | 'SUPPLIES'>('INGREDIENTS');
  const [quickNote, setQuickNote] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickError, setQuickError] = useState('');
  const [quickNotice, setQuickNotice] = useState('');
  const quickIdempotencyRef = useRef<{ signature: string; key: string } | null>(null);
  const quickParsed = parseQuickPurchase(quickText);

  const refresh = useCallback(
    async (preserveError = false) => {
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
    },
    [demoMode, month],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleSyncSheet() {
    if (demoMode) {
      setSyncNotice('Chế độ xem mẫu.');
      return;
    }
    setSyncing(true);
    setError('');
    setSyncNotice('');
    try {
      const result = await syncAdminCosts();
      setSyncNotice(
        `Đã đồng bộ ${result.row_count} dòng${result.error_count > 0 ? ` · ${result.error_count} lỗi` : ''}.`,
      );
      await refresh(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Đồng bộ chi phí thất bại.');
      await refresh(true);
    } finally {
      setSyncing(false);
    }
  }

  async function handleQuickPurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quickParsed || quickBusy) return;
    if (demoMode) {
      setQuickError('Chế độ dữ liệu mẫu không ghi lên Google Sheet.');
      return;
    }
    const noteText = quickNote.trim();
    const signature = JSON.stringify({
      tab: quickTab,
      itemName: quickParsed.itemName,
      quantity: quickParsed.quantity,
      unit: quickParsed.unit,
      amountVnd: quickParsed.amountVnd,
      note: noteText,
    });
    if (!quickIdempotencyRef.current || quickIdempotencyRef.current.signature !== signature) {
      quickIdempotencyRef.current = { signature, key: crypto.randomUUID() };
    }
    setQuickBusy(true);
    setQuickError('');
    setQuickNotice('');
    try {
      const saved = await submitQuickPurchase({
        tab: quickTab,
        item_name: quickParsed.itemName,
        quantity: quickParsed.quantity,
        unit: quickParsed.unit,
        amount_vnd: quickParsed.amountVnd,
        note: noteText,
        idempotency_key: quickIdempotencyRef.current.key,
      });
      quickIdempotencyRef.current = null;
      const targetTabLabel = quickTab === 'INGREDIENTS' ? 'Sổ mua hàng (Nguyên liệu)' : 'Mua đồ dùng';
      setQuickNotice(
        saved.status === 'duplicate'
          ? `Khoản mua "${quickParsed.itemName}" đã được ghi trước đó (${saved.range ?? targetTabLabel}), không ghi trùng.`
          : `Đã ghi ${quickParsed.itemName} (${quickParsed.quantity} ${quickParsed.unit} · ${money(quickParsed.amountVnd)}) vào ${targetTabLabel}${saved.range ? ` (${saved.range})` : ''}.`,
      );
      setQuickText('');
      setQuickNote('');
      try {
        await syncAdminCosts();
        await refresh(false);
      } catch {
        /* Sheet write already succeeded; costs table refresh can be retried separately. */
      }
    } catch (failure) {
      setQuickError(failure instanceof Error ? failure.message : 'Không ghi được khoản mua vào Sheet.');
    } finally {
      setQuickBusy(false);
    }
  }

  const ingredientItems = (data?.items ?? []).filter((i) => i.category === 'INGREDIENT');
  const consumableItems = (data?.items ?? []).filter((i) => i.category === 'CONSUMABLE');
  const visibleItems = tab === 'ingredients' ? ingredientItems : consumableItems;

  return (
    <div className="admin-stack">
      <div className="admin-costs-bar">
        <div className="admin-costs-bar__top">
          <input
            type="month"
            aria-label="Tháng đối chiếu"
            className="admin-date-input"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
          <button
            type="button"
            className="admin-secondary-button admin-icon-button"
            aria-label="Tải lại"
            onClick={() => void refresh()}
            disabled={loading || syncing}
          >
            <RefreshCw size={17} strokeWidth={1.75} className={loading ? 'admin-spin' : undefined} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="admin-primary-button"
            onClick={() => void handleSyncSheet()}
            disabled={syncing || loading}
          >
            <FileSpreadsheet size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>{syncing ? 'Đang đồng bộ…' : 'Đồng bộ chi phí'}</span>
          </button>
        </div>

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
      </div>

      {syncNotice && <p className="admin-inline-success" role="status">{syncNotice}</p>}
      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <section className="admin-section" aria-labelledby="quick-purchase-heading">
        <div className="admin-section-heading">
          <h2 id="quick-purchase-heading">
            <PlusCircle size={18} strokeWidth={1.75} aria-hidden="true" /> Ghi nhanh khoản mua vào Sheet
          </h2>
          <span className="admin-field-hint">Đích: demochitieu</span>
        </div>
        <form className="admin-quick-purchase-form" onSubmit={(event) => void handleQuickPurchase(event)} aria-busy={quickBusy}>
          <div className="admin-form-grid">
            <div className="admin-quick-purchase-form__wide">
              <label htmlFor="quick-purchase-text">Nội dung mua</label>
              <input
                id="quick-purchase-text"
                name="quickPurchaseText"
                autoComplete="off"
                placeholder="vd: Mua sữa 3 hộp giá 200k"
                value={quickText}
                onChange={(event) => {
                  setQuickText(event.target.value);
                  setQuickError('');
                }}
                disabled={quickBusy}
              />
            </div>
            <div>
              <label htmlFor="quick-purchase-tab">Nhóm Sheet</label>
              <select
                id="quick-purchase-tab"
                name="quickPurchaseTab"
                value={quickTab}
                onChange={(event) => setQuickTab(event.target.value as 'INGREDIENTS' | 'SUPPLIES')}
                disabled={quickBusy}
              >
                <option value="INGREDIENTS">Nguyên liệu</option>
                <option value="SUPPLIES">Đồ dùng</option>
              </select>
            </div>
            <div>
              <label htmlFor="quick-purchase-note">Ghi chú (tùy chọn)</label>
              <input
                id="quick-purchase-note"
                name="quickPurchaseNote"
                autoComplete="off"
                maxLength={240}
                placeholder="vd: Trả tiền mặt tại quầy"
                value={quickNote}
                onChange={(event) => setQuickNote(event.target.value)}
                disabled={quickBusy}
              />
            </div>
          </div>
          {quickText.trim() && (
            <p className="admin-field-hint tabular-nums">
              {quickParsed
                ? `Xem trước: ${quickParsed.itemName} · ${quickParsed.quantity} ${quickParsed.unit} · ${money(quickParsed.amountVnd)}`
                : 'Nhập theo mẫu: "Mua sữa 3 hộp giá 200k" hoặc "Ly nhựa 500 cái 350000".'}
            </p>
          )}
          {quickError && (
            <div className="admin-inline-error" role="alert">
              <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{quickError}</span>
            </div>
          )}
          {quickNotice && (
            <p className="admin-inline-success" role="status" aria-live="polite">
              {quickNotice}
            </p>
          )}
          <div className="admin-form-actions">
            <button
              type="submit"
              className="admin-primary-button"
              disabled={!quickParsed || quickBusy}
              aria-busy={quickBusy}
            >
              <FileSpreadsheet size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{quickBusy ? 'Đang ghi Sheet…' : 'Ghi vào Sheet'}</span>
            </button>
          </div>
        </form>
      </section>

      {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải chi phí…</p>}

      {data && !loading && (
        <>
          {data.source.stale && (
            <div className="admin-notice admin-notice--compact" role="status">
              <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
              <div>
                <strong>Dữ liệu chi phí đã cũ</strong>
                <p>Đồng bộ lần cuối lúc {formatTime(data.source.last_synced_at_epoch)}.</p>
              </div>
            </div>
          )}

          <div className="admin-compact-stats">
            <section className="admin-revenue-card">
              <h2>Doanh thu thuần</h2>
              <strong>{money(data.provisional_profit.net_sales_vnd)}</strong>
              <p>Tháng {data.month}</p>
            </section>
            <section className="admin-revenue-card">
              <h2>Chi phí tháng</h2>
              <strong>{money(data.totals.included_operating_cost_vnd)}</strong>
              <p>
                NL {money(data.totals.ingredient_purchases_vnd)} · Lương {money(data.totals.salary_net_payable_vnd)}
              </p>
            </section>
            <section className="admin-revenue-card admin-card-highlight">
              <h2>Lợi nhuận tạm tính</h2>
              <strong>{money(data.provisional_profit.provisional_profit_vnd)}</strong>
              <p>
                {data.source.connection_status !== 'CONNECTED'
                  ? 'Chưa kết nối chi phí Sheets'
                  : `Cập nhật ${formatTime(data.source.last_synced_at_epoch)}`}
              </p>
            </section>
          </div>

          <div className="admin-menu-tabs admin-scroll-tabs" role="group" aria-label="Nhóm chi phí và báo cáo">
            <button type="button" aria-pressed={tab === 'ingredients'} onClick={() => setTab('ingredients')}>
              Nguyên liệu ({ingredientItems.length})
            </button>
            <button type="button" aria-pressed={tab === 'consumables'} onClick={() => setTab('consumables')}>
              Tiêu hao ({consumableItems.length})
            </button>
            <button type="button" aria-pressed={tab === 'salary'} onClick={() => setTab('salary')}>
              Lương ({data.salaries.length})
            </button>
            <button type="button" aria-pressed={tab === 'ledger'} onClick={() => setTab('ledger')}>
              Sổ cái &amp; CSV
            </button>
            <button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>
              Lịch sử ({data.row_errors.length})
            </button>
          </div>

          {(tab === 'ingredients' || tab === 'consumables') && (
            <section className="admin-section">
              <div className="admin-section-heading">
                <h2>
                  {tab === 'ingredients'
                    ? 'Nguyên liệu'
                    : 'Đồ tiêu hao'}
                </h2>
                <span className="tabular-nums">
                  {money(
                    tab === 'ingredients'
                      ? data.totals.ingredient_purchases_vnd
                      : data.totals.consumable_supplies_vnd,
                  )}
                </span>
              </div>

              {visibleItems.length === 0 ? (
                <div className="admin-empty-state">
                  <Wallet size={28} strokeWidth={1.75} aria-hidden="true" />
                  <strong>
                    {data.source.connection_status !== 'CONNECTED' ? 'Chưa có dữ liệu chi phí' : 'Chưa có dữ liệu'}
                  </strong>
                  <p>
                    {data.source.connection_status !== 'CONNECTED'
                      ? 'Cấu hình Service Account (chỉ đọc) trên Cloudflare Worker Secrets rồi bấm Đồng bộ chi phí.'
                      : 'Bấm Đồng bộ chi phí để lấy số liệu từ bảng tính.'}
                  </p>
                </div>
              ) : (
                <div className="admin-ios-list">
                  {visibleItems.map((row) => (
                    <div key={`${row.tab_key}-${row.source_row_number}`} className="admin-ios-row admin-ios-row--static">
                      <div className="admin-ios-row__main">
                        <div className="admin-ios-row__title-line">
                          <strong>{row.item_name}</strong>
                          <code className="admin-ios-code">#{row.source_row_number}</code>
                        </div>
                        <div className="admin-ios-row__sub">
                          <span className="tabular-nums">{row.business_date}</span>
                          {row.quantity !== null && (
                            <>
                              <span>·</span>
                              <span className="tabular-nums">
                                {row.quantity} {row.unit || ''}
                              </span>
                            </>
                          )}
                          {row.unit_price_vnd !== null && (
                            <>
                              <span>·</span>
                              <span className="tabular-nums">{money(row.unit_price_vnd)}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="admin-ios-row__aside">
                        <strong className="tabular-nums">{money(row.amount_vnd)}</strong>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {tab === 'salary' && (
            <section className="admin-section">
              <div className="admin-section-heading">
                <h2>Bảng lương kỳ</h2>
                <span className="tabular-nums">{money(data.totals.salary_net_payable_vnd)}</span>
              </div>

              {data.salaries.length === 0 ? (
                <div className="admin-empty-state">
                  <Wallet size={28} strokeWidth={1.75} aria-hidden="true" />
                  <strong>Chưa có dữ liệu lương</strong>
                  <p>Số liệu bảng lương kỳ sẽ xuất hiện sau khi đồng bộ.</p>
                </div>
              ) : (
                <div className="admin-ios-list">
                  {data.salaries.map((row) => (
                    <div key={row.source_row_number} className="admin-ios-row admin-ios-row--static">
                      <div className="admin-ios-row__main">
                        <div className="admin-ios-row__title-line">
                          <strong>{row.staff_name}</strong>
                          {row.crosscheck_diff_vnd !== null && (
                            <span className={row.crosscheck_diff_vnd === 0 ? 'admin-state-active' : 'admin-state-warning'}>
                              {row.crosscheck_diff_vnd === 0
                                ? 'Khớp đối chiếu'
                                : `${row.crosscheck_diff_vnd > 0 ? '+' : ''}${money(row.crosscheck_diff_vnd)}`}
                            </span>
                          )}
                        </div>
                        <div className="admin-ios-row__sub">
                          <span>{row.role_label || row.period_label}</span>
                          <span>·</span>
                          <span className="tabular-nums">{row.work_days ?? '—'} công</span>
                          {row.advance_vnd !== null && (
                            <>
                              <span>·</span>
                              <span className="tabular-nums">Tạm ứng {money(row.advance_vnd)}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="admin-ios-row__aside">
                        <strong className="tabular-nums">{money(row.net_payable_vnd)}</strong>
                        {row.daily_crosscheck_vnd !== null && (
                          <span className="admin-ios-row__sub tabular-nums">
                            Đối chiếu {money(row.daily_crosscheck_vnd)}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {tab === 'history' && (
            <div className="admin-split-layout">
              <section className="admin-section">
                <div className="admin-section-heading">
                  <h2>Lỗi dòng</h2>
                  <span className="tabular-nums">{data.row_errors.length} lỗi</span>
                </div>
                {data.row_errors.length === 0 ? (
                  <p className="admin-table-state">Không có lỗi đọc dòng.</p>
                ) : (
                  <ul className="admin-disclaimer-list">
                    {data.row_errors.map((err, idx) => (
                      <li key={idx}>
                        <strong>{err.tab} · Dòng {err.row_number}</strong>: {err.message}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="admin-section">
                <div className="admin-section-heading">
                  <h2>Lịch sử đồng bộ</h2>
                  <span className="tabular-nums">{data.import_history.length} lần</span>
                </div>
                {data.import_history.length === 0 ? (
                  <p className="admin-table-state">Chưa có lịch sử đồng bộ.</p>
                ) : (
                  <div className="admin-ios-list">
                    {data.import_history.map((run) => (
                      <div key={run.run_id} className="admin-ios-row admin-ios-row--static">
                        <div className="admin-ios-row__main">
                          <div className="admin-ios-row__title-line">
                            <strong className="tabular-nums">{formatTime(run.synced_at_epoch)}</strong>
                            <span className={run.status === 'SYNCED' ? 'admin-state-active' : 'admin-state-warning'}>
                              {run.status}
                            </span>
                          </div>
                          <div className="admin-ios-row__sub">
                            <code className="admin-ios-code">{run.error_message || run.run_id.slice(0, 8)}</code>
                          </div>
                        </div>
                        <div className="admin-ios-row__aside">
                          <strong className="tabular-nums">{run.row_count} hợp lệ</strong>
                          <span className="admin-ios-row__sub tabular-nums">{run.error_count} lỗi</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'ledger' && <LedgerReports demoMode={demoMode} />}
        </>
      )}
    </div>
  );
}