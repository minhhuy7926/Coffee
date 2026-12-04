import { describe, expect, it } from 'vitest';
import { formatVnd } from './formatMoney';

describe('formatVnd', () => {
  it('formats integer VND amounts using vi-VN grouping and non-breaking space', () => {
    expect(formatVnd(0)).toBe('0\u00A0₫');
    expect(formatVnd(25000)).toBe('25.000\u00A0₫');
    expect(formatVnd(65000)).toBe('65.000\u00A0₫');
    expect(formatVnd(125000)).toBe('125.000\u00A0₫');
    expect(formatVnd(1250000)).toBe('1.250.000\u00A0₫');
    expect(formatVnd(-15000)).toBe('-15.000\u00A0₫');
  });

  it('rejects floating point, NaN, and Infinity values', () => {
    expect(() => formatVnd(25000.5)).toThrow(RangeError);
    expect(() => formatVnd(Number.NaN)).toThrow(RangeError);
    expect(() => formatVnd(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
