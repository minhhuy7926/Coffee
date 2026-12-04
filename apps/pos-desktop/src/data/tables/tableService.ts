import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export interface DiningTableDto {
  readonly table_id: string;
  readonly table_code: string;
  readonly name: string;
  readonly sort_order: number;
  readonly is_active: boolean;
  readonly updated_at_epoch: number;
}

export interface TableCacheStatusDto {
  readonly last_checked_at: string | null;
  readonly last_error: string;
  readonly stale: boolean;
  readonly tables: readonly DiningTableDto[];
}

interface TableCacheStatusResponseDto {
  readonly available: boolean;
  readonly status: TableCacheStatusDto | null;
  readonly error: StorageErrorDto | null;
}

export const TABLES_CACHE_UPDATED_EVENT = 'brewpos://tables-cache-updated';

export const EMPTY_TABLE_CACHE_STATUS: TableCacheStatusDto = {
  last_checked_at: null,
  last_error: '',
  stale: false,
  tables: [],
};

export async function loadTableCacheStatus(): Promise<TableCacheStatusDto | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const sessionToken = getActiveSessionToken();
  if (!sessionToken) {
    return null;
  }
  const res = await invoke<TableCacheStatusResponseDto>('get_table_cache_status', {
    sessionToken,
  });
  if (!res.available) {
    handleAuthError(res.error);
    const detail =
      typeof res.error?.detail === 'string' && res.error.detail.trim().length > 0
        ? res.error.detail
        : res.error?.code;
    throw new Error(detail ?? 'Không đọc được danh sách bàn từ SQLite.');
  }
  return res.status;
}

export function subscribeTableCacheUpdates(
  onUpdate: (status: TableCacheStatusDto) => void,
): () => void {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const internals = (
    window as unknown as { __TAURI_INTERNALS__?: { transformCallback?: unknown } }
  ).__TAURI_INTERNALS__;
  if (typeof internals?.transformCallback !== 'function') {
    return () => {};
  }
  let unlistenFn: UnlistenFn | null = null;
  let disposed = false;

  void listen<TableCacheStatusDto>(TABLES_CACHE_UPDATED_EVENT, (event) => {
    if (!disposed && event.payload) {
      onUpdate(event.payload);
    }
  })
    .then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlistenFn = fn;
      }
    })
    .catch(() => {
      // Non-fatal in unit tests or headless environments without Tauri event plugin
    });

  return () => {
    disposed = true;
    unlistenFn?.();
  };
}
