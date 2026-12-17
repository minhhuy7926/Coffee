import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminApp } from './AdminApp';
import type { CloudOrder, OrderPage } from './api';
import { SYNTHETIC_COSTS, SYNTHETIC_REVENUE, SYNTHETIC_SHIFTS } from './demoFixtures';
import { OverviewPanel } from './OverviewPanel';
import { daily, hourly, previousRange, rankPage, sum } from './overviewData';

const range = { from: '2026-03-15', to: '2026-03-15' };
const order = (id: string, overrides: Partial<CloudOrder> = {}): CloudOrder => ({
  order_id: id, order_code: id, event_id: id, device_id: 'test', business_date: range.from,
  created_at_epoch: Date.parse('2026-03-14T17:15:00Z') / 1000, status: 'PAID',
  total_vnd: 45000, refunded_vnd: 0, payment_method: 'CASH', ...overrides,
});
const page = (items: CloudOrder[], total = items.length, offset = 0): OrderPage => ({
  items, total, offset, sort: 'newest', source: 'synthetic', limit: 25, cancelled_sync_available: true,
});
const detail = (item: CloudOrder, name: string, quantity: number, amount: number) => ({
  order: { ...item, snapshot_available: true, snapshot: { lines: [
    { product_name_snapshot: name, quantity, line_total_vnd: amount },
  ] } },
});
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const abort = () => new AbortController().signal;

function routes(custom: (url: URL) => Promise<Response> | undefined) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(input => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const result = custom(url);
    if (result) return result;
    if (url.pathname.endsWith('/config')) return json({ mode: 'development', cloud_sync_enabled: true });
    if (url.pathname.endsWith('/revenue')) return json(SYNTHETIC_REVENUE);
    if (url.pathname.endsWith('/shifts')) return json(SYNTHETIC_SHIFTS);
    if (url.pathname.endsWith('/costs/summary')) return json(SYNTHETIC_COSTS);
    if (url.pathname.endsWith('/orders')) return json(page([]));
    return json({}, 503);
  });
}

beforeEach(() => { sessionStorage.setItem('brewpos.admin.access', 'A'.repeat(43)); });
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('Overview breakdowns', () => {
  it('groups by Vietnam hour across UTC midnight, excludes cancellations and leaves refunds in gross sales', async () => {
    const first = page([order('refunded', { status: 'REFUNDED', refunded_vnd: 45000 }),
      order('void', { status: 'CANCELLED' }), order('points', { total_vnd: 0 })], 4);
    const fetch = routes(() => json(page([order('late', { created_at_epoch: Date.parse('2026-03-15T16:59Z') / 1000 })], 4, 3)));
    const result = await hourly(range, Promise.resolve(first), abort());
    expect(result.partial).toBe(false);
    expect(result.values[0]).toBe(45000);
    expect(result.values[23]).toBe(45000);
    expect(sum(result.values)).toBe(90000);
    expect(String(fetch.mock.calls[0]?.[0])).toContain('offset=3');
  });

  it('cuts off the previous day at the same time and flags duplicate pages', async () => {
    const a = order('first');
    const b = order('later', { created_at_epoch: a.created_at_epoch + 3600 });
    const limited = await hourly(range, Promise.resolve(page([a, b])), abort(), a.created_at_epoch);
    expect(sum(limited.values)).toBe(45000);
    routes(() => json(page([a], 2, 1)));
    const duplicate = await hourly(range, Promise.resolve(page([a], 2)), abort());
    expect(duplicate.partial).toBe(true);
    expect(sum(duplicate.values)).toBe(45000);
  });

  it('uses the full previous calendar month, including leap day, and combines payment methods by day', async () => {
    expect(previousRange('month', { from: '2024-03-01', to: '2024-03-31' }))
      .toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(previousRange('day', range)).toEqual({ from: '2026-03-08', to: '2026-03-08' });
    routes(() => json({ rows: [
      { business_date: range.from, sales_vnd: 50000 }, { business_date: range.from, sales_vnd: 20000 },
    ], totals: { net_vnd: 60000, sales_vnd: 70000 } }));
    const result = await daily({ ...range, to: '2026-03-17' });
    expect(result.values).toEqual([70000, 0, 0]);
    expect(result.partial).toBe(false);
  });

  it('counts points toward quantity only, skips cancelled orders, and reports missing snapshots', async () => {
    const free = order('free', { total_vnd: 0 });
    const fetch = routes(url => {
      if (url.pathname.endsWith('/free')) return json(detail(free, 'Cà phê', 2, 60000));
      if (url.pathname.endsWith('/cash')) return json(detail(order('cash'), 'Cà phê', 1, 45000));
      return json({ order: { snapshot_available: false } });
    });
    const result = await rankPage(page([order('cash'), free, order('missing'), order('void', { status: 'CANCELLED' })]),
      range, { read: 0, attempted: 0, products: [] }, new Set(), abort());
    expect(result).toEqual({ read: 2, attempted: 3, products: [{ name: 'Cà phê', quantity: 3, amount: 45000 }] });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('does not request any further pages or snapshots after a period change', async () => {
    const controller = new AbortController();
    const fetch = routes(() => undefined);
    controller.abort();
    const first = page([order('first')], 5);
    await hourly(range, Promise.resolve(first), controller.signal);
    await rankPage(first, range, { read: 0, attempted: 0, products: [] }, new Set(), controller.signal);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Overview interactions', () => {
  it('uses offline fixtures only, opens the exact shift, sorts products, and hides incomplete monthly growth', () => {
    const fetch = routes(() => undefined);
    render(<OverviewPanel demoMode onNavigate={vi.fn()} />);
    expect(screen.getByText('Đỉnh 8–9h')).toBeVisible();
    fireEvent.click(button('Xem số liệu theo giờ'));
    expect(screen.getByRole('table')).toHaveTextContent('460.000');
    fireEvent.click(button(/CA-0014/));
    expect(screen.getByRole('dialog')).toHaveTextContent('Bàn giao (1)');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    const first = () => screen.getAllByRole('listitem')[0];
    expect(first()).toHaveTextContent('Cà phê sữa đá');
    fireEvent.click(button('Doanh thu'));
    expect(first()).toHaveTextContent('Trà đào cam sả');
    fireEvent.click(button('Xem cả 5 món'));
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(button('Tháng'));
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.getByText('Tháng trước')).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps official net totals and shift alerts when the order service fails, with a stale status', async () => {
    routes(url => {
      if (url.pathname.endsWith('/revenue')) return json({ ...SYNTHETIC_REVENUE,
        freshness: { ...SYNTHETIC_REVENUE.freshness, stale: true, pending_count: 3 } });
      if (url.pathname.endsWith('/orders')) return json({}, 503);
    });
    const navigate = vi.fn();
    render(<OverviewPanel onNavigate={navigate} />);
    expect(await screen.findByText(/Không tải được biểu đồ/)).toBeVisible();
    expect(screen.getByText(/3.225.000/)).toBeVisible();
    expect(screen.getByText(/Không đọc được danh sách đơn/)).toBeVisible();
    expect(button(/CA-0014/)).toBeVisible();
    fireEvent.click(button(/3 chờ gửi/));
    expect(navigate).toHaveBeenCalledWith('sync');
  });

  it.each([[401, /Phiên quản trị đã hết/], [403, /không có quyền/]] as const)(
    'surfaces the existing API message for %i instead of showing an empty report', async (status, expected) => {
      routes(url => url.pathname.endsWith('/revenue') ? json({}, status) : undefined);
      render(<OverviewPanel onNavigate={vi.fn()} />);
      expect(await screen.findByText(expected)).toBeVisible();
      expect(screen.queryByText('0 đơn')).toBeNull();
    },
  );

  it('distinguishes an empty day from an error and avoids dividing by zero', async () => {
    routes(url => url.pathname.endsWith('/revenue') ? json({ ...SYNTHETIC_REVENUE,
      metrics: Object.fromEntries(Object.keys(SYNTHETIC_REVENUE.metrics).map(k => [k, 0])) }) : undefined);
    render(<OverviewPanel onNavigate={vi.fn()} />);
    expect(await screen.findByText(/Chưa phát sinh doanh thu/)).toBeVisible();
    expect(await screen.findByText(/Chưa có món bán ra/)).toBeVisible();
    expect(screen.getByText('Trung bình mỗi đơn')).toHaveTextContent('—');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows incomplete coverage, adds another page on demand, and reuses the initial page', async () => {
    const a = order('a');
    const b = order('b');
    const fetch = routes(url => {
      if (url.pathname.endsWith('/orders') && url.searchParams.get('from') === range.from) {
        return url.searchParams.get('offset') === '0' ? json(page([a], 2)) : json(page([b], 2, 1));
      }
      if (url.pathname.endsWith('/a')) return json(detail(a, 'Trà', 1, 45000));
      if (url.pathname.endsWith('/b')) return json(detail(b, 'Trà', 1, 45000));
    });
    render(<OverviewPanel onNavigate={vi.fn()} />);
    expect(await screen.findByText(/Tạm tính trên 1\/2/)).toBeVisible();
    fireEvent.click(button('Tính thêm 1 đơn'));
    expect(await screen.findByText(/Đọc được 2\/2/)).toBeVisible();
    expect(screen.getByRole('listitem')).toHaveTextContent('Trà2');
    expect(fetch.mock.calls.filter(([u]) => String(u).includes('from=2026-03-15') && String(u).includes('offset=0'))).toHaveLength(1);
  });

  it('ignores old responses, shows a recoverable failure, and leaves the shift usable', async () => {
    let finish!: (value: Response) => void;
    const slow = new Promise<Response>(resolve => { finish = resolve; });
    routes(url => url.pathname.endsWith('/revenue')
      ? url.searchParams.get('period') === 'day' ? slow : json({}, 503) : undefined);
    render(<OverviewPanel onNavigate={vi.fn()} />);
    expect(button('Làm mới')).toBeDisabled();
    fireEvent.click(button('Tuần'));
    expect(await screen.findByText(/Không tải được doanh thu/)).toBeVisible();
    await act(async () => { finish(await json(SYNTHETIC_REVENUE)); });
    expect(screen.queryByText(/3.225.000/)).toBeNull();
    expect(button(/CA-0014/)).toBeEnabled();
    expect(button('Làm mới')).toBeEnabled();
  });

  it('passes the inclusive report dates to order history, while normal navigation is unfiltered', async () => {
    routes(() => undefined);
    render(<AdminApp />);
    fireEvent.click(await screen.findByRole('button', { name: /Đối chiếu đơn/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('1.850.000');
    fireEvent.click(within(dialog).getByRole('button', { name: /Xem đơn trong kỳ/ }));
    await waitFor(() => expect(button('Bộ lọc')).toBeVisible());
    fireEvent.click(button('Bộ lọc'));
    expect(screen.getByLabelText('Từ ngày')).toHaveValue(range.from);
    expect(screen.getByLabelText('Đến ngày')).toHaveValue(range.to);
    fireEvent.click(button('Ca & nhân viên'));
    fireEvent.click(button('Đơn hàng'));
    fireEvent.click(button('Bộ lọc'));
    expect(screen.getByLabelText('Từ ngày')).toHaveValue('');
  });
});
