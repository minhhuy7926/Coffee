const vndFormatter = new Intl.NumberFormat('vi-VN');

/**
 * Formats an integer VND amount using vi-VN grouping and a non-breaking space before ₫.
 * Presentation-only helper; rejects non-integer or unsafe numbers to enforce integer VND rules.
 */
export function formatVnd(amount: number): string {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(
      `formatVnd expects a safe integer VND amount, received: ${String(amount)}`,
    );
  }
  return `${vndFormatter.format(amount)}\u00A0₫`;
}
