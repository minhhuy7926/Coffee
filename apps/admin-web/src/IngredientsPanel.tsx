import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Package, RefreshCw } from 'lucide-react';
import { loadAdminIngredients, type AdminIngredientsReport } from './api';
import { SYNTHETIC_INGREDIENTS } from './demoFixtures';
import { InventoryDraftsPanel } from './InventoryDraftsPanel';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;

const formatTime = (epoch: number | null) =>
  epoch === null
    ? 'Chưa đồng bộ'
    : new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(epoch * 1000);

export function IngredientsPanel({ demoMode = false }: { demoMode?: boolean }) {
  const [data, setData] = useState<AdminIngredientsReport | null>(demoMode ? SYNTHETIC_INGREDIENTS : null);
  const [view, setView] = useState<'catalog' | 'purchases'>('catalog');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (demoMode) {
      setData(SYNTHETIC_INGREDIENTS);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      setData(await loadAdminIngredients());
    } catch (failure) {
      setData(null);
      setError(failure instanceof Error ? failure.message : 'Không thể tải dữ liệu nguyên liệu.');
    } finally {
      setLoading(false);
    }
  }, [demoMode]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const query = search.trim().toLowerCase();
  const filteredCatalog = useMemo(
    () =>
      (data?.catalog_summary ?? []).filter(
        (item) => !query || item.item_name.toLowerCase().includes(query) || item.unit.toLowerCase().includes(query),
      ),
    [data, query],
  );
  const filteredPurchases = useMemo(
    () =>
      (data?.purchases ?? []).filter(
        (row) => !query || row.item_name.toLowerCase().includes(query) || row.business_date.includes(query),
      ),
    [data, query],
  );

  return (
    <div className="admin-stack">
      <div className="admin-notice" role="status">
        <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
        <div><strong>Bản nháp · Chưa tính giá vốn tiêu thụ (COGS)</strong><p>Khoản mua từ bảng chi phí mẫu là chi phí mua vào; chưa phải lượng nguyên liệu đã dùng để bán.</p></div>
      </div>
      <div className="admin-toolbar-row">
        <div className="admin-menu-tabs" role="group" aria-label="Chế độ xem nguyên liệu">
          <button type="button" aria-pressed={view === 'catalog'} onClick={() => setView('catalog')}>
            Tổng hợp mặt hàng
          </button>
          <button type="button" aria-pressed={view === 'purchases'} onClick={() => setView('purchases')}>
            Sổ phiếu mua hàng
          </button>
        </div>
        <label className="admin-inline-search">
          <span>Tìm nguyên liệu</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tên nguyên liệu hoặc đơn vị…"
            autoComplete="off"
          />
        </label>
        <button className="admin-secondary-button" type="button" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" /> Làm mới
        </button>
      </div>

      {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải dữ liệu mua nguyên liệu…</p>}
      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          {error}
        </div>
      )}

      {data && !loading && (
        <>
          <div className="admin-revenue-cards">
            <section className="admin-revenue-card">
              <h2>Tổng tiền mua nguyên liệu</h2>
              <strong>{money(data.total_purchased_vnd)}</strong>
              <p>Nguồn: {data.source.spreadsheet_label} · Chỉ tính tab Sổ mua hàng (Nguyên liệu).</p>
            </section>
            <section className="admin-revenue-card">
              <h2>Số mặt hàng ghi nhận</h2>
              <strong>{data.distinct_items}</strong>
              <p>Nhóm theo tên nguyên liệu và đơn vị chuẩn ghi trên phiếu nhập.</p>
            </section>
            <section className="admin-revenue-card">
              <h2>Tồn kho & Định lượng (BOM)</h2>
              <strong>Chưa vận hành</strong>
              <p>Công thức nháp chưa trừ kho. Cần thêm tồn đầu kỳ, giá nhập và đối chiếu trước khi tính COGS.</p>
            </section>
            <section className="admin-revenue-card">
              <h2>Lần đồng bộ gần nhất</h2>
              <strong>{formatTime(data.source.last_synced_at_epoch)}</strong>
              <p>
                Trạng thái nguồn:{' '}
                {data.source.connection_status === 'NOT_CONNECTED'
                  ? 'Chưa kết nối Google Sheets'
                  : data.source.connection_status}
              </p>
            </section>
          </div>

          <section className="admin-section">
            <div className="admin-section-heading">
              <h2>
                <Package size={18} strokeWidth={1.75} aria-hidden="true" />{' '}
                {view === 'catalog' ? 'Danh mục nguyên liệu đã mua' : 'Chi tiết dòng mua nguyên liệu'}
              </h2>
              <span className="tabular-nums">
                {view === 'catalog' ? `${filteredCatalog.length} mặt hàng` : `${filteredPurchases.length} dòng`}
              </span>
            </div>

            {view === 'catalog' ? (
              filteredCatalog.length === 0 ? (
                <p className="admin-table-state">
                  Chưa có dòng nguyên liệu nào được đồng bộ từ bảng chi phí mẫu. Vào mục "Chi phí &amp; lợi nhuận" để kiểm tra kết nối Google Sheets.
                </p>
              ) : (
                <div className="admin-table-scroll">
                  <table className="admin-menu-table">
                    <thead>
                      <tr>
                        <th scope="col">Nguyên liệu</th>
                        <th scope="col">Đơn vị chuẩn</th>
                        <th scope="col" className="admin-col-num">Lần nhập</th>
                        <th scope="col" className="admin-col-num">Tổng SL</th>
                        <th scope="col" className="admin-col-num">Đơn giá gần nhất</th>
                        <th scope="col" className="admin-col-num">Tổng tiền mua</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCatalog.map((item) => (
                        <tr key={`${item.item_name}-${item.unit}`}>
                          <td>
                            <strong>{item.item_name}</strong>
                            <code>Nhập gần nhất: {item.last_purchase_date}</code>
                          </td>
                          <td data-label="Đơn vị">{item.unit}</td>
                          <td data-label="Lần nhập" className="admin-col-num">
                            {item.purchase_count}
                          </td>
                          <td data-label="Tổng SL" className="admin-col-num">
                            {item.total_quantity}
                          </td>
                          <td data-label="Đơn giá gần nhất" className="admin-col-num">
                            {item.last_unit_price_vnd === null ? '—' : money(item.last_unit_price_vnd)}
                          </td>
                          <td data-label="Tổng tiền mua" className="admin-col-num">
                            {money(item.total_purchased_vnd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : filteredPurchases.length === 0 ? (
              <p className="admin-table-state">Không có phiếu nhập nguyên liệu nào phù hợp.</p>
            ) : (
              <div className="admin-table-scroll">
                <table className="admin-menu-table">
                  <thead>
                    <tr>
                      <th scope="col">Mặt hàng (Dòng Sheet)</th>
                      <th scope="col">Ngày mua</th>
                      <th scope="col" className="admin-col-num">Số lượng</th>
                      <th scope="col">Đơn vị</th>
                      <th scope="col" className="admin-col-num">Đơn giá</th>
                      <th scope="col" className="admin-col-num">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPurchases.map((row) => (
                      <tr key={`${row.source_row_number}-${row.item_name}`}>
                        <td>
                          <strong>{row.item_name}</strong>
                          <code>Dòng #{row.source_row_number}</code>
                        </td>
                        <td data-label="Ngày mua">{row.business_date}</td>
                        <td data-label="Số lượng" className="admin-col-num">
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
        </>
      )}
      <InventoryDraftsPanel demoMode={demoMode} />
    </div>
  );
}
