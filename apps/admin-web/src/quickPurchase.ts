export const DEMO_SPREADSHEET_ID = '12MWN5RLmFE4J-ik3M2WA_aNOow_TnXSTSkQRJ9C_Zf8';

export interface ParsedQuickPurchase {
  readonly itemName: string;
  readonly quantity: number;
  readonly unit: string;
  readonly amountVnd: number;
}

export function parseQuickPurchase(raw: string): ParsedQuickPurchase | null {
  const match =
    /^(?:mua\s+)?(.+?)\s+(\d+(?:[.,]\d+)?)\s+([^\d\s]+)\s+(?:giá\s+)?(\d[\d.,]*)\s*(k|nghìn|triệu|m)?(?:\s*(?:đ|vnd))?$/iu.exec(
      raw.trim(),
    );
  if (!match) return null;
  const itemName = match[1] ?? '';
  const quantityRaw = match[2] ?? '';
  const unit = match[3] ?? '';
  const priceRaw = match[4] ?? '';
  const suffix = match[5];
  const quantity = Number(quantityRaw.replace(',', '.'));
  const amountVnd = suffix
    ? Math.round(Number(priceRaw.replace(',', '.')) * (/^(k|nghìn)$/iu.test(suffix) ? 1_000 : 1_000_000))
    : Number(priceRaw.replace(/[.,]/g, ''));
  if (
    !itemName.trim() ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 100_000 ||
    !Number.isSafeInteger(amountVnd) ||
    amountVnd <= 0 ||
    amountVnd > 1_000_000_000
  ) {
    return null;
  }
  return { itemName: itemName.trim(), quantity, unit, amountVnd };
}
