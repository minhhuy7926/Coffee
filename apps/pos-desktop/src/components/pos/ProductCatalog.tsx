import { ClipboardList, PackageSearch, RotateCcw, SearchX } from 'lucide-react';
import { ALL_CATEGORY_ID, type MenuCategory, type MenuItem } from '../../data/menu';
import type { SizeOption } from '../../domain/cart';
import type { LowStockAlertDto } from '../../data/inventory/recipeStockService';
import { Alert, Button, EmptyState, Skeleton } from '../ui';
import { ProductCard } from './ProductCard';

export interface ProductCatalogProps {
  readonly activeCategoryName: string;
  readonly activeCategoryId?: string;
  readonly categories?: readonly MenuCategory[];
  readonly onSelectCategory?: (categoryId: string) => void;
  readonly items: readonly MenuItem[];
  readonly feedbackMessage: string | null;
  readonly errorBanner: string | null;
  readonly menuWarning?: string | null;
  /** Nguyên liệu dưới ngưỡng tối thiểu sau khi tự trừ kho theo công thức. */
  readonly lowStockAlerts?: readonly LowStockAlertDto[];
  readonly onDismissLowStock?: () => void;
  readonly quantityByProductId: ReadonlyMap<string, number>;
  readonly onQuickAddItem: (item: MenuItem, size?: SizeOption | null) => void;
  readonly onCustomizeItem: (item: MenuItem) => void;
  readonly searchQuery: string;
  readonly hasActiveCategory: boolean;
  readonly isItemSoldOut: (itemId: string) => boolean;
  readonly onResetFilters: () => void;
  readonly status?: 'ready' | 'loading' | 'error';
  readonly errorMessage?: string;
  readonly onRetryLoad?: () => void;
  readonly unpaidCount?: number;
  readonly onOpenUnpaidOrders?: () => void;
}

export function ProductCatalog({
  activeCategoryName,
  activeCategoryId = ALL_CATEGORY_ID,
  categories,
  onSelectCategory,
  items,
  feedbackMessage,
  errorBanner,
  menuWarning,
  lowStockAlerts = [],
  onDismissLowStock,
  quantityByProductId,
  onQuickAddItem,
  onCustomizeItem,
  searchQuery,
  hasActiveCategory,
  isItemSoldOut,
  onResetFilters,
  status = 'ready',
  errorMessage,
  onRetryLoad,
  unpaidCount = 0,
  onOpenUnpaidOrders,
}: ProductCatalogProps) {
  const hasSearchQuery = searchQuery.trim().length > 0;
  const countLabel = hasSearchQuery ? `${items.length} món phù hợp` : `${items.length} món`;

  return (
    <section className="pos-catalog" aria-label="Danh sách sản phẩm" data-tour="pos-catalog">
      <div className="pos-catalog__toolbar">
        <div className="pos-catalog__heading-group">
          <h2 className="pos-catalog__title">{activeCategoryName}</h2>
          <span className="pos-catalog__count" aria-live="polite">
            {countLabel}
          </span>
        </div>

        {(feedbackMessage || onOpenUnpaidOrders) && (
          <div className="pos-catalog__toolbar-actions">
            {feedbackMessage && (
              <div className="pos-catalog__selection-banner" aria-live="polite">
                <span>{feedbackMessage}</span>
              </div>
            )}
            {onOpenUnpaidOrders && (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<ClipboardList size={16} strokeWidth={1.75} aria-hidden="true" />}
                onClick={onOpenUnpaidOrders}
              >
                {`Đơn chờ (${unpaidCount})`}
              </Button>
            )}
          </div>
        )}
      </div>

      {categories && categories.length > 0 && onSelectCategory && (
        <div className="pos-catalog__pills" role="group" aria-label="Lọc nhanh nhóm món">
          <button
            type="button"
            className={`pos-cat-pill ${activeCategoryId === ALL_CATEGORY_ID ? 'is-active' : ''}`}
            aria-pressed={activeCategoryId === ALL_CATEGORY_ID}
            onClick={() => onSelectCategory(ALL_CATEGORY_ID)}
          >
            Tất cả
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`pos-cat-pill ${activeCategoryId === cat.id ? 'is-active' : ''}`}
              aria-pressed={activeCategoryId === cat.id}
              onClick={() => onSelectCategory(cat.id)}
            >
              {cat.name}
            </button>
          ))}
        </div>
      )}

      <div className="pos-catalog__scroll" tabIndex={0} aria-label="Khu vực cuộn danh sách món">
        {menuWarning && (
          <div className="pos-catalog__inline-alert">
            <Alert variant="warning" title="Đang dùng thực đơn trên máy" message={menuWarning} />
          </div>
        )}
        {lowStockAlerts.length > 0 && (
          <div className="pos-catalog__inline-alert">
            <Alert
              variant={lowStockAlerts.some((item) => item.currentStock <= 0) ? 'error' : 'warning'}
              title={formatLowStockTitle(lowStockAlerts)}
              message={formatLowStockMessage(lowStockAlerts)}
              action={
                onDismissLowStock ? (
                  <Button variant="secondary" size="sm" onClick={onDismissLowStock}>
                    Đã biết
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}
        {errorBanner && (
          <div className="pos-catalog__inline-alert">
            <Alert variant="error" title="Thao tác giỏ hàng không hợp lệ" message={errorBanner} />
          </div>
        )}

        {status === 'loading' ? (
          <div className="pos-product-grid" aria-busy="true" aria-label="Đang tải thực đơn">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="pos-product-card">
                <Skeleton width="100%" height="180px" />
                <div className="pos-product-card__body">
                  <Skeleton width="80%" height="18px" />
                  <Skeleton width="45%" height="20px" />
                </div>
              </div>
            ))}
          </div>
        ) : status === 'error' ? (
          <div className="pos-catalog__empty-wrap">
            <Alert
              variant="error"
              title="Không thể đọc thực đơn trên máy"
              message={
                errorMessage ??
                'Đã xảy ra lỗi khi đọc dữ liệu thực đơn lưu trên máy.'
              }
            />
            {onRetryLoad && (
              <Button
                variant="secondary"
                size="md"
                leadingIcon={<RotateCcw size={16} strokeWidth={1.75} />}
                onClick={onRetryLoad}
              >
                Thử tải lại
              </Button>
            )}
          </div>
        ) : items.length === 0 ? (
          <div className="pos-catalog__empty-wrap">
            {hasSearchQuery || hasActiveCategory ? (
              <EmptyState
                className="pos-catalog__empty"
                icon={<SearchX size={28} strokeWidth={1.75} />}
                title="Không tìm thấy món phù hợp"
                description="Thử từ khóa khác hoặc xóa bộ lọc để xem lại menu."
                action={
                  <Button
                    variant="primary"
                    size="md"
                    leadingIcon={<RotateCcw size={16} strokeWidth={1.75} />}
                    onClick={onResetFilters}
                  >
                    Xóa bộ lọc
                  </Button>
                }
              />
            ) : (
              <EmptyState
                className="pos-catalog__empty"
                icon={<PackageSearch size={28} strokeWidth={1.75} />}
                title="Không có món trong nhóm này"
                description="Hãy chọn danh mục khác ở thanh bên trái để xem toàn bộ thực đơn."
                action={
                  <Button
                    variant="secondary"
                    size="md"
                    leadingIcon={<RotateCcw size={16} strokeWidth={1.75} />}
                    onClick={onResetFilters}
                  >
                    Xem tất cả món
                  </Button>
                }
              />
            )}
          </div>
        ) : (
          <div className="pos-product-grid" role="list" aria-label={`Món thuộc ${activeCategoryName}`}>
            {items.map((item) => {
              const soldOutDemo = isItemSoldOut(item.id);
              return (
                <div key={item.id} role="listitem">
                  <ProductCard
                    item={item}
                    quantityInCart={quantityByProductId.get(item.id) ?? 0}
                    soldOutDemo={soldOutDemo}
                    onQuickAdd={onQuickAddItem}
                    onCustomize={onCustomizeItem}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

const stockNumber = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 });

function formatLowStockTitle(alerts: readonly LowStockAlertDto[]): string {
  const outCount = alerts.filter((item) => item.currentStock <= 0).length;
  const lowCount = alerts.length - outCount;
  if (outCount > 0) return `Hết ${outCount} nguyên liệu${lowCount > 0 ? ` · Sắp hết ${lowCount}` : ''}`;
  return `Sắp hết ${lowCount} nguyên liệu — cần nhập thêm`;
}

function formatLowStockMessage(alerts: readonly LowStockAlertDto[]): string {
  const shown = [...alerts].sort((a, b) => a.currentStock - b.currentStock).slice(0, 4).map((a) =>
    a.currentStock <= 0
      ? `${a.name}: đã hết`
      : `${a.name}: còn ${stockNumber.format(a.currentStock)} ${a.unit} (ngưỡng ${stockNumber.format(a.minStock)})`,
  );
  const rest = alerts.length - shown.length;
  return `${shown.join(' · ')}${rest > 0 ? ` · và ${rest} nguyên liệu khác` : ''}. Xem chi tiết ở Quản trị → Kho nguyên liệu.`;
}
