import {
  CartDomainError,
  MAX_CART_QUANTITY,
  type CartDiscountInput,
  type CartLine,
  type CartTotals,
  type ModifierOption,
  type SizeOption,
} from './types';

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export function assertPositiveSafeIntegerVnd(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new CartDomainError(
      'INVALID_PRICE',
      `${label} phải là số nguyên dương VND hợp lệ (nhận được: ${String(value)}).`,
    );
  }
  return value;
}

export function assertNonNegativeSafeIntegerVnd(
  value: number,
  label: string,
  code: 'INVALID_PRICE' | 'INVALID_MODIFIER_PRICE' | 'INVALID_DISCOUNT' = 'INVALID_PRICE',
): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CartDomainError(
      code,
      `${label} phải là số nguyên không âm VND hợp lệ (nhận được: ${String(value)}).`,
    );
  }
  return value;
}

export function assertPositiveSafeQuantity(
  quantity: number,
  maxQuantity: number = MAX_CART_QUANTITY,
): number {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new CartDomainError(
      'INVALID_QUANTITY',
      `Số lượng phải là số nguyên >= 1 (nhận được: ${String(quantity)}).`,
    );
  }
  if (quantity > maxQuantity) {
    throw new CartDomainError(
      'INTEGER_OVERFLOW',
      `Số lượng vượt giới hạn an toàn tối đa (${maxQuantity}).`,
    );
  }
  return quantity;
}

export function safeAddVnd(a: number, b: number, context = 'Cộng tiền VND'): number {
  const sum = BigInt(a) + BigInt(b);
  if (sum < 0n || sum > MAX_SAFE_BIGINT) {
    throw new CartDomainError('INTEGER_OVERFLOW', `${context}: vượt giới hạn số nguyên an toàn.`);
  }
  return Number(sum);
}

export function safeMultiplyVnd(
  unitPriceVnd: number,
  quantity: number,
  context = 'Nhân tiền VND',
): number {
  const product = BigInt(unitPriceVnd) * BigInt(quantity);
  if (product < 0n || product > MAX_SAFE_BIGINT) {
    throw new CartDomainError('INTEGER_OVERFLOW', `${context}: vượt giới hạn số nguyên an toàn.`);
  }
  return Number(product);
}

export function calculateModifiersTotalVnd(modifiers: readonly ModifierOption[] = []): number {
  let total = 0;
  for (const mod of modifiers) {
    const unitModPrice = assertNonNegativeSafeIntegerVnd(
      mod.priceVnd,
      `Giá tùy chọn "${mod.name}"`,
      'INVALID_MODIFIER_PRICE',
    );
    const modQty = mod.quantity ?? 1;
    if (!Number.isSafeInteger(modQty) || modQty <= 0) {
      throw new CartDomainError(
        'INVALID_QUANTITY',
        `Số lượng tùy chọn "${mod.name}" phải >= 1.`,
      );
    }
    if (modQty > MAX_CART_QUANTITY) {
      throw new CartDomainError(
        'INTEGER_OVERFLOW',
        `Số lượng tùy chọn "${mod.name}" vượt giới hạn cho phép.`,
      );
    }
    const modLine = safeMultiplyVnd(unitModPrice, modQty, `Tính tùy chọn "${mod.name}"`);
    total = safeAddVnd(total, modLine, 'Cộng tổng tùy chọn');
  }
  return total;
}

export function calculateUnitPrice(
  basePriceVnd: number,
  size: SizeOption | null = null,
  modifiers: readonly ModifierOption[] = [],
): number {
  const validBase = assertPositiveSafeIntegerVnd(basePriceVnd, 'Giá gốc món');
  const validSizeAdjustment = size
    ? assertNonNegativeSafeIntegerVnd(
        size.adjustmentVnd,
        `Phụ thu size "${size.label}"`,
        'INVALID_MODIFIER_PRICE',
      )
    : 0;
  const modifiersTotal = calculateModifiersTotalVnd(modifiers);

  const withSize = safeAddVnd(validBase, validSizeAdjustment, 'Cộng giá gốc và phụ thu size');
  return safeAddVnd(withSize, modifiersTotal, 'Cộng đơn giá và tùy chọn');
}

export function calculateLineTotal(
  basePriceVnd: number,
  quantity: number,
  size: SizeOption | null = null,
  modifiers: readonly ModifierOption[] = [],
): number {
  const validQuantity = assertPositiveSafeQuantity(quantity);
  const unitPrice = calculateUnitPrice(basePriceVnd, size, modifiers);
  return safeMultiplyVnd(unitPrice, validQuantity, 'Tính thành tiền dòng');
}

export function calculateCartSubtotal(lines: readonly CartLine[]): number {
  let subtotal = 0;
  for (const line of lines) {
    const lineTotal = calculateLineTotal(
      line.basePriceVnd,
      line.quantity,
      line.size,
      line.modifiers,
    );
    subtotal = safeAddVnd(subtotal, lineTotal, 'Cộng tạm tính giỏ hàng');
  }
  return subtotal;
}

export function validateDiscount(
  discount: CartDiscountInput | null,
  subtotalVnd: number,
): number {
  const validSubtotal = assertNonNegativeSafeIntegerVnd(subtotalVnd, 'Tạm tính giỏ hàng');
  if (!discount) {
    return 0;
  }
  const amount = assertNonNegativeSafeIntegerVnd(
    discount.amountVnd,
    'Số tiền giảm giá',
    'INVALID_DISCOUNT',
  );
  if (amount > validSubtotal) {
    throw new CartDomainError(
      'DISCOUNT_EXCEEDS_SUBTOTAL',
      `Giảm giá (${amount} ₫) không được vượt quá tạm tính (${validSubtotal} ₫).`,
    );
  }
  return amount;
}

export function calculateCartTotal(
  lines: readonly CartLine[],
  discount: CartDiscountInput | null = null,
): CartTotals {
  let totalQuantity = 0;
  for (const line of lines) {
    const validQty = assertPositiveSafeQuantity(line.quantity);
    const nextQty = totalQuantity + validQty;
    if (!Number.isSafeInteger(nextQty)) {
      throw new CartDomainError('INTEGER_OVERFLOW', 'Tổng số lượng vượt giới hạn an toàn.');
    }
    totalQuantity = nextQty;
  }

  const subtotalVnd = calculateCartSubtotal(lines);
  const discountVnd = validateDiscount(discount, subtotalVnd);
  const totalVnd = subtotalVnd - discountVnd;

  if (!Number.isSafeInteger(totalVnd) || totalVnd < 0) {
    throw new CartDomainError('INVALID_DISCOUNT', 'Tổng tiền sau giảm giá không được âm.');
  }

  return {
    lineCount: lines.length,
    totalQuantity,
    subtotalVnd,
    discountVnd,
    totalVnd,
  };
}
