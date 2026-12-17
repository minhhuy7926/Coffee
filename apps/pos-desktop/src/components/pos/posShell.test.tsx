import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { photodataMenu, type CatalogSnapshotResponseDto } from '../../data/menu';
import { POSShellPage } from '../../pages/POSShellPage';

function buildSqliteCatalogResponse(): CatalogSnapshotResponseDto {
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
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'get_catalog_snapshot') {
      return buildSqliteCatalogResponse();
    }
    if (cmd === 'list_unpaid_orders') {
      return { available: true, orders: [], error: null };
    }
    throw new Error(`Unexpected command ${cmd}`);
  }),
}));

describe('BrewPOS Interactive Cart, Modifiers & Search UI with SQLite Catalog (BP-05 + BP-06 + BP-10)', () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('puts staff shift close beside the item count instead of the top bar', async () => {
    render(<POSShellPage operatorRole="STAFF" operatorName="Huy" />);

    const sidebar = await screen.findByRole('complementary', { name: 'Danh mục thực đơn' });
    const closeShift = within(sidebar).getByRole('button', { name: 'Kết ca' });
    expect(closeShift.parentElement).toHaveTextContent('55 món');
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'Kết ca' })).not.toBeInTheDocument();

    fireEvent.click(closeShift);
    expect(await screen.findByRole('dialog', { name: 'Ca tiền mặt' })).toBeInTheDocument();
  });

  it('shows stale Cloud menu warning while keeping the local catalog usable', async () => {
    render(<POSShellPage menuCacheStatusOverride={{
      applied_revision: 2,
      last_checked_at: '2026-11-30T00:00:00Z',
      last_error: 'Không thể cập nhật thực đơn từ Cloud. Đang dùng menu trên máy.',
      stale: true,
    }} />);
    expect(await screen.findByText('Đang dùng thực đơn trên máy')).toBeInTheDocument();
    expect(screen.getByText('Không thể cập nhật thực đơn từ Cloud. Đang dùng menu trên máy.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Chọn món Đen đá' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Thêm vào đơn — 30\.000/ }));
    expect(screen.getByRole('complementary', { name: 'Giỏ hàng' })).toHaveTextContent('Đen đá');
  });

  it('hides the order rail until an item is added, keeps Đơn chờ accessible, and supports minimal card -> customize add + quantity controls + 1->0 remove', async () => {
    render(<POSShellPage />);

    expect(await screen.findByText('Sẵn sàng bán')).toBeInTheDocument();
    expect(await screen.findByText('Lưu trên máy · 10 nhóm · 55 món')).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Giỏ hàng' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đơn chờ (0)' })).toBeInTheDocument();

    // Select minimal card Đen đá -> opens Customize dialog with Size, Sugar, Ice & Topping options
    const addDenDaBtn = await screen.findByRole('button', { name: 'Chọn món Đen đá' });
    fireEvent.click(addDenDaBtn);
    const denDaDialog = screen.getByRole('dialog');
    expect(within(denDaDialog).getByText('Topping thêm')).toBeInTheDocument();
    fireEvent.click(within(denDaDialog).getByRole('button', { name: /Thêm vào đơn — 30\.000/ }));

    const orderPanel = screen.getByRole('complementary', { name: 'Giỏ hàng' });
    expect(within(orderPanel).getByText('Đen đá')).toBeInTheDocument();
    expect(within(orderPanel).getByText('1 món · Đơn mới')).toBeInTheDocument();
    expect(within(orderPanel).getByRole('button', { name: 'Xóa đơn' })).toBeEnabled();

    // Add same default Đen đá again -> merges to quantity 2 (60.000 ₫)
    fireEvent.click(addDenDaBtn);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Thêm vào đơn — 30\.000/ }));
    expect(within(orderPanel).getByText('2 món · Đơn mới')).toBeInTheDocument();

    // Increment -> 3 (90.000 ₫), decrement back to 1, decrement 1 -> 0 removes line cleanly
    const incBtn = within(orderPanel).getByRole('button', { name: 'Tăng số lượng Đen đá' });
    const decBtn = within(orderPanel).getByRole('button', { name: 'Giảm số lượng Đen đá' });
    fireEvent.click(incBtn);
    expect(within(orderPanel).getByText('3 món · Đơn mới')).toBeInTheDocument();

    fireEvent.click(decBtn);
    fireEvent.click(decBtn);
    expect(within(orderPanel).getByText('1 món · Đơn mới')).toBeInTheDocument();

    fireEvent.click(decBtn);
    expect(screen.queryByRole('complementary', { name: 'Giỏ hàng' })).not.toBeInTheDocument();
  });

  it('opens Customize Dialog with SQLite toppings, sugar/ice levels & Vietnamese notes, keeps separate config lines, and supports cancel & edit', async () => {
    render(<POSShellPage />);

    // Open customize dialog for Trà sữa trân châu đường đen (milk_tea_02: 40.000 ₫)
    const customizeBtn = await screen.findByRole('button', {
      name: 'Chọn món Trà sữa trân châu đường đen',
    });
    fireEvent.click(customizeBtn);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Tùy chỉnh: Trà sữa trân châu đường đen/)).toBeInTheDocument();

    // Cancel without adding keeps order rail hidden
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Giỏ hàng' })).not.toBeInTheDocument();

    // Reopen, toggle Trân châu dẻo (+7.000 ₫), set qty = 2, add Vietnamese note
    fireEvent.click(customizeBtn);
    const activeDialog = screen.getByRole('dialog');
    fireEvent.click(within(activeDialog).getByText('Topping thêm'));
    fireEvent.click(within(activeDialog).getByRole('button', { name: /Trân châu dẻo/ }));
    fireEvent.click(within(activeDialog).getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(within(activeDialog).getByText('Thêm ghi chú'));
    fireEvent.change(within(activeDialog).getByLabelText(/Ghi chú món/), {
      target: { value: 'Ít đá, 70% đường' },
    });

    // Confirm button shows 2 * (40.000 + 7.000 real Photodata topping price) = 94.000 ₫
    const confirmBtn = within(activeDialog).getByRole('button', {
      name: /Thêm vào đơn — 94\.000/,
    });
    fireEvent.click(confirmBtn);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Also verify selecting 50% đường & 25% đá inside Customize Dialog
    fireEvent.click(customizeBtn);
    const levelDialog = screen.getByRole('dialog');
    const sugar = within(levelDialog).getByRole('combobox', { name: /Mức đường/ }) as HTMLSelectElement;
    expect(Array.from(sugar.options, option => option.value)).toEqual(['0', '25', '50', '75', '100']);
    expect(sugar).toHaveValue('100');
    fireEvent.change(sugar, { target: { value: '61' } });
    expect(sugar).toHaveValue('100');
    fireEvent.change(sugar, { target: { value: '50' } });
    fireEvent.change(within(levelDialog).getByRole('combobox', { name: /Mức đá/ }), { target: { value: '25' } });
    fireEvent.click(within(levelDialog).getByRole('button', { name: /Thêm vào đơn — 40\.000/ }));

    const orderPanel = screen.getByRole('complementary', { name: 'Giỏ hàng' });
    expect(within(orderPanel).getByText('3 món · Đơn mới')).toBeInTheDocument();
    expect(within(orderPanel).getByText(/50% đường/)).toBeInTheDocument();
    expect(within(orderPanel).getByText(/25% đá/)).toBeInTheDocument();
    expect(within(orderPanel).getByText(/Ghi chú: Ít đá, 70% đường/)).toBeInTheDocument();
    expect(
      within(orderPanel).getAllByText('134.000\u00A0₫', { normalizer: (s) => s }).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('requires confirmation dialog to clear all items and preserves active search/category filters', async () => {
    render(<POSShellPage availabilityMapOverride={{ coffee_03: 'sold_out_demo' }} />);

    const searchInput = screen.getByRole('searchbox', { name: 'Tìm tên món' });
    const sidebarNav = screen.getByRole('navigation', { name: 'Chọn nhóm món' });
    fireEvent.click(await within(sidebarNav).findByRole('button', { name: /Cà phê/ }));
    fireEvent.change(searchInput, { target: { value: 'den' } });

    // Sold-out item in Cà phê cannot be added (search "bac xiu")
    fireEvent.change(searchInput, { target: { value: 'bac xiu' } });
    expect(screen.getByRole('button', { name: /Caffe bạc xỉu.*Hết hàng/ })).toBeDisabled();

    // Add Đen đá while Cà phê + "den" filter active
    fireEvent.change(searchInput, { target: { value: 'den' } });
    fireEvent.click(screen.getByRole('button', { name: 'Chọn món Đen đá' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Thêm vào đơn — 30\.000/ }));

    // Clear order dialog -> Cancel keeps item
    const orderPanel = screen.getByRole('complementary', { name: 'Giỏ hàng' });
    fireEvent.click(within(orderPanel).getByRole('button', { name: 'Xóa đơn' }));
    const confirmDialog = screen.getByRole('dialog');
    expect(within(confirmDialog).getByText('Xóa toàn bộ đơn hàng?')).toBeInTheDocument();
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Hủy' }));
    expect(within(orderPanel).getByText('Đen đá')).toBeInTheDocument();

    // Confirm clear -> hides empty order rail while keeping active search "den" and category Cà phê!
    fireEvent.click(within(orderPanel).getByRole('button', { name: 'Xóa đơn' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa tất cả' }));
    expect(screen.queryByRole('complementary', { name: 'Giỏ hàng' })).not.toBeInTheDocument();
    expect(searchInput).toHaveValue('den');
    expect(screen.getByRole('heading', { name: 'Cà phê' })).toBeInTheDocument();
  });

  it('preserves BP-05 IME-safe Vietnamese search, empty state reset, and Kem mix vị PENDING_OWNER_DECISION notice', async () => {
    render(<POSShellPage />);

    // Open Kem mix vị (2 vị tự chọn) customization dialog -> shows PENDING_OWNER_DECISION notice
    const sidebarNav = screen.getByRole('navigation', { name: 'Chọn nhóm món' });
    fireEvent.click(await within(sidebarNav).findByRole('button', { name: /Kem mix vị/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Chọn món Kem mix vị (2 vị tự chọn)' }));
    expect(screen.getByText(/Chờ xác nhận danh sách vị kem/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));

    // Empty search + IME check
    const searchInput = screen.getByRole('searchbox', { name: 'Tìm tên món' });
    searchInput.focus();
    fireEvent.compositionStart(searchInput);
    fireEvent.change(searchInput, { target: { value: 'dde' } });
    fireEvent.compositionEnd(searchInput, { target: { value: 'khongtontai' } });
    expect(screen.getByText('Không tìm thấy món phù hợp')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
    expect(searchInput).toHaveValue('');
    expect(screen.getAllByRole('listitem')).toHaveLength(photodataMenu.itemCount);
  });
});
