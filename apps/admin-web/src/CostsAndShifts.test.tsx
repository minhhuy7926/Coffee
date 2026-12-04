import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AdminApp } from './AdminApp';
import { SYNTHETIC_COSTS, SYNTHETIC_INGREDIENTS, SYNTHETIC_REVENUE, SYNTHETIC_SHIFTS } from './demoFixtures';

const ADMIN = 'A'.repeat(43);

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function stubAdminApi({ notConnected = false }: { notConnected?: boolean } = {}) {
  const costs = notConnected
    ? {
        ...SYNTHETIC_COSTS,
        source: {
          ...SYNTHETIC_COSTS.source,
          connection_status: 'NOT_CONNECTED',
          connection_label: 'Chưa kết nối Google Sheets',
          last_synced_at_epoch: null,
        },
        totals: {
          ingredient_purchases_vnd: 0,
          consumable_supplies_vnd: 0,
          asset_multi_period_vnd: 0,
          salary_net_payable_vnd: 0,
          other_operating_vnd: 0,
          included_operating_cost_vnd: 0,
        },
        items: [],
        salaries: [],
        row_errors: [],
        import_history: [],
      }
    : SYNTHETIC_COSTS;

  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.includes('/api/v1/admin/config')) {
      return new Response(JSON.stringify({ mode: 'development', cloud_sync_enabled: false }), { status: 200 });
    }
    if (url.includes('/api/v1/admin/revenue')) {
      return new Response(JSON.stringify(SYNTHETIC_REVENUE), { status: 200 });
    }
    if (url.includes('/api/v1/admin/shifts')) {
      return new Response(JSON.stringify(SYNTHETIC_SHIFTS), { status: 200 });
    }
    if (url.includes('/api/v1/admin/ingredients')) {
      return new Response(JSON.stringify(SYNTHETIC_INGREDIENTS), { status: 200 });
    }
    if (url.includes('/api/v1/admin/costs/sync') && options?.method === 'POST') {
      return new Response(
        JSON.stringify({
          error: {
            code: 'GOOGLE_SHEETS_NOT_CONNECTED',
            message: 'Chưa kết nối Google Sheets. Vui lòng cấu hình Service Account (chỉ đọc).',
          },
        }),
        { status: 503 },
      );
    }
    if (url.includes('/api/v1/admin/costs/summary')) {
      return new Response(JSON.stringify(costs), { status: 200 });
    }
    return new Response(JSON.stringify({ revision: 0, categories: [], products: [], variants: [] }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('P1 Admin Web 6-Area Redesign & demochitieu Honesty', () => {
  it('renders KPI cards on Overview, navigates to Shifts, Ingredients (COGS disclaimer), and Costs (consumables vs assets & Col J salary)', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    stubAdminApi();

    render(<AdminApp />);
    expect(await screen.findByText('Kết nối hệ thống')).toBeVisible();
    expect(await screen.findByText(/Chi phí đã nhập & Lợi nhuận tạm tính/i)).toBeVisible();

    // Navigate to Ca & nhân viên
    fireEvent.click(screen.getByRole('button', { name: 'Ca & nhân viên' }));
    expect(await screen.findByText(/Có 1 ca gắn cờ CẦN ADMIN DUYỆT/i)).toBeVisible();
    expect(screen.getByText(/Bàn giao đủ tiền mặt và chìa khóa két/i)).toBeVisible();

    // Navigate to Nguyên liệu -> explicit COGS disclaimer
    fireEvent.click(screen.getByRole('button', { name: 'Nguyên liệu' }));
    expect(await screen.findByText(/Chưa tính giá vốn tiêu thụ \(COGS\)/i)).toBeVisible();
    expect(screen.getByText(/Cà phê hạt rang mộc \(mẫu\)/i)).toBeVisible();

    // Navigate to Chi phí & lợi nhuận -> provisional sample banner, assets separated, Col J salary
    fireEvent.click(screen.getByRole('button', { name: 'Chi phí & lợi nhuận' }));
    expect(await screen.findByText(/Nguồn chi phí: Bảng chi phí mẫu Google Sheet/i)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Tài sản nhiều kỳ/i }));
    expect(await screen.findByText(/Máy xay cà phê quầy bar \(mẫu\)/i)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Bảng lương kỳ/i }));
    expect(await screen.findByText(/Bảng lương kỳ — Nguồn chính cột Thực nhận \(J\)/i)).toBeVisible();
    expect(screen.getByText('Nhân viên mẫu A')).toBeVisible();
  });

  it('shows honest NOT_CONNECTED state and surfaces sync failure without faking success', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    stubAdminApi({ notConnected: true });

    render(<AdminApp />);
    await screen.findByText('Kết nối hệ thống');
    fireEvent.click(screen.getByRole('button', { name: 'Chi phí & lợi nhuận' }));
    expect(await screen.findByText('Chưa kết nối Google Sheets')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Đồng bộ chi phí' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Chưa kết nối Google Sheets/i);
  });
});
