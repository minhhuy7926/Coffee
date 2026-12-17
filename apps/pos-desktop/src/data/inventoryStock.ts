import type { DemoInventoryItem } from './demoWorkspaceStore';

export function isLowStock(item: DemoInventoryItem): boolean {
  return item.maxStock > 0 && item.currentStock / item.maxStock < 0.2;
}
