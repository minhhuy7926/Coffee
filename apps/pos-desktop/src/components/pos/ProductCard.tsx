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
  const isDisabled = disabled || soldOutDemo;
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
      } ${soldOutDemo ? 'is-sold-out' : ''}`}
    >
      <button
        type="button"
        className="pos-product-card__main"
        disabled={isDisabled}
        aria-disabled={isDisabled}
        aria-label={
          soldOutDemo
            ? `${item.name}, Hết hàng`
            : `Chọn món ${item.name}`
        }
        onClick={handleSelectItem}
        title={
          soldOutDemo
            ? `${item.name} — Hết hàng`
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

          {soldOutDemo && (
            <span className="pos-product-card__sold-out-badge">
              <Ban size={13} strokeWidth={2} aria-hidden="true" />
              <span>Hết hàng</span>
            </span>
          )}

          {!soldOutDemo && quantityInCart > 0 && (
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
