import {
  assertNonNegativeSafeIntegerVnd,
  assertPositiveSafeIntegerVnd,
  assertPositiveSafeQuantity,
  calculateModifiersTotalVnd,
  calculateUnitPrice,
  safeAddVnd,
} from './moneyMath';
import {
  CartDomainError,
  MAX_CART_QUANTITY,
  MAX_NOTE_LENGTH,
  type AddCartItemInput,
  type CartLine,
  type CartState,
  type ModifierGroupSchema,
  type ModifierOption,
  type SizeOption,
} from './types';

export function createEmptyCart(orderCode = 'DEMO-CART'): CartState {
  return {
    orderCode,
    nextLineSeq: 1,
    isDemo: true,
    lines: [],
    discount: null,
  };
}

export function normalizeNote(rawNote: string | undefined): string {
  if (!rawNote) {
    return '';
  }
  const trimmed = rawNote.trim();
  if (trimmed.length > MAX_NOTE_LENGTH) {
    throw new CartDomainError(
      'NOTE_TOO_LONG',
      `Ghi chú món không được vượt quá ${MAX_NOTE_LENGTH} ký tự.`,
    );
  }
  return trimmed;
}

function sortModifiersCanonically(modifiers: readonly ModifierOption[]): readonly ModifierOption[] {
  return [...modifiers].sort((a, b) => a.id.localeCompare(b.id));
}

export function buildConfigurationKey(
  productId: string,
  size: SizeOption | null,
  modifiers: readonly ModifierOption[],
  note: string,
): string {
  const sizeKey = size ? size.id : 'no-size';
  const modKey = sortModifiersCanonically(modifiers)
    .map((mod) => `${mod.id}:${mod.quantity ?? 1}:${mod.priceVnd}`)
    .join(',');
  return `${productId}__${sizeKey}__${modKey}__${note}`;
}

export function validateModifierGroupSelection(
  group: ModifierGroupSchema,
  selectedOptionIds: readonly string[],
): void {
  const uniqueCount = new Set(selectedOptionIds).size;
  if (uniqueCount < group.minSelections) {
    throw new CartDomainError(
      'INVALID_MODIFIER_SELECTION',
      `Nhóm "${group.name}" yêu cầu chọn tối thiểu ${group.minSelections} tùy chọn.`,
    );
  }
  if (uniqueCount > group.maxSelections) {
    throw new CartDomainError(
      'INVALID_MODIFIER_SELECTION',
      `Nhóm "${group.name}" chỉ cho phép tối đa ${group.maxSelections} tùy chọn.`,
    );
  }
}

export function addCartItem(cart: CartState, input: AddCartItemInput): CartState {
  if (input.soldOutDemo) {
    throw new CartDomainError(
      'SOLD_OUT_ITEM',
      `Món "${input.productName}" đang hết hàng (demo), không thể thêm vào đơn.`,
    );
  }

  const validBasePrice = assertPositiveSafeIntegerVnd(input.basePriceVnd, 'Giá gốc món');
  const validQuantity = assertPositiveSafeQuantity(input.quantity);
  const size = input.size ?? null;
  if (size) {
    if (!size.available) {
      throw new CartDomainError('SOLD_OUT_ITEM', `Size "${size.label}" hiện không khả dụng.`);
    }
    assertNonNegativeSafeIntegerVnd(
      size.adjustmentVnd,
      `Phụ thu size "${size.label}"`,
      'INVALID_MODIFIER_PRICE',
    );
  }

  const modifiers = sortModifiersCanonically(input.modifiers ?? []);
  calculateModifiersTotalVnd(modifiers);
  // Pre-validate unit price doesn't overflow
  calculateUnitPrice(validBasePrice, size, modifiers);

  const normalizedNote = normalizeNote(input.note);
  const configKey = buildConfigurationKey(input.productId, size, modifiers, normalizedNote);

  const existingIndex = cart.lines.findIndex(
    (line) =>
      line.configurationKey === configKey &&
      line.basePriceVnd === validBasePrice &&
      (line.size?.adjustmentVnd ?? 0) === (size?.adjustmentVnd ?? 0),
  );
  if (existingIndex !== -1) {
    const existing = cart.lines[existingIndex]!;
    const mergedQuantity = safeAddVnd(existing.quantity, validQuantity, 'Cộng số lượng');
    if (mergedQuantity > MAX_CART_QUANTITY) {
      throw new CartDomainError(
        'INTEGER_OVERFLOW',
        `Số lượng món "${existing.productName}" vượt giới hạn tối đa (${MAX_CART_QUANTITY}).`,
      );
    }
    const updatedLine: CartLine = {
      ...existing,
      quantity: mergedQuantity,
    };
    const nextLines = cart.lines.map((line, index) =>
      index === existingIndex ? updatedLine : line,
    );
    return {
      ...cart,
      lines: nextLines,
    };
  }

  const newLine: CartLine = {
    lineId: `${cart.orderCode}-L${cart.nextLineSeq}`,
    productId: input.productId,
    productName: input.productName,
    imageSrc: input.imageSrc,
    basePriceVnd: validBasePrice,
    quantity: validQuantity,
    size,
    modifiers,
    note: normalizedNote,
    configurationKey: configKey,
  };

  return {
    ...cart,
    nextLineSeq: cart.nextLineSeq + 1,
    lines: [...cart.lines, newLine],
  };
}

export function updateCartItemQuantity(
  cart: CartState,
  lineId: string,
  nextQuantity: number,
): CartState {
  const existing = cart.lines.find((line) => line.lineId === lineId);
  if (!existing) {
    throw new CartDomainError('LINE_NOT_FOUND', `Không tìm thấy dòng đơn "${lineId}".`);
  }

  if (!Number.isSafeInteger(nextQuantity) || nextQuantity < 0) {
    throw new CartDomainError(
      'INVALID_QUANTITY',
      `Số lượng phải là số nguyên >= 0 (nhận được: ${String(nextQuantity)}).`,
    );
  }
  if (nextQuantity > MAX_CART_QUANTITY) {
    throw new CartDomainError(
      'INTEGER_OVERFLOW',
      `Số lượng vượt giới hạn tối đa (${MAX_CART_QUANTITY}).`,
    );
  }

  if (nextQuantity === 0) {
    return removeCartItem(cart, lineId);
  }

  return {
    ...cart,
    lines: cart.lines.map((line) =>
      line.lineId === lineId ? { ...line, quantity: nextQuantity } : line,
    ),
  };
}

export function removeCartItem(cart: CartState, lineId: string): CartState {
  const exists = cart.lines.some((line) => line.lineId === lineId);
  if (!exists) {
    throw new CartDomainError('LINE_NOT_FOUND', `Không tìm thấy dòng đơn "${lineId}".`);
  }
  return {
    ...cart,
    lines: cart.lines.filter((line) => line.lineId !== lineId),
  };
}

export function clearCart(cart: CartState): CartState {
  return {
    ...cart,
    lines: [],
    discount: null,
  };
}

export function updateCartItemModifiers(
  cart: CartState,
  lineId: string,
  size: SizeOption | null,
  modifiers: readonly ModifierOption[],
): CartState {
  const existing = cart.lines.find((line) => line.lineId === lineId);
  if (!existing) {
    throw new CartDomainError('LINE_NOT_FOUND', `Không tìm thấy dòng đơn "${lineId}".`);
  }

  if (size) {
    const keepingPriorSize =
      existing.size?.id === size.id && existing.size.adjustmentVnd === size.adjustmentVnd;
    if (!size.available && !keepingPriorSize) {
      throw new CartDomainError('SOLD_OUT_ITEM', `Size "${size.label}" hiện không khả dụng.`);
    }
    assertNonNegativeSafeIntegerVnd(
      size.adjustmentVnd,
      `Phụ thu size "${size.label}"`,
      'INVALID_MODIFIER_PRICE',
    );
  }

  const sortedModifiers = sortModifiersCanonically(modifiers);
  calculateUnitPrice(existing.basePriceVnd, size, sortedModifiers);

  const nextKey = buildConfigurationKey(
    existing.productId,
    size,
    sortedModifiers,
    existing.note,
  );

  return {
    ...cart,
    lines: cart.lines.map((line) =>
      line.lineId === lineId
        ? {
            ...line,
            size,
            modifiers: sortedModifiers,
            configurationKey: nextKey,
          }
        : line,
    ),
  };
}

export function updateCartItemNote(cart: CartState, lineId: string, rawNote: string): CartState {
  const existing = cart.lines.find((line) => line.lineId === lineId);
  if (!existing) {
    throw new CartDomainError('LINE_NOT_FOUND', `Không tìm thấy dòng đơn "${lineId}".`);
  }

  const normalizedNote = normalizeNote(rawNote);
  const nextKey = buildConfigurationKey(
    existing.productId,
    existing.size,
    existing.modifiers,
    normalizedNote,
  );

  return {
    ...cart,
    lines: cart.lines.map((line) =>
      line.lineId === lineId
        ? {
            ...line,
            note: normalizedNote,
            configurationKey: nextKey,
          }
        : line,
    ),
  };
}
