import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminApp } from './AdminApp';
import { SYNTHETIC_COSTS, SYNTHETIC_INVENTORY_STOCK, SYNTHETIC_REVENUE, SYNTHETIC_SHIFTS } from './demoFixtures';

const ADMIN = 'A'.repeat(43);

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function stubSheetApi(mode: 'ok' | 'not_connected' | 'uncertain_fail') {
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.includes('/api/v1/admin/config')) {
      return new Response(JSON.stringify({ mode: 'development', cloud_sync_enabled: true }), { status: 200 });
    }
    if (url.includes('/api/v1/admin/revenue')) {
      return new Response(JSON.stringify(SYNTHETIC_REVENUE), { status: 200 });
    }
    if (url.includes('/api/v1/admin/shifts')) {
      return new Response(JSON.stringify(SYNTHETIC_SHIFTS), { status: 200 });
    }
    if (url.includes('/api/v1/admin/costs/summary')) {
      return new Response(JSON.stringify(SYNTHETIC_COSTS), { status: 200 });
    }
    if (url.includes('/api/v1/admin/inventory/stock')) {
      return new Response(JSON.stringify(SYNTHETIC_INVENTORY_STOCK), { status: 200 });
    }
    if (url.includes('/api/v1/admin/costs/quick-purchase') && options?.method === 'POST') {
      if (mode === 'not_connected') {
        return new Response(
          JSON.stringify({ error: { code: 'GOOGLE_SHEETS_NOT_CONNECTED', message: 'Chưa kết nối Google Sheet.' } }),
          { status: 503 },
        );
      }
      if (mode === 'uncertain_fail') {
        return new Response(
          JSON.stringify({
            error: {
              code: 'SHEET_WRITE_FAILED',
              message: 'Chưa rõ kết quả ghi. Hãy kiểm tra Sheet trước khi thử lại.',
            },
          }),
          { status: 502 },
        );
      }
      return new Response(
        JSON.stringify({ status: 'saved', tab: 'INGREDIENTS', range: "'Sổ mua hàng (Nguyên liệu)'!A10:F10" }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ items: [], total: 0, limit: 25, offset: 0, sort: 'newest' }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('QuickPurchaseSheet Cloud Sheet integration', () => {
  it('parses "Mua sữa 3 hộp giá 200k" from Overview quick action and confirms only after HTTP 200 saved', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    const fetchMock = stubSheetApi('ok');

    render(<AdminApp />);
    const quickBtn = await screen.findByRole('button', { name: 'Ghi mua' });
    fireEvent.click(quickBtn);

    const dialog = await screen.findByRole('dialog', { name: 'Ghi nhanh vào Sheet' });
    expect(dialog).toHaveTextContent('12MWN5…_Zf8');

    const input = screen.getByLabelText('Nội dung mua');
    fireEvent.change(input, { target: { value: 'Mua sữa 3 hộp giá 200k' } });

    expect(screen.getByText('3 hộp')).toBeVisible();
    expect(screen.getByText('200.000 ₫')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Ghi vào Sheet' }));
    expect(await screen.findByText(/Đã ghi "sữa".*Sổ mua hàng \(Nguyên liệu\)/i)).toBeVisible();

    const postCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/v1/admin/costs/quick-purchase'));
    expect(postCall).toBeTruthy();
    const body = JSON.parse(String((postCall?.[1] as RequestInit | undefined)?.body ?? '{}'));
    expect(body).toEqual({
      tab: 'INGREDIENTS',
      item_name: 'sữa',
      quantity: 3,
      unit: 'hộp',
      amount_vnd: 200_000,
      note: '',
      idempotency_key: expect.stringMatching(/^[A-Za-z0-9:_-]{8,128}$/),
    });
  });

  it('never fakes success on 503 or uncertain 502 and preserves idempotency_key after manual check on retry', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    const fetchMock = stubSheetApi('uncertain_fail');

    render(<AdminApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi mua' }));
    const input = await screen.findByLabelText('Nội dung mua');
    fireEvent.change(input, { target: { value: 'Mua sữa 3 hộp giá 200k' } });

    const submit = screen.getByRole('button', { name: 'Ghi vào Sheet' });
    fireEvent.click(submit);

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Chưa rõ kết quả ghi'));
    expect(screen.queryByText(/Đã ghi/)).toBeNull();
    expect(input).toHaveValue('Mua sữa 3 hộp giá 200k');

    const confirmCheck = screen.getByRole('checkbox', { name: /Tôi đã kiểm tra Sheet/i });
    expect(submit).toBeDisabled();
    fireEvent.click(confirmCheck);
    expect(submit).toBeEnabled();

    fireEvent.click(submit);
    await waitFor(() => {
      const posts = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/v1/admin/costs/quick-purchase'));
      expect(posts).toHaveLength(2);
      const firstBody = JSON.parse(String((posts[0]?.[1] as RequestInit | undefined)?.body ?? '{}'));
      const secondBody = JSON.parse(String((posts[1]?.[1] as RequestInit | undefined)?.body ?? '{}'));
      expect(firstBody.idempotency_key).toBe(secondBody.idempotency_key);
    });
  });
});
