import { useState } from 'react';
import { Coffee, Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { calculateLineTotal, calculateUnitPrice, type CartLine } from '../../domain/cart';
import { formatVnd } from '../../utils/formatMoney';

export interface OrderItemProps {
  readonly line: CartLine;
  readonly onIncrement: (lineId: string) => void;
  readonly onDecrement: (lineId: string) => void;
  readonly onEdit: (line: CartLine) => void;
  readonly onRemove: (lineId: string) => void;
}

export function OrderItem({ line, onIncrement, onDecrement, onEdit, onRemove }: OrderItemProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const unitPriceVnd = calculateUnitPrice(line.basePriceVnd, line.size, line.modifiers);
  const lineTotalVnd = calculateLineTotal(
    line.basePriceVnd,
    line.quantity,
    line.size,
    line.modifiers,
  );

  const modifierSummary = [
    line.size ? line.size.label : '',
    ...line.modifiers.filter(mod => mod.id !== 'sugar_100' && mod.id !== 'ice_100').map((mod) =>
      mod.priceVnd > 0
        ? `${mod.name}${(mod.quantity ?? 1) > 1 ? ` ×${mod.quantity}` : ''} (+${formatVnd(mod.priceVnd * (mod.quantity ?? 1))})`
        : mod.name,
    ),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="pos-order-item">
      <div className="pos-order-item__media" aria-hidden="true">
        {line.imageSrc && !imgFailed ? (
          <img
            src={line.imageSrc}
            alt=""
            className="pos-order-item__thumb"
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <span className="pos-order-item__thumb-fallback">
            <Coffee size={18} strokeWidth={1.75} />
          </span>
        )}
      </div>

      <div className="pos-order-item__content">
        <div className="pos-order-item__top">
          <div className="pos-order-item__title-col">
            <p className="pos-order-item__name" title={line.productName}>
              {line.productName}
            </p>
            {line.quantity > 1 && <div className="pos-order-item__unit-price">
              {formatVnd(unitPriceVnd)} × {line.quantity}
            </div>}
            {modifierSummary && (
              <div className="pos-order-item__modifiers" title={modifierSummary}>
                {modifierSummary}
              </div>
            )}
            {line.note && (
              <div className="pos-order-item__note" title={line.note}>
                Ghi chú: {line.note}
              </div>
            )}
          </div>

          <span className="pos-order-item__line-total">{formatVnd(lineTotalVnd)}</span>
        </div>

        <div className="pos-order-item__controls">
          <div className="pos-order-item__stepper" role="group" aria-label={`Số lượng ${line.productName}`}>
            <button
              type="button"
              className="pos-qty-btn pos-qty-btn--compact"
              aria-label={`Giảm số lượng ${line.productName}`}
              title={line.quantity === 1 ? `Giảm về 0 để xóa ${line.productName}` : `Giảm số lượng`}
              onClick={() => onDecrement(line.lineId)}
            >
              <Minus size={14} strokeWidth={2} aria-hidden="true" />
            </button>
            <span className="pos-qty-value pos-qty-value--compact">{line.quantity}</span>
            <button
              type="button"
              className="pos-qty-btn pos-qty-btn--compact"
              aria-label={`Tăng số lượng ${line.productName}`}
              onClick={() => onIncrement(line.lineId)}
            >
              <Plus size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>

          <div className="pos-order-item__line-actions">
            <button
              type="button"
              className="pos-line-icon-btn"
              aria-label={`Chỉnh sửa ${line.productName}`}
              title="Chỉnh sửa tùy chọn / ghi chú"
              onClick={() => onEdit(line)}
            >
              <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="pos-line-icon-btn pos-line-icon-btn--danger"
              aria-label={`Xóa ${line.productName} khỏi đơn`}
              title="Xóa món này"
              onClick={() => onRemove(line.lineId)}
            >
              <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
