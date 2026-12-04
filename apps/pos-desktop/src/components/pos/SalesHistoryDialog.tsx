import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ReceiptText, RefreshCw, RotateCcw } from 'lucide-react';
import {
  createPaymentIdempotencyKey,
  getSalesHistoryFromSqlite,
  refundPaymentInSqlite,
  type PaidOrderRecordDto,
  type SalesHistorySummaryDto,
} from '../../data/orders';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Dialog, EmptyState, Input, Skeleton } from '../ui';

export interface SalesHistoryDialogProps {
  readonly open: boolean;
  readonly isAdmin: boolean;
  readonly onClose: () => void;
}

export function SalesHistoryDialog({ open, isAdmin, onClose }: SalesHistoryDialogProps) {
  const [summary, setSummary] = useState<SalesHistorySummaryDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [refundTarget, setRefundTarget] = useState<PaidOrderRecordDto | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSummary(await getSalesHistoryFromSqlite());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải báo cáo doanh thu.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setNotice(null);
      setRefundTarget(null);
      void refresh();
    }
  }, [open, refresh]);

  if (!open) return null;

  const startRefund = (order: PaidOrderRecordDto) => {
    const remaining = Math.max(0, order.total_vnd - order.refunded_vnd);
    setRefundTarget(order);
    setRefundAmount(String(remaining));
    setRefundReason('');
    setError(null);
    setNotice(null);
  };

  const handleSubmitRefund = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!refundTarget || refundBusy) return;
    const digits = refundAmount.replace(/\./g, '').trim();
    const amountVnd = /^\d+$/.test(digits) ? Number(digits) : 0;
    const remaining = Math.max(0, refundTarget.total_vnd - refundTarget.refunded_vnd);
    if (amountVnd <= 0 || amountVnd > remaining) {
      setError(`Số tiền hoàn phải từ ${formatVnd(1)} đến ${formatVnd(remaining)}.`);
      return;
    }
    if (!refundReason.trim()) {
      setError('Vui lòng nhập lý do hoàn tiền.');
      return;
    }
    setRefundBusy(true);
    setError(null);
    void refundPaymentInSqlite({
      order_id: refundTarget.order_id,
      amount_vnd: amountVnd,
      reason: refundReason.trim(),
      idempotency_key: createPaymentIdempotencyKey(),
    })
      .then(async (res) => {
        setNotice(
          `Đã hoàn ${formatVnd(res.amount_vnd)} cho đơn ${refundTarget.order_code}. Còn lại: ${formatVnd(res.remaining_vnd)}.`,
        );
        setRefundTarget(null);
        await refresh();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể hoàn tiền.'))
      .finally(() => setRefundBusy(false));
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Lịch sử đơn & Doanh thu"
      description="Tổng hợp doanh thu ngày và quản lý hoàn tiền."
      busy={refundBusy}
      className="pos-sales-history-dialog"
    >
      <div className="pos-dialog-stack">
        <div className="pos-dialog-toolbar pos-dialog-toolbar--end">
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            leadingIcon={<RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => void refresh()}
          >
            Làm mới
          </Button>
        </div>

        {notice && <Alert variant="success" title="Hoàn tất" message={notice} />}
        {error && <Alert variant="error" title="Không thể tải dữ liệu" message={error} />}

        {summary && (
          <div className="pos-kpi-grid">
            <div className="pos-kpi-card">
              <div className="pos-kpi-card__label">Doanh thu thuần hôm nay</div>
              <div className="pos-kpi-card__value pos-kpi-card__value--primary">
                {formatVnd(summary.today_net_sales_vnd)}
              </div>
            </div>
            <div className="pos-kpi-card">
              <div className="pos-kpi-card__label">Đơn hôm nay</div>
              <div className="pos-kpi-card__value">
                {summary.today_order_count} đơn
              </div>
            </div>
            <div className="pos-kpi-card">
              <div className="pos-kpi-card__label">Hoàn tiền hôm nay</div>
              <div className="pos-kpi-card__value">
                {formatVnd(summary.today_refunds_vnd)}
              </div>
            </div>
          </div>
        )}

        {refundTarget && (
          <form onSubmit={handleSubmitRefund} className="pos-refund-box">
            <div className="pos-dialog-subheading">Hoàn tiền đơn {refundTarget.order_code}</div>
            <Input
              label="Số tiền hoàn (VND)"
              name="refundAmount"
              inputMode="numeric"
              autoComplete="off"
              value={refundAmount}
              disabled={refundBusy}
              onChange={(e) => setRefundAmount(e.target.value)}
              required
            />
            <Input
              label="Lý do hoàn tiền"
              name="refundReason"
              autoComplete="off"
              value={refundReason}
              disabled={refundBusy}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="Ví dụ: Khách đổi món / nhập nhầm…"
              maxLength={256}
              required
            />
            <div className="pos-dialog-card__actions">
              <Button
                type="submit"
                variant="destructive"
                size="sm"
                disabled={refundBusy}
                loading={refundBusy}
                loadingText="Đang xử lý…"
              >
                Xác nhận hoàn tiền
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={refundBusy}
                onClick={() => setRefundTarget(null)}
              >
                Hủy
              </Button>
            </div>
          </form>
        )}

        {loading && !summary ? (
          <div className="pos-dialog-stack" role="status" aria-busy="true">
            <Skeleton height="68px" />
            <Skeleton height="56px" />
            <Skeleton height="56px" />
          </div>
        ) : summary && summary.recent_orders.length === 0 ? (
          <EmptyState
            icon={<ReceiptText size={24} strokeWidth={1.75} aria-hidden="true" />}
            title="Chưa có đơn hàng đã thanh toán"
            description="Các đơn đã xác nhận thanh toán sẽ hiển thị tại đây."
          />
        ) : (
          <div className="pos-dialog-scroll">
            {summary?.recent_orders.map((order) => {
              const remaining = Math.max(0, order.total_vnd - order.refunded_vnd);
              return (
                <div key={order.order_id} className="pos-dialog-card pos-dialog-card--row">
                  <div>
                    <div className="pos-dialog-card__title">
                      <strong>{order.order_code}</strong>
                      <Badge variant={order.status === 'REFUNDED' ? 'warning' : 'success'}>
                        {order.status === 'REFUNDED' ? 'Đã hoàn' : 'Đã thanh toán'}
                      </Badge>
                      <Badge variant="neutral">
                        {order.payment_method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản'}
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
                    </div>
                    <div className="pos-dialog-card__meta">
                      {order.total_quantity} món · Tổng{' '}
                      <strong className="tabular-nums">{formatVnd(order.total_vnd)}</strong>
                      {order.refunded_vnd > 0 && ` · Đã hoàn ${formatVnd(order.refunded_vnd)}`}
                    </div>
                  </div>
                  {isAdmin && remaining > 0 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      leadingIcon={<RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />}
                      onClick={() => startRefund(order)}
                    >
                      Hoàn tiền
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Dialog>
  );
}
