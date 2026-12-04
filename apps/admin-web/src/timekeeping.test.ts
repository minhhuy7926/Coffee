import { describe, expect, it } from 'vitest';
import type { AdminShiftSummary } from './api';
import { buildTimekeepingReport, timekeepingCsv } from './timekeeping';

const base: AdminShiftSummary = {
  shift_id: 's1', device_id: 'pos-1', shift_code: 'CA-0001', shift_type: 'TOI',
  planned_start_hm: '21:30', planned_end_hm: '02:00', crosses_midnight: true,
  status: 'SHIFT_CLOSED', opened_by_staff_id: 'staff-a', opened_by_name_snapshot: 'An',
  current_staff_id: 'staff-b', current_staff_name_snapshot: 'Bình',
  closed_by_staff_id: 'staff-b', closed_by_name_snapshot: 'Bình',
  opening_float_vnd: 0, reference_handover_vnd: null, opening_variance_vnd: 0,
  opening_note: '', expected_cash_vnd: 0, counted_cash_vnd: 0,
  closing_variance_vnd: 0, closing_note: '', confirmed_qr_vnd: 0,
  needs_admin_review: false, handovers: [],
  opened_at: '2026-11-30T15:00:00Z', closed_at: '2026-11-30T20:00:00Z', synced_at_epoch: 1,
};

describe('timekeeping from completed shifts', () => {
  it('splits a handover and a Vietnam month boundary without changing total worked time', () => {
    const shift: AdminShiftSummary = {
      ...base,
      handovers: [{ handed_over_at: '2026-11-30T17:00:00Z', to_staff_id: 'staff-b', to_staff_name_snapshot: 'Bình' }],
    };
    const report = buildTimekeepingReport([shift, shift]);
    expect(report.excludedShiftIds).toEqual([]);
    expect(report.intervals.map((part) => [part.staffId, part.month, part.seconds])).toEqual([
      ['staff-a', '2026-11', 7200],
      ['staff-b', '2026-12', 10800],
    ]);
    expect(report.intervals.reduce((sum, part) => sum + part.seconds, 0)).toBe(18000);
  });

  it('does not infer wages from a shift missing staff identity or a valid handover', () => {
    const report = buildTimekeepingReport([
      { ...base, shift_id: 'missing-id', opened_by_staff_id: null },
      { ...base, shift_id: 'missing-handover-id', handovers: [{ handed_over_at: '2026-11-30T17:00:00Z' }] },
      { ...base, shift_id: 'open', status: 'SHIFT_OPEN', closed_at: null },
    ]);
    expect(report.intervals).toEqual([]);
    expect(report.excludedShiftIds).toEqual(['missing-id', 'missing-handover-id']);
  });

  it('rejects a broken handover chain instead of assigning its hours to the wrong staff member', () => {
    const report = buildTimekeepingReport([{
      ...base,
      handovers: [{ from_staff_id: 'someone-else', to_staff_id: 'staff-b',
        handed_over_at: '2026-11-30T17:00:00Z' }],
    }]);
    expect(report.intervals).toEqual([]);
    expect(report.excludedShiftIds).toEqual(['s1']);
  });

  it('exports Excel-safe CSV only for the selected month', () => {
    const report = buildTimekeepingReport([{ ...base, opened_by_name_snapshot: '=HYPERLINK("bad")' }]);
    const csv = timekeepingCsv(report, '2026-11');
    expect(csv).toContain('"\'=HYPERLINK(""bad"")"');
    expect(csv).not.toContain('2026-12');
    expect(() => timekeepingCsv(report, '2026-13')).toThrow();
  });
});
