export const MAX_CART_QUANTITY = 999;
export const MAX_NOTE_LENGTH = 120;

export type CartDomainErrorCode =
  | 'INVALID_PRICE'
  | 'INVALID_QUANTITY'
  | 'INVALID_MODIFIER_PRICE'
  | 'INVALID_DISCOUNT'
  | 'DISCOUNT_EXCEEDS_SUBTOTAL'
  | 'INTEGER_OVERFLOW'
  | 'SOLD_OUT_ITEM'
  | 'LINE_NOT_FOUND'
  | 'NOTE_TOO_LONG'
  | 'INVALID_MODIFIER_SELECTION';

export class CartDomainError extends Error {
  readonly code: CartDomainErrorCode;

  constructor(code: CartDomainErrorCode, message: string) {
    super(message);
    this.name = 'CartDomainError';
    this.code = code;
  }
}

export type ModifierOrigin = 'SOURCE_DATA' | 'DEMO_CONFIGURATION' | 'PENDING_OWNER_DECISION';

export interface SizeOption {
  readonly id: string;
  readonly label: string;
  readonly adjustmentVnd: number;
  readonly available: boolean;
  readonly origin: ModifierOrigin;
}

export interface ModifierOption {
  readonly id: string;
  readonly groupId: string;
  readonly name: string;
  readonly priceVnd: number;
  readonly quantity?: number;
  readonly origin: ModifierOrigin;
}

export interface ModifierGroupSchema {
  readonly id: string;
  readonly name: string;
  readonly minSelections: number;
  readonly maxSelections: number;
  readonly origin: ModifierOrigin;
}

export interface CartLine {
  readonly lineId: string;
  readonly productId: string;
  readonly productName: string;
  readonly imageSrc?: string;
  readonly basePriceVnd: number;
  readonly quantity: number;
  readonly size: SizeOption | null;
  readonly modifiers: readonly ModifierOption[];
  readonly note: string;
  readonly configurationKey: string;
}

export interface CartDiscountInput {
  readonly id: string;
  readonly label: string;
  readonly amountVnd: number;
  readonly origin: 'TEST_FIXTURE' | 'PENDING_OWNER_DECISION';
}

export interface CartTotals {
  readonly lineCount: number;
  readonly totalQuantity: number;
  readonly subtotalVnd: number;
  readonly discountVnd: number;
  readonly totalVnd: number;
}

export interface CartState {
  readonly orderCode: string;
  readonly nextLineSeq: number;
  readonly isDemo: boolean;
  readonly lines: readonly CartLine[];
  readonly discount: CartDiscountInput | null;
}

export interface AddCartItemInput {
  readonly productId: string;
  readonly productName: string;
  readonly imageSrc?: string;
  readonly basePriceVnd: number;
  readonly quantity: number;
  readonly size?: SizeOption | null;
  readonly modifiers?: readonly ModifierOption[];
  readonly note?: string;
  readonly soldOutDemo?: boolean;
}
