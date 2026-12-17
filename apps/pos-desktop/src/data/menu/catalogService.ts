import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isSafeProductImagePath, resolveProductImageUrl } from './imageResolver';
import type { MenuCategory, MenuItem, MenuVariant } from './types';

export interface CatalogVariantDto {
  readonly id: string;
  readonly product_id: string;
  readonly name: string;
  readonly price_adjustment_vnd: number;
  readonly is_active: boolean;
  readonly updated_at: string;
}

export interface CatalogCategoryDto {
  readonly id: string;
  readonly name: string;
  readonly sort_order: number;
  readonly is_active: boolean;
  readonly product_count: number;
}

export interface CatalogProductDto {
  readonly id: string;
  readonly category_id: string;
  readonly category_name: string;
  readonly name: string;
  readonly base_price_vnd: number;
  readonly currency: string;
  readonly image_path: string;
  readonly image_width: number;
  readonly image_height: number;
  readonly image_source: string;
  readonly ai_generated: boolean;
  readonly is_active: boolean;
  readonly is_available: boolean;
  readonly sort_order: number;
  readonly updated_at: string;
}

export interface CatalogStateDto {
  readonly seed_state: string | null;
  readonly seed_version: string | null;
  readonly seed_source: string | null;
  readonly seeded_at: string | null;
  readonly total_categories: number;
  readonly active_categories: number;
  readonly total_products: number;
  readonly active_products: number;
}

export interface CatalogSnapshotDto {
  readonly categories: readonly CatalogCategoryDto[];
  readonly products: readonly CatalogProductDto[];
  readonly variants?: readonly CatalogVariantDto[];
  readonly state: CatalogStateDto;
}

export interface StorageErrorDto {
  readonly code: string;
  readonly detail?: unknown;
}

export interface CatalogSnapshotResponseDto {
  readonly available: boolean;
  readonly snapshot: CatalogSnapshotDto | null;
  readonly error: StorageErrorDto | null;
}

export interface LoadedCatalog {
  readonly categories: readonly MenuCategory[];
  readonly items: readonly MenuItem[];
  readonly state: CatalogStateDto;
}

export class CatalogLoadError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'CatalogLoadError';
    this.code = code;
  }
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const win = window as unknown as Record<string, unknown>;
  return Boolean(win.__TAURI_INTERNALS__ ?? win.__TAURI__);
}

export function mapCatalogSnapshotToMenu(snapshot: CatalogSnapshotDto): LoadedCatalog {
  if (!snapshot || !Array.isArray(snapshot.categories) || !Array.isArray(snapshot.products)) {
    throw new CatalogLoadError(
      'INVALID_SNAPSHOT',
      'Dữ liệu thực đơn từ SQLite không đúng định dạng.',
    );
  }

  const categories: MenuCategory[] = snapshot.categories
    .filter((cat) => cat.is_active)
    .map((cat) => ({
      id: cat.id,
      name: cat.name,
      count: cat.product_count,
    }));

  const variantsByProductId = new Map<string, MenuVariant[]>();
  const seenVariantKeys = new Set<string>();
  for (const variant of snapshot.variants ?? []) {
    if (
      !variant ||
      typeof variant.id !== 'string' ||
      !variant.id.trim() ||
      typeof variant.product_id !== 'string' ||
      !variant.product_id.trim() ||
      typeof variant.name !== 'string' ||
      !variant.name.trim() ||
      !Number.isInteger(variant.price_adjustment_vnd) ||
      variant.price_adjustment_vnd < 0
    ) {
      continue;
    }
    const id = variant.id.trim();
    const productId = variant.product_id.trim();
    const dedupKey = `${productId}::${id}`;
    if (seenVariantKeys.has(dedupKey)) {
      continue;
    }
    seenVariantKeys.add(dedupKey);
    const list = variantsByProductId.get(productId) ?? [];
    list.push({
      id,
      productId,
      name: variant.name.trim(),
      priceAdjustmentVnd: variant.price_adjustment_vnd,
      isActive: Boolean(variant.is_active),
      updatedAt: typeof variant.updated_at === 'string' ? variant.updated_at : '',
    });
    variantsByProductId.set(productId, list);
  }
  for (const list of variantsByProductId.values()) {
    list.sort(
      (a, b) => a.priceAdjustmentVnd - b.priceAdjustmentVnd || a.id.localeCompare(b.id),
    );
  }

  const items: MenuItem[] = snapshot.products
    .filter((product) => categories.some((category) => category.id === product.category_id))
    .map((product) => {
      if (!Number.isInteger(product.base_price_vnd) || product.base_price_vnd <= 0) {
        throw new CatalogLoadError(
          'INVALID_PRICE',
          `Sản phẩm "${product.name}" có đơn giá VND không hợp lệ (${product.base_price_vnd}).`,
        );
      }
      if (product.currency !== 'VND') {
        throw new CatalogLoadError(
          'INVALID_CURRENCY',
          `Sản phẩm "${product.name}" không sử dụng đơn vị VND.`,
        );
      }
      if (!isSafeProductImagePath(product.image_path)) {
        throw new CatalogLoadError(
          'INVALID_IMAGE_PATH',
          `Sản phẩm "${product.name}" có đường dẫn ảnh không hợp lệ ("${product.image_path}").`,
        );
      }

      const productVariants = variantsByProductId.get(product.id);
      return {
        id: product.id,
        name: product.name,
        categoryId: product.category_id,
        categoryName: product.category_name,
        priceVnd: product.base_price_vnd,
        currency: 'VND',
        rawImagePath: product.image_path,
        imageSrc: resolveProductImageUrl(product.image_path),
        imageWidth: product.image_width,
        imageHeight: product.image_height,
        imageSource: product.image_source,
        aiGenerated: Boolean(product.ai_generated),
        isActive: product.is_active,
        isAvailable: Boolean(product.is_available),
        ...(productVariants && productVariants.length > 0 ? { variants: productVariants } : {}),
      };
    });

  return {
    categories,
    items,
    state: snapshot.state,
  };
}

function formatStorageErrorDetail(err: StorageErrorDto | null): string {
  if (!err) {
    return 'Không nhận được dữ liệu catalog từ SQLite.';
  }
  if (typeof err.detail === 'string' && err.detail.trim().length > 0) {
    return `${err.code}: ${err.detail}`;
  }
  if (err.detail && typeof err.detail === 'object') {
    return `${err.code}: ${JSON.stringify(err.detail)}`;
  }
  return err.code;
}

/**
 * Loads active categories and products exclusively from the Rust SQLite boundary.
 * Never silently falls back to static Photodata if SQLite or Tauri IPC fails.
 */
export async function loadCatalogFromSqlite(): Promise<LoadedCatalog> {
  if (!isTauriRuntime()) {
    throw new CatalogLoadError(
      'TAURI_UNAVAILABLE',
      'Không thể kết nối lớp lưu trữ SQLite vì ứng dụng không chạy trong Tauri Desktop Runtime. Không tự fallback sang dữ liệu DEMO tĩnh.',
    );
  }

  let response: CatalogSnapshotResponseDto;
  try {
    response = await invoke<CatalogSnapshotResponseDto>('get_catalog_snapshot');
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new CatalogLoadError(
      'IPC_ERROR',
      `Lỗi gọi lệnh get_catalog_snapshot tới SQLite: ${detail}`,
    );
  }

  if (!response?.available || !response.snapshot) {
    throw new CatalogLoadError(
      response?.error?.code ?? 'SQLITE_UNAVAILABLE',
      `Không thể đọc thực đơn từ SQLite (${formatStorageErrorDetail(response?.error ?? null)}).`,
    );
  }

  return mapCatalogSnapshotToMenu(response.snapshot);
}

export interface CreateCatalogProductInputDto {
  readonly id: string;
  readonly category_id: string;
  readonly name: string;
  readonly base_price_vnd: number;
  readonly currency: 'VND';
  readonly image_path: string;
  readonly image_width: number;
  readonly image_height: number;
  readonly image_source: string;
  readonly ai_generated: boolean;
  readonly is_active: boolean;
  readonly is_available: boolean;
  readonly sort_order: number;
}

export interface UpdateCatalogProductInputDto {
  readonly id: string;
  readonly category_id: string;
  readonly name: string;
  readonly base_price_vnd: number;
  readonly currency: 'VND';
  readonly image_path: string;
  readonly is_active: boolean;
  readonly is_available: boolean;
}

export async function createCatalogProductInSqlite(
  input: CreateCatalogProductInputDto,
): Promise<LoadedCatalog> {
  if (!isTauriRuntime()) {
    throw new CatalogLoadError('TAURI_UNAVAILABLE', 'Chỉ thêm món được trong ứng dụng BrewPOS Desktop.');
  }
  const response = await invoke<CatalogSnapshotResponseDto>('create_catalog_product', {
    sessionToken: getActiveSessionToken(),
    input,
  });
  if (!response?.available || !response.snapshot) {
    handleAuthError(response?.error ?? null);
    throw new CatalogLoadError(
      response?.error?.code ?? 'CREATE_FAILED',
      `Không thể thêm món mới (${formatStorageErrorDetail(response?.error ?? null)}).`,
    );
  }
  return mapCatalogSnapshotToMenu(response.snapshot);
}

export async function updateCatalogProductInSqlite(
  input: UpdateCatalogProductInputDto,
): Promise<LoadedCatalog> {
  if (!isTauriRuntime()) {
    throw new CatalogLoadError('TAURI_UNAVAILABLE', 'Chỉ cập nhật món được trong ứng dụng BrewPOS Desktop.');
  }
  const response = await invoke<CatalogSnapshotResponseDto>('update_catalog_product', {
    sessionToken: getActiveSessionToken(),
    input,
  });
  if (!response?.available || !response.snapshot) {
    handleAuthError(response?.error ?? null);
    throw new CatalogLoadError(
      response?.error?.code ?? 'UPDATE_FAILED',
      `Không thể cập nhật món (${formatStorageErrorDetail(response?.error ?? null)}).`,
    );
  }
  return mapCatalogSnapshotToMenu(response.snapshot);
}
