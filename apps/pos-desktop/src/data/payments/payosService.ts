import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';
import type { ConfirmCashPaymentResultDto } from '../orders/orderService';

export interface PayosConfigStatusDto {
  readonly configured: boolean;
  readonly enabled: boolean;
  readonly client_id_hint: string;
  readonly api_key_hint: string;
  readonly checksum_key_hint: string;
}

export interface ConfigurePayosInputDto {
  readonly enabled: boolean;
  readonly client_id: string | null;
  readonly api_key: string | null;
  readonly checksum_key: string | null;
  readonly clear_credentials?: boolean;
}

export interface PayosConnectionTestResultDto {
  readonly ok: boolean;
  readonly message: string;
}

export interface CreatePayosQrInputDto {
  readonly order_id: string;
  readonly expected_revision: number;
  readonly force_new?: boolean;
}

export interface PayosQrPaymentLinkDto {
  readonly order_id: string;
  readonly order_code: string;
  readonly payos_order_code: number;
  readonly payment_link_id: string;
  readonly bin: string;
  readonly account_number: string;
  readonly account_name: string;
  readonly amount_vnd: number;
  readonly description: string;
  readonly qr_code: string;
  readonly checkout_url: string;
  readonly expired_at: number;
}

export interface VerifyPayosQrInputDto {
  readonly order_id: string;
  readonly expected_revision: number;
  readonly payos_order_code?: number | null;
}

export type PayosVerificationStatusDto =
  | 'CONFIRMED'
  | 'PENDING'
  | 'AMOUNT_MISMATCH'
  | 'EXPIRED'
  | 'NOT_CONFIGURED';

export interface VerifyPayosQrResultDto {
  readonly status: PayosVerificationStatusDto;
  readonly message: string;
  readonly matched_reference: string | null;
  readonly observed_amount_vnd: number | null;
  readonly payment: ConfirmCashPaymentResultDto | null;
}

interface PayosStatusResponseDto {
  readonly available: boolean;
  readonly status: PayosConfigStatusDto | null;
  readonly error: StorageErrorDto | null;
}

interface PayosConnectionTestResponseDto {
  readonly available: boolean;
  readonly result: PayosConnectionTestResultDto | null;
  readonly error: StorageErrorDto | null;
}

interface CreatePayosQrResponseDto {
  readonly available: boolean;
  readonly link: PayosQrPaymentLinkDto | null;
  readonly error: StorageErrorDto | null;
}

interface VerifyPayosQrResponseDto {
  readonly available: boolean;
  readonly verification: VerifyPayosQrResultDto | null;
  readonly error: StorageErrorDto | null;
}

export const EMPTY_PAYOS_STATUS: PayosConfigStatusDto = {
  configured: false,
  enabled: false,
  client_id_hint: '',
  api_key_hint: '',
  checksum_key_hint: '',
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

export function buildPayosVietQrImageUrl(link: PayosQrPaymentLinkDto): string | null {
  const bin = link.bin.trim();
  const account = link.account_number.trim();
  if (!bin || !account) return null;
  const params = new URLSearchParams();
  if (link.amount_vnd > 0) params.set('amount', String(link.amount_vnd));
  if (link.description.trim()) params.set('addInfo', link.description.trim());
  if (link.account_name.trim()) params.set('accountName', link.account_name.trim());
  return `https://img.vietqr.io/image/${encodeURIComponent(bin)}-${encodeURIComponent(account)}-compact2.png?${params.toString()}`;
}

export async function getPayosStatus(): Promise<PayosConfigStatusDto> {
  if (!isTauriRuntime()) {
    return EMPTY_PAYOS_STATUS;
  }
  const response = await invoke<PayosStatusResponseDto>('get_payos_status', {
    sessionToken: getActiveSessionToken(),
  });
  if (!response.available || !response.status) {
    throw unwrapError(response.error, 'Không thể đọc cấu hình payOS từ SQLite.');
  }
  return response.status;
}

export async function configurePayos(
  input: ConfigurePayosInputDto,
): Promise<PayosConfigStatusDto> {
  if (!isTauriRuntime()) {
    throw new Error('Cấu hình payOS chỉ khả dụng trong ứng dụng Windows BrewPOS.');
  }
  const response = await invoke<PayosStatusResponseDto>('configure_payos', {
    sessionToken: getActiveSessionToken(),
    input: {
      enabled: input.enabled,
      client_id: input.client_id,
      api_key: input.api_key,
      checksum_key: input.checksum_key,
      clear_credentials: Boolean(input.clear_credentials),
    },
  });
  if (!response.available || !response.status) {
    throw unwrapError(response.error, 'Không thể lưu cấu hình payOS vào SQLite.');
  }
  return response.status;
}

export async function testPayosConnection(): Promise<PayosConnectionTestResultDto> {
  if (!isTauriRuntime()) {
    throw new Error('Kiểm tra kết nối payOS chỉ khả dụng trong ứng dụng Windows BrewPOS.');
  }
  const response = await invoke<PayosConnectionTestResponseDto>('test_payos_connection', {
    sessionToken: getActiveSessionToken(),
  });
  if (!response.available || !response.result) {
    throw unwrapError(response.error, 'Không thể kết nối tới payOS API.');
  }
  return response.result;
}

export async function createPayosQrLink(
  input: CreatePayosQrInputDto,
): Promise<PayosQrPaymentLinkDto> {
  if (!isTauriRuntime()) {
    throw new Error('Tạo mã QR động payOS chỉ khả dụng trong ứng dụng Windows BrewPOS.');
  }
  const response = await invoke<CreatePayosQrResponseDto>('create_payos_qr_link', {
    sessionToken: getActiveSessionToken(),
    input: {
      order_id: input.order_id,
      expected_revision: input.expected_revision,
      force_new: Boolean(input.force_new),
    },
  });
  if (!response.available || !response.link) {
    throw unwrapError(response.error, 'Không thể tạo mã VietQR động trên payOS.');
  }
  return response.link;
}

export async function verifyPayosQrPayment(
  input: VerifyPayosQrInputDto,
): Promise<VerifyPayosQrResultDto> {
  if (!isTauriRuntime()) {
    throw new Error('Xác thực thanh toán payOS chỉ khả dụng trong ứng dụng Windows BrewPOS.');
  }
  const response = await invoke<VerifyPayosQrResponseDto>('verify_payos_qr_payment', {
    sessionToken: getActiveSessionToken(),
    input: {
      order_id: input.order_id,
      expected_revision: input.expected_revision,
      payos_order_code: input.payos_order_code ?? null,
    },
  });
  if (!response.available || !response.verification) {
    throw unwrapError(response.error, 'Không thể kiểm tra giao dịch chuyển khoản qua payOS.');
  }
  return response.verification;
}
