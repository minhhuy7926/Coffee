import { Bell, CheckCircle2, ChevronRight, Clock, Loader2, Package, RefreshCw, Send } from 'lucide-react';
import type { AdminAlertSnapshot, NotificationPermissionState } from '../notifications';
import { BottomSheet } from './BottomSheet';

export type PushSyncState = 'idle' | 'syncing' | 'registered' | 'unconfigured' | 'error';

export interface NotificationSheetProps {
  readonly open: boolean;
  readonly alerts: AdminAlertSnapshot;
  readonly loading: boolean;
  readonly alertsEnabled: boolean;
  readonly permission: NotificationPermissionState;
  readonly nativeBridge: boolean;
  readonly pushSyncState?: PushSyncState;
  readonly pushDetail?: string;
  readonly testPushLoading?: boolean;
  readonly testPushMessage?: { readonly tone: 'ok' | 'error'; readonly text: string } | null;
  readonly onSendTestPush?: () => void;
  readonly onClose: () => void;
  readonly onRefresh: () => void;
  readonly onToggleEnabled: (next: boolean) => void;
  readonly onRequestPermission: () => void;
  readonly onOpenPendingShifts: () => void;
  readonly onOpenLowStock: () => void;
}

export function NotificationSheet({
  open,
  alerts,
  loading,
  alertsEnabled,
  permission,
  nativeBridge,
  pushSyncState = 'idle',
  pushDetail = '',
  testPushLoading = false,
  testPushMessage = null,
  onSendTestPush,
  onClose,
  onRefresh,
  onToggleEnabled,
  onRequestPermission,
  onOpenPendingShifts,
  onOpenLowStock,
}: NotificationSheetProps) {
  return (
    <BottomSheet open={open} title="Thông báo" onClose={onClose}>
      <div className="admin-stack">
        <div className="admin-notify-pref">
          <label className="admin-checks-single">
            <input
              type="checkbox"
              checked={alertsEnabled}
              onChange={(event) => onToggleEnabled(event.target.checked)}
            />
            <span>Nhắc khi có cảnh báo mới</span>
          </label>
          <div className="admin-inline-actions">
            {permission === 'default' && (
              <button
                type="button"
                className="admin-secondary-button admin-stock-action-btn"
                onClick={onRequestPermission}
              >
                <Bell size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>{nativeBridge ? 'Bật thông báo iPhone' : 'Bật thông báo máy'}</span>
              </button>
            )}
            {permission === 'granted' && <span className="admin-state-active">Đã bật trên máy</span>}
            {permission === 'denied' && <span className="admin-state-warning">Đang tắt trong Cài đặt</span>}
            <button
              type="button"
              className="admin-secondary-button admin-icon-button"
              aria-label="Làm mới thông báo"
              onClick={onRefresh}
              disabled={loading}
            >
              <RefreshCw
                size={16}
                strokeWidth={1.75}
                className={loading ? 'admin-spin' : undefined}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {nativeBridge && (
          <div className="admin-notify-push-box">
            <div className="admin-notify-push-box__head">
              {pushSyncState === 'registered' && (
                <span className="admin-state-active">Apple Push sẵn sàng</span>
              )}
              {pushSyncState === 'unconfigured' && (
                <span className="admin-state-warning">Worker chưa cấu hình khóa APNs</span>
              )}
              {pushSyncState === 'syncing' && (
                <span className="admin-muted">Đang kết nối Apple Push…</span>
              )}
              {pushSyncState === 'error' && (
                <span className="admin-state-danger">{pushDetail || 'Chưa kết nối được Apple Push'}</span>
              )}
              {pushSyncState === 'idle' && (
                <span className="admin-muted">
                  {permission === 'granted'
                    ? 'Đang chờ mã thiết bị từ Apple…'
                    : 'Bật thông báo iPhone để nhận khi tắt màn hình'}
                </span>
              )}

              {permission === 'granted' && pushSyncState === 'registered' && onSendTestPush && (
                <button
                  type="button"
                  className="admin-secondary-button admin-stock-action-btn"
                  disabled={testPushLoading}
                  onClick={onSendTestPush}
                >
                  {testPushLoading ? (
                    <Loader2 size={14} strokeWidth={1.75} className="admin-spin" aria-hidden="true" />
                  ) : (
                    <Send size={14} strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{testPushLoading ? 'Đang gửi…' : 'Thử thông báo khóa màn hình (5s)'}</span>
                </button>
              )}
            </div>
            {testPushMessage && (
              <p
                className={`admin-notify-push-box__msg ${
                  testPushMessage.tone === 'error' ? 'admin-state-danger' : 'admin-state-active'
                }`}
                role={testPushMessage.tone === 'error' ? 'alert' : 'status'}
              >
                {testPushMessage.text}
              </p>
            )}
          </div>
        )}

        {alerts.totalCount === 0 ? (
          <div className="admin-empty-state">
            <CheckCircle2 size={28} strokeWidth={1.75} aria-hidden="true" />
            <strong>Không có cảnh báo mới</strong>
          </div>
        ) : (
          <>
            {alerts.pendingShifts.length > 0 && (
              <div>
                <h3 className="admin-notify-group-title">
                  <Clock size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span>Ca cần duyệt ({alerts.pendingShifts.length})</span>
                </h3>
                <div className="admin-ios-list">
                  {alerts.pendingShifts.map((shift) => (
                    <button
                      key={shift.shiftId}
                      type="button"
                      className="admin-ios-row"
                      onClick={() => {
                        onClose();
                        onOpenPendingShifts();
                      }}
                    >
                      <span className="admin-ios-row__main">
                        <span className="admin-ios-row__title-line">
                          <strong>
                            {shift.shiftCode} · {shift.varianceLabel}
                          </strong>
                        </span>
                        <span className="admin-ios-row__sub">{shift.staffName}</span>
                      </span>
                      <span className="admin-ios-row__chevron">
                        <span>Duyệt</span>
                        <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {alerts.lowStockItems.length > 0 && (
              <div>
                <h3 className="admin-notify-group-title">
                  <Package size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span>Nguyên liệu sắp hết ({alerts.lowStockItems.length})</span>
                </h3>
                <div className="admin-ios-list">
                  {alerts.lowStockItems.map((item) => (
                    <button
                      key={item.itemId}
                      type="button"
                      className="admin-ios-row"
                      onClick={() => {
                        onClose();
                        onOpenLowStock();
                      }}
                    >
                      <span className="admin-ios-row__main">
                        <span className="admin-ios-row__title-line">
                          <strong>{item.name}</strong>
                          <span className="admin-state-danger tabular-nums">{item.percent}%</span>
                        </span>
                        <span className="admin-ios-row__sub tabular-nums">
                          Còn {item.currentStock} / {item.maxStock} {item.unit}
                        </span>
                      </span>
                      <span className="admin-ios-row__chevron">
                        <span>Nhập kho</span>
                        <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </BottomSheet>
  );
}
