import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export interface CloudSyncStatusDto {
  readonly configured: boolean;
  readonly autoSyncEnabled: boolean;
  readonly inFlight: boolean;
  readonly baseUrl: string;
  readonly tokenHint: string;
  readonly pendingCount: number;
  readonly pendingShiftCount: number;
  readonly syncedCount: number;
  readonly failedCount: number;
  readonly conflictCount: number;
  readonly lastSyncAt: string | null;
  readonly lastShiftSyncAt: string | null;
  readonly lastError: string;
}

export interface CloudSyncIndicatorDto {
  readonly configured: boolean;
  readonly autoSyncEnabled: boolean;
  readonly inFlight: boolean;
  readonly pendingCount: number;
  readonly pendingShiftCount: number;
  readonly syncedCount: number;
  readonly failedCount: number;
  readonly conflictCount: number;
  readonly lastSyncAt: string | null;
  readonly lastShiftSyncAt: string | null;
  readonly lastError: string;
}

export interface SyncRunResultDto {
  readonly attempted: number;
  readonly acknowledged: number;
  readonly conflicts: number;
  readonly retry_scheduled: number;
  readonly http_status: number | null;
}

export interface ShiftSyncSummaryResultDto {
  readonly attempted: number;
  readonly synced: number;
  readonly failed: number;
  readonly httpStatus: number | null;
}

export interface CloudSyncNowOutcomeDto {
  readonly run: SyncRunResultDto;
  readonly shifts: ShiftSyncSummaryResultDto;
  readonly status: CloudSyncStatusDto;
}

interface CloudSyncStatusResponseDto {
  readonly available: boolean;
  readonly status: CloudSyncStatusDto | null;
  readonly error: StorageErrorDto | null;
}

interface CloudSyncIndicatorResponseDto {
  readonly available: boolean;
  readonly indicator: CloudSyncIndicatorDto | null;
  readonly error: StorageErrorDto | null;
}

interface CloudSyncNowResponseDto {
  readonly available: boolean;
  readonly outcome: CloudSyncNowOutcomeDto | null;
  readonly error: StorageErrorDto | null;
}

export const EMPTY_CLOUD_SYNC_STATUS: CloudSyncStatusDto = {
  configured: false,
  autoSyncEnabled: true,
  inFlight: false,
  baseUrl: '',
  tokenHint: '',
  pendingCount: 0,
  pendingShiftCount: 0,
  syncedCount: 0,
  failedCount: 0,
  conflictCount: 0,
  lastSyncAt: null,
  lastShiftSyncAt: null,
  lastError: '',
};

export const EMPTY_CLOUD_SYNC_INDICATOR: CloudSyncIndicatorDto = {
  configured: false,
  autoSyncEnabled: true,
  inFlight: false,
  pendingCount: 0,
  pendingShiftCount: 0,
  syncedCount: 0,
  failedCount: 0,
  conflictCount: 0,
  lastSyncAt: null,
  lastShiftSyncAt: null,
  lastError: '',
};

function readErrorMessage(error: StorageErrorDto | null, fallback: string): string {
  if (error && typeof error.detail === 'string' && error.detail.trim()) {
    return error.detail.trim();
  }
  return fallback;
}

export async function getCloudSyncIndicator(): Promise<CloudSyncIndicatorDto> {
  if (!isTauriRuntime()) {
    return EMPTY_CLOUD_SYNC_INDICATOR;
  }
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) {
    return EMPTY_CLOUD_SYNC_INDICATOR;
  }
  const resp = await invoke<CloudSyncIndicatorResponseDto>('get_cloud_sync_indicator', {
    sessionToken,
  });
  if (!resp.available || !resp.indicator) {
    return EMPTY_CLOUD_SYNC_INDICATOR;
  }
  return resp.indicator;
}

export async function getCloudSyncStatus(): Promise<CloudSyncStatusDto> {
  if (!isTauriRuntime()) {
    return EMPTY_CLOUD_SYNC_STATUS;
  }
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) {
    return EMPTY_CLOUD_SYNC_STATUS;
  }
  const resp = await invoke<CloudSyncStatusResponseDto>('get_cloud_sync_status', {
    sessionToken,
  });
  if (!resp.available || !resp.status) {
    throw new Error(readErrorMessage(resp.error, 'Không thể đọc trạng thái đồng bộ Cloudflare.'));
  }
  return resp.status;
}

export async function configureCloudSync(input: {
  readonly baseUrl: string;
  readonly bearerToken: string | null;
  readonly clearToken?: boolean;
  readonly autoSyncEnabled?: boolean;
}): Promise<CloudSyncStatusDto> {
  if (!isTauriRuntime()) {
    throw new Error('Cấu hình đồng bộ Cloudflare chỉ khả dụng trên ứng dụng Windows BrewPOS.');
  }
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) {
    throw new Error('Vui lòng đăng nhập Quản trị viên trước khi lưu cấu hình Cloudflare.');
  }
  const resp = await invoke<CloudSyncStatusResponseDto>('configure_cloud_sync', {
    sessionToken,
    input: {
      baseUrl: input.baseUrl,
      bearerToken: input.bearerToken,
      clearToken: Boolean(input.clearToken),
      autoSyncEnabled:
        typeof input.autoSyncEnabled === 'boolean' ? input.autoSyncEnabled : undefined,
    },
  });
  if (!resp.available || !resp.status) {
    throw new Error(readErrorMessage(resp.error, 'Không thể lưu cấu hình Cloudflare D1.'));
  }
  return resp.status;
}

export async function runCloudSyncNow(): Promise<CloudSyncNowOutcomeDto> {
  if (!isTauriRuntime()) {
    throw new Error('Đồng bộ Cloudflare chỉ khả dụng trên ứng dụng Windows BrewPOS.');
  }
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) {
    throw new Error('Vui lòng đăng nhập Quản trị viên trước khi đồng bộ.');
  }
  const resp = await invoke<CloudSyncNowResponseDto>('run_cloud_sync_now', {
    sessionToken,
  });
  if (!resp.available || !resp.outcome) {
    throw new Error(readErrorMessage(resp.error, 'Không thể đồng bộ lên Cloudflare D1.'));
  }
  return resp.outcome;
}
