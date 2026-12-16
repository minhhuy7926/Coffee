import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

interface OpenPortalUrlResponseDto {
  readonly ok: boolean;
  readonly error: StorageErrorDto | null;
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
