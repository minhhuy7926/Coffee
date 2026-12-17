import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, FileText, ReceiptText, RefreshCw, RotateCcw } from 'lucide-react';
import {
  createPaymentIdempotencyKey,
  getOrderDetailFromSqlite,
  getSalesHistoryFromSqlite,
  refundPaymentInSqlite,
  type OrderDetailDto,
  type PaidOrderRecordDto,
  type SalesHistorySummaryDto,
} from '../../data/orders';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Dialog, EmptyState, Input, Skeleton } from '../ui';
import { OrderReceiptPreview } from './OrderReceiptPreview';

export interface SalesHistoryDialogProps {
  readonly open: boolean;
  readonly isAdmin: boolean;
  readonly onClose: () => void;
  readonly salesHistoryLoader?: () => Promise<SalesHistorySummaryDto>;
  readonly orderDetailLoader?: (orderId: string) => Promise<OrderDetailDto>;
  readonly demoSummary?: SalesHistorySummaryDto | null;
}

function getPaymentMethodBadge(method: string): string {
  if (method === 'LOYALTY_POINTS') return 'Trả hết bằng điểm';
  if (method === 'CASH') return 'Tiền mặt';
  return 'Chuyển khoản';
}

export function SalesHistoryDialog({
  open,
  isAdmin,
  onClose,
  salesHistoryLoader = getSalesHistoryFromSqlite,
  orderDetailLoader = getOrderDetailFromSqlite,
  demoSummary = null,
}: SalesHistoryDialogProps) {
  const [summary, setSummary] = useState<SalesHistorySummaryDto | null>(demoSummary);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [refundTarget, setRefundTarget] = useState<PaidOrderRecordDto | null>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);

  const [receiptTarget, setReceiptTarget] = useState<{
    readonly record: PaidOrderRecordDto;
    readonly detail: OrderDetailDto | null;
    readonly loading: boolean;
    readonly error: string | null;
  } | null>(null);

  const refresh = useCallback(async () => {
    if (demoSummary) {
      setSummary(demoSummary);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setSummary(await salesHistoryLoader());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải báo cáo doanh thu.');
    } finally {
      setLoading(false);
    }
  }, [demoSummary, salesHistoryLoader]);

  useEffect(() => {
    if (open) {
      setNotice(null);
      setRefundTarget(null);
      setReceiptTarget(null);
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

  const openReceiptDetail = (order: PaidOrderRecordDto) => {
    setReceiptTarget({
      record: order,
      detail: null,
      loading: true,
      error: null,
    });
    void orderDetailLoader(order.order_id)
      .then((detail) => {
        setReceiptTarget({
          record: order,
          detail,
          loading: false,
          error: null,
        });
      })
      .catch((err) => {
        setReceiptTarget({
          record: order,
          detail: null,
          loading: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể mở lại chi tiết hóa đơn từ SQLite.',
        });
      });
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
          `Đã hoàn ${formatVnd(res.amount_vnd)} cho đơn ${refundTarget.display_code ?? refundTarget.order_code}. Còn lại: ${formatVnd(res.remaining_vnd)}.`,
        );
        setRefundTarget(null);
        await refresh();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể hoàn tiền.'))
      .finally(() => setRefundBusy(false));
  };

  const renderReceiptModalBody = () => {
    if (!receiptTarget) return null;
    if (receiptTarget.loading) {
      return (
        <div className="pos-dialog-stack" role="status" aria-busy="true">
          <Skeleton height="56px" />
          <Skeleton height="180px" />
        </div>
      );
    }
    if (receiptTarget.error || !receiptTarget.detail) {
      return (
        <Alert
          variant="error"
          title="Không thể mở lại hóa đơn"
          message={receiptTarget.error ?? 'Không tìm thấy chi tiết đơn trong SQLite.'}
        />
      );
    }

    const detail = receiptTarget.detail;
    const isZeroLoyalty =
      receiptTarget.record.payment_method === 'LOYALTY_POINTS' ||
      (detail.total_vnd === 0 && detail.discount_vnd > 0);
    const hasExplicitRedeemPoints =
      detail.loyalty?.redeem_points != null && detail.loyalty.redeem_points > 0;
    const missingHistoricalPoints =
      !hasExplicitRedeemPoints && detail.discount_vnd > 0 && isZeroLoyalty;

    return (
      <div className="pos-dialog-stack">
        <div className="pos-dialog-toolbar">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            leadingIcon={<ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => setReceiptTarget(null)}
          >
            Quay lại danh sách
          </Button>
          {receiptTarget.record.loyalty_cancelled && (
            <Badge variant="warning">Đã hủy đơn 0 ₫ · Hoàn điểm</Badge>
          )}
        </div>

        <OrderReceiptPreview
          orderCode={detail.display_code ?? detail.order_code}
          createdAt={detail.created_at}
          serviceMode={detail.service_mode}
          tableNameSnapshot={detail.table_name_snapshot}
          orderNote={detail.note}
          lines={detail.lines.map((line) => ({
            lineId: line.order_line_id,
            productName: line.product_name_snapshot,
            quantity: line.quantity,
            lineTotalVnd: line.line_total_vnd,
            sizeLabel: line.size_label_snapshot,
            modifierNames: line.modifiers.map((m) => (m.quantity > 1 ? `${m.name_snapshot} ×${m.quantity}` : m.name_snapshot)),
            note: line.note,
          }))}
          subtotalVnd={detail.subtotal_vnd}
          discountVnd={detail.discount_vnd}
          totalVnd={detail.total_vnd}
          paymentMethod={
            receiptTarget.record.payment_method === 'LOYALTY_POINTS'
              ? 'LOYALTY_POINTS'
              : receiptTarget.record.payment_method === 'CASH'
                ? 'CASH'
                : 'BANK_TRANSFER_QR'
          }
          isZeroTotalLoyalty={isZeroLoyalty}
          loyalty={{
            customerName: detail.loyalty?.display_name ?? null,
            phoneMasked: detail.loyalty?.phone_masked ?? null,
            redeemPoints: detail.loyalty?.redeem_points ?? null,
            redeemValueVnd: detail.loyalty?.redeem_value_vnd ?? null,
            missingHistoricalPoints,
          }}
        />
      </div>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={receiptTarget ? `Hóa đơn ${receiptTarget.record.display_code ?? receiptTarget.record.order_code}` : 'Lịch sử đơn & Doanh thu'}
      description={
        receiptTarget
          ? 'Chi tiết hóa đơn mở lại từ dữ liệu đã lưu trong SQLite.'
          : 'Tổng hợp doanh thu ngày và quản lý hoàn tiền.'
      }
      busy={refundBusy}
      className="pos-sales-history-dialog"
    >
      {receiptTarget ? (
        renderReceiptModalBody()
      ) : (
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
              <div className="pos-dialog-subheading">Hoàn tiền đơn {refundTarget.display_code ?? refundTarget.order_code}</div>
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
              {summary?.recent_orders.map((order, index, orders) => {
                const remaining = Math.max(0, order.total_vnd - order.refunded_vnd);
                const isZeroPointOrder = order.payment_method === 'LOYALTY_POINTS';
                return (
                  <Fragment key={order.order_id}>
                    {order.order_day && order.order_day !== orders[index - 1]?.order_day && (
                      <h3 className="pos-dialog-subheading">{order.order_day}</h3>
                    )}
                  <div className="pos-dialog-card pos-dialog-card--row">
                    <div>
                      <div className="pos-dialog-card__title">
                        <strong>{order.display_code ?? order.order_code}</strong>
                        <Badge variant={order.status === 'REFUNDED' ? 'warning' : 'success'}>
                          {order.status === 'REFUNDED' ? 'Đã hoàn' : 'Đã thanh toán'}
                        </Badge>
                        <Badge variant={isZeroPointOrder ? 'info' : 'neutral'}>
                          {getPaymentMethodBadge(order.payment_method)}
                        </Badge>
                        {order.loyalty_cancelled && (
                          <Badge variant="warning">Đã hủy · Hoàn điểm</Badge>
                        )}
                      </div>
                      <div className="pos-dialog-card__meta">
                        {order.total_quantity} món · Khách trả{' '}
                        <strong className="tabular-nums">{formatVnd(order.total_vnd)}</strong>
                        {order.refunded_vnd > 0 && ` · Đã hoàn ${formatVnd(order.refunded_vnd)}`}
                      </div>
                    </div>
                    <div className="pos-dialog-card__actions">
                      <Button
                        variant="secondary"
                        size="sm"
                        leadingIcon={<FileText size={16} strokeWidth={1.75} aria-hidden="true" />}
                        onClick={() => openReceiptDetail(order)}
                      >
                        Xem hóa đơn
                      </Button>
                      {isAdmin && remaining > 0 && !isZeroPointOrder && (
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
                  </div>
                  </Fragment>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
