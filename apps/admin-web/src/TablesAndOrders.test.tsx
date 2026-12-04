import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminApp } from './AdminApp';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('Admin Web dining tables CRUD and synced order table snapshot display', () => {
  it('creates, disables tables via Admin API and renders table snapshot on synced orders', async () => {
    sessionStorage.setItem('brewpos.admin.access', 'valid-admin-token');

    const tablesState = [
      {
        table_id: 'tbl_b01',
        table_code: 'B01',
        name: 'Bàn 01',
        sort_order: 1,
        is_active: true,
        updated_at_epoch: 1764723600,
      },
    ];

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';

      if (url.endsWith('/api/v1/admin/config')) {
        return json({ mode: 'development', cloud_sync_enabled: true });
      }
      if (url.includes('/api/v1/admin/revenue')) {
        return json({
          period: 'day',
          anchor: '2026-12-03',
          start_date: '2026-12-03',
          end_date_exclusive: '2026-12-04',
          metrics: {
            cash_sales_vnd: 0, transfer_sales_vnd: 0, cash_refunds_vnd: 0, transfer_refunds_vnd: 0,
            gross_sales_vnd: 0, refunds_vnd: 0, net_sales_vnd: 0, paid_count: 0, refund_count: 0,
          },
          freshness: {
            stale: false, device_count: 0, unknown_device_count: 0,
            pending_count: 0, failed_count: 0, conflict_count: 0,
            last_reported_at_epoch: null, last_accepted_at_epoch: null, stale_after_seconds: 120,
          },
        });
      }
      if (url.endsWith('/api/v1/admin/shifts')) {
        return json({
          open_shift: null,
          review_pending_count: 0,
          shifts: [],
          sync: {
            stale: false, device_count: 0, unknown_device_count: 0,
            pending_count: 0, failed_count: 0, conflict_count: 0,
            last_reported_at_epoch: null, last_accepted_at_epoch: null, stale_after_seconds: 120,
          },
          role_boundary_note: 'ADMIN_READ_ONLY',
        });
      }
      if (url.includes('/api/v1/admin/costs/summary')) {
        return json({ error: 'skip' }, 404);
      }
      if (url.endsWith('/api/v1/admin/tables') && method === 'GET') {
        return json({ tables: tablesState });
      }
      if (url.endsWith('/api/v1/admin/tables') && method === 'POST') {
        const payload = JSON.parse(String(init?.body)) as { table_code: string; name: string; sort_order: number; is_active: boolean };
        const created = {
          table_id: 'tbl_b02',
          table_code: payload.table_code.toUpperCase(),
          name: payload.name,
          sort_order: payload.sort_order,
          is_active: payload.is_active,
          updated_at_epoch: 1764723700,
        };
        tablesState.push(created);
        return json({ table: created }, 201);
      }
      if (url.includes('/api/v1/admin/tables/') && method === 'PUT') {
        const id = decodeURIComponent(url.split('/').pop() ?? '');
        const payload = JSON.parse(String(init?.body)) as { table_code: string; name: string; sort_order: number; is_active: boolean };
        const idx = tablesState.findIndex((t) => t.table_id === id);
        const existing = tablesState[idx];
        if (idx >= 0 && existing) {
          tablesState[idx] = { ...existing, ...payload };
          return json({ table: tablesState[idx] });
        }
        return json({ error: 'NOT_FOUND' }, 404);
      }
      if (url.includes('/api/v1/admin/orders?')) {
        return json({
          items: [
            {
              order_id: 'ord-1c-1',
              order_code: 'ORD-0101',
              event_id: 'evt-1',
              device_id: 'pos-1',
              business_date: '2026-12-03',
              status: 'PAID',
              payment_method: 'CASH',
              total_vnd: 35000,
              created_at_epoch: 1764723600,
              refunded_vnd: 0,
              service_mode: 'DINE_IN',
              table_id: 'tbl_b01',
              table_name_snapshot: 'Bàn 01',
            },
            {
              order_id: 'ord-1c-2',
              order_code: 'ORD-0102',
              event_id: 'evt-2',
              device_id: 'pos-1',
              business_date: '2026-12-03',
              status: 'PAID',
              payment_method: 'CASH',
              total_vnd: 30000,
              created_at_epoch: 1764723650,
              refunded_vnd: 0,
              service_mode: 'TAKEAWAY',
              table_id: null,
              table_name_snapshot: '',
            },
            {
              order_id: 'ord-1c-legacy',
              order_code: 'ORD-0010',
              event_id: 'evt-0',
              device_id: 'pos-1',
              business_date: '2026-12-01',
              status: 'PAID',
              payment_method: 'CASH',
              total_vnd: 25000,
              created_at_epoch: 1764550800,
              refunded_vnd: 0,
              service_mode: 'UNKNOWN',
              table_id: null,
              table_name_snapshot: '',
            },
          ],
          total: 3,
          limit: 25,
          offset: 0,
          sort: 'newest',
          source: 'D1',
          cancelled_sync_available: false,
        });
      }
      if (url.endsWith('/api/v1/admin/orders/ord-1c-1')) {
        return json({
          order: {
            order_id: 'ord-1c-1',
            order_code: 'ORD-0101',
            event_id: 'evt-1',
            device_id: 'pos-1',
            business_date: '2026-12-03',
            status: 'PAID',
            payment_method: 'CASH',
            total_vnd: 35000,
            created_at_epoch: 1764723600,
            refunded_vnd: 0,
            service_mode: 'DINE_IN',
            table_id: 'tbl_b01',
            table_name_snapshot: 'Bàn 01',
            snapshot_available: false,
            snapshot: null,
          },
          events: [],
        });
      }
      return json({ error: 'unexpected' }, 404);
    });

    render(<AdminApp />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Quản lý bàn' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Quản lý bàn' }));
    await waitFor(() => expect(screen.getByText('Bàn 01')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Thêm bàn' }));
    fireEvent.change(screen.getByLabelText('Mã bàn'), { target: { value: 'b02' } });
    fireEvent.change(screen.getByLabelText('Tên hiển thị'), { target: { value: 'Bàn 02 - Ngoài trời' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình bàn' }));

    await waitFor(() => expect(screen.getByText('Bàn 02 - Ngoài trời')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/admin/tables',
      expect.objectContaining({ method: 'POST' }),
    );

    const disableButtons = screen.getAllByRole('button', { name: 'Tắt bàn' });
    const firstDisable = disableButtons[0];
    if (!firstDisable) throw new Error('Expected disable button');
    fireEvent.click(firstDisable);
    await waitFor(() => expect(screen.getByText('Đã tắt')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Đơn hàng' }));
    await waitFor(() => expect(screen.getByText('Tại quán · Bàn 01')).toBeTruthy());
    expect(screen.getByText('Mang đi')).toBeTruthy();
    expect(screen.getByText('Chưa rõ (đơn cũ)')).toBeTruthy();

    const firstView = screen.getAllByRole('button', { name: 'Xem' })[0];
    if (!firstView) throw new Error('Expected view button');
    fireEvent.click(firstView);
    await waitFor(() => expect(screen.getByText('Chi tiết ORD-0101')).toBeTruthy());
  });
});
