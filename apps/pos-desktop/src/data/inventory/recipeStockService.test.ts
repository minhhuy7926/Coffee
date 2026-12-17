import { beforeEach, describe, expect, it } from 'vitest';
import { loadDismissedLowStock, saveDismissedLowStock } from './recipeStockService';

describe('low-stock dismissal', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('survives a remount within the app session', () => {
    expect(loadDismissedLowStock().size).toBe(0);
    saveDismissedLowStock(new Set(['ing-tran-chau-den']));
    expect([...loadDismissedLowStock()]).toEqual(['ing-tran-chau-den']);
  });

  it('ignores unreadable stored values', () => {
    window.sessionStorage.setItem('brewpos.lowStock.dismissed', '{bad');
    expect(loadDismissedLowStock().size).toBe(0);
    window.sessionStorage.setItem('brewpos.lowStock.dismissed', JSON.stringify(['a', 3]));
    expect([...loadDismissedLowStock()]).toEqual(['a']);
  });
});
