/** Alerts strictly when remaining stock is below 20% of max stock; exact 20.0% does not alert. */
export function isLowStock(currentStock: number, maxStock: number): boolean {
  if (!Number.isFinite(currentStock) || !Number.isFinite(maxStock) || maxStock <= 0) {
    return false;
  }
  return Math.round(currentStock * 1000) * 5 < Math.round(maxStock * 1000);
}

export function stockPercent(currentStock: number, maxStock: number): number {
  if (!Number.isFinite(currentStock) || !Number.isFinite(maxStock) || maxStock <= 0) {
    return 0;
  }
  return Math.round((currentStock / maxStock) * 1000) / 10;
}
