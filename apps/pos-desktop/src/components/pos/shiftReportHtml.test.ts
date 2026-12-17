import { describe, expect, it } from 'vitest';
import type { CashShiftDto, ShiftSummaryDto } from '../../data/shifts';
import { buildShiftReportHtml } from './shiftReportHtml';

const shift: CashShiftDto = {
  shift_id: 'shift-1',
  shift_code: 'CA-0009',
  status: 'SHIFT_OPEN',
  shift_type: 'SANG',
  opened_by_name_snapshot: 'Quản trị viên',
  current_staff_name_snapshot: 'Huy',
  opening_float_vnd: 500_000,
  expected_cash_vnd: null,
  counted_cash_vnd: null,
  variance_vnd: null,
  close_note: '',
  opened_at: '2026-12-16T00:30:00Z',
  closed_at: null,
};

const summary: ShiftSummaryDto = {
  shift,
  cash_sales_vnd: 160_000,
  cash_in_vnd: 0,
  cash_out_vnd: 0,
  cash_refunds_vnd: 0,
  confirmed_qr_vnd: 120_000,
  expected_cash_vnd: 660_000,
};

const base = {
  storeName: 'Quán <Cà phê>',
  storeAddress: '12 Lê Lợi',
  storePhone: '0900000000',
  summary,
  countedCashVnd: 650_000,
  denominations: [
    { value: 500_000, count: 1 },
    { value: 50_000, count: 3 },
  ],
  handoverRecipient: 'Chủ quán',
  handoverByBook: false,
  note: 'Thiếu 10.000đ',
  printedAt: new Date('2026-12-16T10:00:00Z'),
};

describe('A4 shift handover report', () => {
  it('marks an unclosed shift as a draft and shows the live variance', () => {
    const html = buildShiftReportHtml(base);
    expect(html).toContain('size: A4');
    expect(html).toContain('BẢN NHÁP');
    expect(html).toContain('Quán &lt;Cà phê&gt;');
    expect(html).toContain('Thiếu so với sổ');
    expect(html).toMatch(/-10\.000\u00a0₫/);
    expect(html).toContain('Người nhận ca');
  });

  it('uses the stored close result once the shift is closed', () => {
    const closed: CashShiftDto = {
      ...shift,
      status: 'SHIFT_CLOSED',
      expected_cash_vnd: 660_000,
      counted_cash_vnd: 660_000,
      variance_vnd: 0,
      closed_at: '2026-12-16T09:00:00Z',
      closed_by_name_snapshot: 'Huy',
    };
    const html = buildShiftReportHtml({ ...base, closedShift: closed });
    expect(html).not.toContain('BẢN NHÁP');
    expect(html).toContain('Khớp sổ');
  });

  it('keeps compact single-page A4 print layout rules with full VND denominations (CA_045)', () => {
    const fullDenoms = [500_000, 200_000, 100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000].map(
      (value) => ({ value, count: 1 }),
    );
    const html = buildShiftReportHtml({ ...base, denominations: fullDenoms });
    expect(html).toContain('@page { size: A4; margin: 9mm 12mm 9mm; }');
    expect(html).toContain('break-before: avoid');
    expect(html).toContain('break-inside: avoid');
    expect(html).toContain('1.000');
  });
});
