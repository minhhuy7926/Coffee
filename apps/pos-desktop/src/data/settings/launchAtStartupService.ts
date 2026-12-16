import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export interface LaunchAtStartupStatusDto {
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly mechanism: string;
  readonly target_path: string | null;
}

interface LaunchAtStartupResponseDto {
  readonly available: boolean;
  readonly status: LaunchAtStartupStatusDto | null;
  readonly error: StorageErrorDto | null;
}

export const EMPTY_LAUNCH_AT_STARTUP_STATUS: LaunchAtStartupStatusDto = {
  supported: false,
  enabled: false,
  mechanism: 'unsupported',
  target_path: null,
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

export async function getLaunchAtStartupStatus(): Promise<LaunchAtStartupStatusDto> {
  if (!isTauriRuntime()) {
    return EMPTY_LAUNCH_AT_STARTUP_STATUS;
  }
  const response = await invoke<LaunchAtStartupResponseDto>('get_launch_at_startup_status', {
    sessionToken: getActiveSessionToken(),
  });
  if (!response.available || !response.status) {
    throw unwrapError(
      response.error,
      'Không thể kiểm tra trạng thái khởi động cùng máy tính.',
    );
  }
  return response.status;
}

export async function setLaunchAtStartup(enabled: boolean): Promise<LaunchAtStartupStatusDto> {
  if (!isTauriRuntime()) {
    throw new Error(
      'Cài đặt khởi động cùng máy tính chỉ khả dụng trong ứng dụng BrewPOS trên máy tính.',
    );
  }
  const response = await invoke<LaunchAtStartupResponseDto>('set_launch_at_startup', {
    sessionToken: getActiveSessionToken(),
    enabled,
  });
  if (!response.available || !response.status) {
    throw unwrapError(
      response.error,
      'Không thể cập nhật cài đặt khởi động cùng máy tính.',
    );
  }
  return response.status;
}
