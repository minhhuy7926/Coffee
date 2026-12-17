import { useState } from 'react';
import { Ban, ImageOff } from 'lucide-react';
import type { MenuItem } from '../../data/menu';
import type { SizeOption } from '../../domain/cart';
import { formatVnd } from '../../utils/formatMoney';

export interface ProductCardProps {
  readonly item: MenuItem;
  readonly quantityInCart?: number;
  readonly disabled?: boolean;
  readonly soldOutDemo?: boolean;
  readonly onQuickAdd?: (item: MenuItem, size?: SizeOption | null) => void;
  readonly onCustomize?: (item: MenuItem) => void;
}

export function ProductCard({
  item,
  quantityInCart = 0,
  disabled = false,
  soldOutDemo = false,
  onQuickAdd,
  onCustomize,
}: ProductCardProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const status = item.isActive === false ? 'Ngừng bán' : soldOutDemo || item.isAvailable === false ? 'Hết hàng' : null;
  const isDisabled = disabled || Boolean(status);
  const formattedPrice = formatVnd(item.priceVnd);

  const handleSelectItem = () => {
    if (isDisabled) return;
    if (onCustomize) {
      onCustomize(item);
    } else {
      onQuickAdd?.(item, null);
    }
  };

  return (
    <article
      className={`pos-product-card pos-product-card--minimal ${
        quantityInCart > 0 && !isDisabled ? 'is-in-cart' : ''
      } ${status ? 'is-sold-out' : ''}`}
    >
      <button
        type="button"
        className="pos-product-card__main"
        disabled={isDisabled}
        aria-disabled={isDisabled}
        aria-label={
          status
            ? `${item.name}, ${status}`
            : `Chọn món ${item.name}`
        }
        onClick={handleSelectItem}
        title={
          status
            ? `${item.name} — ${status}`
            : `${item.name} (${formattedPrice}) — Chạm để tùy chỉnh và thêm vào đơn`
        }
      >
        <div className="pos-product-card__media">
          {imageFailed ? (
            <div className="pos-product-card__img-fallback">
              <ImageOff size={22} strokeWidth={1.75} aria-hidden="true" />
              <span>Chưa tải được ảnh</span>
            </div>
          ) : (
            <img
              src={item.imageSrc}
              alt={item.name}
              width={item.imageWidth}
              height={item.imageHeight}
              loading="lazy"
              decoding="async"
              className="pos-product-card__img"
              onError={() => setImageFailed(true)}
            />
          )}

          {status && (
            <span className="pos-product-card__sold-out-badge">
              <Ban size={13} strokeWidth={2} aria-hidden="true" />
              <span>{status}</span>
            </span>
          )}

          {!status && quantityInCart > 0 && (
            <span
              className="pos-product-card__qty-badge"
              aria-label={`Đang có ${quantityInCart} trong đơn`}
            >
              ×{quantityInCart}
            </span>
          )}
        </div>

        <div className="pos-product-card__body">
          <p className="pos-product-card__name" title={item.name}>
            {item.name}
          </p>
          <span className="pos-product-card__price tabular-nums">{formattedPrice}</span>
        </div>
      </button>
    </article>
  );
}
