import type { DemoInventoryItem } from './demoWorkspaceStore';

export function isLowStockValue(currentStock: number, maxStock: number): boolean {
  if (!Number.isFinite(currentStock) || !Number.isFinite(maxStock) || maxStock <= 0) {
    return false;
  }
  return Math.round(currentStock * 1000) * 5 < Math.round(maxStock * 1000);
}

export function isLowStock(item: Pick<DemoInventoryItem, 'currentStock' | 'maxStock'>): boolean {
  return isLowStockValue(item.currentStock, item.maxStock);
}
