import { describe, expect, it } from 'vitest';
import { isLowStock } from './inventoryStock';
import { parseQuickPurchase } from './quickPurchase';

describe('parseQuickPurchase', () => {
  it('parses natural Vietnamese purchase strings including k/nghìn/triệu/đ', () => {
    expect(parseQuickPurchase('Mua sữa 3 hộp giá 200k')).toEqual({
      itemName: 'sữa',
      quantity: 3,
      unit: 'hộp',
      amountVnd: 200_000,
    });
    expect(parseQuickPurchase('Cà phê hạt 2,5 kg giá 600 nghìn')).toEqual({
      itemName: 'Cà phê hạt',
      quantity: 2.5,
      unit: 'kg',
      amountVnd: 600_000,
    });
    expect(parseQuickPurchase('Đường cát 10 kg 1,2 triệu')).toEqual({
      itemName: 'Đường cát',
      quantity: 10,
      unit: 'kg',
      amountVnd: 1_200_000,
    });
    expect(parseQuickPurchase('Ly nhựa 500 cái 380.000đ')).toEqual({
      itemName: 'Ly nhựa',
      quantity: 500,
      unit: 'cái',
      amountVnd: 380_000,
    });
  });

  it('rejects missing amount, zero values, or invalid inputs', () => {
    expect(parseQuickPurchase('')).toBeNull();
    expect(parseQuickPurchase('Mua sữa 3 hộp')).toBeNull();
    expect(parseQuickPurchase('Mua sữa 0 hộp giá 200k')).toBeNull();
    expect(parseQuickPurchase('Mua sữa 3 hộp giá 0đ')).toBeNull();
  });
});

describe('isLowStock', () => {
  it('alerts strictly when stock is below 20% of max stock', () => {
    expect(isLowStock(19, 100)).toBe(true);
    expect(isLowStock(20, 100)).toBe(false);
    expect(isLowStock(0, 100)).toBe(true);
    expect(isLowStock(0, 0)).toBe(false);
    expect(isLowStock(Number.NaN, 100)).toBe(false);
  });
});
