import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { photodataMenu, type CatalogSnapshotResponseDto } from './data/menu';
import App from './App';

function buildMockSqliteResponse(): CatalogSnapshotResponseDto {
  return {
    available: true,
    error: null,
    snapshot: {
      categories: photodataMenu.categories.map((cat, index) => ({
        id: cat.id,
        name: cat.name,
        sort_order: index,
        is_active: true,
        product_count: cat.count,
      })),
      products: photodataMenu.items.map((item, index) => ({
        id: item.id,
        category_id: item.categoryId,
        category_name: item.categoryName,
        name: item.name,
        base_price_vnd: item.priceVnd,
        currency: item.currency,
        image_path: item.rawImagePath,
        image_width: item.imageWidth,
        image_height: item.imageHeight,
        image_source: item.imageSource,
        ai_generated: item.aiGenerated,
        is_active: true,
        is_available: true,
        sort_order: index,
        updated_at: '2026-11-30T00:00:00Z',
      })),
      state: {
        seed_state: 'seeded',
        seed_version: '1.0',
        seed_source: 'photodata_initial_seed',
        seeded_at: '2026-11-30T00:00:00Z',
        total_categories: 10,
        active_categories: 10,
        total_products: 55,
        active_products: 55,
      },
    },
  };
}

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: { input?: { staff_id?: string } }) => {
    if (cmd === 'get_catalog_snapshot') {
      return buildMockSqliteResponse();
    }
    if (cmd === 'get_menu_cache_status') {
      return { available: true, status: { applied_revision: 1, last_checked_at: null, last_error: '', stale: false }, error: null };
    }
    if (cmd === 'list_unpaid_orders') {
      return { available: true, orders: [], error: null };
    }
    if (cmd === 'auth_status') {
      return { available: true, needs_bootstrap: false, session: null, error: null };
    }
    if (cmd === 'list_login_accounts') {
      return {
        available: true,
        accounts: [
          { staff_id: 'admin', display_name: 'Chủ quán', role: 'ADMIN', is_active: true, is_locked: false },
          { staff_id: 'staff01', display_name: 'Thu ngân 1', role: 'STAFF', is_active: true, is_locked: false },
        ],
        error: null,
      };
    }
    if (cmd === 'login_cloud_admin') {
      return {
        session_token: 'test-session',
        staff_id: 'admin123',
        display_name: 'Quản trị viên',
        role: 'ADMIN',
      };
    }
    if (cmd === 'login_staff') {
      const requestedId = args?.input?.staff_id ?? 'admin123';
      if (requestedId === 'staff01') {
        return {
          available: true,
          needs_bootstrap: false,
          session: {
            session_token: 'staff-session',
            staff_id: 'staff01',
            display_name: 'Thu ngân 1',
            role: 'STAFF',
          },
          error: null,
        };
      }
      return { available: true, needs_bootstrap: false, session: {
        session_token: 'test-session', staff_id: 'admin123', display_name: 'Quản trị viên', role: 'ADMIN',
      }, error: null };
    }
    if (cmd === 'logout_staff') {
      return { available: true, needs_bootstrap: null, session: null, error: null };
    }
    if (cmd === 'get_sales_history') {
      return {
        available: true,
        summary: {
          today_gross_sales_vnd: 0,
          today_refunds_vnd: 0,
          today_net_sales_vnd: 0,
          today_order_count: 0,
          all_time_net_sales_vnd: 0,
          recent_orders: [],
        },
        error: null,
      };
    }
    if (cmd === 'get_backup_health') {
      return {
        available: true,
        health: {
          status: 'NOT_CONFIGURED',
          destination: null,
          last_backup_id: null,
          last_backup_at: null,
          last_backup_at_epoch: null,
          last_error: null,
          same_volume: null,
          physical_drive_verified: false,
        },
        error: null,
      };
    }
    if (cmd === 'get_shift_opening_context') {
      return {
        available: true,
        context: {
          current_staff: { staff_id: 'staff01', display_name: 'Thu ngân 1', role: 'STAFF' },
          active_shift: null,
          last_closed_shift: null,
          recent_shifts: [],
        },
        error: null,
      };
    }
    if (cmd === 'open_cash_shift') {
      return {
        available: true,
        shift: {
          shift_id: 'shift-new-1',
          shift_code: 'CA-0001',
          status: 'SHIFT_OPEN',
          shift_type: 'SANG',
          planned_start_hm: '06:30',
          planned_end_hm: '14:00',
          crosses_midnight: false,
          opened_by_staff_id: 'staff01',
          opened_by_name_snapshot: 'Thu ngân 1',
          current_staff_id: 'staff01',
          current_staff_name_snapshot: 'Thu ngân 1',
          opening_float_vnd: 200000,
          opening_variance_vnd: 0,
          opening_note: '',
          needs_admin_review: false,
          expected_cash_vnd: null,
          counted_cash_vnd: null,
          variance_vnd: null,
          close_note: '',
          opened_at: '2026-12-02T01:00:00.000Z',
          closed_at: null,
        },
        error: null,
      };
    }
    throw new Error(`Unexpected command ${cmd}`);
  }),
}));

describe('BrewPOS App Root with SQLite Catalog IPC (BP-10)', () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('loads 55 SQLite products and 10 categories via Tauri IPC and shows order persistence actions with Checkout DEMO', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('tab', { name: /Quản trị viên/ }));
    fireEvent.change(await screen.findByLabelText(/Tài khoản Admin Cloud/), { target: { value: 'admin123' } });
    fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: 'Admin@123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    // Admin lands directly on the integrated Admin Workspace homepage
    expect(await screen.findByText(/Doanh thu thuần hôm nay/)).toBeInTheDocument();
    // Admin switches to POS counter in 1 click
    fireEvent.click(screen.getByRole('button', { name: /Mở quầy bán hàng \(POS\)/ }));

    expect(await screen.findByText('Lưu trên máy · 10 nhóm · 55 món')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'BrewPOS Terminal' })).toBeInTheDocument();
    expect(screen.getByText('Sẵn sàng bán')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đơn chờ (0)' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Giỏ hàng' })).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Tìm tên món' })).toBeEnabled();

    // Order rail opens once a drink is added to the cart
    fireEvent.click(screen.getByRole('button', { name: 'Chọn món Đen đá' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Thêm vào đơn/ }));
    expect(screen.getByRole('complementary', { name: 'Giỏ hàng' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lưu đơn' })).toBeEnabled();
    expect(screen.getByRole('button', { name: /^Thanh toán/ })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Khóa phiên làm việc' }));
    expect(await screen.findByRole('heading', { name: 'Đăng nhập tại quầy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lưu đơn' })).not.toBeInTheDocument();
  });

  it('hides Admin-only controls for STAFF sessions and handles session expiration cleanly', async () => {
    render(<App />);

    fireEvent.click(await screen.findByRole('tab', { name: /Nhân viên/ }));
    fireEvent.change(screen.getByLabelText(/Tên đăng nhập/), {
      target: { value: 'staff01' },
    });
    fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: 'Staff@123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    // P0: STAFF lands on Shift Opening Gate first before entering POS
    expect(await screen.findByRole('heading', { name: 'Kiểm tra và mở ca làm việc' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Tiền mặt thực có trong két/), {
      target: { value: '200000' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Xác nhận mở ca & Vào bán' }));
    });

    expect(await screen.findByText('Thu ngân 1 · Nhân viên')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Quản lý nhân viên' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sao lưu và phục hồi' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Quản lý thực đơn' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cài đặt quán và VietQR' })).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(
        new CustomEvent('brewpos-session-expired', {
          detail: { reason: 'Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.' },
        }),
      );
    });

    expect(await screen.findByRole('heading', { name: 'Đăng nhập tại quầy' })).toBeInTheDocument();
    expect(
      screen.getByText('Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.'),
    ).toBeInTheDocument();
  });

  it('preserves unsaved in-progress order across 15-minute idle auto-lock (LOG_048)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<App />);

      fireEvent.click(await screen.findByRole('tab', { name: /Quản trị viên/ }));
      fireEvent.change(await screen.findByLabelText(/Tài khoản Admin Cloud/), {
        target: { value: 'admin123' },
      });
      fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: 'Admin@123' } });
      fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

      expect(await screen.findByText(/Doanh thu thuần hôm nay/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Mở quầy bán hàng \(POS\)/ }));
      expect(await screen.findByText('Lưu trên máy · 10 nhóm · 55 món')).toBeInTheDocument();

      // Add an item without clicking "Lưu đơn"
      fireEvent.click(screen.getByRole('button', { name: 'Chọn món Đen đá' }));
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: /Thêm vào đơn/ }),
      );
      const orderPanel = screen.getByRole('complementary', { name: 'Giỏ hàng' });
      expect(within(orderPanel).getByText('Đen đá')).toBeInTheDocument();
      expect(within(orderPanel).getByText('1 món · Đơn mới')).toBeInTheDocument();

      // Advance 15 minutes with no user interaction -> idle auto-lock fires
      await act(async () => {
        vi.advanceTimersByTime(15 * 60 * 1000);
      });

      expect(await screen.findByRole('heading', { name: 'Đăng nhập tại quầy' })).toBeInTheDocument();
      expect(
        screen.getByText(/Phiên làm việc đã tự khóa sau 15 phút không thao tác.*được giữ tạm/),
      ).toBeInTheDocument();

      // Sign back in -> resumes POS with the unsaved draft order intact
      fireEvent.click(await screen.findByRole('tab', { name: /Quản trị viên/ }));
      fireEvent.change(await screen.findByLabelText(/Tài khoản Admin Cloud/), {
        target: { value: 'admin123' },
      });
      fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: 'Admin@123' } });
      fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

      const restoredPanel = await screen.findByRole('complementary', { name: 'Giỏ hàng' });
      expect(within(restoredPanel).getByText('Đen đá')).toBeInTheDocument();
      expect(within(restoredPanel).getByText('1 món · Đơn mới')).toBeInTheDocument();
      expect(
        screen.getByText('Đã khôi phục đơn đang làm dở trước khi khóa màn hình.'),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
