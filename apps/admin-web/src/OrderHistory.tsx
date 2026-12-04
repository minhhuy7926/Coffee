import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import { loadOrderDetail, loadOrders, type CloudOrderDetail, type OrderPage } from './api';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const statusLabel = (value: string, refunded: number) => value === 'REFUNDED' ? 'Đã hoàn'
  : refunded > 0 ? 'Đã hoàn một phần' : value === 'PAID' ? 'Đã thanh toán' : value;
const formatServiceLabel = (mode?: string, tableName?: string) => {
  if (mode === 'DINE_IN') {
    const cleanTable = tableName?.trim();
    return cleanTable ? `Tại quán · ${cleanTable}` : 'Tại quán';
  }
  if (mode === 'TAKEAWAY') {
    return 'Mang đi';
  }
  return 'Chưa rõ (đơn cũ)';
};
type Filters = { search: string; from: string; to: string; status: string; sort: 'newest' | 'oldest'; offset: number };
const initial: Filters = { search: '', from: '', to: '', status: '', sort: 'newest', offset: 0 };

export function OrderHistory() {
  const [draft, setDraft] = useState(initial);
  const [filters, setFilters] = useState(initial);
  const [page, setPage] = useState<OrderPage | null>(null);
  const [detail, setDetail] = useState<CloudOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try { setPage(await loadOrders(filters)); }
    catch (failure) { setPage(null); setError(failure instanceof Error ? failure.message : 'Không thể tải đơn.'); }
    finally { setLoading(false); }
  }, [filters]);
  useEffect(() => { void refresh(); }, [refresh]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setDetail(null);
    setFilters({ ...draft, offset: 0 });
  }
  async function open(orderId: string) {
    setDetail(null); setDetailLoading(true); setError('');
    try { setDetail(await loadOrderDetail(orderId)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Không thể tải chi tiết đơn.'); }
    finally { setDetailLoading(false); }
  }
  return <div className="admin-orders">
    <p className="admin-revenue-caption">
      Chỉ hiển thị đơn đã được POS đồng bộ và Cloud ghi nhận. Đơn còn offline không có trong danh sách. Chuyển khoản QR chỉ được xác nhận sau khi đối chiếu sao kê ngân hàng hoặc qua API thanh toán thực (không tự báo đã nhận).
    </p>
    <form className="admin-orders-filters" onSubmit={apply}>
      <label>Tìm mã hoặc ID đơn <input type="search" name="orderSearch" autoComplete="off" spellCheck={false} placeholder="Ví dụ: ORD-0001…" value={draft.search} onChange={(event) => setDraft({ ...draft, search: event.target.value })} /></label>
      <label>Từ ngày <input type="date" name="fromDate" value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
      <label>Đến ngày <input type="date" name="toDate" value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
      <label>Trạng thái <select name="orderStatus" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })}>
        <option value="">Tất cả</option><option value="PAID">Đã thanh toán</option><option value="REFUNDED">Đã hoàn</option><option value="CANCELLED">Đã hủy</option>
      </select></label>
      <label>Sắp xếp <select name="orderSort" value={draft.sort} onChange={(event) => setDraft({ ...draft, sort: event.target.value as Filters['sort'] })}>
        <option value="newest">Mới nhất</option><option value="oldest">Cũ nhất</option>
      </select></label>
      <button className="admin-secondary-button" type="submit"><Search size={16} strokeWidth={1.75} aria-hidden="true" /> Lọc đơn</button>
    </form>
    {filters.status === 'CANCELLED' && <div className="admin-notice" role="status"><AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" /><div><strong>Đơn đã hủy chưa đồng bộ lên Cloud</strong><p>Bộ lọc này chưa thể hiện đầy đủ đơn đã hủy trên POS.</p></div></div>}
    {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải lịch sử đơn…</p>}
    {error && <div className="admin-inline-error" role="alert"><AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />{error}</div>}
    {page && !loading && <section className="admin-section"><div className="admin-section-heading"><h2>Đơn đã ghi Cloud</h2><span className="tabular-nums">{page.total} đơn</span></div>
      {page.items.length === 0 ? <p className="admin-table-state">Không có đơn phù hợp trong dữ liệu Cloud đã đồng bộ.</p>
        : <div className="admin-table-scroll"><table className="admin-menu-table admin-orders-table"><thead><tr><th scope="col">Mã đơn</th><th scope="col">Ngày</th><th scope="col">Phục vụ / Bàn</th><th scope="col">Trạng thái</th><th scope="col">Phương thức</th><th scope="col" className="admin-col-num">Tổng tiền</th><th scope="col">Chi tiết</th></tr></thead><tbody>
          {page.items.map((order) => <tr key={order.order_id}><td><strong>{order.order_code}</strong><code>{order.order_id}</code></td>
            <td data-label="Ngày">{order.business_date}</td>
            <td data-label="Phục vụ / Bàn">{formatServiceLabel(order.service_mode, order.table_name_snapshot)}</td>
            <td data-label="Trạng thái"><span className={order.status === 'REFUNDED' || order.refunded_vnd > 0 ? 'admin-state-warning' : 'admin-state-active'}>{statusLabel(order.status, order.refunded_vnd)}</span></td>
            <td data-label="Phương thức">{order.payment_method === 'CASH' ? 'Tiền mặt' : 'QR đã xác nhận'}</td>
            <td data-label="Tổng tiền" className="admin-col-num">{money(order.total_vnd)}</td><td data-label="Chi tiết"><button className="admin-table-action" type="button" onClick={() => void open(order.order_id)}>Xem</button></td></tr>)}
        </tbody></table></div>}
      <div className="admin-orders-pages"><button className="admin-secondary-button" type="button" disabled={filters.offset === 0}
        onClick={() => setFilters({ ...filters, offset: Math.max(0, filters.offset - 25) })}>Trước</button>
        <span className="tabular-nums">{page.total === 0 ? '0' : `${filters.offset + 1}–${Math.min(filters.offset + page.limit, page.total)}`} / {page.total}</span>
        <button className="admin-secondary-button" type="button" disabled={filters.offset + page.limit >= page.total}
          onClick={() => setFilters({ ...filters, offset: filters.offset + 25 })}>Sau</button></div>
    </section>}
    {detailLoading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải chi tiết…</p>}
    {detail && <section className="admin-section admin-order-detail"><div className="admin-section-heading"><h2>Chi tiết {detail.order.order_code}</h2>
      <button className="admin-secondary-button" type="button" onClick={() => setDetail(null)}>Đóng</button></div>
      <p>Thanh toán: <strong className="tabular-nums">{money(detail.order.total_vnd)}</strong> · {detail.order.payment_method === 'CASH' ? 'Tiền mặt' : 'QR đã xác nhận'} · <span>{formatServiceLabel(detail.order.service_mode, detail.order.table_name_snapshot)}</span></p>
      {detail.order.refunded_vnd > 0 && <p>Đã hoàn: <strong className="tabular-nums">{money(detail.order.refunded_vnd)}</strong> · Còn lại: <strong className="tabular-nums">{money(detail.order.total_vnd - detail.order.refunded_vnd)}</strong></p>}
      {detail.order.snapshot ? <><div className="admin-table-scroll"><table className="admin-menu-table admin-order-lines-table"><thead><tr><th scope="col">Món và tùy chọn</th><th scope="col" className="admin-col-num">Số lượng</th><th scope="col" className="admin-col-num">Đơn giá</th><th scope="col" className="admin-col-num">Thành tiền</th></tr></thead><tbody>
        {detail.order.snapshot.lines.map((line, index) => <tr key={index}><td><strong>{line.product_name_snapshot}</strong><small>{[line.size_label_snapshot, ...line.modifiers.map((item) => item.name_snapshot)].filter(Boolean).join(' · ')}</small></td>
          <td data-label="Số lượng" className="admin-col-num">{line.quantity}</td><td data-label="Đơn giá" className="admin-col-num">{money(line.unit_price_snapshot_vnd)}</td><td data-label="Thành tiền" className="admin-col-num">{money(line.line_total_vnd)}</td></tr>)}
        </tbody></table></div><dl className="admin-detail-list"><div><dt>Tạm tính</dt><dd className="tabular-nums">{money(detail.order.snapshot.subtotal_vnd)}</dd></div>
        <div><dt>Giảm giá</dt><dd className="tabular-nums">{money(detail.order.snapshot.discount_vnd)}</dd></div><div><dt>Tổng</dt><dd className="tabular-nums">{money(detail.order.snapshot.total_vnd)}</dd></div></dl></>
        : <p className="admin-table-state">POS chưa gửi snapshot chi tiết cho đơn này; chỉ có sự kiện thanh toán Cloud.</p>}
      <h3>Sự kiện thanh toán</h3><ul>{detail.events.map((event) => <li key={event.event_id}>{event.event_type} · {money(event.amount_vnd)} · {event.event_id}</li>)}</ul>
    </section>}
  </div>;
}
