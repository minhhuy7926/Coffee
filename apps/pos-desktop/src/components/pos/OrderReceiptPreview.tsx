import { CheckCircle2, Cloud, Printer, ReceiptText } from 'lucide-react';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge } from '../ui';

export interface ReceiptLinePreview {
  readonly lineId: string;
  readonly productName: string;
  readonly quantity: number;
  readonly lineTotalVnd: number;
  readonly sizeLabel?: string | null;
  readonly modifierNames?: readonly string[];
  readonly note?: string | null;
}

export interface OrderReceiptLoyaltyMeta {
  readonly customerName?: string | null;
  readonly phoneMasked?: string | null;
  readonly redeemPoints?: number | null;
  readonly redeemValueVnd?: number | null;
  readonly missingHistoricalPoints?: boolean;
}

export interface OrderReceiptPreviewProps {
  readonly orderCode: string;
  readonly createdAt?: string | null;
  readonly serviceMode?: string;
  readonly tableNameSnapshot?: string;
  readonly lines: readonly ReceiptLinePreview[];
  readonly subtotalVnd: number;
  readonly discountVnd: number;
  readonly totalVnd: number;
  readonly paymentMethod: 'CASH' | 'BANK_TRANSFER_QR' | 'LOYALTY_POINTS';
  readonly tenderedVnd?: number;
  readonly changeVnd?: number;
  readonly outboxStatus?: string | null;
  readonly printStatus?: string | null;
  readonly printError?: string | null;
  readonly isZeroTotalLoyalty?: boolean;
  readonly loyalty?: OrderReceiptLoyaltyMeta | null;
  readonly bankReference?: string | null;
  readonly orderNote?: string | null;
}

const receiptDateFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short',
});

function formatReceiptDate(raw?: string | null): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return receiptDateFormatter.format(parsed);
}

export function OrderReceiptPreview({
  orderCode,
  createdAt,
  lines,
  subtotalVnd,
  discountVnd,
  totalVnd,
  paymentMethod,
  tenderedVnd,
  changeVnd,
  outboxStatus,
  printStatus,
  printError,
  isZeroTotalLoyalty = false,
  loyalty,
  bankReference,
  orderNote,
}: OrderReceiptPreviewProps) {
  const isZeroPointsOrder =
    isZeroTotalLoyalty || (paymentMethod === 'LOYALTY_POINTS' && totalVnd === 0);
  const formattedTime = formatReceiptDate(createdAt);
  const redeemPoints = loyalty?.redeemPoints ?? null;
  const redeemValueVnd = loyalty?.redeemValueVnd ?? (redeemPoints && redeemPoints > 0 ? discountVnd : null);

  const renderPrintStatus = () => {
    if (printStatus === 'PRINTED') {
      return (
        <Badge variant="success" icon={<Printer size={13} strokeWidth={1.75} />}>
          Đã in
        </Badge>
      );
    }
    if (isZeroPointsOrder && !printStatus) {
      return (
        <Badge variant="neutral" icon={<Printer size={13} strokeWidth={1.75} />}>
          Chưa tạo lệnh in (print_job)
        </Badge>
      );
    }
    if (printStatus === 'PRINT_PENDING' || printStatus === 'PRINTING') {
      return (
        <Badge variant="info" icon={<Printer size={13} strokeWidth={1.75} />}>
          {printStatus === 'PRINTING' ? 'Đang in…' : 'Chờ in'}
        </Badge>
      );
    }
    if (printStatus === 'PRINT_FAILED') {
      return (
        <Badge variant="error" icon={<Printer size={13} strokeWidth={1.75} />}>
          Lỗi in
        </Badge>
      );
    }
    return (
      <Badge variant="neutral" icon={<Printer size={13} strokeWidth={1.75} />}>
        Chưa in
      </Badge>
    );
  };

  return (
    <section className="pos-receipt-preview" aria-label={`Hóa đơn ${orderCode}`}>
      <div className="pos-receipt-preview__badges">
        <Badge variant="success" icon={<CheckCircle2 size={13} strokeWidth={1.75} />}>
          Đã chốt
        </Badge>
        {outboxStatus === 'PENDING_SYNC' && (
          <Badge variant="warning" icon={<Cloud size={13} strokeWidth={1.75} />}>
            Chờ đồng bộ lên Cloud
          </Badge>
        )}
        {renderPrintStatus()}
      </div>

      <div className="pos-receipt-preview__paper">
        <div className="pos-receipt-preview__brand">
          <div className="pos-receipt-preview__brand-row">
            <ReceiptText size={16} strokeWidth={1.75} aria-hidden="true" />
            <strong translate="no">BREWPOS COFFEE</strong>
          </div>
          <span className="pos-receipt-preview__subtitle">PHIẾU THANH TOÁN</span>
        </div>

        <div className="pos-receipt-preview__meta">
          <div>
            <span>Mã đơn</span>
            <strong className="pos-receipt-preview__code">{orderCode}</strong>
          </div>
          {formattedTime && (
            <div>
              <span>Thời gian</span>
              <span>{formattedTime}</span>
            </div>
          )}
          {loyalty?.phoneMasked && (
            <div>
              <span>Khách thành viên</span>
              <span>
                {loyalty.customerName ? `${loyalty.customerName} · ` : ''}
                {loyalty.phoneMasked}
              </span>
            </div>
          )}
        </div>

        <hr className="pos-receipt-preview__divider" />

        {lines.length > 0 && (
          <>
            <ul className="pos-receipt-preview__lines">
              {lines.map((line) => (
                <li key={line.lineId} className="pos-receipt-preview__line">
                  <div className="pos-receipt-preview__line-main">
                    <span>
                      {line.quantity} × {line.productName}
                      {line.sizeLabel ? ` (${line.sizeLabel})` : ''}
                    </span>
                    <strong className="tabular-nums">{formatVnd(line.lineTotalVnd)}</strong>
                  </div>
                  {line.modifierNames && line.modifierNames.length > 0 && (
                    <div className="pos-receipt-preview__line-mods">
                      + {line.modifierNames.join(', ')}
                    </div>
                  )}
                  {line.note?.trim() && <div className="pos-receipt-preview__line-mods">Ghi chú: {line.note.trim()}</div>}
                </li>
              ))}
            </ul>
            <hr className="pos-receipt-preview__divider" />
          </>
        )}

        {orderNote?.trim() && <p className="pos-receipt-preview__line-mods">Ghi chú khách: {orderNote.trim()}</p>}

        <dl className="pos-receipt-preview__totals">
          <div className="pos-receipt-preview__row">
            <dt>Tạm tính</dt>
            <dd className="tabular-nums">{formatVnd(subtotalVnd)}</dd>
          </div>

          {redeemPoints !== null && redeemPoints > 0 && redeemValueVnd !== null ? (
            <div className="pos-receipt-preview__row pos-receipt-preview__row--discount">
              <dt>Đổi điểm ({redeemPoints.toLocaleString('vi-VN')} điểm)</dt>
              <dd className="tabular-nums">−{formatVnd(redeemValueVnd)}</dd>
            </div>
          ) : discountVnd > 0 ? (
            <div className="pos-receipt-preview__row pos-receipt-preview__row--discount">
              <dt>{isZeroPointsOrder ? 'Đổi điểm' : 'Giảm giá / Đổi điểm'}</dt>
              <dd className="tabular-nums">−{formatVnd(discountVnd)}</dd>
            </div>
          ) : null}

          <div className="pos-receipt-preview__row pos-receipt-preview__row--grand">
            <dt>Khách trả</dt>
            <dd className="tabular-nums">{formatVnd(totalVnd)}</dd>
          </div>

          {paymentMethod === 'CASH' && totalVnd > 0 && typeof tenderedVnd === 'number' && (
            <>
              <div className="pos-receipt-preview__row">
                <dt>Khách đưa</dt>
                <dd className="tabular-nums">{formatVnd(tenderedVnd)}</dd>
              </div>
              <div className="pos-receipt-preview__row">
                <dt>Tiền thừa</dt>
                <dd className="tabular-nums">{formatVnd(changeVnd ?? 0)}</dd>
              </div>
            </>
          )}

          {bankReference && (
            <div className="pos-receipt-preview__row">
              <dt>Mã giao dịch</dt>
              <dd className="pos-receipt-preview__code">{bankReference}</dd>
            </div>
          )}
        </dl>
      </div>

      {loyalty?.missingHistoricalPoints && (
        <Alert
          variant="info"
          title="Thiếu dữ liệu điểm lịch sử từ SQLite"
          message="Lịch sử đơn (get_order_detail) hiện chưa trả số điểm đã đổi (order_loyalty.redeem_points) và điểm đã tích. Giao diện giữ nguyên số tiền giảm đã lưu và không tự suy số điểm từ bảng giá hiện tại."
        />
      )}

      {isZeroPointsOrder && printStatus !== 'PRINTED' && (
        <Alert
          variant="info"
          title="Nhánh 0 ₫ chưa tạo lệnh in tự động"
          message="Đơn 0 ₫ trả bằng điểm chưa tạo print_job trên Windows Spooler nên hóa đơn này chỉ là bản xem trước và chưa được đánh dấu Đã in."
        />
      )}

      {printError && printStatus !== 'PRINTED' && (
        <Alert
          variant="warning"
          title="Trạng thái in hóa đơn"
          message={printError}
        />
      )}
    </section>
  );
}
