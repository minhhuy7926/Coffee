import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { OrderPage } from './api';
import { fetchPage, money, rankPage, type Range, type Ranking } from './overviewData';

const empty: Ranking = { products: [], attempted: 0, read: 0 };

export function BestSellers({ page, range, demo }: {
  page?: OrderPage | null; range: Range; demo?: Ranking;
}) {
  const [sort, setSort] = useState<'quantity' | 'amount'>('quantity');
  const [expanded, setExpanded] = useState(false);
  const [ranking, setRanking] = useState(demo ?? empty);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(!demo);
  const [failed, setFailed] = useState(false);
  const session = useRef<{ controller: AbortController; seen: Set<string> } | null>(null);
  const { from, to } = range;

  useEffect(() => {
    if (!page) return;
    const controller = new AbortController();
    const seen = new Set<string>();
    session.current = { controller, seen };
    rankPage(page, { from, to }, empty, seen, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setRanking(result);
      setOffset(page.items.length);
      setBusy(false);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [page, from, to]);

  async function more() {
    if (!session.current || !page || busy) return;
    const { controller, seen } = session.current;
    setBusy(true);
    try {
      const next = await fetchPage(range, offset);
      if (next.total !== page.total || next.offset !== offset || !next.items.length) {
        throw new Error('Danh sách đơn đã thay đổi.');
      }
      const result = await rankPage(next, range, ranking, seen, controller.signal);
      if (controller.signal.aborted) return;
      setRanking(result);
      setOffset(offset + next.items.length);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const error = failed || page === null || (page && !page.items.length && page.total > 0);
  const remaining = page ? page.total - offset : 0;
  const ordered = ranking.products.filter(p => p[sort] > 0).sort((a, b) =>
    b[sort] - a[sort] || b.quantity - a.quantity || a.name.localeCompare(b.name, 'vi'));
  const max = ordered[0]?.[sort] ?? 0;
  return (
    <section className="ov-card ov-ranking" aria-label="Xếp hạng món">
      <div className="ov-line">
        <h2>Món bán chạy</h2>
        <div role="group" aria-label="Xếp hạng theo" className="ov-sort">
          <button type="button" aria-pressed={sort === 'quantity'} onClick={() => setSort('quantity')}>Số lượng</button>
          <button type="button" aria-pressed={sort === 'amount'} onClick={() => setSort('amount')}>Doanh thu</button>
        </div>
      </div>
      {offset > 0 && remaining > 0 && (
        <p className="ov-warning" role="status">Tạm tính trên {offset}/{page?.total} đơn mới nhất.</p>
      )}
      {error && <p className="ov-warning" role="alert">Không đọc được danh sách đơn. Hãy làm mới để thử lại.</p>}
      {!error && busy && <p role="status">Đang tổng hợp món…</p>}
      {!error && !busy && !ranking.attempted && !remaining && <p className="ov-state">Chưa có món bán ra trong kỳ.</p>}
      {sort === 'amount' && ranking.read > 0 && !ordered.length && <p>Chưa có món thu tiền.</p>}
      {ordered.length > 0 && (
        <ol>{ordered.slice(0, expanded ? undefined : 3).map((product, i) => (
          <li key={product.name}>
            <span aria-hidden="true">{i + 1}</span>
            <div>
              <div className="ov-line">
                <strong>{product.name}</strong>
                <b>{sort === 'quantity' ? product.quantity : money(product.amount)}</b>
              </div>
              <div className="ov-track" aria-hidden="true">
                <i style={{ width: (max ? product[sort] / max * 100 : 0) + '%' }} />
              </div>
            </div>
          </li>
        ))}</ol>
      )}
      {ordered.length > 3 && (
        <button type="button" className="ov-link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Thu gọn' : 'Xem cả ' + ordered.length + ' món'}
          {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        </button>
      )}
      {ranking.attempted > 0 && <p className={ranking.read !== ranking.attempted ? 'ov-warning' : undefined} role="status">
        Đọc được {ranking.read}/{ranking.attempted} đơn đã bán.
        {ranking.read < ranking.attempted ? ' Thiếu chi tiết món.' : ''}
      </p>}
      {ordered.length > 0 && <p>{sort === 'amount' ? 'Trước giảm giá toàn đơn và hoàn tiền. Loại đơn trả hết bằng điểm.' : 'Số lượng trước hoàn tiền.'}</p>}
      {remaining > 0 && !error && !busy && (
        <button type="button" className="ov-link" onClick={more}>
          Tính thêm {Math.min(remaining, page?.limit ?? 25)} đơn
        </button>
      )}
    </section>
  );
}
