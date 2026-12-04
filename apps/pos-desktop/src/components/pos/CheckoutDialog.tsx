import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Printer,
  QrCode,
  RefreshCw,
  Settings,
  ShieldCheck,
  Tag,
  Wallet,
} from 'lucide-react';
import {
  buildPayosVietQrImageUrl,
  type PayosConfigStatusDto,
  type PayosQrPaymentLinkDto,
} from '../../data/payments/payosService';
import type { SepayConfigStatusDto } from '../../data/payments/sepayService';
import {
  buildVietQrImageUrl,
  formatVietQrTransferCode,
  isVietQrConfigured,
  loadStoreSettings,
  normalizeAccountDigits,
  type StoreSettings,
} from '../../data/settings/storeSettings';
import type { CartTotals } from '../../domain/cart';
import {
  evaluateCashCheckout,
  getQuickTenderSuggestions,
} from '../../domain/checkout';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Dialog, Input } from '../ui';

export interface CheckoutSuccessResult {
  readonly orderCode: string;
  readonly paymentId: string;
  readonly method?: 'CASH' | 'BANK_TRANSFER_QR';
  readonly amountVnd: number;
  readonly tenderedVnd: number;
  readonly changeVnd: number;
  readonly printStatus?: string | null;
  readonly printError?: string | null;
  readonly labelCount?: number | null;
  readonly labelQueueError?: string | null;
  readonly bankReference?: string | null;
  readonly verificationSource?: 'PAYOS' | 'SEPAY' | 'MANUAL' | null;
}

export interface PreparedQrOrder {
  readonly orderId: string;
  readonly orderCode: string;
  readonly revision: number;
  readonly totalVnd: number;
}

export interface AutoQrCheckoutCheckResult {
  readonly status: 'CONFIRMED' | 'PENDING' | 'AMOUNT_MISMATCH' | 'EXPIRED' | 'NOT_CONFIGURED';
  readonly message: string;
  readonly matchedReference?: string | null;
  readonly observedAmountVnd?: number | null;
  readonly completedPayment?: CheckoutSuccessResult;
}

export type SepayCheckoutCheckResult = AutoQrCheckoutCheckResult;

export interface CheckoutDialogProps {
  readonly open: boolean;
  readonly cartOrderCode: string;
  readonly totals: CartTotals;
  readonly initialTenderInput?: string;
  readonly storeSettings?: StoreSettings;
  readonly payosStatus?: PayosConfigStatusDto | null;
  readonly sepayStatus?: SepayConfigStatusDto | null;
  readonly operatorRole?: 'STAFF' | 'ADMIN';
  readonly onClose: () => void;
  readonly onConfirmCashPayment?: (tenderedVnd: number) => Promise<CheckoutSuccessResult>;
  readonly onConfirmQrPayment?: (bankReference: string) => Promise<CheckoutSuccessResult>;
  readonly onPrepareQrOrder?: () => Promise<PreparedQrOrder>;
  readonly onCreatePayosQrLink?: (
    order: PreparedQrOrder,
    forceNew?: boolean,
  ) => Promise<PayosQrPaymentLinkDto>;
  readonly onVerifyPayosQrPayment?: (
    order: PreparedQrOrder,
    payosOrderCode: number,
  ) => Promise<AutoQrCheckoutCheckResult>;
  readonly onVerifySepayQrPayment?: (
    order: PreparedQrOrder,
  ) => Promise<AutoQrCheckoutCheckResult>;
  readonly onOpenCashShift?: () => void;
  readonly onOpenPrintQueue?: () => void;
  readonly onOpenLabelQueue?: () => void;
  readonly onOpenStoreSettings?: () => void;
}

const PAYOS_POLL_INTERVAL_MS = 3000;
const SEPAY_POLL_INTERVAL_MS = 4000;
const AUTO_CHECK_INITIAL_DELAY_MS = 2000;

function formatTimeClock(date: Date): string {
  return date.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function CheckoutDialog({
  open,
  cartOrderCode,
  totals,
  initialTenderInput = '',
  storeSettings,
  payosStatus = null,
  sepayStatus = null,
  operatorRole = 'STAFF',
  onClose,
  onConfirmCashPayment,
  onConfirmQrPayment,
  onPrepareQrOrder,
  onCreatePayosQrLink,
  onVerifyPayosQrPayment,
  onVerifySepayQrPayment,
  onOpenCashShift,
  onOpenPrintQueue,
  onOpenLabelQueue,
  onOpenStoreSettings,
}: CheckoutDialogProps) {
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'QR'>('CASH');
  const [rawTenderInput, setRawTenderInput] = useState(initialTenderInput);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [completedPayment, setCompletedPayment] = useState<CheckoutSuccessResult | null>(null);
  const [qrImgFailed, setQrImgFailed] = useState(false);
  const [bankReference, setBankReference] = useState('');
  const [statementChecked, setStatementChecked] = useState(false);

  const [preparedQrOrder, setPreparedQrOrder] = useState<PreparedQrOrder | null>(null);
  const [isPreparingQr, setIsPreparingQr] = useState(false);
  const [payosLink, setPayosLink] = useState<PayosQrPaymentLinkDto | null>(null);
  const [isCreatingPayosLink, setIsCreatingPayosLink] = useState(false);
  const [payosLinkError, setPayosLinkError] = useState<string | null>(null);

  const [isCheckingAutoQr, setIsCheckingAutoQr] = useState(false);
  const [autoQrPaused, setAutoQrPaused] = useState(false);
  const [autoQrLastCheckedAt, setAutoQrLastCheckedAt] = useState<string | null>(null);
  const [autoQrNotice, setAutoQrNotice] = useState<{
    readonly variant: 'info' | 'warning' | 'error';
    readonly title: string;
    readonly message: string;
  } | null>(null);

  const submitLockRef = useRef(false);
  const autoCheckLockRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveSettings = storeSettings ?? loadStoreSettings();
  const vietQrReady = isVietQrConfigured(effectiveSettings);

  const payosEnabled = Boolean(payosStatus?.configured && payosStatus.enabled);
  const payosActive = payosEnabled && Boolean(onCreatePayosQrLink && onVerifyPayosQrPayment);

  const sepayEnabled = Boolean(!payosActive && sepayStatus?.configured && sepayStatus.enabled);
  const sepayAccountMismatch =
    sepayEnabled &&
    vietQrReady &&
    normalizeAccountDigits(effectiveSettings.bankAccountNumber) !==
      normalizeAccountDigits(sepayStatus?.account_number ?? '');
  const sepayActive =
    sepayEnabled && !sepayAccountMismatch && vietQrReady && Boolean(onVerifySepayQrPayment);

  const activeAutoProvider: 'PAYOS' | 'SEPAY' | null = payosActive
    ? 'PAYOS'
    : sepayActive
      ? 'SEPAY'
      : null;

  const effectiveOrderCode = preparedQrOrder?.orderCode ?? cartOrderCode;
  const transferOrderCode = formatVietQrTransferCode(effectiveOrderCode);

  const displayedQrUrl = payosActive
    ? payosLink
      ? buildPayosVietQrImageUrl(payosLink)
      : null
    : buildVietQrImageUrl(effectiveSettings, totals.totalVnd, effectiveOrderCode);

  const qrConfiguredForDisplay = payosActive || vietQrReady;

  const evaluation = evaluateCashCheckout(totals.totalVnd, rawTenderInput);
  const suggestions = getQuickTenderSuggestions(totals.totalVnd);

  useEffect(() => {
    if (!open) {
      setIsSubmitting(false);
      setPaymentError(null);
      setCompletedPayment(null);
      setPaymentMethod('CASH');
      setQrImgFailed(false);
      setBankReference('');
      setStatementChecked(false);
      setPreparedQrOrder(null);
      setIsPreparingQr(false);
      setPayosLink(null);
      setIsCreatingPayosLink(false);
      setPayosLinkError(null);
      setIsCheckingAutoQr(false);
      setAutoQrPaused(false);
      setAutoQrLastCheckedAt(null);
      setAutoQrNotice(null);
      submitLockRef.current = false;
      autoCheckLockRef.current = false;
      return;
    }

    setRawTenderInput(initialTenderInput);
    setIsSubmitting(false);
    setPaymentError(null);
    setCompletedPayment(null);
    setPaymentMethod('CASH');
    setQrImgFailed(false);
    setBankReference('');
    setStatementChecked(false);
    setPreparedQrOrder(null);
    setIsPreparingQr(false);
    setPayosLink(null);
    setIsCreatingPayosLink(false);
    setPayosLinkError(null);
    setIsCheckingAutoQr(false);
    setAutoQrPaused(false);
    setAutoQrLastCheckedAt(null);
    setAutoQrNotice(null);
    submitLockRef.current = false;
    autoCheckLockRef.current = false;
  }, [open, initialTenderInput]);

  // Step 1 for QR: Persist unsaved cart automatically so order has a unique order_code.
  useEffect(() => {
    if (!open || paymentMethod !== 'QR' || completedPayment || preparedQrOrder || !onPrepareQrOrder) {
      return;
    }
    let cancelled = false;
    setIsPreparingQr(true);
    setPaymentError(null);
    void onPrepareQrOrder()
      .then((order) => {
        if (cancelled || !mountedRef.current) return;
        setPreparedQrOrder(order);
        setIsPreparingQr(false);
      })
      .catch((err) => {
        if (cancelled || !mountedRef.current) return;
        setPaymentError(
          err instanceof Error
            ? err.message
            : 'Không thể lưu đơn để tạo mã đơn hàng duy nhất cho VietQR.',
        );
        setIsPreparingQr(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, paymentMethod, completedPayment, preparedQrOrder, onPrepareQrOrder]);

  // Step 2 for payOS: Create dynamic VietQR payment link via payOS API once order is saved.
  const requestPayosLink = useCallback(
    async (order: PreparedQrOrder, forceNew = false) => {
      if (!onCreatePayosQrLink) return;
      setIsCreatingPayosLink(true);
      setPayosLinkError(null);
      setQrImgFailed(false);
      if (forceNew) {
        setAutoQrNotice(null);
        setAutoQrPaused(false);
      }
      try {
        const link = await onCreatePayosQrLink(order, forceNew);
        if (!mountedRef.current) return;
        setPayosLink(link);
        setIsCreatingPayosLink(false);
      } catch (err) {
        if (!mountedRef.current) return;
        setPayosLinkError(
          err instanceof Error
            ? err.message
            : 'Không thể tạo mã VietQR động trên payOS. Kiểm tra lại kết nối mạng và cấu hình payOS.',
        );
        setIsCreatingPayosLink(false);
      }
    },
    [onCreatePayosQrLink],
  );

  useEffect(() => {
    if (
      !open ||
      paymentMethod !== 'QR' ||
      completedPayment ||
      !payosActive ||
      !preparedQrOrder ||
      payosLink ||
      isCreatingPayosLink ||
      payosLinkError
    ) {
      return;
    }
    void requestPayosLink(preparedQrOrder, false);
  }, [
    open,
    paymentMethod,
    completedPayment,
    payosActive,
    preparedQrOrder,
    payosLink,
    isCreatingPayosLink,
    payosLinkError,
    requestPayosLink,
  ]);

  const runAutoQrCheck = useCallback(
    async (manualTrigger = false) => {
      if (
        !activeAutoProvider ||
        !preparedQrOrder ||
        completedPayment ||
        autoCheckLockRef.current ||
        submitLockRef.current
      ) {
        return;
      }
      if (activeAutoProvider === 'PAYOS' && (!onVerifyPayosQrPayment || !payosLink)) {
        return;
      }
      if (activeAutoProvider === 'SEPAY' && !onVerifySepayQrPayment) {
        return;
      }

      autoCheckLockRef.current = true;
      setIsCheckingAutoQr(true);
      if (manualTrigger) {
        setAutoQrPaused(false);
        setPaymentError(null);
      }

      const providerName = activeAutoProvider === 'PAYOS' ? 'payOS' : 'SePay';

      try {
        const result =
          activeAutoProvider === 'PAYOS'
            ? await onVerifyPayosQrPayment!(preparedQrOrder, payosLink!.payos_order_code)
            : await onVerifySepayQrPayment!(preparedQrOrder);

        if (!mountedRef.current) return;
        setAutoQrLastCheckedAt(formatTimeClock(new Date()));

        if (result.status === 'CONFIRMED' && result.completedPayment) {
          setAutoQrNotice(null);
          setPaymentError(null);
          setCompletedPayment(result.completedPayment);
          return;
        }
        if (result.status === 'AMOUNT_MISMATCH') {
          setAutoQrNotice({
            variant: 'warning',
            title: 'Số tiền chuyển khoản chưa khớp',
            message: result.message,
          });
          return;
        }
        if (result.status === 'EXPIRED') {
          setAutoQrPaused(true);
          setPayosLink(null);
          setAutoQrNotice({
            variant: 'warning',
            title: 'Mã QR payOS đã hết hạn',
            message: result.message,
          });
          return;
        }
        if (result.status === 'NOT_CONFIGURED') {
          setAutoQrPaused(true);
          setAutoQrNotice({
            variant: 'warning',
            title: `Chưa bật ${providerName}`,
            message: result.message,
          });
          return;
        }
        setAutoQrNotice(null);
      } catch (err) {
        if (!mountedRef.current) return;
        const message =
          err instanceof Error
            ? err.message
            : `Không thể kiểm tra giao dịch trên ${providerName}. Vui lòng thử lại.`;
        setAutoQrLastCheckedAt(formatTimeClock(new Date()));
        const isAuthOrConfigError =
          message.toLowerCase().includes('token') ||
          message.toLowerCase().includes('api key') ||
          message.toLowerCase().includes('client id') ||
          message.toLowerCase().includes('401') ||
          message.toLowerCase().includes('hết hạn');
        if (isAuthOrConfigError) {
          setAutoQrPaused(true);
        }
        setAutoQrNotice({
          variant: 'error',
          title: `Lỗi kiểm tra ${providerName}`,
          message,
        });
      } finally {
        autoCheckLockRef.current = false;
        if (mountedRef.current) {
          setIsCheckingAutoQr(false);
        }
      }
    },
    [
      activeAutoProvider,
      completedPayment,
      onVerifyPayosQrPayment,
      onVerifySepayQrPayment,
      payosLink,
      preparedQrOrder,
    ],
  );

  // Automatic polling while QR view is visible and ready.
  useEffect(() => {
    if (
      !open ||
      paymentMethod !== 'QR' ||
      completedPayment ||
      !activeAutoProvider ||
      !preparedQrOrder ||
      autoQrPaused
    ) {
      return;
    }
    if (activeAutoProvider === 'PAYOS' && !payosLink) {
      return;
    }

    const intervalMs =
      activeAutoProvider === 'PAYOS' ? PAYOS_POLL_INTERVAL_MS : SEPAY_POLL_INTERVAL_MS;
    let intervalId: number | null = null;
    const timeoutId = window.setTimeout(() => {
      void runAutoQrCheck(false);
      intervalId = window.setInterval(() => {
        void runAutoQrCheck(false);
      }, intervalMs);
    }, AUTO_CHECK_INITIAL_DELAY_MS);

    return () => {
      window.clearTimeout(timeoutId);
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
    };
  }, [
    open,
    paymentMethod,
    completedPayment,
    activeAutoProvider,
    preparedQrOrder,
    payosLink,
    autoQrPaused,
    runAutoQrCheck,
  ]);

  if (!open) {
    return null;
  }

  const handleTenderChange = (nextRaw: string) => {
    if (isSubmitting || completedPayment) {
      return;
    }
    setPaymentError(null);
    setRawTenderInput(nextRaw);
  };

  const manualQrReady =
    qrConfiguredForDisplay &&
    operatorRole === 'ADMIN' &&
    statementChecked &&
    bankReference.trim().length >= 4;

  const handleConfirmPayment = () => {
    if (submitLockRef.current || isSubmitting || completedPayment) {
      return;
    }

    if (paymentMethod === 'QR') {
      if (activeAutoProvider && !manualQrReady) {
        void runAutoQrCheck(true);
        return;
      }

      if (operatorRole !== 'ADMIN' || !statementChecked || bankReference.trim().length < 4) {
        setPaymentError('Chỉ Admin được xác nhận sau khi kiểm tra sao kê và nhập mã giao dịch.');
        return;
      }
      if (!onConfirmQrPayment) {
        setPaymentError('Chưa kết nối dịch vụ thanh toán QR.');
        return;
      }
      submitLockRef.current = true;
      setIsSubmitting(true);
      setPaymentError(null);
      void onConfirmQrPayment(bankReference.trim())
        .then((result) => setCompletedPayment(result))
        .catch((err) => {
          setPaymentError(
            err instanceof Error
              ? err.message
              : 'Không thể ghi nhận chuyển khoản QR. Đơn hàng vẫn được giữ nguyên.',
          );
        })
        .finally(() => {
          submitLockRef.current = false;
          setIsSubmitting(false);
        });
      return;
    }

    const latestEval = evaluateCashCheckout(totals.totalVnd, rawTenderInput);
    if (!latestEval.canConfirmDemo || latestEval.tenderedVnd === null) {
      return;
    }

    if (!onConfirmCashPayment) {
      setPaymentError('Chưa kết nối dịch vụ thanh toán.');
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    setPaymentError(null);
    const tenderedVnd = latestEval.tenderedVnd;

    void onConfirmCashPayment(tenderedVnd)
      .then((result) => {
        setCompletedPayment(result);
      })
      .catch((err) => {
        const message =
          err instanceof Error
            ? err.message
            : 'Không thể ghi nhận thanh toán. Đơn hàng vẫn được giữ nguyên để thử lại.';
        setPaymentError(message);
      })
      .finally(() => {
        submitLockRef.current = false;
        setIsSubmitting(false);
      });
  };

  const autoCheckReady =
    Boolean(preparedQrOrder) &&
    !isPreparingQr &&
    !isCheckingAutoQr &&
    (activeAutoProvider !== 'PAYOS' || (Boolean(payosLink) && !isCreatingPayosLink));

  const canClickConfirm =
    !isSubmitting &&
    completedPayment === null &&
    (paymentMethod === 'QR'
      ? activeAutoProvider && !manualQrReady
        ? autoCheckReady
        : manualQrReady
      : evaluation.canConfirmDemo);

  const activeProviderLabel = activeAutoProvider === 'PAYOS' ? 'payOS' : 'SePay';
  const primaryButtonLabel =
    isSubmitting
      ? 'Đang thanh toán…'
      : paymentMethod === 'QR'
        ? activeAutoProvider && !manualQrReady
          ? isCheckingAutoQr
            ? `Đang kiểm tra ${activeProviderLabel}…`
            : `Kiểm tra giao dịch ${activeProviderLabel}`
          : 'Xác nhận đã nhận chuyển khoản'
        : 'Xác nhận thanh toán';

  const isMissingShiftError =
    Boolean(paymentError) &&
    (paymentError!.toLowerCase().includes('ca tiền mặt') ||
      paymentError!.toLowerCase().includes('cash shift'));

  if (completedPayment) {
    const isQrDone = completedPayment.method === 'BANK_TRANSFER_QR';
    const isPayosVerified = completedPayment.verificationSource === 'PAYOS';
    const isSepayVerified = completedPayment.verificationSource === 'SEPAY';
    const isAutoVerified = isPayosVerified || isSepayVerified;
    const providerDisplayName = isPayosVerified ? 'payOS' : 'SePay';

    return (
      <Dialog
        open={open}
        onClose={onClose}
        title="Thanh toán thành công"
        description={`Đơn ${completedPayment.orderCode} đã thanh toán thành công và đưa vào hàng đợi in bill.`}
        secondaryAction={
          onOpenPrintQueue
            ? {
                label: 'Xem & In bill',
                onClick: () => {
                  onClose();
                  onOpenPrintQueue();
                },
                variant: 'secondary',
              }
            : undefined
        }
        primaryAction={{
          label: 'Đơn tiếp theo',
          onClick: onClose,
          variant: 'primary',
        }}
      >
        <div className="pos-checkout">
          <div className="pos-checkout__summary-strip">
            <div className="pos-checkout__summary-meta">
              <Badge variant="success">
                {isQrDone
                  ? isAutoVerified
                    ? `Đã thanh toán · ${providerDisplayName} xác thực`
                    : 'Đã thanh toán · Chuyển khoản QR'
                  : 'Đã thanh toán · Tiền mặt'}
              </Badge>
              <span className="pos-checkout__item-count">{completedPayment.orderCode}</span>
            </div>
            <div className="pos-checkout__due-block">
              <span className="pos-checkout__due-label">Đã thu</span>
              <span className="pos-checkout__due-value">
                {formatVnd(completedPayment.amountVnd)}
              </span>
            </div>
          </div>

          {!isQrDone && (
            <div className="pos-checkout__change-box is-ready" aria-live="polite">
              <div className="pos-checkout__change-label">
                <CheckCircle2 size={16} strokeWidth={2} aria-hidden="true" />
                <span>Tiền thừa trả khách</span>
              </div>
              <div className="pos-checkout__change-value">
                {formatVnd(completedPayment.changeVnd)}
              </div>
            </div>
          )}

          <Alert
            variant="success"
            title={
              isAutoVerified
                ? `${providerDisplayName} đã xác nhận chuyển khoản thật`
                : 'Đã ghi nhận doanh thu'
            }
            message={
              isQrDone
                ? isAutoVerified
                  ? `Đã khớp giao dịch ngân hàng ${formatVnd(completedPayment.amountVnd)}${
                      completedPayment.bankReference ? ` (${completedPayment.bankReference})` : ''
                    } qua ${providerDisplayName}.`
                  : `Admin đã xác nhận chuyển khoản VietQR ${formatVnd(completedPayment.amountVnd)} sau khi đối chiếu sao kê.`
                : `Khách đưa ${formatVnd(completedPayment.tenderedVnd)} · Tiền thừa ${formatVnd(completedPayment.changeVnd)}. Hóa đơn đã sẵn sàng trong mục In bill.`
            }
          />

          {isQrDone && (
            <Alert
              variant={completedPayment.printStatus === 'PRINTED' ? 'info' : 'warning'}
              title={completedPayment.printStatus === 'PRINTED' ? 'Đã gửi lệnh in bill' : 'Bill đang trong hàng đợi in'}
              message={completedPayment.printStatus === 'PRINTED'
                ? 'Lệnh in đã gửi tới máy in mặc định của Windows. Vui lòng kiểm tra bill giấy trước khi giao khách.'
                : completedPayment.printError ?? 'Mở mục In bill để kiểm tra máy in hoặc in lại nếu cần.'}
            />
          )}

          {onOpenPrintQueue && (
            <div className="pos-checkout__post-actions">
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<Printer size={15} strokeWidth={1.75} />}
                onClick={() => {
                  onClose();
                  onOpenPrintQueue();
                }}
              >
                Mở hàng đợi in bill
              </Button>
              {onOpenLabelQueue && (
                <Button
                  variant="secondary"
                  size="sm"
                  leadingIcon={<Tag size={15} strokeWidth={1.75} />}
                  onClick={() => {
                    onClose();
                    onOpenLabelQueue();
                  }}
                >
                  {typeof completedPayment.labelCount === 'number'
                    ? `Xem trước ${completedPayment.labelCount} tem ly (50×30)`
                    : 'Xem trước tem ly (50×30)'}
                </Button>
              )}
            </div>
          )}

          {typeof completedPayment.labelCount === 'number' && completedPayment.labelCount > 0 && (
            <Alert
              variant="info"
              title={`Đã xếp ${completedPayment.labelCount} tem 50×30 mm vào hàng đợi xem trước`}
              message="Quán chưa có máy in tem: tem ở trạng thái Chờ in tem / Xem trước (không gửi ra máy in bill, không báo Đã in)."
            />
          )}

          {completedPayment.labelQueueError && (
            <Alert
              variant="warning"
              title="Thanh toán và bill đã lưu an toàn; hàng đợi tem ly gặp lỗi"
              message={completedPayment.labelQueueError}
            />
          )}
        </div>
      </Dialog>
    );
  }

  const renderManualReviewBlock = () => (
    <div className="pos-checkout__qr-review">
      <Alert
        variant="warning"
        title="Xác nhận thủ công từ sao kê"
        message={
          activeAutoProvider
            ? `Chỉ dùng khi ${activeProviderLabel} tạm gián đoạn và bạn đã thấy tiền về đúng số tiền trên app ngân hàng.`
            : 'Chỉ xác nhận khi tài khoản ngân hàng đã nhận đúng số tiền của đơn này. Ứng dụng chưa tự kiểm tra giao dịch ngân hàng.'
        }
      />
      <Input
        label="Mã giao dịch trên sao kê"
        value={bankReference}
        onChange={(event) => {
          setBankReference(event.target.value);
          setPaymentError(null);
        }}
        maxLength={128}
        autoComplete="off"
        helperText="Mã này được lưu cùng giao dịch và không thể dùng cho hai đơn."
        required
      />
      <label className="pos-checkout__qr-check">
        <input
          type="checkbox"
          checked={statementChecked}
          onChange={(event) => setStatementChecked(event.target.checked)}
        />
        <span>Tôi đã đối chiếu đúng giao dịch và số tiền trên sao kê ngân hàng.</span>
      </label>
    </div>
  );

  return (
    <Dialog
      open={open}
      onClose={isSubmitting ? () => {} : onClose}
      title="Thanh toán"
      description={`Đơn ${effectiveOrderCode} · Ghi nhận giao dịch trên máy`}
      secondaryAction={{
        label: 'Hủy',
        onClick: onClose,
        variant: 'secondary',
        disabled: isSubmitting,
      }}
      primaryAction={{
        label: primaryButtonLabel,
        onClick: handleConfirmPayment,
        disabled: !canClickConfirm,
        loading:
          isSubmitting ||
          (paymentMethod === 'QR' && Boolean(activeAutoProvider) && !manualQrReady && isCheckingAutoQr),
        variant: 'primary',
      }}
    >
      <div className="pos-checkout">
        <div className="pos-checkout__summary-strip">
          <div className="pos-checkout__summary-meta">
            <Badge variant="success">
              {paymentMethod === 'QR'
                ? payosActive
                  ? 'Chuyển khoản VietQR · payOS'
                  : 'Chuyển khoản VietQR'
                : 'Thanh toán tiền mặt'}
            </Badge>
            <span className="pos-checkout__item-count">{totals.totalQuantity} món</span>
          </div>
          <div className="pos-checkout__due-block">
            <span className="pos-checkout__due-label">Tổng cần thu</span>
            <span className="pos-checkout__due-value">{formatVnd(totals.totalVnd)}</span>
          </div>
        </div>

        <div className="pos-checkout__section">
          <div className="pos-checkout__section-label">Phương thức thanh toán</div>
          <div className="pos-checkout__methods" role="radiogroup" aria-label="Phương thức thanh toán">
            <button
              type="button"
              role="radio"
              aria-checked={paymentMethod === 'CASH'}
              disabled={isSubmitting}
              className={`pos-method-btn ${paymentMethod === 'CASH' ? 'is-selected' : ''}`}
              onClick={() => {
                setPaymentMethod('CASH');
                setPaymentError(null);
              }}
            >
              <Banknote size={18} strokeWidth={1.75} aria-hidden="true" />
              <span className="pos-method-btn__text">
                <strong>Tiền mặt</strong>
                <small>Tính tiền thừa VND</small>
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={paymentMethod === 'QR'}
              disabled={isSubmitting}
              className={`pos-method-btn ${paymentMethod === 'QR' ? 'is-selected' : ''}`}
              onClick={() => {
                setPaymentMethod('QR');
                setPaymentError(null);
                setQrImgFailed(false);
              }}
            >
              <QrCode size={18} strokeWidth={1.75} aria-hidden="true" />
              <span className="pos-method-btn__text">
                <strong>Chuyển khoản QR</strong>
                <small>
                  {payosActive
                    ? 'payOS · VietQR động'
                    : vietQrReady
                      ? sepayActive
                        ? `${effectiveSettings.bankCode} · SePay`
                        : effectiveSettings.bankCode
                      : 'Cần cài đặt STK'}
                </small>
              </span>
            </button>
          </div>
        </div>

        {paymentMethod === 'QR' ? (
          <div className="pos-checkout__section">
            {qrConfiguredForDisplay ? (
              <div className="pos-checkout__qr-box">
                {isPreparingQr || (payosActive && isCreatingPayosLink) ? (
                  <div className="pos-sepay-live__title" role="status" aria-live="polite">
                    <RefreshCw size={16} strokeWidth={1.75} className="pos-sepay-spin" aria-hidden="true" />
                    <span>
                      {isPreparingQr
                        ? 'Đang tạo mã đơn hàng duy nhất cho VietQR…'
                        : 'Đang tạo mã VietQR động trên payOS…'}
                    </span>
                  </div>
                ) : payosActive && payosLinkError ? (
                  <Alert
                    variant="error"
                    title="Không tạo được mã QR trên payOS"
                    message={payosLinkError}
                    action={
                      preparedQrOrder ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          leadingIcon={<RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />}
                          onClick={() => void requestPayosLink(preparedQrOrder, true)}
                        >
                          Tạo lại mã QR
                        </Button>
                      ) : undefined
                    }
                  />
                ) : displayedQrUrl && !qrImgFailed ? (
                  <img
                    src={displayedQrUrl}
                    alt={`Mã VietQR thanh toán ${formatVnd(totals.totalVnd)}`}
                    width={220}
                    height={220}
                    className="pos-checkout__qr-img"
                    onError={() => setQrImgFailed(true)}
                  />
                ) : (
                  <Alert
                    variant="info"
                    title="Chế độ Offline — Hiện thông tin chuyển khoản"
                    message="Không tải được ảnh VietQR khi mất mạng. Khách có thể chuyển khoản theo thông tin bên dưới."
                  />
                )}

                {payosActive && payosLink ? (
                  <div className="pos-checkout__qr-details">
                    <div>
                      STK nhận: <strong className="tabular-nums">{payosLink.account_number}</strong>
                      {payosLink.account_name ? (
                        <>
                          {' '}· Chủ TK: <strong>{payosLink.account_name}</strong>
                        </>
                      ) : null}
                    </div>
                    <div>
                      Số tiền: <strong className="tabular-nums">{formatVnd(payosLink.amount_vnd)}</strong> · Nội dung:{' '}
                      <strong>{payosLink.description}</strong>
                    </div>
                  </div>
                ) : !payosActive ? (
                  <div className="pos-checkout__qr-details">
                    <div>
                      Ngân hàng: <strong>{effectiveSettings.bankCode}</strong> · STK:{' '}
                      <strong className="tabular-nums">{effectiveSettings.bankAccountNumber}</strong>
                    </div>
                    {effectiveSettings.bankAccountName && (
                      <div>Chủ TK: <strong>{effectiveSettings.bankAccountName}</strong></div>
                    )}
                    <div>
                      Số tiền: <strong className="tabular-nums">{formatVnd(totals.totalVnd)}</strong> · Nội dung:{' '}
                      <strong>TT {transferOrderCode}</strong>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <Alert
                variant="warning"
                title="Chưa cấu hình tài khoản ngân hàng VietQR"
                message="Vào mục Cài đặt quán để nhập Ngân hàng & Số tài khoản hoặc kích hoạt payOS."
                action={
                  onOpenStoreSettings ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      leadingIcon={<Settings size={15} aria-hidden="true" />}
                      onClick={() => {
                        onClose();
                        onOpenStoreSettings();
                      }}
                    >
                      Cài đặt VietQR ngay
                    </Button>
                  ) : undefined
                }
              />
            )}

            {sepayAccountMismatch && (
              <Alert
                variant="warning"
                title="Số tài khoản VietQR và SePay chưa đồng bộ"
                message={`VietQR đang hiển thị STK ${effectiveSettings.bankAccountNumber}, nhưng SePay đang theo dõi STK ${sepayStatus?.account_number}. Hãy mở Cài đặt quán và nhấn Lưu cài đặt để đồng bộ.`}
                action={
                  onOpenStoreSettings ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      leadingIcon={<Settings size={15} aria-hidden="true" />}
                      onClick={() => {
                        onClose();
                        onOpenStoreSettings();
                      }}
                    >
                      Mở Cài đặt quán
                    </Button>
                  ) : undefined
                }
              />
            )}

            {activeAutoProvider ? (
              <>
                <div className="pos-sepay-live" aria-live="polite">
                  <div className="pos-sepay-live__row">
                    <div className="pos-sepay-live__title">
                      {isCheckingAutoQr ? (
                        <RefreshCw
                          size={16}
                          strokeWidth={1.75}
                          className="pos-sepay-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <ShieldCheck size={16} strokeWidth={1.75} aria-hidden="true" />
                      )}
                      <span>
                        {isCheckingAutoQr
                          ? `Đang đối chiếu giao dịch trên ${activeProviderLabel}…`
                          : autoQrPaused
                            ? `Đã tạm dừng tự kiểm tra ${activeProviderLabel}`
                            : activeAutoProvider === 'PAYOS'
                              ? 'Đang chờ tiền về — tự kiểm tra payOS mỗi 3 giây'
                              : 'Đang chờ tiền về — tự kiểm tra SePay mỗi 4 giây'}
                      </span>
                    </div>
                    <div className="pos-sepay-actions">
                      {activeAutoProvider === 'PAYOS' && preparedQrOrder && !payosLink && !isCreatingPayosLink && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          leadingIcon={<RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />}
                          onClick={() => void requestPayosLink(preparedQrOrder, true)}
                        >
                          Tạo lại mã QR
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!autoCheckReady}
                        leadingIcon={
                          <RefreshCw
                            size={14}
                            strokeWidth={1.75}
                            className={isCheckingAutoQr ? 'pos-sepay-spin' : undefined}
                            aria-hidden="true"
                          />
                        }
                        onClick={() => void runAutoQrCheck(true)}
                      >
                        Kiểm tra ngay
                      </Button>
                    </div>
                  </div>
                  <div className="pos-sepay-live__meta">
                    {activeAutoProvider === 'PAYOS' ? (
                      <>
                        Đơn chỉ tự động xác nhận ĐÃ THANH TOÁN khi payOS báo <strong>PAID</strong>{' '}
                        với đúng số tiền <strong>{formatVnd(totals.totalVnd)}</strong>
                        {payosLink ? ` (mã payOS #${payosLink.payos_order_code})` : ''}.
                      </>
                    ) : (
                      <>
                        Đơn chỉ tự động xác nhận ĐÃ THANH TOÁN khi SePay ghi nhận đúng STK{' '}
                        <strong>{sepayStatus?.account_number}</strong>, đúng số tiền{' '}
                        <strong>{formatVnd(totals.totalVnd)}</strong> và nội dung chứa{' '}
                        <strong>{transferOrderCode}</strong>.
                      </>
                    )}
                    {autoQrLastCheckedAt ? ` · Kiểm tra lúc ${autoQrLastCheckedAt}` : ''}
                  </div>
                </div>

                {autoQrNotice && (
                  <Alert
                    variant={autoQrNotice.variant}
                    title={autoQrNotice.title}
                    message={autoQrNotice.message}
                  />
                )}

                {operatorRole === 'ADMIN' && (
                  <details className="pos-sepay-manual-details">
                    <summary className="pos-sepay-manual-details__summary">
                      Xác nhận thủ công từ sao kê (dự phòng cho Quản trị viên)
                    </summary>
                    <div className="pos-sepay-manual-details__body">
                      {renderManualReviewBlock()}
                    </div>
                  </details>
                )}
              </>
            ) : operatorRole === 'ADMIN' ? (
              <>
                {renderManualReviewBlock()}
                {onOpenStoreSettings && (
                  <Alert
                    variant="info"
                    title="Muốn tự động xác nhận khi khách chuyển khoản?"
                    message="Bật payOS (khuyên dùng) hoặc SePay trong Cài đặt quán để BrewPOS tự đối chiếu giao dịch ngân hàng thật."
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        leadingIcon={<Settings size={15} strokeWidth={1.75} aria-hidden="true" />}
                        onClick={() => {
                          onClose();
                          onOpenStoreSettings();
                        }}
                      >
                        Cấu hình payOS / SePay
                      </Button>
                    }
                  />
                )}
              </>
            ) : (
              <Alert
                variant="warning"
                title="Cần quản trị viên xác nhận"
                message="Nhân viên không thể tự đánh dấu đã thanh toán chuyển khoản thủ công. Hãy nhờ Quản trị viên bật payOS hoặc SePay trong Cài đặt quán, hoặc lưu đơn và nhờ Quản trị viên đối chiếu sao kê."
              />
            )}
          </div>
        ) : (
          <>
            <div className="pos-checkout__section">
              <Input
                id="pos-cash-tender-input"
                label="Tiền khách đưa (VND)"
                inputMode="numeric"
                autoComplete="off"
                placeholder="Nhập số tiền, ví dụ 100000 hoặc 100.000"
                value={rawTenderInput}
                disabled={isSubmitting}
                error={evaluation.errorMessage ?? undefined}
                helperText={
                  evaluation.errorMessage
                    ? undefined
                    : 'Chỉ nhận số nguyên VND hoặc phân cách nghìn bằng dấu chấm (100.000).'
                }
                onChange={(event) => handleTenderChange(event.target.value)}
                onEnterSafe={() => {
                  if (canClickConfirm) {
                    handleConfirmPayment();
                  }
                }}
              />

              {suggestions.length > 0 && (
                <div className="pos-checkout__quick-pills" aria-label="Gợi ý mệnh giá nhanh">
                  {suggestions.map((suggestion) => {
                    const isMatched = evaluation.tenderedVnd === suggestion.amountVnd;
                    return (
                      <button
                        key={suggestion.id}
                        type="button"
                        disabled={isSubmitting}
                        className={`pos-quick-pill ${isMatched ? 'is-active' : ''}`}
                        onClick={() => handleTenderChange(String(suggestion.amountVnd))}
                      >
                        {suggestion.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div
              className={`pos-checkout__change-box is-${evaluation.status}`}
              aria-live="polite"
            >
              {evaluation.status === 'ready' ? (
                <>
                  <div className="pos-checkout__change-label">
                    <CheckCircle2 size={16} strokeWidth={2} aria-hidden="true" />
                    <span>Tiền thừa</span>
                  </div>
                  <div className="pos-checkout__change-value">{formatVnd(evaluation.changeVnd)}</div>
                </>
              ) : evaluation.status === 'insufficient' ? (
                <>
                  <div className="pos-checkout__change-label">
                    <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
                    <span>Khách đưa chưa đủ tiền</span>
                  </div>
                  <div className="pos-checkout__change-value">
                    Thiếu {formatVnd(evaluation.shortfallVnd)}
                  </div>
                </>
              ) : (
                <>
                  <div className="pos-checkout__change-label">
                    <span>Tiền thừa</span>
                  </div>
                  <div className="pos-checkout__change-value pos-checkout__change-value--muted">
                    —
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {paymentError && (
          <Alert
            variant="error"
            title="Không thể thanh toán"
            message={paymentError}
            action={
              isMissingShiftError && onOpenCashShift ? (
                <Button
                  variant="secondary"
                  size="sm"
                  leadingIcon={<Wallet size={15} strokeWidth={1.75} />}
                  onClick={() => {
                    onClose();
                    onOpenCashShift();
                  }}
                >
                  Mở ca tiền mặt
                </Button>
              ) : undefined
            }
          />
        )}
      </div>
    </Dialog>
  );
}
