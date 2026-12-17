import '@testing-library/jest-dom/vitest';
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

describe('Admin Web remote orders display (no dining table management)', () => {
  it('omits dining tables navigation and renders synced orders with BottomSheet detail', async () => {
    sessionStorage.setItem('brewpos.admin.access', 'valid-admin-token');

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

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
            cash_sales_vnd: 0,
            transfer_sales_vnd: 0,
            cash_refunds_vnd: 0,
            transfer_refunds_vnd: 0,
            gross_sales_vnd: 0,
            refunds_vnd: 0,
            net_sales_vnd: 0,
            paid_count: 0,
            refund_count: 0,
          },
          freshness: {
            stale: false,
            device_count: 0,
            unknown_device_count: 0,
            pending_count: 0,
            failed_count: 0,
            conflict_count: 0,
            last_reported_at_epoch: null,
            last_accepted_at_epoch: null,
            stale_after_seconds: 120,
          },
        });
      }
      if (url.endsWith('/api/v1/admin/shifts')) {
        return json({
          open_shift: null,
          review_pending_count: 0,
          shifts: [],
          sync: {
            stale: false,
            device_count: 0,
            unknown_device_count: 0,
            pending_count: 0,
            failed_count: 0,
            conflict_count: 0,
            last_reported_at_epoch: null,
            last_accepted_at_epoch: null,
            stale_after_seconds: 120,
          },
          role_boundary_note: 'ADMIN_READ_ONLY',
        });
      }
      if (url.includes('/api/v1/admin/costs/summary')) {
        return json({ error: 'skip' }, 404);
      }
      if (url.includes('/api/v1/admin/orders?')) {
        return json({
          items: [
            {
              order_id: 'ord-1c-1',
              order_code: 'ORD-0101',
              display_code: 'OR001',
              order_day: '2026-12-03',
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
              order_id: 'ord-1c-points',
              order_code: 'ORD-0103',
              event_id: 'evt-3',
              device_id: 'pos-1',
              business_date: '2026-12-16',
              status: 'PAID',
              payment_method: 'CASH',
              total_vnd: 0,
              created_at_epoch: 1765860000,
              refunded_vnd: 0,
              service_mode: 'DINE_IN',
              table_id: 'tbl_b05',
              table_name_snapshot: 'Bàn 05',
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
            display_code: 'OR001',
            order_day: '2026-12-03',
            event_id: 'evt-1',
            device_id: 'pos-1',
            business_date: '2026-12-03',
            status: 'PAID',
            payment_method: 'CASH',
            total_vnd: 35000,
            created_at_epoch: 1764723600,
            refunded_vnd: 0,
            snapshot_available: false,
            snapshot: null,
          },
          events: [],
        });
      }
      return json({ error: 'unexpected' }, 404);
    });

    render(<AdminApp />);
    await waitFor(() => expect(screen.getByText('Doanh thu thuần')).toBeVisible());
    expect(screen.queryByRole('button', { name: 'Quản lý bàn' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Đơn hàng' }));
    await waitFor(() => expect(screen.getByText('OR001')).toBeVisible());
    expect(screen.queryByText(/Tại quán · Bàn 01/i)).not.toBeInTheDocument();
    // A bill paid 100% with points is shown as such, never as a cash payment.
    expect(screen.getByText('Trả hết bằng điểm')).toBeVisible();
    expect(screen.getAllByText('Tiền mặt')).toHaveLength(2);

    const firstOrderRow = screen.getByRole('button', { name: /OR001/ });
    fireEvent.click(firstOrderRow);
    const sheet = await screen.findByRole('dialog', { name: 'Chi tiết OR001' });
    expect(sheet).toBeVisible();
  });
});
