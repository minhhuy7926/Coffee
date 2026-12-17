export interface ParsedQuickPurchase {
  itemName: string;
  quantity: number;
  unit: string;
  amountVnd: number;
}

export function parseQuickPurchase(raw: string): ParsedQuickPurchase | null {
  const match = /^(?:mua\s+)?(.+?)\s+(\d+(?:[.,]\d+)?)\s+([^\d\s]+)\s+(?:giá\s+)?(\d[\d.,]*)(k|nghìn|triệu|m)?(?:\s*(?:đ|vnd))?$/iu.exec(raw.trim());
  if (!match) return null;
  const [, itemName, quantityRaw, unit, priceRaw, suffix] = match;
  const quantity = Number(quantityRaw.replace(',', '.'));
  const amountVnd = suffix
    ? Math.round(Number(priceRaw.replace(',', '.')) * (/^(k|nghìn)$/iu.test(suffix) ? 1_000 : 1_000_000))
    : Number(priceRaw.replace(/[.,]/g, ''));
  if (!itemName.trim() || !Number.isFinite(quantity) || quantity <= 0 || quantity > 100_000
    || !Number.isSafeInteger(amountVnd) || amountVnd <= 0 || amountVnd > 1_000_000_000) return null;
  return { itemName: itemName.trim(), quantity, unit, amountVnd };
}
