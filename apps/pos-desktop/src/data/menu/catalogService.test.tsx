import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POSShellPage } from '../../pages/POSShellPage';
import {
  CatalogLoadError,
  loadCatalogFromSqlite,
  mapCatalogSnapshotToMenu,
  photodataMenu,
  type CatalogSnapshotDto,
  type LoadedCatalog,
} from './index';

function buildMockSnapshot(priceOverrideForDenDa?: number): CatalogSnapshotDto {
  return {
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
      base_price_vnd:
        item.id === 'coffee_01' && priceOverrideForDenDa !== undefined
          ? priceOverrideForDenDa
          : item.priceVnd,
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
  };
}

describe('SQLite Catalog Loader & Snapshot Safety (BP-09)', () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('throws CatalogLoadError instead of silently falling back to static Photodata when Tauri runtime is absent', async () => {
    await expect(loadCatalogFromSqlite()).rejects.toMatchObject({
      name: 'CatalogLoadError',
      code: 'TAURI_UNAVAILABLE',
    });
  });

  it('maps SQLite snapshot into 10 categories and 55 items while preserving integer VND and image paths', () => {
    const mapped = mapCatalogSnapshotToMenu(buildMockSnapshot());
    expect(mapped.categories).toHaveLength(10);
    expect(mapped.items).toHaveLength(55);
    expect(mapped.items[0].priceVnd).toBe(30000);
    expect(mapped.items[0].imageSrc).toBe('/photodata/images/coffee/den_da.jpg');
    expect(mapped.items[0].isAvailable).toBe(true);
  });

  it('rejects non-integer VND or unsafe image path from malformed catalog payload', () => {
    const badSnapshot = buildMockSnapshot();
    const tampered: CatalogSnapshotDto = {
      ...badSnapshot,
      products: [
        {
          ...badSnapshot.products[0],
          image_path: '../secret.jpg',
        },
      ],
    };
    expect(() => mapCatalogSnapshotToMenu(tampered)).toThrow(CatalogLoadError);
  });

  it('displays explicit error UI without static fallback when SQLite fails, and supports retry', async () => {
    const loader = vi.fn(async (): Promise<LoadedCatalog> => {
      throw new CatalogLoadError('SQLITE_UNAVAILABLE', 'DB locked or missing');
    });
    loader.mockImplementationOnce(async () => {
      throw new CatalogLoadError('SQLITE_UNAVAILABLE', 'DB locked or missing');
    });
    loader.mockImplementationOnce(async () => mapCatalogSnapshotToMenu(buildMockSnapshot()));

    render(<POSShellPage catalogLoader={loader} />);

    expect(await screen.findByText('Không thể đọc thực đơn trên máy')).toBeInTheDocument();
    expect(screen.getByText('DB locked or missing')).toBeInTheDocument();
    expect(screen.queryByText('Đen đá')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Thử tải lại' }));
    expect(
      await screen.findByRole('button', { name: 'Chọn món Đen đá' }),
    ).toBeInTheDocument();
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('preserves CartLine price snapshot when catalog price updates on reload', async () => {
    const loaderV1 = vi.fn(async () => mapCatalogSnapshotToMenu(buildMockSnapshot(30000)));
    const loaderV2 = vi.fn(async () => mapCatalogSnapshotToMenu(buildMockSnapshot(35000)));

    const { rerender } = render(<POSShellPage catalogLoader={loaderV1} />);

    // Add Đen đá at 30.000 ₫ into cart via minimal card -> customize modal
    const addBtnInitial = await screen.findByRole('button', { name: 'Chọn món Đen đá' });
    fireEvent.click(addBtnInitial);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /Thêm vào đơn — 30\.000/ }),
    );

    const orderPanel = screen.getByRole('complementary', { name: 'Giỏ hàng' });
    expect(
      within(orderPanel).getAllByText('30.000\u00A0₫', { normalizer: (s) => s }).length,
    ).toBeGreaterThanOrEqual(1);

    // Reload catalog with updated SQLite price (35.000 ₫) -> customize shows 35.000 ₫, cart keeps 30.000 ₫ snapshot
    rerender(<POSShellPage catalogLoader={loaderV2} />);
    await screen.findByRole('button', { name: 'Chọn món Đen đá' });
    fireEvent.click(screen.getByRole('button', { name: 'Chọn món Đen đá' }));
    expect(
      await within(screen.getByRole('dialog')).findByRole('button', {
        name: /Thêm vào đơn — 35\.000/,
      }),
    ).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hủy' }));
    expect(
      within(orderPanel).getAllByText('30.000\u00A0₫', { normalizer: (s) => s }).length,
    ).toBeGreaterThanOrEqual(1);
    expect(within(orderPanel).queryByText('35.000\u00A0₫')).not.toBeInTheDocument();
  });
});
