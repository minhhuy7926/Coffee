import type { AdminInventoryStockItem, AdminInventoryStockResponse, AdminShiftsResponse } from './api';
import { isLowStock, stockPercent } from './inventoryStock';

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export interface PushDeviceRegistration {
  readonly token: string;
  readonly environment: 'sandbox' | 'production';
  readonly bundleId: string;
}

export type PushOpenTarget = 'shifts' | 'inventory';

export interface PendingShiftAlert {
  readonly shiftId: string;
  readonly shiftCode: string;
  readonly staffName: string;
  readonly varianceLabel: string;
}

export interface LowStockAlert {
  readonly itemId: string;
  readonly name: string;
  readonly unit: string;
  readonly currentStock: number;
  readonly maxStock: number;
  readonly percent: number;
}

export interface AdminAlertSnapshot {
  readonly pendingShifts: readonly PendingShiftAlert[];
  readonly lowStockItems: readonly LowStockAlert[];
  readonly totalCount: number;
}

const ALERTS_ENABLED_KEY = 'brewpos.admin.alerts.enabled';
const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;

interface BrewPosNotifyHandler {
  postMessage: (message: Record<string, unknown>) => void;
}

function getNativeNotifyHandler(): BrewPosNotifyHandler | null {
  if (typeof window === 'undefined') return null;
  const candidate = (
    window as unknown as { webkit?: { messageHandlers?: { brewposNotify?: BrewPosNotifyHandler } } }
  ).webkit?.messageHandlers?.brewposNotify;
  return candidate && typeof candidate.postMessage === 'function' ? candidate : null;
}

export function hasNativeNotificationBridge(): boolean {
  return getNativeNotifyHandler() !== null;
}

export function readAlertsEnabled(): boolean {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function'
      ? localStorage.getItem(ALERTS_ENABLED_KEY) !== '0'
      : true;
  } catch {
    return true;
  }
}

export function saveAlertsEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(ALERTS_ENABLED_KEY, enabled ? '1' : '0');
    }
  } catch {
    /* Ignore storage errors in restricted WebViews. */
  }
}

export function getNotificationPermission(): NotificationPermissionState {
  if (hasNativeNotificationBridge()) return 'default';
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

export function subscribeNativeNotificationPermission(
  onUpdate: (status: NotificationPermissionState) => void,
): () => void {
  const native = getNativeNotifyHandler();
  if (!native || typeof window === 'undefined') return () => {};

  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ status?: unknown }>).detail;
    if (detail?.status === 'granted' || detail?.status === 'denied' || detail?.status === 'default') {
      onUpdate(detail.status);
    }
  };

  window.addEventListener('brewpos:notify-permission', handler);
  try {
    native.postMessage({ action: 'checkPermission' });
  } catch {
    /* Ignore bridge errors when WebView is tearing down. */
  }
  return () => window.removeEventListener('brewpos:notify-permission', handler);
}

export function subscribeNativePushEvents(handlers: {
  onToken: (registration: PushDeviceRegistration) => void;
  onError?: (message: string) => void;
  onOpen?: (target: PushOpenTarget) => void;
}): () => void {
  if (!hasNativeNotificationBridge() || typeof window === 'undefined') return () => {};

  const onTokenEvent = (event: Event) => {
    const detail = (event as CustomEvent<Record<string, unknown>>).detail;
    const token = typeof detail?.token === 'string' ? detail.token.trim() : '';
    if (!token) return;
    const environment = detail?.environment === 'sandbox' ? 'sandbox' : 'production';
    const bundleId =
      typeof detail?.bundleId === 'string' && detail.bundleId.trim()
        ? detail.bundleId.trim()
        : 'com.gianghuy.brewpos.admin';
    handlers.onToken({ token, environment, bundleId });
  };

  const onErrorEvent = (event: Event) => {
    const detail = (event as CustomEvent<Record<string, unknown>>).detail;
    const message = typeof detail?.message === 'string' ? detail.message.trim() : '';
    if (message) handlers.onError?.(message);
  };

  const onOpenEvent = (event: Event) => {
    const detail = (event as CustomEvent<Record<string, unknown>>).detail;
    if (detail?.target === 'shifts' || detail?.target === 'inventory') {
      handlers.onOpen?.(detail.target);
    }
  };

  window.addEventListener('brewpos:push-token', onTokenEvent);
  window.addEventListener('brewpos:push-error', onErrorEvent);
  window.addEventListener('brewpos:push-open', onOpenEvent);
  return () => {
    window.removeEventListener('brewpos:push-token', onTokenEvent);
    window.removeEventListener('brewpos:push-error', onErrorEvent);
    window.removeEventListener('brewpos:push-open', onOpenEvent);
  };
}

export async function requestDeviceNotificationPermission(): Promise<NotificationPermissionState> {
  const native = getNativeNotifyHandler();
  if (native) {
    try {
      native.postMessage({ action: 'requestPermission' });
    } catch {
      return 'denied';
    }
    return 'default';
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function syncAppBadge(count: number): void {
  const normalized = Math.max(0, Math.floor(count));
  const native = getNativeNotifyHandler();
  if (native) {
    try {
      native.postMessage({ action: 'badge', count: normalized });
    } catch {
      /* Ignore bridge errors. */
    }
  }
  if (typeof navigator !== 'undefined') {
    const badgeApi = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    try {
      if (normalized > 0) void badgeApi.setAppBadge?.(normalized);
      else void badgeApi.clearAppBadge?.();
    } catch {
      /* Ignore unsupported Web Badging API environments. */
    }
  }
}

export function dispatchDeviceAlert(alert: {
  id: string;
  title: string;
  body: string;
  badge: number;
}): void {
  const native = getNativeNotifyHandler();
  if (native) {
    try {
      native.postMessage({
        action: 'notify',
        id: alert.id,
        title: alert.title,
        body: alert.body,
        badge: Math.max(0, Math.floor(alert.badge)),
      });
    } catch {
      /* Ignore bridge errors. */
    }
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(alert.title, { body: alert.body, tag: alert.id });
    } catch {
      /* Some mobile WebViews forbid direct Notification construction without SW. */
    }
  }
}

export function buildAdminAlerts(
  shifts: AdminShiftsResponse | null,
  stock: AdminInventoryStockResponse | null,
): AdminAlertSnapshot {
  const pendingRaw = shifts
    ? shifts.shifts.filter((shift) => shift.needs_admin_review && shift.review_status !== 'APPROVED')
    : [];
  const openShift = shifts?.open_shift;
  if (
    openShift &&
    openShift.needs_admin_review &&
    openShift.review_status !== 'APPROVED' &&
    !pendingRaw.some((shift) => shift.shift_id === openShift.shift_id)
  ) {
    pendingRaw.unshift(openShift);
  }

  const seenShifts = new Set<string>();
  const pendingShifts: PendingShiftAlert[] = [];
  for (const shift of pendingRaw) {
    if (seenShifts.has(shift.shift_id)) continue;
    seenShifts.add(shift.shift_id);
    const variance =
      typeof shift.closing_variance_vnd === 'number' && shift.closing_variance_vnd !== 0
        ? shift.closing_variance_vnd
        : shift.opening_variance_vnd;
    const varianceLabel =
      variance < 0
        ? `Thiếu ${money(Math.abs(variance))}`
        : variance > 0
          ? `Dư ${money(variance)}`
          : 'Cần đối chiếu';
    const staffName =
      shift.closed_by_name_snapshot ||
      shift.current_staff_name_snapshot ||
      shift.opened_by_name_snapshot ||
      'Nhân viên';
    pendingShifts.push({
      shiftId: shift.shift_id,
      shiftCode: shift.shift_code || shift.shift_id.slice(0, 8),
      staffName,
      varianceLabel,
    });
  }

  const lowStockItems: LowStockAlert[] = (stock?.items ?? [])
    .filter((item: AdminInventoryStockItem) => isLowStock(item.current_stock, item.max_stock))
    .map((item: AdminInventoryStockItem) => ({
      itemId: item.item_id,
      name: item.name,
      unit: item.unit,
      currentStock: item.current_stock,
      maxStock: item.max_stock,
      percent: stockPercent(item.current_stock, item.max_stock),
    }));

  return {
    pendingShifts,
    lowStockItems,
    totalCount: pendingShifts.length + lowStockItems.length,
  };
}
