import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime } from './catalogService';

export const MENU_CACHE_UPDATED_EVENT = 'brewpos://menu-cache-updated';

export interface MenuCacheStatusDto {
  readonly applied_revision: number;
  readonly last_checked_at: string | null;
  readonly last_error: string;
  readonly stale: boolean;
}

interface MenuCacheStatusResponseDto {
  readonly available: boolean;
  readonly status: MenuCacheStatusDto | null;
}

export async function loadMenuCacheStatus(): Promise<MenuCacheStatusDto | null> {
  if (!isTauriRuntime()) return null;
  const response = await invoke<MenuCacheStatusResponseDto>('get_menu_cache_status');
  return response.available ? response.status : null;
}

export function subscribeMenuCacheUpdates(
  onUpdate: (status: MenuCacheStatusDto) => void,
): () => void {
  if (!isTauriRuntime()) {
    return () => {};
  }
  let disposed = false;
  let unlistenFn: (() => void) | null = null;

  void listen<MenuCacheStatusDto>(MENU_CACHE_UPDATED_EVENT, (event) => {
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
