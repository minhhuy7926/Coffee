import { useEffect, useMemo, useState } from 'react';
import { Check, CupSoda, Droplets, Minus, Plus, Snowflake, Sparkles } from 'lucide-react';
import type { MenuItem } from '../../data/menu';
import {
  calculateLineTotal,
  calculateUnitPrice,
  getDemoToppingsForItem,
  isPendingFlavorSelectionItem,
  MAX_CART_QUANTITY,
  MAX_NOTE_LENGTH,
  type CartLine,
  type ModifierOption,
  type SizeOption,
} from '../../domain/cart';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Dialog, Input } from '../ui';

export interface CustomizeResult {
  readonly quantity: number;
  readonly size?: SizeOption | null;
  readonly modifiers: readonly ModifierOption[];
  readonly note: string;
}

export interface ProductCustomizeDialogProps {
  readonly open: boolean;
  readonly item: MenuItem | null;
  readonly editingLine?: CartLine | null;
  readonly availableToppings?: readonly MenuItem[];
  readonly onClose: () => void;
  readonly onConfirm: (result: CustomizeResult) => void;
}

const BASE_SIZE_KEY = '__base__';

interface DialogSizeChoice {
  readonly key: string;
  readonly label: string;
  readonly option: SizeOption | null;
  readonly disabled: boolean;
  readonly isPreservedSnapshot?: boolean;
}

const LOCAL_FALLBACK_SIZE_OPTIONS: readonly {
  readonly key: string;
  readonly label: string;
  readonly option: SizeOption | null;
}[] = [
  { key: BASE_SIZE_KEY, label: 'Size M', option: null },
  {
    key: 'size_l',
    label: 'Size L (+5.000 ₫)',
    option: {
      id: 'size_l',
      label: 'Size L',
      adjustmentVnd: 5_000,
      available: true,
      origin: 'DEMO_CONFIGURATION',
    },
  },
  {
    key: 'size_xl',
    label: 'Size XL (+10.000 ₫)',
    option: {
      id: 'size_xl',
      label: 'Size XL',
      adjustmentVnd: 10_000,
      available: true,
      origin: 'DEMO_CONFIGURATION',
    },
  },
];

function formatSizeChoiceLabel(name: string, adjustmentVnd: number, suffix?: string): string {
  const base = adjustmentVnd > 0 ? `${name} (+${formatVnd(adjustmentVnd)})` : name;
  return suffix ? `${base} · ${suffix}` : base;
}

function buildSizeChoicesForItem(
  item: MenuItem,
  editingLine: CartLine | null,
): { readonly source: 'CLOUD' | 'LOCAL_DEFAULT'; readonly choices: readonly DialogSizeChoice[] } {
  const cloudVariants = item.variants ?? [];
  const savedSize = editingLine?.size ?? null;

  if (cloudVariants.length > 0) {
    const choices: DialogSizeChoice[] = [];
    const seenKeys = new Set<string>();
    const dedupedVariants = cloudVariants.filter((variant) => {
      const id = variant.id.trim();
      if (!id || seenKeys.has(id)) return false;
      seenKeys.add(id);
      return true;
    });

    const hasActiveZeroVariant = dedupedVariants.some(
      (variant) => variant.isActive && variant.priceAdjustmentVnd === 0,
    );
    const needsBaseOption = !hasActiveZeroVariant || (editingLine !== null && savedSize === null);
    if (needsBaseOption) {
      choices.push({
        key: BASE_SIZE_KEY,
        label: editingLine && savedSize === null && hasActiveZeroVariant
          ? 'Mặc định · giữ giá cũ'
          : 'Mặc định',
        option: null,
        disabled: false,
        isPreservedSnapshot: editingLine !== null && savedSize === null && hasActiveZeroVariant,
      });
    }

    let matchedSavedSize = false;
    for (const variant of dedupedVariants) {
      const isEditingSameSize = savedSize !== null && savedSize.id === variant.id;
      if (isEditingSameSize && savedSize) {
        matchedSavedSize = true;
        const snapshotDiffers =
          savedSize.adjustmentVnd !== variant.priceAdjustmentVnd || !variant.isActive;
        choices.push({
          key: variant.id,
          label: formatSizeChoiceLabel(
            savedSize.label,
            savedSize.adjustmentVnd,
            snapshotDiffers ? 'giữ giá cũ' : undefined,
          ),
          option: savedSize,
          disabled: false,
          isPreservedSnapshot: snapshotDiffers,
        });
      } else {
        choices.push({
          key: variant.id,
          label: formatSizeChoiceLabel(
            variant.name,
            variant.priceAdjustmentVnd,
            variant.isActive ? undefined : 'Ngừng bán',
          ),
          option: {
            id: variant.id,
            label: variant.name,
            adjustmentVnd: variant.priceAdjustmentVnd,
            available: variant.isActive,
            origin: 'SOURCE_DATA',
          },
          disabled: !variant.isActive,
        });
      }
    }

    if (savedSize && !matchedSavedSize) {
      choices.push({
        key: savedSize.id,
        label: formatSizeChoiceLabel(savedSize.label, savedSize.adjustmentVnd, 'giữ giá cũ'),
        option: savedSize,
        disabled: false,
        isPreservedSnapshot: true,
      });
    }

    return { source: 'CLOUD', choices };
  }

  // No Cloud variants configured yet: use local standard sizes with explicit source indicator,
  // while still preserving any prior saved size snapshot on an open order line.
  const choices: DialogSizeChoice[] = [];
  let matchedSavedSize = false;
  for (const fallback of LOCAL_FALLBACK_SIZE_OPTIONS) {
    const isEditingSame =
      savedSize !== null && fallback.option !== null && savedSize.id === fallback.option.id;
    if (isEditingSame && savedSize && fallback.option) {
      matchedSavedSize = true;
      const differs = savedSize.adjustmentVnd !== fallback.option.adjustmentVnd;
      choices.push({
        key: fallback.key,
        label: differs
          ? formatSizeChoiceLabel(savedSize.label, savedSize.adjustmentVnd, 'giữ giá cũ')
          : fallback.label,
        option: savedSize,
        disabled: false,
        isPreservedSnapshot: differs,
      });
    } else {
      choices.push({
        key: fallback.key,
        label: fallback.label,
        option: fallback.option,
        disabled: false,
      });
    }
  }
  if (savedSize && !matchedSavedSize) {
    choices.push({
      key: savedSize.id,
      label: formatSizeChoiceLabel(savedSize.label, savedSize.adjustmentVnd, 'giữ giá cũ'),
      option: savedSize,
      disabled: false,
      isPreservedSnapshot: true,
    });
  }

  return { source: 'LOCAL_DEFAULT', choices };
}

function resolveDefaultSizeKey(
  choices: readonly DialogSizeChoice[],
  editingLine: CartLine | null,
): string {
  if (editingLine) {
    const targetKey = editingLine.size ? editingLine.size.id : BASE_SIZE_KEY;
    if (choices.some((c) => c.key === targetKey)) {
      return targetKey;
    }
  }
  const activeZero = choices.find(
    (c) => !c.disabled && (c.option === null || c.option.adjustmentVnd === 0),
  );
  if (activeZero) return activeZero.key;
  const firstActive = choices.find((c) => !c.disabled);
  return firstActive?.key ?? BASE_SIZE_KEY;
}

const LEVEL_PERCENTS = [0, 25, 50, 75, 100] as const;
type LevelPercent = (typeof LEVEL_PERCENTS)[number];

const NON_DRINK_CATEGORIES = new Set(['topping', 'snack', 'ice_cream']);

function buildLevelModifier(kind: 'sugar' | 'ice', percent: LevelPercent): ModifierOption {
  const isSugar = kind === 'sugar';
  const label =
    percent === 0
      ? isSugar
        ? 'Không đường (0%)'
        : 'Không đá (0%)'
      : isSugar
        ? `${percent}% đường`
        : `${percent}% đá`;
  return {
    id: `${kind}_${percent}`,
    groupId: isSugar ? 'sugar_level' : 'ice_level',
    name: label,
    priceVnd: 0,
    origin: 'DEMO_CONFIGURATION',
  };
}

function extractLevelPercent(
  modifiers: readonly ModifierOption[] | undefined,
  groupId: 'sugar_level' | 'ice_level',
): LevelPercent {
  const found = modifiers?.find((m) => m.groupId === groupId);
  if (!found) return 100;
  const match = /(\d+)$/.exec(found.id);
  const parsed = match ? Number(match[1]) : 100;
  return LEVEL_PERCENTS.includes(parsed as LevelPercent) ? (parsed as LevelPercent) : 100;
}

export function ProductCustomizeDialog({
  open,
  item,
  editingLine = null,
  availableToppings,
  onClose,
  onConfirm,
}: ProductCustomizeDialogProps) {
  const [quantity, setQuantity] = useState(1);
  const [selectedSizeKey, setSelectedSizeKey] = useState<string>(BASE_SIZE_KEY);
  const [sugarPercent, setSugarPercent] = useState<LevelPercent>(100);
  const [icePercent, setIcePercent] = useState<LevelPercent>(100);
  const [selectedModifierIds, setSelectedModifierIds] = useState<string[]>([]);
  const [note, setNote] = useState('');

  const sizeConfig = useMemo(() => {
    if (!item) {
      return { source: 'LOCAL_DEFAULT' as const, choices: [] as readonly DialogSizeChoice[] };
    }
    return buildSizeChoicesForItem(item, editingLine);
  }, [editingLine, item]);

  const toppingOptions: readonly ModifierOption[] = useMemo(() => {
    if (!item || item.categoryId === 'topping' || item.categoryId === 'snack') {
      return [];
    }
    if (availableToppings && availableToppings.length > 0) {
      return availableToppings.map((t) => ({
        id: `demo-topping-${t.id}`,
        groupId: 'demo-milk-tea-toppings',
        name: t.name,
        priceVnd: t.priceVnd,
        quantity: 1,
        origin: 'SOURCE_DATA' as const,
      }));
    }
    return getDemoToppingsForItem(item);
  }, [availableToppings, item]);

  useEffect(() => {
    if (!open || !item) {
      return;
    }
    if (editingLine) {
      setQuantity(editingLine.quantity);
      setSelectedSizeKey(resolveDefaultSizeKey(sizeConfig.choices, editingLine));
      setSugarPercent(extractLevelPercent(editingLine.modifiers, 'sugar_level'));
      setIcePercent(extractLevelPercent(editingLine.modifiers, 'ice_level'));
      setSelectedModifierIds(
        editingLine.modifiers
          .filter((m) => m.groupId !== 'sugar_level' && m.groupId !== 'ice_level')
          .map((m) => m.id),
      );
      setNote(editingLine.note);
    } else {
      setQuantity(1);
      setSelectedSizeKey(resolveDefaultSizeKey(sizeConfig.choices, null));
      setSugarPercent(100);
      setIcePercent(100);
      setSelectedModifierIds([]);
      setNote('');
    }
  }, [open, item, editingLine, sizeConfig.choices]);

  if (!open || !item) {
    return null;
  }

  const supportsDrinkLevels = !NON_DRINK_CATEGORIES.has(item.categoryId);
  const supportsSize = item.categoryId !== 'topping' && item.categoryId !== 'snack';
  const selectedSizeChoice = supportsSize
    ? (sizeConfig.choices.find((choice) => choice.key === selectedSizeKey) ?? null)
    : null;
  const activeSizeOption = supportsSize ? (selectedSizeChoice?.option ?? null) : null;
  const sizeSelectionInvalid = supportsSize && (!selectedSizeChoice || selectedSizeChoice.disabled);

  const selectedToppings = toppingOptions.filter((mod) => selectedModifierIds.includes(mod.id));
  const combinedModifiers: ModifierOption[] = [
    ...(supportsDrinkLevels
      ? [buildLevelModifier('sugar', sugarPercent), buildLevelModifier('ice', icePercent)]
      : []),
    ...selectedToppings,
  ];

  const hasPendingFlavorRule = isPendingFlavorSelectionItem(item);
  const unitPriceVnd = calculateUnitPrice(item.priceVnd, activeSizeOption, combinedModifiers);
  const lineTotalVnd = calculateLineTotal(
    item.priceVnd,
    quantity,
    activeSizeOption,
    combinedModifiers,
  );

  const toggleModifier = (modId: string) => {
    setSelectedModifierIds((prev) =>
      prev.includes(modId) ? prev.filter((id) => id !== modId) : [...prev, modId],
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editingLine ? `Chỉnh sửa: ${item.name}` : `Tùy chỉnh: ${item.name}`}
      description={`Giá gốc: ${formatVnd(item.priceVnd)}`}
      secondaryAction={{
        label: 'Hủy',
        onClick: onClose,
        variant: 'secondary',
      }}
      primaryAction={{
        label: editingLine
          ? `Cập nhật — ${formatVnd(lineTotalVnd)}`
          : `Thêm vào đơn — ${formatVnd(lineTotalVnd)}`,
        disabled: sizeSelectionInvalid,
        onClick: () => {
          if (sizeSelectionInvalid) return;
          onConfirm({
            quantity,
            size: activeSizeOption,
            modifiers: combinedModifiers,
            note,
          });
        },
        variant: 'primary',
      }}
    >
      <div className="pos-customize">
        <div className="pos-customize__summary-row">
          <img
            src={item.imageSrc}
            alt={item.name}
            width={56}
            height={56}
            className="pos-customize__thumb"
          />
          <div className="pos-customize__meta">
            <div className="pos-customize__item-name">{item.name}</div>
            <div className="pos-customize__item-cat">{item.categoryName}</div>
            <div className="pos-customize__unit-price">
              Đơn giá: <strong className="tabular-nums">{formatVnd(unitPriceVnd)}</strong>
            </div>
          </div>
          <div className="pos-customize__qty-control" aria-label="Chọn số lượng">
            <button
              type="button"
              className="pos-qty-btn"
              aria-label="Giảm số lượng"
              disabled={quantity <= 1}
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
            >
              <Minus size={16} strokeWidth={2} aria-hidden="true" />
            </button>
            <span className="pos-qty-value tabular-nums" aria-live="polite">
              {quantity}
            </span>
            <button
              type="button"
              className="pos-qty-btn"
              aria-label="Tăng số lượng"
              disabled={quantity >= MAX_CART_QUANTITY}
              onClick={() => setQuantity((q) => Math.min(MAX_CART_QUANTITY, q + 1))}
            >
              <Plus size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </div>

        {supportsSize && (
          <div className="pos-customize__section">
            <div className="pos-customize__section-head">
              <span className="pos-customize__section-title">
                <CupSoda size={15} strokeWidth={1.75} aria-hidden="true" /> Kích cỡ ly
              </span>
              <Badge variant={sizeConfig.source === 'CLOUD' ? 'info' : 'warning'}>
                {sizeConfig.source === 'CLOUD'
                  ? 'Biến thể từ Cloud'
                  : 'Cỡ tạm (chưa chốt bảng giá)'}
              </Badge>
            </div>
            <div
              className="pos-level-pills pos-level-pills--3"
              role="group"
              aria-label="Chọn kích cỡ ly"
            >
              {sizeConfig.choices.map((entry) => {
                const isSelected = entry.key === selectedSizeKey;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    disabled={entry.disabled}
                    aria-pressed={isSelected}
                    className={`pos-level-pill ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => {
                      if (!entry.disabled) {
                        setSelectedSizeKey(entry.key);
                      }
                    }}
                  >
                    {entry.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {supportsDrinkLevels && (
          <>
            <div className="pos-customize__section">
              <div className="pos-customize__section-head">
                <span className="pos-customize__section-title">
                  <Droplets size={15} strokeWidth={1.75} aria-hidden="true" /> Mức đường
                </span>
                <Badge variant="neutral">
                  {sugarPercent === 0 ? 'Không đường' : `${sugarPercent}% đường`}
                </Badge>
              </div>
              <div className="pos-level-pills" role="group" aria-label="Chọn mức đường">
                {LEVEL_PERCENTS.map((pct) => {
                  const isSelected = pct === sugarPercent;
                  return (
                    <button
                      key={`sugar-${pct}`}
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={pct === 0 ? 'Không đường 0%' : `${pct}% đường`}
                      className={`pos-level-pill ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => setSugarPercent(pct)}
                    >
                      {pct === 0 ? '0%' : `${pct}%`}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pos-customize__section">
              <div className="pos-customize__section-head">
                <span className="pos-customize__section-title">
                  <Snowflake size={15} strokeWidth={1.75} aria-hidden="true" /> Mức đá
                </span>
                <Badge variant="neutral">
                  {icePercent === 0 ? 'Không đá' : `${icePercent}% đá`}
                </Badge>
              </div>
              <div className="pos-level-pills" role="group" aria-label="Chọn mức đá">
                {LEVEL_PERCENTS.map((pct) => {
                  const isSelected = pct === icePercent;
                  return (
                    <button
                      key={`ice-${pct}`}
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={pct === 0 ? 'Không đá 0%' : `${pct}% đá`}
                      className={`pos-level-pill ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => setIcePercent(pct)}
                    >
                      {pct === 0 ? '0%' : `${pct}%`}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {toppingOptions.length > 0 && (
          <div className="pos-customize__section">
            <div className="pos-customize__section-head">
              <span className="pos-customize__section-title">
                <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" /> Topping thêm
              </span>
              <Badge
                variant={
                  selectedToppings.length > 0
                    ? 'info'
                    : toppingOptions.some((mod) => mod.origin === 'DEMO_CONFIGURATION')
                      ? 'warning'
                      : 'neutral'
                }
              >
                {selectedToppings.length > 0
                  ? `Đã chọn ${selectedToppings.length}`
                  : toppingOptions.some((mod) => mod.origin === 'DEMO_CONFIGURATION')
                    ? 'Tùy chọn tạm (chưa chốt)'
                    : 'Topping theo thực đơn'}
              </Badge>
            </div>
            <div className="pos-customize__modifier-list pos-customize__modifier-list--grid">
              {toppingOptions.map((mod) => {
                const isSelected = selectedModifierIds.includes(mod.id);
                return (
                  <button
                    key={mod.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`pos-modifier-chip ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => toggleModifier(mod.id)}
                  >
                    <span className="pos-modifier-chip__check" aria-hidden="true">
                      {isSelected && <Check size={14} strokeWidth={2.5} />}
                    </span>
                    <span className="pos-modifier-chip__label">{mod.name}</span>
                    <span className="pos-modifier-chip__price tabular-nums">
                      +{formatVnd(mod.priceVnd)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {hasPendingFlavorRule && (
          <Alert
            variant="info"
            title="Chờ xác nhận danh sách vị kem (PENDING_OWNER_DECISION)"
            message="Photodata chưa quy định danh sách 2 vị kem cố định. Bạn có thể ghi chú tạm vị khách chọn bên dưới."
          />
        )}

        <div className="pos-customize__section">
          <Input
            id="pos-customize-note"
            label="Ghi chú món"
            placeholder="Ví dụ: Mang đi, để đá riêng..."
            value={note}
            maxLength={MAX_NOTE_LENGTH}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>
    </Dialog>
  );
}
