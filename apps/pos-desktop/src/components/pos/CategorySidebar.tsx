import { useRef, type KeyboardEvent } from 'react';
import {
  Banknote,
  Cherry,
  CircleDot,
  Citrus,
  Coffee,
  Cookie,
  CupSoda,
  GlassWater,
  IceCreamCone,
  LayoutGrid,
  Leaf,
  Milk,
} from 'lucide-react';
import type { MenuCategory } from '../../data/menu';
import { ALL_CATEGORY_ID } from '../../data/menu';

export interface CategorySidebarProps {
  readonly categories: readonly MenuCategory[];
  readonly totalItemsCount: number;
  readonly activeCategoryId: string;
  readonly onSelectCategory: (categoryId: string) => void;
  readonly onCloseShift?: () => void;
}

function renderCategoryIcon(categoryId: string) {
  const iconProps = { size: 17, strokeWidth: 1.75, 'aria-hidden': true as const };
  switch (categoryId) {
    case ALL_CATEGORY_ID:
      return <LayoutGrid {...iconProps} />;
    case 'coffee':
      return <Coffee {...iconProps} />;
    case 'matcha':
      return <Leaf {...iconProps} />;
    case 'fruit_tea':
      return <Citrus {...iconProps} />;
    case 'yogurt':
      return <CupSoda {...iconProps} />;
    case 'milk_tea':
      return <Milk {...iconProps} />;
    case 'juice':
      return <GlassWater {...iconProps} />;
    case 'smoothie':
      return <Cherry {...iconProps} />;
    case 'ice_cream':
      return <IceCreamCone {...iconProps} />;
    case 'topping':
      return <CircleDot {...iconProps} />;
    case 'snack':
      return <Cookie {...iconProps} />;
    default:
      return <LayoutGrid {...iconProps} />;
  }
}

export function CategorySidebar({
  categories,
  totalItemsCount,
  activeCategoryId,
  onSelectCategory,
  onCloseShift,
}: CategorySidebarProps) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const allOptions = [
    { id: ALL_CATEGORY_ID, name: 'Tất cả món', count: totalItemsCount },
    ...categories,
  ];

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let targetIndex: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      targetIndex = (index + 1) % allOptions.length;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      targetIndex = (index - 1 + allOptions.length) % allOptions.length;
    } else if (event.key === 'Home') {
      targetIndex = 0;
    } else if (event.key === 'End') {
      targetIndex = allOptions.length - 1;
    }

    if (targetIndex !== null) {
      event.preventDefault();
      const targetOption = allOptions[targetIndex];
      if (targetOption) {
        onSelectCategory(targetOption.id);
        buttonRefs.current[targetIndex]?.focus();
      }
    }
  };

  return (
    <aside className="pos-sidebar" aria-label="Danh mục thực đơn" data-tour="pos-categories">
      <div className="pos-sidebar__header">
        <span className="pos-sidebar__eyebrow">Danh mục</span>
        <span className="pos-sidebar__count-chip">{categories.length}</span>
      </div>

      <nav className="pos-sidebar__nav" aria-label="Chọn nhóm món">
        {allOptions.map((category, index) => {
          const isActive = category.id === activeCategoryId;
          return (
            <button
              key={category.id}
              ref={(node) => {
                buttonRefs.current[index] = node;
              }}
              type="button"
              className={`pos-sidebar__item ${isActive ? 'is-active' : ''}`}
              aria-pressed={isActive}
              onClick={() => onSelectCategory(category.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              <span className="pos-sidebar__item-main">
                <span className="pos-sidebar__item-icon">{renderCategoryIcon(category.id)}</span>
                <span className="pos-sidebar__item-label" title={category.name}>
                  {category.name}
                </span>
              </span>
              <span className="pos-sidebar__item-badge" aria-label={`${category.count} món`}>
                {category.count}
              </span>
            </button>
          );
        })}
      </nav>

      <div className={`pos-sidebar__footer${onCloseShift ? ' pos-sidebar__footer--shift' : ''}`}>
        <span>{totalItemsCount} món</span>
        {onCloseShift && (
          <button type="button" className="pos-sidebar__close-shift" onClick={onCloseShift}>
            <Banknote size={16} strokeWidth={1.75} aria-hidden="true" />
            Kết ca
          </button>
        )}
      </div>
    </aside>
  );
}
