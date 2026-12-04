import type { AdminShiftSummary } from './api';

export type TimekeepingShift = Pick<AdminShiftSummary,
  'shift_id' | 'shift_code' | 'status' | 'opened_by_staff_id' |
  'opened_by_name_snapshot' | 'handovers' | 'opened_at' | 'closed_at'>;

/** Worked intervals inferred from completed POS shifts; not an approved payroll ledger. */
export interface WorkedInterval {
  readonly shiftId: string;
  readonly shiftCode: string;
  readonly staffId: string;
  readonly staffName: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly seconds: number;
  readonly month: string;
}

export interface TimekeepingReport {
  readonly intervals: readonly WorkedInterval[];
  readonly excludedShiftIds: readonly string[];
}

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const MAX_SHIFT_MS = 36 * 60 * 60 * 1000;

function monthAt(epochMs: number): string {
  return new Date(epochMs + VN_OFFSET_MS).toISOString().slice(0, 7);
}

function nextMonthBoundaryUtc(epochMs: number): number {
  const local = new Date(epochMs + VN_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - VN_OFFSET_MS;
}

function validEpoch(value: string | null | undefined): number | null {
  if (!value) return null;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function addInterval(
  result: WorkedInterval[], shift: TimekeepingShift, staffId: string,
  staffName: string, startMs: number, endMs: number,
): void {
  let cursor = startMs;
  while (cursor < endMs) {
    const next = Math.min(endMs, nextMonthBoundaryUtc(cursor));
    result.push({
      shiftId: shift.shift_id,
      shiftCode: shift.shift_code,
      staffId,
      staffName,
      startedAt: new Date(cursor).toISOString(),
      endedAt: new Date(next).toISOString(),
      seconds: (next - cursor) / 1000,
      month: monthAt(cursor),
    });
    cursor = next;
  }
}

export function buildTimekeepingReport(shifts: readonly TimekeepingShift[]): TimekeepingReport {
  const intervals: WorkedInterval[] = [];
  const excludedShiftIds: string[] = [];
  const seen = new Set<string>();
  for (const shift of shifts) {
    if (seen.has(shift.shift_id)) continue;
    seen.add(shift.shift_id);
    if (shift.status !== 'SHIFT_CLOSED') continue;
    const opened = validEpoch(shift.opened_at);
    const closed = validEpoch(shift.closed_at);
    if (opened === null || closed === null || closed <= opened || closed - opened > MAX_SHIFT_MS) {
      excludedShiftIds.push(shift.shift_id);
      continue;
    }
    let cursor = opened;
    let staffId = shift.opened_by_staff_id;
    let staffName = shift.opened_by_name_snapshot ?? '';
    const pending: WorkedInterval[] = [];
    let invalid = !staffId;
    for (const handover of shift.handovers) {
      const handedOver = validEpoch(handover.handed_over_at);
      if (handedOver === null || handedOver <= cursor || handedOver >= closed || !staffId
        || !handover.to_staff_id || (handover.from_staff_id && handover.from_staff_id !== staffId)) {
        invalid = true;
        break;
      }
      addInterval(pending, shift, staffId, staffName, cursor, handedOver);
      cursor = handedOver;
      staffId = handover.to_staff_id;
      staffName = handover.to_staff_name_snapshot ?? '';
    }
    if (invalid || !staffId) {
      excludedShiftIds.push(shift.shift_id);
      continue;
    }
    addInterval(pending, shift, staffId, staffName, cursor, closed);
    intervals.push(...pending);
  }
  return { intervals, excludedShiftIds };
}

function csvCell(value: string | number): string {
  const raw = String(value);
  // Keep staff names/codes from becoming spreadsheet formulas when opened in Excel.
  const safe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function timekeepingCsv(report: TimekeepingReport, month: string): string {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Tháng không hợp lệ.');
  const rows: (string | number)[][] = [
    ['Tháng', 'Mã ca', 'Mã nhân viên', 'Tên nhân viên', 'Bắt đầu UTC', 'Kết thúc UTC', 'Số giờ thực tế'],
  ];
  for (const interval of report.intervals.filter((entry) => entry.month === month)) {
    rows.push([
      interval.month, interval.shiftCode, interval.staffId, interval.staffName,
      interval.startedAt, interval.endedAt, (interval.seconds / 3600).toFixed(4),
    ]);
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
