import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';
import type { ConfirmCashPaymentResultDto } from '../orders/orderService';

export interface SepayConfigStatusDto {
  readonly configured: boolean;
  readonly enabled: boolean;
  readonly account_number: string;
  readonly token_hint: string;
}

export interface ConfigureSepayInputDto {
  readonly enabled: boolean;
  readonly account_number: string;
  readonly api_token: string | null;
  readonly clear_token?: boolean;
}

export interface SepayConnectionTestResultDto {
  readonly ok: boolean;
  readonly message: string;
  readonly recent_transaction_count: number;
  readonly latest_transaction_date: string | null;
}

export interface VerifySepayQrInputDto {
  readonly order_id: string;
  readonly expected_revision: number;
}

export type SepayVerificationStatusDto =
  | 'CONFIRMED'
  | 'PENDING'
  | 'AMOUNT_MISMATCH'
  | 'NOT_CONFIGURED';

export interface VerifySepayQrResultDto {
  readonly status: SepayVerificationStatusDto;
  readonly message: string;
  readonly matched_reference: string | null;
  readonly observed_amount_vnd: number | null;
  readonly payment: ConfirmCashPaymentResultDto | null;
}

interface SepayStatusResponseDto {
  readonly available: boolean;
  readonly status: SepayConfigStatusDto | null;
  readonly error: StorageErrorDto | null;
}

interface SepayConnectionTestResponseDto {
  readonly available: boolean;
  readonly result: SepayConnectionTestResultDto | null;
  readonly error: StorageErrorDto | null;
}

interface VerifySepayQrResponseDto {
  readonly available: boolean;
  readonly verification: VerifySepayQrResultDto | null;
  readonly error: StorageErrorDto | null;
}

export const EMPTY_SEPAY_STATUS: SepayConfigStatusDto = {
  configured: false,
  enabled: false,
  account_number: '',
  token_hint: '',
};

function unwrapError(error: StorageErrorDto | null, fallback: string): Error {
  if (error) {
    handleAuthError(error);
    if (typeof error.detail === 'string' && error.detail.trim()) {
      return new Error(error.detail.trim());
    }
    return new Error(fallback);
  }
  return new Error(fallback);
}

export async function getSepayStatus(): Promise<SepayConfigStatusDto> {
  if (!isTauriRuntime()) {
    return EMPTY_SEPAY_STATUS;
  }
  const response = await invoke<SepayStatusResponseDto>('get_sepay_status', {
    sessionToken: getActiveSessionToken(),
  });
  if (!response.available || !response.status) {
    throw unwrapError(response.error, 'Không thể đọc cấu hình SePay từ SQLite.');
  }
  return response.status;
}

export async function configureSepay(
  input: ConfigureSepayInputDto,
): Promise<SepayConfigStatusDto> {
  if (!isTauriRuntime()) {
    throw new Error('Cấu hình SePay chỉ khả dụng trong ứng dụng Windows BrewPOS.');
  }
  const response = await invoke<SepayStatusResponseDto>('configure_sepay', {
    sessionToken: getActiveSessionToken(),
    input: {
      enabled: input.enabled,
      account_number: input.account_number,
      api_token: input.api_token,
      clear_token: Boolean(input.clear_token),
    },
  });
  if (!response.available || !response.status) {
    throw unwrapError(response.error, 'Không thể lưu cấu hình SePay vào SQLite.');
  }
  return response.status;
}

export async function testSepayConnection(): Promise<SepayConnectionTestResultDto> {
  if (!isTauriRuntime()) {
    throw new Error('Kiểm tra kết nối SePay chỉ khả dụng trong ứng dụng Windows BrewPOS.');
  }
  const response = await invoke<SepayConnectionTestResponseDto>('test_sepay_connection', {
    sessionToken: getActiveSessionToken(),
  });
  if (!response.available || !response.result) {
    throw unwrapError(response.error, 'Không thể kết nối tới SePay API.');
  }
  return response.result;
}

export async function verifySepayQrPayment(
  input: VerifySepayQrInputDto,
): Promise<VerifySepayQrResultDto> {
  if (!isTauriRuntime()) {
    throw new Error('Xác thực giao dịch SePay chỉ khả dụng trong ứng dụng Windows BrewPOS.');
  }
  const response = await invoke<VerifySepayQrResponseDto>('verify_sepay_qr_payment', {
    sessionToken: getActiveSessionToken(),
    input,
  });
  if (!response.available || !response.verification) {
    throw unwrapError(response.error, 'Không thể kiểm tra giao dịch chuyển khoản qua SePay.');
  }
  return response.verification;
}
