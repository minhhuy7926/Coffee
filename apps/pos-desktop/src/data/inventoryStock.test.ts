import { describe, expect, it } from 'vitest';
import { isLowStock, isLowStockValue } from './inventoryStock';
import type { DemoInventoryItem } from './demoWorkspaceStore';

const item = { maxStock: 20, currentStock: 4 } as DemoInventoryItem;

describe('inventory low stock threshold', () => {
  it('alerts only below 20 percent', () => {
    expect(isLowStock(item)).toBe(false);
    expect(isLowStock({ ...item, currentStock: 3.99 })).toBe(true);
    expect(isLowStock({ ...item, currentStock: 0 })).toBe(true);
    expect(isLowStockValue(19.9, 100)).toBe(true);
    expect(isLowStockValue(20, 100)).toBe(false);
    expect(isLowStockValue(0.6, 3)).toBe(false);
    expect(isLowStockValue(0.599, 3)).toBe(true);
    expect(isLowStockValue(5, 0)).toBe(false);
  });
});
