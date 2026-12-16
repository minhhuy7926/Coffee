import {
  loadLedgerReport, loadOrderDetail, loadOrders,
  type CloudOrder, type OrderPage, type RevenueReport,
} from './api';

export type Period = RevenueReport['period'];
export type Range = { from: string; to: string };
export type Series = { values: number[]; partial: boolean; stale?: boolean };
export type Product = { name: string; quantity: number; amount: number };
export type Ranking = { products: Product[]; read: number; attempted: number };

const vnd = new Intl.NumberFormat('vi-VN');
export const money = (value: number) => vnd.format(value) + '\u00a0₫';
export const zone = 'Asia/Ho_Chi_Minh';
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
});
export function today() {
  const parts = calendar.formatToParts(new Date());
  return ['year', 'month', 'day'].map(key => parts.find(p => p.type === key)?.value).join('-');
}
export const shortDate = (iso: string) => iso.slice(5).split('-').reverse().join('/');
export const dateLabel = (range: Range) => range.from === range.to
  ? shortDate(range.from) : shortDate(range.from) + ' – ' + shortDate(range.to);

const dayMs = 86400000;
export function shiftDate(day: string, offset: number) {
  return new Date(Date.parse(day) + offset * dayMs).toISOString().slice(0, 10);
}
export function rangeOf(report: RevenueReport): Range {
  const days = (Date.parse(report.end_date_exclusive) - Date.parse(report.start_date)) / dayMs;
  if (!Number.isInteger(days) || days < 1 || days > 31) throw new Error('Dữ liệu báo cáo không hợp lệ.');
  return { from: report.start_date, to: shiftDate(report.end_date_exclusive, -1) };
}
export function previousRange(period: Period, range: Range): Range {
  if (period === 'month') {
    const to = shiftDate(range.from, -1);
    return { from: to.slice(0, 8) + '01', to };
  }
  return { from: shiftDate(range.from, -7), to: shiftDate(range.to, -7) };
}

export const fetchPage = (range: Range, offset = 0) =>
  loadOrders({ ...range, offset, status: '', search: '', sort: 'newest' });
const paid = (order: CloudOrder) => order.status === 'PAID' || order.status === 'REFUNDED';

// Orders are listed by business date. Attribute sales to the local creation hour,
// never subtract a later refund from the hour in which a sale was made.
const hourFormat = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit' });
export async function hourly(
  range: Range, first: Promise<OrderPage>, signal: AbortSignal, cutoff = Infinity,
): Promise<Series> {
  const values = Array<number>(24).fill(0);
  const seen = new Set<string>();
  let page = await first;
  const total = page.total;
  let offset = 0;
  let partial = false;
  while (!signal.aborted) {
    if (page.offset !== offset || page.total !== total || (total > offset && !page.items.length)) {
      partial = true;
      break;
    }
    for (const order of page.items) {
      if (!order.order_id || seen.has(order.order_id) || order.business_date !== range.from) {
        partial = true;
        continue;
      }
      seen.add(order.order_id);
      if (!paid(order)) continue;
      if (!Number.isSafeInteger(order.created_at_epoch) || order.created_at_epoch <= 0 ||
          !Number.isSafeInteger(order.total_vnd) || order.total_vnd < 0) {
        partial = true;
        continue;
      }
      if (order.created_at_epoch > cutoff) continue;
      const hour = Number(hourFormat.format(order.created_at_epoch * 1000));
      values[hour] = (values[hour] ?? 0) + order.total_vnd;
    }
    offset += page.items.length;
    if (offset >= total || partial) break;
    // Bound the work on a phone, including when the server repeats a page.
    if (offset >= 1000) break;
    try {
      page = await fetchPage(range, offset);
    } catch {
      partial = true;
      break;
    }
  }
  return { values, partial: partial || seen.size !== total };
}

export async function daily(range: Range): Promise<Series> {
  const ledger = await loadLedgerReport({ ...range, method: 'ALL', shift: '' });
  const count = (Date.parse(range.to) - Date.parse(range.from)) / dayMs + 1;
  const values = Array<number>(count).fill(0);
  for (const row of ledger.rows) {
    const index = (Date.parse(row.business_date) - Date.parse(range.from)) / dayMs;
    if (!Number.isInteger(index) || index < 0 || index >= count || !Number.isSafeInteger(row.sales_vnd)) {
      throw new Error('Dữ liệu theo ngày không hợp lệ.');
    }
    values[index] = (values[index] ?? 0) + row.sales_vnd;
  }
  return {
    values, partial: sum(values) !== ledger.totals.sales_vnd, stale: ledger.freshness?.stale,
  };
}

export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

// The API exposes lines per order only. Fetch one page on demand, with at
// most three requests in flight. Never retain customer data or whole invoices.
export async function rankPage(
  page: OrderPage, range: Range, previous: Ranking, seen: Set<string>, signal: AbortSignal,
): Promise<Ranking> {
  const products = new Map(previous.products.map(p => [p.name, { ...p }]));
  const orders = page.items.filter(order => {
    if (!order.order_id || seen.has(order.order_id) || !order.business_date ||
      order.business_date < range.from || order.business_date > range.to) {
      throw new Error('Danh sách đơn đã thay đổi.');
    }
    seen.add(order.order_id);
    return paid(order);
  });
  let read = previous.read;
  const queue = orders.values();
  async function worker() {
    for (const order of queue) {
      if (signal.aborted) return;
      try {
        const detail = (await loadOrderDetail(order.order_id)).order;
        const lines = detail.snapshot?.lines;
        if (detail.order_id !== order.order_id || detail.total_vnd !== order.total_vnd || !detail.snapshot_available || !lines?.length ||
            !lines.every(l => l.product_name_snapshot?.trim() && Number.isSafeInteger(l.quantity) &&
              l.quantity > 0 && Number.isSafeInteger(l.line_total_vnd) && l.line_total_vnd >= 0)) continue;
        for (const line of lines) {
          const name = line.product_name_snapshot.trim();
          const p = products.get(name) ?? { name, quantity: 0, amount: 0 };
          p.quantity += line.quantity;
          // An invoice fully paid with loyalty points contributes units only.
          if (order.total_vnd > 0) p.amount += line.line_total_vnd;
          products.set(name, p);
        }
        read++;
      } catch {
        // A missing snapshot must not discard the other orders.
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return { products: [...products.values()], read, attempted: previous.attempted + orders.length };
}
