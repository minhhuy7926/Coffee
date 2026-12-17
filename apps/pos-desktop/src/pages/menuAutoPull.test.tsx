import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { POSShellPage, type OrderServicePort } from './POSShellPage';
import { mapCatalogSnapshotToMenu, type LoadedCatalog, type MenuCacheStatusDto } from '../data/menu';

function makeCatalog(coffeePrice: number, milkTeaAvailable: boolean): LoadedCatalog {
  return {
    categories: [
      { id: 'coffee', name: 'Cà phê', count: 1 },
      { id: 'milk_tea', name: 'Trà sữa', count: 1 },
    ],
    items: [
      {
        id: 'coffee_01',
        name: 'Đen đá',
        categoryId: 'coffee',
        categoryName: 'Cà phê',
        priceVnd: coffeePrice,
        currency: 'VND',
        rawImagePath: 'images/coffee/den_da.jpg',
        imageSrc: '/photodata/images/coffee/den_da.jpg',
        imageWidth: 640,
        imageHeight: 640,
        imageSource: 'local',
        aiGenerated: false,
        isAvailable: true,
      },
      {
        id: 'milk_tea_01',
        name: 'Trà sữa truyền thống',
        categoryId: 'milk_tea',
        categoryName: 'Trà sữa',
        priceVnd: 40_000,
        currency: 'VND',
        rawImagePath: 'images/milk_tea/tra_sua_truyen_thong.jpg',
        imageSrc: '/photodata/images/milk_tea/tra_sua_truyen_thong.jpg',
        imageWidth: 640,
        imageHeight: 640,
        imageSource: 'local',
        aiGenerated: false,
        isAvailable: milkTeaAvailable,
      },
    ],
    state: {
      seed_state: 'SEEDED',
      seed_version: '1',
      seed_source: 'photodata',
      seeded_at: '2026-12-02T00:00:00Z',
      total_categories: 2,
      active_categories: 2,
      total_products: 2,
      active_products: 2,
    },
  };
}

const STUB_ORDER_SERVICE: OrderServicePort = {
  saveOrder: vi.fn(),
  listUnpaidOrders: vi.fn().mockResolvedValue([]),
  getOrderDetail: vi.fn(),
};

describe('POSShellPage auto-pull menu refresh (Slice 1B)', () => {
  it('reloads catalog on new revision, marks sold-out items, preserves open cart snapshot, and applies new price to new orders', async () => {
    let currentCatalog = makeCatalog(30_000, true);
    let currentMenuStatus: MenuCacheStatusDto = {
      applied_revision: 1,
      last_checked_at: '2026-12-02T10:00:00Z',
      last_error: '',
      stale: false,
    };

    const catalogLoader = vi.fn(async () => currentCatalog);
    const menuCacheLoader = vi.fn(async () => currentMenuStatus);

    render(
      <POSShellPage
        catalogLoader={catalogLoader}
        menuCacheLoader={menuCacheLoader}
        menuCachePollMs={50}
        orderService={STUB_ORDER_SERVICE}
      />,
    );

    // Wait for initial catalog & add Đen đá at old price 30.000 ₫ into the open cart
    const coffeeBtn = await screen.findByRole('button', { name: /Đen đá/i });
    fireEvent.click(coffeeBtn);
    fireEvent.click(await screen.findByRole('button', { name: /Thêm vào đơn/i }));
    expect(screen.getByRole('button', { name: /Thanh toán \(30\.000\s*₫\)/i })).toBeInTheDocument();

    // Simulate Web Admin pushing revision 2: Đen đá -> 42.000 ₫, Trà sữa truyền thống -> Hết món
    currentCatalog = makeCatalog(42_000, false);
    currentMenuStatus = {
      applied_revision: 2,
      last_checked_at: '2026-12-02T10:01:00Z',
      last_error: '',
      stale: false,
    };

    // Background poll detects revision 2 -> silently reloads catalog without touching open cart
    await waitFor(
      () => {
        expect(screen.getByText(/Thực đơn vừa cập nhật từ Cloud \(bản #2\)/i)).toBeInTheDocument();
      },
      { timeout: 2000 },
    );

    // Open cart MUST still preserve old 30.000 ₫ snapshot!
    expect(screen.getByRole('button', { name: /Thanh toán \(30\.000\s*₫\)/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Thanh toán \(42\.000\s*₫\)/i })).not.toBeInTheDocument();

    // Sold-out product is now disabled in catalog
    const soldOutCard = screen.getByRole('button', { name: /Trà sữa truyền thống/i });
    expect(soldOutCard).toBeDisabled();

    // Clear cart to start a NEW order -> adding Đen đá now uses new price 42.000 ₫
    fireEvent.click(screen.getByRole('button', { name: /Xóa đơn/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Xóa tất cả/i }));
    fireEvent.click(screen.getByRole('button', { name: /Đen đá/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Thêm vào đơn/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Thanh toán \(42\.000\s*₫\)/i })).toBeInTheDocument();
    });
  });

  it('loads inactive products from offline cache and enables them on the next revision', async () => {
    const catalog = makeCatalog(30_000, true);
    let active = false;
    render(<POSShellPage
      catalogLoader={async () => ({
        ...catalog, items: catalog.items.map(item => ({ ...item, isActive: active })),
      })}
      menuCacheLoader={async () => ({
        applied_revision: active ? 2 : 1, last_checked_at: null, last_error: 'Offline', stale: !active,
      })}
      menuCachePollMs={50} orderService={STUB_ORDER_SERVICE}
    />);
    const button = await screen.findByRole('button', { name: 'Đen đá, Ngừng bán' });
    expect(button).toBeDisabled();
    expect(button.closest('article')).toHaveClass('is-sold-out');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
    active = true;
    expect(await screen.findByRole('button', { name: 'Chọn món Đen đá' })).toBeEnabled();
  });

  it('surfaces honest 401/offline stale warning while keeping SQLite cached items sellable', async () => {
    const catalogLoader = vi.fn(async () => makeCatalog(36_000, true));
    const menuCacheLoader = vi.fn(async () => ({
      applied_revision: 1,
      last_checked_at: '2026-12-02T10:02:00Z',
      last_error:
        'Token đồng bộ không hợp lệ hoặc đã bị thu hồi (HTTP 401/403). Đang dùng menu trên máy.',
      stale: true,
    }));

    render(
      <POSShellPage
        catalogLoader={catalogLoader}
        menuCacheLoader={menuCacheLoader}
        menuCachePollMs={0}
        orderService={STUB_ORDER_SERVICE}
      />,
    );

    expect(
      await screen.findByText(/Token đồng bộ không hợp lệ hoặc đã bị thu hồi \(HTTP 401\/403\)/i),
    ).toBeInTheDocument();

    // Cashier can still add cached item while offline / 401!
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Đen đá/i }));
    });
    fireEvent.click(await screen.findByRole('button', { name: /Thêm vào đơn/i }));
    expect(screen.getByRole('button', { name: /Thanh toán \(36\.000\s*₫\)/i })).toBeInTheDocument();
  });

  it('loads real SQLite product_variants without duplicate sizes, locks is_active=false, preserves open line size snapshot, and uses updated Cloud size price for new orders', async () => {
    const buildSnapshot = (sizeLAdj: number, xlActive: boolean) =>
      mapCatalogSnapshotToMenu({
        categories: [
          { id: 'coffee', name: 'Cà phê', sort_order: 1, is_active: true, product_count: 1 },
          { id: 'milk_tea', name: 'Trà sữa', sort_order: 2, is_active: true, product_count: 1 },
        ],
        products: [
          {
            id: 'coffee_01',
            category_id: 'coffee',
            category_name: 'Cà phê',
            name: 'Đen đá',
            base_price_vnd: 30_000,
            currency: 'VND',
            image_path: 'images/coffee/den_da.jpg',
            image_width: 640,
            image_height: 640,
            image_source: 'local',
            ai_generated: false,
            is_active: true,
            is_available: true,
            sort_order: 1,
            updated_at: '2026-12-02T10:00:00Z',
          },
          {
            id: 'milk_tea_01',
            category_id: 'milk_tea',
            category_name: 'Trà sữa',
            name: 'Trà sữa truyền thống',
            base_price_vnd: 40_000,
            currency: 'VND',
            image_path: 'images/milk_tea/tra_sua_truyen_thong.jpg',
            image_width: 640,
            image_height: 640,
            image_source: 'local',
            ai_generated: false,
            is_active: true,
            is_available: true,
            sort_order: 2,
            updated_at: '2026-12-02T10:00:00Z',
          },
        ],
        variants: [
          // Intentional duplicate row to verify dedup
          {
            id: 'var_coffee_m',
            product_id: 'coffee_01',
            name: 'Size M',
            price_adjustment_vnd: 0,
            is_active: true,
            updated_at: '2026-12-02T10:00:00Z',
          },
          {
            id: 'var_coffee_m',
            product_id: 'coffee_01',
            name: 'Size M',
            price_adjustment_vnd: 0,
            is_active: true,
            updated_at: '2026-12-02T10:00:00Z',
          },
          {
            id: 'var_coffee_l',
            product_id: 'coffee_01',
            name: 'Size L',
            price_adjustment_vnd: sizeLAdj,
            is_active: true,
            updated_at: '2026-12-02T10:00:00Z',
          },
          {
            id: 'var_coffee_xl',
            product_id: 'coffee_01',
            name: 'Size XL',
            price_adjustment_vnd: 10_000,
            is_active: xlActive,
            updated_at: '2026-12-02T10:00:00Z',
          },
        ],
        state: {
          seed_state: 'SEEDED',
          seed_version: '1',
          seed_source: 'photodata',
          seeded_at: '2026-12-02T00:00:00Z',
          total_categories: 2,
          active_categories: 2,
          total_products: 2,
          active_products: 2,
        },
      });

    let currentCatalog = buildSnapshot(5_000, true);
    let currentMenuStatus: MenuCacheStatusDto = {
      applied_revision: 1,
      last_checked_at: '2026-12-02T10:00:00Z',
      last_error: '',
      stale: false,
    };

    const catalogLoader = vi.fn(async () => currentCatalog);
    const menuCacheLoader = vi.fn(async () => currentMenuStatus);

    render(
      <POSShellPage
        catalogLoader={catalogLoader}
        menuCacheLoader={menuCacheLoader}
        menuCachePollMs={50}
        orderService={STUB_ORDER_SERVICE}
      />,
    );

    // 1. Product WITHOUT Cloud variants uses the owner-approved size prices (16/12/2026): no "Cỡ tạm" label.
    fireEvent.click(await screen.findByRole('button', { name: /Trà sữa truyền thống/i }));
    expect(await screen.findByRole('group', { name: 'Chọn kích cỡ ly' })).toBeInTheDocument();
    expect(screen.queryByText('Cỡ tạm (chưa chốt bảng giá)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));

    // 2. Product WITH Cloud variants shows zero duplicate sizes (exactly 3 pills),
    // and adds Size L (+5.000 ₫ -> 35.000 ₫) to the open cart
    fireEvent.click(screen.getByRole('button', { name: /Đen đá/i }));
    const sizeGroup1 = await screen.findByRole('group', { name: 'Chọn kích cỡ ly' });
    expect(within(sizeGroup1).getAllByRole('button')).toHaveLength(3);
    fireEvent.click(within(sizeGroup1).getByRole('button', { name: /Size L \(\+5\.000\s*₫\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Thêm vào đơn/i }));
    expect(screen.getByRole('button', { name: /Thanh toán \(35\.000\s*₫\)/i })).toBeInTheDocument();

    // 3. Web Admin pushes revision 2: Size L -> +9.000 ₫, Size XL -> is_active = false
    currentCatalog = buildSnapshot(9_000, false);
    currentMenuStatus = {
      applied_revision: 2,
      last_checked_at: '2026-12-02T10:01:00Z',
      last_error: '',
      stale: false,
    };

    await waitFor(
      () => {
        expect(screen.getByText(/Thực đơn vừa cập nhật từ Cloud \(bản #2\)/i)).toBeInTheDocument();
      },
      { timeout: 2000 },
    );

    // Existing open cart line keeps old 35.000 ₫ price (NOT silently changed to 39.000 ₫!)
    expect(screen.getByRole('button', { name: /Thanh toán \(35\.000\s*₫\)/i })).toBeInTheDocument();

    // Editing the existing open cart line preserves old +5.000 ₫ size snapshot & disables inactive Size XL
    fireEvent.click(screen.getByRole('button', { name: /Chỉnh sửa Đen đá/i }));
    const editSizeGroup = await screen.findByRole('group', { name: 'Chọn kích cỡ ly' });
    expect(
      within(editSizeGroup).getByRole('button', { name: /Size L \(\+5\.000\s*₫\) · giữ giá cũ/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(editSizeGroup).getByRole('button', { name: /Size XL.*Ngừng bán/i }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));

    // 4. Clear cart and create NEW order -> Size L uses NEW +9.000 ₫ (39.000 ₫), Size XL is disabled
    fireEvent.click(screen.getByRole('button', { name: /Xóa đơn/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Xóa tất cả/i }));
    fireEvent.click(screen.getByRole('button', { name: /Đen đá/i }));
    const newSizeGroup = await screen.findByRole('group', { name: 'Chọn kích cỡ ly' });
    expect(
      within(newSizeGroup).getByRole('button', { name: /Size XL.*Ngừng bán/i }),
    ).toBeDisabled();
    fireEvent.click(within(newSizeGroup).getByRole('button', { name: /Size L \(\+9\.000\s*₫\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Thêm vào đơn/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Thanh toán \(39\.000\s*₫\)/i })).toBeInTheDocument();
    });
  });
});
