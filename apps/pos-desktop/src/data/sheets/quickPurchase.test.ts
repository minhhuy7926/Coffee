import { describe, expect, it } from 'vitest';
import { parseQuickPurchase } from './quickPurchase';

describe('ghi nhanh khoản mua', () => {
  it('hiểu số lượng và 200k trước khi ghi vào Sheet', () => {
    expect(parseQuickPurchase('mua sữa 3 hộp giá 200k')).toEqual({
      itemName: 'sữa', quantity: 3, unit: 'hộp', amountVnd: 200_000,
    });
  });

  it('không đoán số tiền khi nội dung mơ hồ', () => {
    expect(parseQuickPurchase('mua sữa 3 hộp')).toBeNull();
  });
});
