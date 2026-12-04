import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export type BankPartnerProvider = 'payos' | 'sepay';

export interface CloudBankConnectStatusDto {
  readonly payos: { readonly partner_ready: boolean };
  readonly sepay: { readonly partner_ready: boolean };
  readonly callback_url: string;
}

export interface StartBankConnectResultDto {
  readonly provider: BankPartnerProvider;
  readonly state: string;
  readonly authorize_url: string;
  readonly expires_in_seconds: number;
}

interface OpenPortalUrlResponseDto {
  readonly ok: boolean;
  readonly error: StorageErrorDto | null;
}

const CLOUD_PARTNER_URL_KEY = 'brewpos_cloud_partner_url_v1';

export function loadSavedCloudApiUrl(): string {
  try {
    return window.localStorage.getItem(CLOUD_PARTNER_URL_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveCloudApiUrl(url: string): void {
  try {
    const trimmed = url.trim().replace(/\/+$/, '');
    if (trimmed) {
      window.localStorage.setItem(CLOUD_PARTNER_URL_KEY, trimmed);
    } else {
      window.localStorage.removeItem(CLOUD_PARTNER_URL_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function openBankPortalInBrowser(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  const res = await invoke<OpenPortalUrlResponseDto>('open_bank_portal_url', {
    sessionToken: getActiveSessionToken(),
    url,
  });
  if (!res.ok) {
    if (res.error) {
      handleAuthError(res.error);
      if (typeof res.error.detail === 'string' && res.error.detail.trim()) {
        throw new Error(res.error.detail.trim());
      }
    }
    throw new Error('Không thể mở trình duyệt mặc định.');
  }
}

function normalizeCloudBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Địa chỉ máy chủ BrewPOS Cloud không hợp lệ (ví dụ: https://api.yourshop.vn).');
  }
  const isLocal = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !isLocal) {
    throw new Error('Địa chỉ máy chủ BrewPOS Cloud bắt buộc dùng HTTPS.');
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

export async function checkCloudBankConnectStatus(
  cloudApiUrl: string,
  adminBearerToken: string,
): Promise<CloudBankConnectStatusDto> {
  const base = normalizeCloudBaseUrl(cloudApiUrl);
  const token = adminBearerToken.trim();
  if (!token) {
    throw new Error('Cần nhập Admin Bearer Token của máy chủ BrewPOS Cloud để kiểm tra cổng OAuth2.');
  }
  const res = await fetch(`${base}/api/v1/admin/bank-connect/status`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  const data = (await res.json().catch(() => null)) as
    | (CloudBankConnectStatusDto & { error?: { message?: string } })
    | null;
  if (!res.ok || !data || !data.payos || !data.sepay) {
    throw new Error(
      data?.error?.message ?? `Không thể đọc trạng thái cổng OAuth2 (HTTP ${res.status}).`,
    );
  }
  return data;
}

export async function startCloudBankConnect(
  cloudApiUrl: string,
  adminBearerToken: string,
  provider: BankPartnerProvider,
): Promise<StartBankConnectResultDto> {
  const base = normalizeCloudBaseUrl(cloudApiUrl);
  const token = adminBearerToken.trim();
  if (!token) {
    throw new Error('Cần nhập Admin Bearer Token của máy chủ BrewPOS Cloud.');
  }
  const res = await fetch(`${base}/api/v1/admin/bank-connect/start`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ provider }),
  });
  const data = (await res.json().catch(() => null)) as
    | (StartBankConnectResultDto & { error?: { code?: string; message?: string } })
    | null;
  if (!res.ok || !data?.authorize_url) {
    throw new Error(
      data?.error?.message ?? `Không thể khởi tạo kết nối OAuth2 (HTTP ${res.status}).`,
    );
  }
  return data;
}
