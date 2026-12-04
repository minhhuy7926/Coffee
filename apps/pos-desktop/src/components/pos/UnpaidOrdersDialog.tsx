import { ClipboardList, FolderOpen, Plus, RotateCcw } from 'lucide-react';
import type { OrderSummaryDto } from '../../data/orders';
import { Alert, Badge, Button, Dialog, EmptyState, MoneyDisplay } from '../ui';

export interface UnpaidOrdersDialogProps {
  readonly open: boolean;
  readonly orders: readonly OrderSummaryDto[];
  readonly activeOrderId: string | null;
  readonly loading: boolean;
  readonly openingOrderId: string | null;
  readonly errorMessage: string | null;
  readonly onClose: () => void;
  readonly onRefresh: () => void;
  readonly onSelectOrder: (orderId: string) => void;
  readonly onStartNewOrder: () => void;
}

function formatOrderTimestamp(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  }).format(date);
}

export function UnpaidOrdersDialog({
  open,
  orders,
  activeOrderId,
  loading,
  openingOrderId,
  errorMessage,
  onClose,
  onRefresh,
  onSelectOrder,
  onStartNewOrder,
}: UnpaidOrdersDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Đơn chưa thanh toán (${orders.length})`}
      description="Chọn một đơn chờ để khôi phục đúng giá, tùy chọn lúc lưu và tiếp tục chỉnh sửa."
      secondaryAction={{
        label: 'Đóng',
        onClick: onClose,
        variant: 'secondary',
      }}
      primaryAction={{
        label: 'Tạo đơn mới',
        onClick: onStartNewOrder,
        variant: 'primary',
      }}
    >
      <div className="pos-unpaid-dialog">
        <div className="pos-unpaid-dialog__toolbar">
          <span className="pos-unpaid-dialog__caption">
            Đơn lưu tạm / chờ thanh toán (chưa thu tiền)
          </span>
          <Button
            variant="ghost"
            size="sm"
            loading={loading}
            loadingText="Đang tải..."
            leadingIcon={<RotateCcw size={14} strokeWidth={1.75} />}
            onClick={onRefresh}
          >
            Làm mới
          </Button>
        </div>

        {errorMessage && (
          <Alert variant="error" title="Không thể tải đơn chờ" message={errorMessage} />
        )}

        {orders.length === 0 ? (
          <EmptyState
            icon={<ClipboardList size={26} strokeWidth={1.75} />}
            title="Chưa có đơn chưa thanh toán"
            description="Thêm món vào giỏ và bấm Lưu đơn để lưu nháp/đơn chờ trên máy."
            action={
              <Button
                variant="secondary"
                size="md"
                leadingIcon={<Plus size={15} strokeWidth={1.75} />}
                onClick={onStartNewOrder}
              >
                Tạo đơn mới
              </Button>
            }
          />
        ) : (
          <div className="pos-unpaid-list" role="list" aria-label="Danh sách đơn chưa thanh toán">
            {orders.map((order) => {
              const isCurrent = order.order_id === activeOrderId;
              const isOpening = openingOrderId === order.order_id;
              return (
                <div
                  key={order.order_id}
                  role="listitem"
                  className={`pos-unpaid-item ${isCurrent ? 'is-current' : ''}`}
                >
                  <div className="pos-unpaid-item__info">
                    <div className="pos-unpaid-item__top">
                      <span className="pos-unpaid-item__code">{order.order_code}</span>
                      <Badge variant={order.status === 'OPEN' ? 'info' : 'neutral'}>
                        {order.status}
                      </Badge>
                      <Badge
                        variant={
                          order.service_mode === 'DINE_IN'
                            ? 'info'
                            : order.service_mode === 'TAKEAWAY'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {order.service_mode === 'DINE_IN'
                          ? `Tại quán · ${order.table_name_snapshot?.trim() || 'Đã chọn bàn'}`
                          : order.service_mode === 'TAKEAWAY'
                            ? 'Mang đi'
                            : 'Chưa rõ (đơn cũ)'}
                      </Badge>
                      {isCurrent && <Badge variant="success">Đang mở</Badge>}
                    </div>
                    <div className="pos-unpaid-item__meta">
                      <span>{order.total_quantity} món</span>
                      <span>·</span>
                      <span>{formatOrderTimestamp(order.updated_at)}</span>
                      <span>·</span>
                      <span>v{order.revision}</span>
                    </div>
                  </div>

                  <div className="pos-unpaid-item__actions">
                    <MoneyDisplay amountVnd={order.total_vnd} size="sm" alignRight />
                    <Button
                      variant={isCurrent ? 'secondary' : 'primary'}
                      size="sm"
                      loading={isOpening}
                      loadingText="Đang mở..."
                      leadingIcon={<FolderOpen size={14} strokeWidth={1.75} />}
                      onClick={() => onSelectOrder(order.order_id)}
                    >
                      Mở đơn
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Dialog>
  );
}
