import {
  assertNonNegativeSafeIntegerVnd,
  assertPositiveSafeIntegerVnd,
} from '../cart/moneyMath';

const PLAIN_DIGITS_REGEX = /^\d+$/;
const VI_THOUSANDS_DOTS_REGEX = /^[1-9]\d{0,2}(\.\d{3})+$/;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const STANDARD_CASH_DENOMINATIONS = [50000, 100000, 200000, 500000] as const;

export type CashTenderParseResult =
  | { readonly status: 'empty' }
  | { readonly status: 'valid'; readonly amountVnd: number }
  | { readonly status: 'invalid'; readonly errorMessage: string };

export interface CashChangeResult {
  readonly sufficient: boolean;
  readonly shortfallVnd: number;
  readonly changeVnd: number;
}

export type CashCheckoutEvaluationStatus =
  | 'invalid_cart'
  | 'empty'
  | 'invalid_input'
  | 'insufficient'
  | 'ready';

export interface CashCheckoutEvaluation {
  readonly status: CashCheckoutEvaluationStatus;
  readonly canConfirmDemo: boolean;
  readonly cartTotalVnd: number;
  readonly tenderedVnd: number | null;
  readonly changeVnd: number;
  readonly shortfallVnd: number;
  readonly errorMessage: string | null;
}

export interface QuickTenderSuggestion {
  readonly id: string;
  readonly label: string;
  readonly amountVnd: number;
  readonly isExact: boolean;
}

/**
 * Parses raw cashier cash tender input into a safe non-negative INTEGER VND.
 * Accepts plain digits (`100000`) or unambiguous Vietnamese dot-grouped thousands (`100.000`).
 * Rejects negatives, floats, scientific notation, ambiguous separators, and overflow.
 */
export function parseCashTenderInput(rawInput: string): CashTenderParseResult {
  if (typeof rawInput !== 'string') {
    return {
      status: 'invalid',
      errorMessage: 'Số tiền khách đưa không hợp lệ.',
    };
  }

  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return { status: 'empty' };
  }

  let digitsOnly: string;
  if (PLAIN_DIGITS_REGEX.test(trimmed)) {
    digitsOnly = trimmed;
  } else if (VI_THOUSANDS_DOTS_REGEX.test(trimmed)) {
    digitsOnly = trimmed.replaceAll('.', '');
  } else {
    return {
      status: 'invalid',
      errorMessage:
        'Vui lòng nhập số nguyên VND hợp lệ (ví dụ 100000 hoặc 100.000), không nhập số âm, thập phân hoặc ký tự lạ.',
    };
  }

  const parsedBigInt = BigInt(digitsOnly);
  if (parsedBigInt > MAX_SAFE_BIGINT) {
    return {
      status: 'invalid',
      errorMessage: 'Số tiền nhập vào vượt quá giới hạn số nguyên an toàn.',
    };
  }

  const amountVnd = Number(parsedBigInt);
  if (!Number.isSafeInteger(amountVnd) || amountVnd < 0) {
    return {
      status: 'invalid',
      errorMessage: 'Số tiền khách đưa không hợp lệ.',
    };
  }

  return { status: 'valid', amountVnd };
}

/**
 * Calculates non-negative cash change or shortfall in safe INTEGER VND.
 */
export function calculateCashChange(
  cartTotalVnd: number,
  tenderedVnd: number,
): CashChangeResult {
  const validCartTotal = assertPositiveSafeIntegerVnd(cartTotalVnd, 'Tổng tiền cần thu');
  const validTendered = assertNonNegativeSafeIntegerVnd(tenderedVnd, 'Tiền khách đưa');

  if (validTendered < validCartTotal) {
    return {
      sufficient: false,
      shortfallVnd: validCartTotal - validTendered,
      changeVnd: 0,
    };
  }

  return {
    sufficient: true,
    shortfallVnd: 0,
    changeVnd: validTendered - validCartTotal,
  };
}

/**
 * Evaluates full checkout readiness cleanly from cart total and raw input string.
 */
export function evaluateCashCheckout(
  cartTotalVnd: number,
  rawTenderInput: string,
): CashCheckoutEvaluation {
  if (!Number.isSafeInteger(cartTotalVnd) || cartTotalVnd <= 0) {
    return {
      status: 'invalid_cart',
      canConfirmDemo: false,
      cartTotalVnd: 0,
      tenderedVnd: null,
      changeVnd: 0,
      shortfallVnd: 0,
      errorMessage: 'Giỏ hàng chưa có tổng tiền hợp lệ để thanh toán.',
    };
  }

  const parsed = parseCashTenderInput(rawTenderInput);
  if (parsed.status === 'empty') {
    return {
      status: 'empty',
      canConfirmDemo: false,
      cartTotalVnd,
      tenderedVnd: null,
      changeVnd: 0,
      shortfallVnd: cartTotalVnd,
      errorMessage: null,
    };
  }

  if (parsed.status === 'invalid') {
    return {
      status: 'invalid_input',
      canConfirmDemo: false,
      cartTotalVnd,
      tenderedVnd: null,
      changeVnd: 0,
      shortfallVnd: cartTotalVnd,
      errorMessage: parsed.errorMessage,
    };
  }

  const change = calculateCashChange(cartTotalVnd, parsed.amountVnd);
  if (!change.sufficient) {
    return {
      status: 'insufficient',
      canConfirmDemo: false,
      cartTotalVnd,
      tenderedVnd: parsed.amountVnd,
      changeVnd: 0,
      shortfallVnd: change.shortfallVnd,
      errorMessage: null,
    };
  }

  return {
    status: 'ready',
    canConfirmDemo: true,
    cartTotalVnd,
    tenderedVnd: parsed.amountVnd,
    changeVnd: change.changeVnd,
    shortfallVnd: 0,
    errorMessage: null,
  };
}

/**
 * Builds cashier quick-tender presets based on current cart total.
 */
export function getQuickTenderSuggestions(
  cartTotalVnd: number,
): readonly QuickTenderSuggestion[] {
  if (!Number.isSafeInteger(cartTotalVnd) || cartTotalVnd <= 0) {
    return [];
  }

  const suggestions: QuickTenderSuggestion[] = [
    {
      id: 'exact',
      label: 'Vừa đủ',
      amountVnd: cartTotalVnd,
      isExact: true,
    },
  ];

  const largerBills = STANDARD_CASH_DENOMINATIONS.filter((bill) => bill > cartTotalVnd).slice(
    0,
    3,
  );
  for (const bill of largerBills) {
    suggestions.push({
      id: `bill-${bill}`,
      label: `${new Intl.NumberFormat('vi-VN').format(bill)} ₫`,
      amountVnd: bill,
      isExact: false,
    });
  }

  return suggestions;
}
