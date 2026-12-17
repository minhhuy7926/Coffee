import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, ChevronRight, ReceiptText, Search, SlidersHorizontal } from 'lucide-react';
import { loadOrderDetail, loadOrders, type CloudOrderDetail, type OrderPage } from './api';
import { BottomSheet } from './components/BottomSheet';
import { SYNTHETIC_ORDERS, SYNTHETIC_ORDER_DETAILS } from './demoFixtures';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const statusLabel = (value: string, refunded: number) =>
  value === 'REFUNDED' ? 'Đã hoàn' : refunded > 0 ? 'Hoàn một phần' : value === 'PAID' ? 'Đã thanh toán' : value;
// A 0 ₫ order was paid entirely with loyalty points (owner decision 2026-12-16): no cash or QR money moved.
const paymentLabel = (method: string, total: number) =>
  total === 0 ? 'Trả hết bằng điểm' : method === 'CASH' ? 'Tiền mặt' : 'QR';
const visibleCode = (order: { order_code: string; display_code?: string | null }) =>
  order.display_code || order.order_code;
const visibleDay = (order: { business_date: string; order_day?: string | null }) =>
  order.order_day || order.business_date;

type Filters = { search: string; from: string; to: string; status: string; sort: 'newest' | 'oldest'; offset: number };
const initial: Filters = { search: '', from: '', to: '', status: '', sort: 'newest', offset: 0 };

export function OrderHistory({
  initialRange,
  demoMode = false,
}: {
  initialRange?: Pick<Filters, 'from' | 'to'>;
  demoMode?: boolean;
}) {
  const [draft, setDraft] = useState(() => ({ ...initial, ...initialRange }));
  const [filters, setFilters] = useState(() => ({ ...initial, ...initialRange }));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState<OrderPage | null>(demoMode ? SYNTHETIC_ORDERS : null);
  const [detail, setDetail] = useState<CloudOrderDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [loading, setLoading] = useState(!demoMode);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (demoMode) {
      const q = filters.search.trim().toLowerCase();
      const filtered = SYNTHETIC_ORDERS.items.filter((item) => {
        if (filters.status && item.status !== filters.status) return false;
        if (q && !`${visibleCode(item)} ${item.order_code} ${item.order_id}`.toLowerCase().includes(q)) return false;
        return true;
      });
      const sorted = filters.sort === 'oldest' ? [...filtered].reverse() : filtered;
      setPage({
        ...SYNTHETIC_ORDERS,
        items: sorted,
        total: sorted.length,
        sort: filters.sort,
      });
      setLoading(false);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      setPage(await loadOrders(filters));
    } catch (failure) {
      setPage(null);
      setError(failure instanceof Error ? failure.message : 'Không thể tải đơn.');
    } finally {
      setLoading(false);
    }
  }, [demoMode, filters]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDetail(null);
    setDetailOpen(false);
    setFiltersOpen(false);
    setFilters({ ...draft, offset: 0 });
  }

  function clearFilters() {
    setDraft(initial);
    setFilters(initial);
    setFiltersOpen(false);
  }

  async function open(orderId: string) {
    if (demoMode) {
      setDetail(SYNTHETIC_ORDER_DETAILS[orderId] ?? null);
      setDetailLoading(false);
      setDetailOpen(true);
      return;
    }
    setDetail(null);
    setDetailOpen(true);
    setDetailLoading(true);
    setError('');
    try {
      setDetail(await loadOrderDetail(orderId));
    } catch (failure) {
      setDetailOpen(false);
      setError(failure instanceof Error ? failure.message : 'Không thể tải chi tiết đơn.');
    } finally {
      setDetailLoading(false);
    }
  }

  const activeFilterCount =
    (filters.from ? 1 : 0) +
    (filters.to ? 1 : 0) +
    (filters.status ? 1 : 0) +
    (filters.sort !== 'newest' ? 1 : 0);

  return (
    <div className="admin-orders">
      <form className="admin-orders-search-form" onSubmit={apply}>
        <div className="admin-search-bar">
          <input
            type="search"
            name="orderSearch"
            aria-label="Tìm mã đơn"
            autoComplete="off"
            spellCheck={false}
            placeholder="Tìm mã đơn (vd: OR001)…"
            value={draft.search}
            onChange={(event) => setDraft({ ...draft, search: event.target.value })}
          />
          <button
            type="button"
            className="admin-secondary-button admin-filter-toggle"
            aria-expanded={filtersOpen}
            aria-label="Bộ lọc"
            onClick={() => setFiltersOpen((v) => !v)}
          >
            <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Lọc</span>
            {activeFilterCount > 0 && <span className="admin-filter-badge">{activeFilterCount}</span>}
          </button>
          <button className="admin-primary-button admin-search-submit" type="submit" aria-label="Tìm đơn">
            <Search size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Tìm</span>
          </button>
        </div>

        {filtersOpen && (
          <div className="admin-filter-drawer">
            <label>
              Từ ngày
              <input
                type="date"
                name="fromDate"
                value={draft.from}
                onChange={(event) => setDraft({ ...draft, from: event.target.value })}
              />
            </label>
            <label>
              Đến ngày
              <input
                type="date"
                name="toDate"
                value={draft.to}
                onChange={(event) => setDraft({ ...draft, to: event.target.value })}
              />
            </label>
            <label>
              Trạng thái
              <select
                name="orderStatus"
                value={draft.status}
                onChange={(event) => setDraft({ ...draft, status: event.target.value })}
              >
                <option value="">Tất cả</option>
                <option value="PAID">Đã thanh toán</option>
                <option value="REFUNDED">Đã hoàn</option>
                <option value="CANCELLED">Đã hủy</option>
              </select>
            </label>
            <label>
              Sắp xếp
              <select
                name="orderSort"
                value={draft.sort}
                onChange={(event) => setDraft({ ...draft, sort: event.target.value as Filters['sort'] })}
              >
                <option value="newest">Mới nhất</option>
                <option value="oldest">Cũ nhất</option>
              </select>
            </label>
            <div className="admin-filter-drawer__actions">
              <button type="button" className="admin-secondary-button" onClick={clearFilters}>
                Xóa lọc
              </button>
              <button type="submit" className="admin-primary-button">
                Áp dụng
              </button>
            </div>
          </div>
        )}
      </form>

      {filters.from && filters.to && !filtersOpen && (
        <p className="admin-revenue-caption tabular-nums">
          {filters.from.split('-').reverse().join('/')}
          {filters.to !== filters.from && ' – ' + filters.to.split('-').reverse().join('/')}
        </p>
      )}
      {filters.status === 'CANCELLED' && (
        <div className="admin-notice admin-notice--compact" role="status">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          <div>
            <strong>Đơn hủy chưa đồng bộ đầy đủ</strong>
          </div>
        </div>
      )}

      {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải đơn hàng…</p>}
      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {page && !loading && (
        <section className="admin-section">
          <div className="admin-section-heading">
            <h2>Đơn hàng</h2>
            <span className="tabular-nums">{page.total} đơn</span>
          </div>
          {page.items.length === 0 ? (
            <div className="admin-empty-state">
              <ReceiptText size={28} strokeWidth={1.75} aria-hidden="true" />
              <strong>Không có đơn phù hợp</strong>
              <p>Thử đổi bộ lọc ngày hoặc từ khóa tìm kiếm.</p>
            </div>
          ) : (
            <div className="admin-ios-list">
              {page.items.map((order) => (
                <button
                  key={order.order_id}
                  type="button"
                  className="admin-ios-row"
                  onClick={() => void open(order.order_id)}
                >
                  <span className="admin-ios-row__main">
                    <span className="admin-ios-row__title-line">
                      <strong>{visibleCode(order)}</strong>
                      <span
                        className={
                          order.status === 'REFUNDED' || order.refunded_vnd > 0
                            ? 'admin-state-warning'
                            : 'admin-state-active'
                        }
                      >
                        {statusLabel(order.status, order.refunded_vnd)}
                      </span>
                    </span>
                    <span className="admin-ios-row__sub">
                      <span className="tabular-nums">{visibleDay(order)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{paymentLabel(order.payment_method, order.total_vnd)}</span>
                    </span>
                  </span>
                  <span className="admin-ios-row__aside">
                    <strong className="tabular-nums">{money(order.total_vnd)}</strong>
                    <span className="admin-ios-row__chevron">
                      <span>Xem</span>
                      <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="admin-orders-pages">
            <button
              className="admin-secondary-button"
              type="button"
              disabled={filters.offset === 0}
              onClick={() => setFilters({ ...filters, offset: Math.max(0, filters.offset - 25) })}
            >
              Trước
            </button>
            <span className="tabular-nums">
              {page.total === 0 ? '0' : `${filters.offset + 1}–${Math.min(filters.offset + page.limit, page.total)}`} / {page.total}
            </span>
            <button
              className="admin-secondary-button"
              type="button"
              disabled={filters.offset + page.limit >= page.total}
              onClick={() => setFilters({ ...filters, offset: filters.offset + 25 })}
            >
              Sau
            </button>
          </div>
        </section>
      )}

      <BottomSheet
        open={detailOpen}
        title={detail ? `Chi tiết ${visibleCode(detail.order)}` : 'Chi tiết đơn'}
        subtitle={
          detail
            ? `${visibleDay(detail.order)} · ${paymentLabel(detail.order.payment_method, detail.order.total_vnd)}`
            : undefined
        }
        onClose={() => {
          setDetailOpen(false);
          setDetail(null);
        }}
      >
        {detailLoading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải chi tiết…</p>}
        {detail && (
          <div className="admin-order-detail">
            <div className="admin-detail-summary-row">
              <strong className="tabular-nums admin-detail-total">{money(detail.order.total_vnd)}</strong>
              <span className={detail.order.status === 'REFUNDED' || detail.order.refunded_vnd > 0 ? 'admin-state-warning' : 'admin-state-active'}>
                {statusLabel(detail.order.status, detail.order.refunded_vnd)}
              </span>
            </div>
            {detail.order.refunded_vnd > 0 && (
              <p className="admin-revenue-caption">
                Đã hoàn <strong className="tabular-nums">{money(detail.order.refunded_vnd)}</strong> · Còn lại{' '}
                <strong className="tabular-nums">{money(detail.order.total_vnd - detail.order.refunded_vnd)}</strong>
              </p>
            )}
            {detail.order.snapshot ? (
              <>
                <div className="admin-ios-list">
                  {detail.order.snapshot.lines.map((line, index) => {
                    const extras = [
                      line.size_label_snapshot,
                      ...line.modifiers.map((item) => item.name_snapshot),
                    ].filter(Boolean);
                    return (
                      <div key={index} className="admin-ios-row admin-ios-row--static">
                        <div className="admin-ios-row__main">
                          <div className="admin-ios-row__title-line">
                            <strong>{line.product_name_snapshot}</strong>
                            <span className="admin-state-hidden tabular-nums">×{line.quantity}</span>
                          </div>
                          {extras.length > 0 && <div className="admin-ios-row__sub">{extras.join(' · ')}</div>}
                        </div>
                        <div className="admin-ios-row__aside">
                          <strong className="tabular-nums">{money(line.line_total_vnd)}</strong>
                          <span className="admin-ios-row__sub tabular-nums">
                            {money(line.unit_price_snapshot_vnd)} / món
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <dl className="admin-detail-list">
                  <div>
                    <dt>Tạm tính</dt>
                    <dd className="tabular-nums">{money(detail.order.snapshot.subtotal_vnd)}</dd>
                  </div>
                  {detail.order.snapshot.discount_vnd > 0 && (
                    <div>
                      <dt>Giảm giá</dt>
                      <dd className="tabular-nums">{money(detail.order.snapshot.discount_vnd)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Tổng</dt>
                    <dd className="tabular-nums">{money(detail.order.snapshot.total_vnd)}</dd>
                  </div>
                </dl>
              </>
            ) : (
              <p className="admin-table-state">Chưa có chi tiết món cho đơn này.</p>
            )}
            {detail.events.length > 0 && (
              <details className="admin-collapsible">
                <summary>Sự kiện thanh toán ({detail.events.length})</summary>
                <ul>
                  {detail.events.map((event) => (
                    <li key={event.event_id}>
                      {event.event_type} · <span className="tabular-nums">{money(event.amount_vnd)}</span> ·{' '}
                      <code>{event.event_id}</code>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
