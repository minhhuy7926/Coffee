import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminApp } from './AdminApp';
import { SYNTHETIC_INVENTORY_STOCK, SYNTHETIC_REVENUE, SYNTHETIC_SHIFTS } from './demoFixtures';
import { buildAdminAlerts } from './notifications';

const ADMIN = 'A'.repeat(43);

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
    localStorage.clear();
  }
  delete (window as unknown as { webkit?: unknown }).webkit;
  vi.unstubAllGlobals();
});

describe('buildAdminAlerts', () => {
  it('deduplicates open pending shift and applies strict < 20% low-stock rule', () => {
    const result = buildAdminAlerts(SYNTHETIC_SHIFTS, {
      low_stock_threshold_percent: 20,
      items: [
        { ...SYNTHETIC_INVENTORY_STOCK.items[0]!, current_stock: 1.99, max_stock: 10 },
        { ...SYNTHETIC_INVENTORY_STOCK.items[1]!, current_stock: 4, max_stock: 20 },
      ],
      movements: [],
    });

    expect(result.pendingShifts).toHaveLength(1);
    expect(result.pendingShifts[0]?.shiftCode).toBe('CA-0014');
    expect(result.lowStockItems).toHaveLength(1);
    expect(result.lowStockItems[0]?.name).toBe(SYNTHETIC_INVENTORY_STOCK.items[0]?.name);
    expect(result.totalCount).toBe(2);
  });
});

describe('AdminApp notifications for pending shifts and low stock', () => {
  it('fires native iOS notification + badge without duplicate alerts and opens targeted tabs from NotificationSheet', async () => {
    const postMessage = vi.fn();
    (window as unknown as { webkit?: unknown }).webkit = {
      messageHandlers: { brewposNotify: { postMessage } },
    };

    const lowMilk = {
      item_id: 'stk-milk',
      name: 'Sữa tươi thanh trùng',
      category: 'INGREDIENTS' as const,
      unit: 'hộp',
      current_stock: 1,
      max_stock: 10,
      last_unit_cost_vnd: 35000,
      supplier: 'Vinamilk',
      updated_at_epoch: 1797400000,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/admin/config')) {
          return new Response(JSON.stringify({ mode: 'development', cloud_sync_enabled: true }), { status: 200 });
        }
        if (url.endsWith('/admin/revenue')) {
          return new Response(JSON.stringify(SYNTHETIC_REVENUE), { status: 200 });
        }
        if (url.endsWith('/admin/shifts')) {
          return new Response(JSON.stringify(SYNTHETIC_SHIFTS), { status: 200 });
        }
        if (url.endsWith('/admin/inventory/stock')) {
          return new Response(
            JSON.stringify({
              low_stock_threshold_percent: 20,
              items: [lowMilk],
              movements: [],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ items: [], total: 0, limit: 25, offset: 0, sort: 'newest' }), { status: 200 });
      }),
    );

    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    render(<AdminApp />);

    const bell = await screen.findByRole('button', { name: 'Thông báo' });
    await waitFor(() => expect(bell).toHaveTextContent('2'));

    expect(await screen.findByText('Cảnh báo cửa hàng')).toBeVisible();
    expect(screen.getByText('1 ca cần duyệt · 1 nguyên liệu sắp hết')).toBeVisible();

    expect(postMessage).toHaveBeenCalledWith({ action: 'checkPermission' });
    expect(postMessage).toHaveBeenCalledWith({ action: 'badge', count: 2 });
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'notify',
        title: 'Cảnh báo cửa hàng',
        body: '1 ca cần duyệt · 1 nguyên liệu sắp hết',
        badge: 2,
      }),
    );

    const notifyCountBefore = postMessage.mock.calls.filter(([msg]) => msg?.action === 'notify').length;
    expect(notifyCountBefore).toBe(1);

    // Open NotificationSheet -> refresh should NOT duplicate native notification for same alerts
    fireEvent.click(bell);
    const sheet = await screen.findByRole('dialog', { name: 'Thông báo' });
    expect(sheet).toHaveTextContent('CA-0014');
    expect(sheet).toHaveTextContent('Sữa tươi thanh trùng');

    fireEvent.click(screen.getByRole('button', { name: 'Làm mới thông báo' }));
    await waitFor(() =>
      expect(postMessage.mock.calls.filter(([msg]) => msg?.action === 'badge').length).toBeGreaterThanOrEqual(2),
    );
    expect(postMessage.mock.calls.filter(([msg]) => msg?.action === 'notify')).toHaveLength(1);

    // Click low stock item -> navigates to Kho filtered to Sắp hết (< 20%)
    fireEvent.click(screen.getByRole('button', { name: /Sữa tươi thanh trùng/ }));
    expect(await screen.findByRole('heading', { name: /Danh sách tồn kho/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /Sắp hết \(< 20%\)/ })).toHaveAttribute('aria-pressed', 'true');

    // Open NotificationSheet again and click pending shift -> navigates to Ca làm > Ca chờ duyệt
    fireEvent.click(bell);
    await screen.findByRole('dialog', { name: 'Thông báo' });
    fireEvent.click(screen.getByRole('button', { name: /CA-0014 · Thiếu/ }));
    expect(await screen.findByRole('heading', { name: 'Ca chờ duyệt' })).toBeVisible();
  });

  it('registers native APNs token, handles test push, and opens targeted tab from push tap', async () => {
    const postMessage = vi.fn();
    (window as unknown as { webkit?: unknown }).webkit = {
      messageHandlers: { brewposNotify: { postMessage } },
    };

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/admin/config')) {
        return new Response(JSON.stringify({ mode: 'development', cloud_sync_enabled: true }), { status: 200 });
      }
      if (url.endsWith('/admin/revenue')) {
        return new Response(JSON.stringify(SYNTHETIC_REVENUE), { status: 200 });
      }
      if (url.endsWith('/admin/shifts')) {
        return new Response(JSON.stringify(SYNTHETIC_SHIFTS), { status: 200 });
      }
      if (url.endsWith('/admin/inventory/stock')) {
        return new Response(JSON.stringify(SYNTHETIC_INVENTORY_STOCK), { status: 200 });
      }
      if (url.endsWith('/admin/push/devices')) {
        return new Response(JSON.stringify({ status: 'registered', apns_configured: true, active_devices: 1 }), {
          status: 200,
        });
      }
      if (url.endsWith('/admin/push/test')) {
        return new Response(JSON.stringify({ ok: true, apns_configured: true, sent: 1, failed: 0 }), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [], total: 0, limit: 25, offset: 0, sort: 'newest' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    render(<AdminApp />);

    const bell = await screen.findByRole('button', { name: 'Thông báo' });

    act(() => {
      window.dispatchEvent(new CustomEvent('brewpos:notify-permission', { detail: { status: 'granted' } }));
      window.dispatchEvent(
        new CustomEvent('brewpos:push-token', {
          detail: { token: 'cd'.repeat(32), environment: 'sandbox', bundleId: 'com.gianghuy.brewpos.admin' },
        }),
      );
    });

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/admin/push/devices'),
        expect.objectContaining({ method: 'POST' }),
      ),
    );

    fireEvent.click(bell);
    const sheet = await screen.findByRole('dialog', { name: 'Thông báo' });
    expect(sheet).toHaveTextContent('Apple Push sẵn sàng');

    const testButton = screen.getByRole('button', { name: 'Thử thông báo khóa màn hình (5s)' });
    fireEvent.click(testButton);
    expect(await screen.findByText('Đã gửi tới 1 thiết bị qua Apple Push.')).toBeVisible();

    // Simulate tapping a remote push notification targeting shifts
    act(() => {
      window.dispatchEvent(new CustomEvent('brewpos:push-open', { detail: { target: 'shifts' } }));
    });
    expect(await screen.findByRole('heading', { name: 'Ca chờ duyệt' })).toBeVisible();
  });
});
