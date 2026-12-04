import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export interface StoreSettings {
  readonly storeName: string;
  readonly storeAddress: string;
  readonly storePhone: string;
  readonly wifiPassword: string;
  readonly bankCode: string;
  readonly bankAccountNumber: string;
  readonly bankAccountName: string;
}

interface StoreSettingsResponseDto {
  readonly available: boolean;
  readonly settings: StoreSettings | null;
  readonly error: StorageErrorDto | null;
}

export const SUPPORTED_VIETQR_BANKS: readonly { readonly code: string; readonly name: string }[] = [
  { code: 'VCB', name: 'Vietcombank (VCB)' },
  { code: 'MB', name: 'MB Bank (MB)' },
  { code: 'TCB', name: 'Techcombank (TCB)' },
  { code: 'ACB', name: 'ACB' },
  { code: 'BIDV', name: 'BIDV' },
  { code: 'ICB', name: 'VietinBank (ICB)' },
  { code: 'VPB', name: 'VPBank (VPB)' },
  { code: 'TPB', name: 'TPBank (TPB)' },
  { code: 'STB', name: 'Sacombank (STB)' },
  { code: 'VIB', name: 'VIB' },
  { code: 'SHB', name: 'SHB' },
  { code: 'OCB', name: 'OCB' },
];

const STORE_SETTINGS_KEY = 'brewpos_store_settings_v1';

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  storeName: 'BrewPOS Coffee',
  storeAddress: '',
  storePhone: '',
  wifiPassword: '',
  bankCode: 'MB',
  bankAccountNumber: '',
  bankAccountName: '',
};

export function loadStoreSettings(): StoreSettings {
  try {
    const raw = window.localStorage.getItem(STORE_SETTINGS_KEY);
    if (!raw) return DEFAULT_STORE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<StoreSettings>;
    return {
      storeName: typeof parsed.storeName === 'string' && parsed.storeName.trim() ? parsed.storeName : DEFAULT_STORE_SETTINGS.storeName,
      storeAddress: typeof parsed.storeAddress === 'string' ? parsed.storeAddress : '',
      storePhone: typeof parsed.storePhone === 'string' ? parsed.storePhone : '',
      wifiPassword: typeof parsed.wifiPassword === 'string' ? parsed.wifiPassword : '',
      bankCode: typeof parsed.bankCode === 'string' && parsed.bankCode.trim() ? parsed.bankCode : 'MB',
      bankAccountNumber: typeof parsed.bankAccountNumber === 'string' ? parsed.bankAccountNumber : '',
      bankAccountName: typeof parsed.bankAccountName === 'string' ? parsed.bankAccountName : '',
    };
  } catch {
    return DEFAULT_STORE_SETTINGS;
  }
}

export function saveStoreSettings(settings: StoreSettings): void {
  try {
    window.localStorage.setItem(STORE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

function normalizeStoreSettings(parsed: Partial<StoreSettings> | null | undefined): StoreSettings {
  if (!parsed) return DEFAULT_STORE_SETTINGS;
  return {
    storeName:
      typeof parsed.storeName === 'string' && parsed.storeName.trim()
        ? parsed.storeName
        : DEFAULT_STORE_SETTINGS.storeName,
    storeAddress: typeof parsed.storeAddress === 'string' ? parsed.storeAddress : '',
    storePhone: typeof parsed.storePhone === 'string' ? parsed.storePhone : '',
    wifiPassword: typeof parsed.wifiPassword === 'string' ? parsed.wifiPassword : '',
    bankCode: typeof parsed.bankCode === 'string' && parsed.bankCode.trim() ? parsed.bankCode : 'MB',
    bankAccountNumber:
      typeof parsed.bankAccountNumber === 'string' ? parsed.bankAccountNumber : '',
    bankAccountName: typeof parsed.bankAccountName === 'string' ? parsed.bankAccountName : '',
  };
}

export async function loadStoreSettingsFromSqlite(): Promise<StoreSettings> {
  const local = loadStoreSettings();
  if (!isTauriRuntime()) {
    return local;
  }
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) {
    return local;
  }
  try {
    const response = await invoke<StoreSettingsResponseDto>('get_store_settings', {
      sessionToken,
    });
    if (response.available && response.settings) {
      const normalized = normalizeStoreSettings(response.settings);
      saveStoreSettings(normalized);
      return normalized;
    }
    if (response.available && !response.settings && local.bankAccountNumber.trim()) {
      // One-time migrate existing local settings into SQLite when Admin is signed in
      try {
        await invoke<StoreSettingsResponseDto>('save_store_settings', {
          sessionToken,
          input: local,
        });
      } catch {
        // Non-admin or unavailable: keep local settings
      }
    }
  } catch {
    // Fallback cleanly to local mirror
  }
  return local;
}

export async function saveStoreSettingsToSqlite(settings: StoreSettings): Promise<StoreSettings> {
  saveStoreSettings(settings);
  if (!isTauriRuntime()) {
    return settings;
  }
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) {
    return settings;
  }
  const response = await invoke<StoreSettingsResponseDto>('save_store_settings', {
    sessionToken,
    input: settings,
  });
  if (!response.available || !response.settings) {
    const detail =
      typeof response.error?.detail === 'string' ? response.error.detail.trim() : '';
    throw new Error(detail || 'Không thể lưu cài đặt cửa hàng vào SQLite.');
  }
  const normalized = normalizeStoreSettings(response.settings);
  saveStoreSettings(normalized);
  return normalized;
}

export function isVietQrConfigured(settings: StoreSettings): boolean {
  return Boolean(settings.bankCode.trim() && settings.bankAccountNumber.trim());
}

export function normalizeAccountDigits(raw: string): string {
  return raw.replace(/\D+/g, '');
}

export function formatVietQrTransferCode(orderCode: string): string {
  const trimmed = orderCode.trim();
  const compact = trimmed.replace(/[^A-Za-z0-9]+/g, '').toUpperCase();
  if (/^[A-Z]+\d+$/.test(compact) && compact.length >= 5) {
    return compact;
  }
  return trimmed;
}

export function buildVietQrImageUrl(
  settings: StoreSettings,
  amountVnd: number,
  orderCode: string,
): string | null {
  if (!isVietQrConfigured(settings)) return null;
  const bank = encodeURIComponent(settings.bankCode.trim());
  const account = encodeURIComponent(settings.bankAccountNumber.trim());
  const params = new URLSearchParams();
  if (amountVnd > 0) params.set('amount', String(amountVnd));
  params.set('addInfo', `TT ${formatVietQrTransferCode(orderCode)}`);
  if (settings.bankAccountName.trim()) {
    params.set('accountName', settings.bankAccountName.trim());
  }
  return `https://img.vietqr.io/image/${bank}-${account}-compact2.png?${params.toString()}`;
}
