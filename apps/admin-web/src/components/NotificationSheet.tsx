import { Bell, CheckCircle2, ChevronRight, Clock, Package, RefreshCw } from 'lucide-react';
import type { AdminAlertSnapshot, NotificationPermissionState } from '../notifications';
import { BottomSheet } from './BottomSheet';

export interface NotificationSheetProps {
  readonly open: boolean;
  readonly alerts: AdminAlertSnapshot;
  readonly loading: boolean;
  readonly alertsEnabled: boolean;
  readonly permission: NotificationPermissionState;
  readonly nativeBridge: boolean;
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
