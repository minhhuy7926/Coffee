import { describe, expect, it } from 'vitest';
import { isLowStock } from './inventoryStock';
import type { DemoInventoryItem } from './demoWorkspaceStore';

const item = { maxStock: 20, currentStock: 4 } as DemoInventoryItem;

describe('inventory low stock threshold', () => {
  it('alerts only below 20 percent', () => {
    expect(isLowStock(item)).toBe(false);
    expect(isLowStock({ ...item, currentStock: 3.99 })).toBe(true);
    expect(isLowStock({ ...item, currentStock: 0 })).toBe(true);
  });
});
