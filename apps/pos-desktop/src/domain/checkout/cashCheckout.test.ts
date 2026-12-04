import { describe, expect, it } from 'vitest';
import { CartDomainError } from '../cart';
import {
  calculateCashChange,
  evaluateCashCheckout,
  getQuickTenderSuggestions,
  parseCashTenderInput,
} from './index';

describe('BrewPOS Pure Cash Checkout Domain (BP-07)', () => {
  it('TC-BP07-01: parses valid INTEGER VND & Vietnamese dot-grouped thousands and computes exact change', () => {
    expect(parseCashTenderInput('100000')).toEqual({ status: 'valid', amountVnd: 100000 });
    expect(parseCashTenderInput('100.000')).toEqual({ status: 'valid', amountVnd: 100000 });
    expect(parseCashTenderInput(' 1.250.000 ')).toEqual({ status: 'valid', amountVnd: 1250000 });
    expect(parseCashTenderInput('70000')).toEqual({ status: 'valid', amountVnd: 70000 });

    const evalValid = evaluateCashCheckout(70000, '100000');
    expect(evalValid.status).toBe('ready');
    expect(evalValid.canConfirmDemo).toBe(true);
    expect(evalValid.tenderedVnd).toBe(100000);
    expect(evalValid.changeVnd).toBe(30000);
    expect(evalValid.shortfallVnd).toBe(0);

    const evalExact = evaluateCashCheckout(70000, '70.000');
    expect(evalExact.status).toBe('ready');
    expect(evalExact.canConfirmDemo).toBe(true);
    expect(evalExact.changeVnd).toBe(0);

    const suggestions = getQuickTenderSuggestions(70000);
    expect(suggestions.map((s) => s.amountVnd)).toEqual([70000, 100000, 200000, 500000]);
    expect(suggestions[0]?.label).toBe('Vừa đủ');
  });

  it('TC-BP07-02: detects insufficient tender and rejects invalid, float, negative, ambiguous, or overflow inputs', () => {
    const evalShort = evaluateCashCheckout(70000, '50000');
    expect(evalShort.status).toBe('insufficient');
    expect(evalShort.canConfirmDemo).toBe(false);
    expect(evalShort.shortfallVnd).toBe(20000);
    expect(evalShort.changeVnd).toBe(0);

    expect(evaluateCashCheckout(70000, '').status).toBe('empty');
    expect(evaluateCashCheckout(70000, '   ').status).toBe('empty');
    expect(evaluateCashCheckout(70000, '   ').canConfirmDemo).toBe(false);

    for (const badInput of [
      '-50000',
      '10000.5',
      '100,000',
      '0.500',
      '10.00',
      '1e5',
      'abc',
      '100 000',
      '9007199254740992',
    ]) {
      const parsed = parseCashTenderInput(badInput);
      expect(parsed.status).toBe('invalid');
      const evaluated = evaluateCashCheckout(70000, badInput);
      expect(evaluated.status).toBe('invalid_input');
      expect(evaluated.canConfirmDemo).toBe(false);
      expect(evaluated.errorMessage).toBeTruthy();
    }

    expect(() => calculateCashChange(0, 50000)).toThrow(CartDomainError);
    expect(() => calculateCashChange(70000, -1000)).toThrow(CartDomainError);
    expect(() => calculateCashChange(70000, 70000.5)).toThrow(CartDomainError);
    expect(() => calculateCashChange(Number.NaN, 100000)).toThrow(CartDomainError);
  });
});
