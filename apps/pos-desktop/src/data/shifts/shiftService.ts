import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export type ShiftTypeCode = 'SANG' | 'CHIEU' | 'TOI' | 'KHAC';

export interface ShiftPreset {
  readonly code: ShiftTypeCode;
  readonly label: string;
  readonly startHm: string;
  readonly endHm: string;
  readonly crossesMidnight: boolean;
}

export const SHIFT_PRESETS: readonly ShiftPreset[] = [
  { code: 'SANG', label: 'Ca Sáng', startHm: '06:30', endHm: '14:00', crossesMidnight: false },
  { code: 'CHIEU', label: 'Ca Chiều', startHm: '14:00', endHm: '21:30', crossesMidnight: false },
  { code: 'TOI', label: 'Ca Tối', startHm: '21:30', endHm: '02:00', crossesMidnight: true },
  { code: 'KHAC', label: 'Ca Khác', startHm: '', endHm: '', crossesMidnight: false },
];

export function formatShiftTypeLabel(code: string): string {
  switch (code) {
    case 'SANG':
      return 'Ca Sáng';
    case 'CHIEU':
      return 'Ca Chiều';
    case 'TOI':
      return 'Ca Tối';
    default:
      return 'Ca Khác';
  }
}

export interface SessionIdentityDto {
  readonly staff_id: string;
  readonly display_name: string;
  readonly role: 'STAFF' | 'ADMIN';
}

export interface CashShiftDto {
  readonly shift_id: string;
  readonly shift_code?: string;
  readonly status: 'SHIFT_OPEN' | 'SHIFT_CLOSED';
  readonly shift_type?: ShiftTypeCode;
  readonly planned_start_hm?: string;
  readonly planned_end_hm?: string;
  readonly crosses_midnight?: boolean;
  readonly opened_by_staff_id?: string | null;
  readonly opened_by_name_snapshot?: string;
  readonly current_staff_id?: string | null;
  readonly current_staff_name_snapshot?: string;
  readonly reference_shift_id?: string | null;
  readonly reference_handover_vnd?: number | null;
  readonly opening_float_vnd: number;
  readonly opening_variance_vnd?: number;
  readonly opening_note?: string;
  readonly needs_admin_review?: boolean;
  readonly expected_cash_vnd: number | null;
  readonly counted_cash_vnd: number | null;
  readonly variance_vnd: number | null;
  readonly close_note: string;
  readonly closed_by_staff_id?: string | null;
  readonly closed_by_name_snapshot?: string;
  readonly opened_at: string;
  readonly closed_at: string | null;
  /** Set once an Admin has reviewed the variance. */
  readonly reviewed_at?: string | null;
  readonly reviewed_by_name?: string | null;
}

export interface CashShiftHandoverDto {
  readonly handover_id: string;
  readonly shift_id: string;
  readonly from_staff_id: string | null;
  readonly from_staff_name_snapshot: string;
  readonly to_staff_id: string;
  readonly to_staff_name_snapshot: string;
  readonly expected_cash_vnd: number;
  readonly counted_cash_vnd: number;
  readonly variance_vnd: number;
  readonly note: string;
  readonly needs_admin_review: boolean;
  readonly created_at: string;
}

export interface ShiftSummaryDto {
  readonly shift: CashShiftDto;
  readonly cash_sales_vnd: number;
  readonly cash_in_vnd: number;
  readonly cash_out_vnd: number;
  readonly cash_refunds_vnd: number;
  readonly confirmed_qr_vnd: number;
  readonly expected_cash_vnd: number;
  readonly handovers?: readonly CashShiftHandoverDto[];
}

export interface LastClosedShiftReferenceDto {
  readonly close_note?: string;
  readonly shift_id: string;
  readonly shift_code: string;
  readonly shift_type: ShiftTypeCode;
  readonly closed_at: string;
  readonly closed_by_name_snapshot: string;
  readonly counted_cash_vnd: number;
}

export interface ShiftOpeningContextDto {
  readonly current_staff: SessionIdentityDto;
  readonly active_shift: ShiftSummaryDto | null;
  readonly last_closed_shift: LastClosedShiftReferenceDto | null;
  readonly recent_shifts: readonly CashShiftDto[];
}

export interface OpenCashShiftInputDto {
  readonly handover?: { readonly previous_shift_id: string; readonly withdrawn_vnd: number };
  readonly opening_float_vnd: number;
  readonly idempotency_key: string;
  readonly shift_type?: ShiftTypeCode;
  readonly planned_start_hm?: string;
  readonly planned_end_hm?: string;
  readonly opening_note?: string;
}

export interface HandoverCashShiftInputDto {
  readonly shift_id: string;
  readonly counted_cash_vnd: number;
  readonly note: string;
  readonly idempotency_key: string;
}

export interface RecordCashMovementInputDto {
  readonly shift_id: string;
  readonly kind: 'CASH_IN' | 'CASH_OUT';
  readonly amount_vnd: number;
  readonly actor_id?: string;
  readonly reason: string;
  readonly idempotency_key: string;
}

export interface CloseCashShiftInputDto {
  readonly reviewed_expected_vnd?: number;
  readonly shift_id: string;
  readonly counted_cash_vnd: number;
  readonly note: string;
  readonly idempotency_key: string;
}

export interface CashShiftServicePort {
  getOpeningContext?(): Promise<ShiftOpeningContextDto>;
  getOpenShift(): Promise<ShiftSummaryDto | null>;
  openShift(input: OpenCashShiftInputDto): Promise<CashShiftDto>;
  handoverShift?(input: HandoverCashShiftInputDto): Promise<CashShiftHandoverDto>;
  recordMovement(input: RecordCashMovementInputDto): Promise<string>;
  closeShift(input: CloseCashShiftInputDto): Promise<CashShiftDto>;
}

interface ShiftResponse {
  readonly available: boolean;
  readonly shift: CashShiftDto | null;
  readonly error: StorageErrorDto | null;
}

interface ShiftSummaryResponse {
  readonly available: boolean;
  readonly summary: ShiftSummaryDto | null;
  readonly error: StorageErrorDto | null;
}

interface ShiftOpeningContextResponse {
  readonly available: boolean;
  readonly context: ShiftOpeningContextDto | null;
  readonly error: StorageErrorDto | null;
}

interface ShiftHandoverResponse {
  readonly available: boolean;
  readonly handover: CashShiftHandoverDto | null;
  readonly error: StorageErrorDto | null;
}

interface MovementResponse {
  readonly available: boolean;
  readonly event_id: string | null;
  readonly error: StorageErrorDto | null;
}

function assertTauri(): void {
  if (!isTauriRuntime()) {
    throw new Error('Quản lý ca chỉ khả dụng trong BrewPOS Terminal.');
  }
}

function failureMessage(error: StorageErrorDto | null): string {
  handleAuthError(error);
  if (!error) return 'Không thể hoàn tất thao tác với ca tiền mặt.';
  return typeof error.detail === 'string'
    ? error.detail
    : `${error.code}: ${JSON.stringify(error.detail)}`;
}

export const sqliteCashShiftService: CashShiftServicePort = {
  async getOpeningContext() {
    assertTauri();
    const response = await invoke<ShiftOpeningContextResponse>('get_shift_opening_context', {
      sessionToken: getActiveSessionToken(),
    });
    if (!response.available || !response.context) throw new Error(failureMessage(response.error));
    return response.context;
  },
  async getOpenShift() {
    assertTauri();
    const response = await invoke<ShiftSummaryResponse>('get_open_cash_shift', {
      sessionToken: getActiveSessionToken(),
    });
    if (!response.available) throw new Error(failureMessage(response.error));
    return response.summary;
  },
  async openShift(input) {
    assertTauri();
    const response = await invoke<ShiftResponse>('open_cash_shift', {
      input,
      sessionToken: getActiveSessionToken(),
    });
    if (!response.available || !response.shift) throw new Error(failureMessage(response.error));
    return response.shift;
  },
  async handoverShift(input) {
    assertTauri();
    const response = await invoke<ShiftHandoverResponse>('handover_cash_shift', {
      input,
      sessionToken: getActiveSessionToken(),
    });
    if (!response.available || !response.handover) throw new Error(failureMessage(response.error));
    return response.handover;
  },
  async recordMovement(input) {
    assertTauri();
    const response = await invoke<MovementResponse>('record_cash_movement', {
      input,
      sessionToken: getActiveSessionToken(),
    });
    if (!response.available || !response.event_id) throw new Error(failureMessage(response.error));
    return response.event_id;
  },
  async closeShift(input) {
    assertTauri();
    const response = await invoke<ShiftResponse>('close_cash_shift', {
      input,
      sessionToken: getActiveSessionToken(),
    });
    if (!response.available || !response.shift) throw new Error(failureMessage(response.error));
    return response.shift;
  },
};

interface ShiftReviewResponse {
  readonly available: boolean;
  readonly shift: CashShiftDto | null;
  readonly error: StorageErrorDto | null;
}

/** Admin marks a shift's cash variance as reviewed (recorded once, on this POS). */
export async function approveShiftReview(shiftId: string): Promise<CashShiftDto> {
  assertTauri();
  const response = await invoke<ShiftReviewResponse>('approve_shift_review', {
    sessionToken: getActiveSessionToken(),
    shiftId,
  });
  if (!response.available || !response.shift) throw new Error(failureMessage(response.error));
  return response.shift;
}
