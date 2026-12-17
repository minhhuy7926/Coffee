import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  QrCode,
  RefreshCw,
  Settings,
  Sparkles,
  Wallet,
} from 'lucide-react';
import type {
  LoyaltyCustomerDto,
  LoyaltyOrderSelectionDto,
  LoyaltyRuleDto,
} from '../../data/loyalty';
import type { SepayConfigStatusDto } from '../../data/payments/sepayService';
import { buildVietQrImageDataUrl } from '../../data/payments/vietQrOffline';
import {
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
import { exportReceiptPdf, listPrintJobs } from '../../data/printing/printService';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Dialog, Input } from '../ui';
import { LoyaltyCustomerLookup } from './LoyaltyCustomerLookup';
import { LoyaltyRedeemControl } from './LoyaltyRedeemControl';
import { OrderReceiptPreview, type ReceiptLinePreview } from './OrderReceiptPreview';
import './checkoutQuiet.css';

export interface CheckoutSuccessLoyaltyMeta {
  readonly customerName?: string | null;
  readonly phoneMasked?: string | null;
  readonly redeemPoints: number;
  readonly redeemValueVnd: number;
}

export interface CheckoutSuccessResult {
  readonly orderCode: string;
  readonly orderId?: string;
  readonly paymentId: string;
  readonly method?: 'CASH' | 'BANK_TRANSFER_QR' | 'LOYALTY_POINTS';
  readonly subtotalVnd?: number;
  readonly discountVnd?: number;
  readonly amountVnd: number;
  readonly tenderedVnd: number;
  readonly changeVnd: number;
  readonly outboxStatus?: string | null;
  readonly printStatus?: string | null;
  readonly printError?: string | null;
  readonly labelCount?: number | null;
  readonly labelQueueError?: string | null;
  readonly bankReference?: string | null;
  readonly verificationSource?: 'SEPAY' | 'MANUAL' | null;
  readonly serviceMode?: string;
  readonly tableNameSnapshot?: string;
  readonly createdAt?: string | null;
  readonly lines?: readonly ReceiptLinePreview[];
  readonly loyalty?: CheckoutSuccessLoyaltyMeta | null;
}

export interface PreparedQrOrder {
  readonly displayCode?: string;
  readonly createdAt?: string;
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

export type CheckoutFlowStep = 'loyalty_prompt' | 'loyalty_lookup' | 'payment';

export interface CheckoutDialogProps {
  readonly open: boolean;
  readonly cartOrderCode: string;
  readonly totals: CartTotals;
  readonly initialTenderInput?: string;
  readonly storeSettings?: StoreSettings;
  readonly sepayStatus?: SepayConfigStatusDto | null;
  readonly operatorRole?: 'STAFF' | 'ADMIN';
  readonly orderRevision?: number;
  readonly loyaltyEnabled?: boolean;
  readonly loyaltyRules?: LoyaltyRuleDto | null;
  readonly rulesNotice?: string | null;
  readonly loyaltyDecision?: 'undecided' | 'declined' | 'attached';
  readonly loyaltyCustomer?: LoyaltyCustomerDto | null;
  readonly loyaltySelection?: LoyaltyOrderSelectionDto | null;
  readonly loyaltyBusy?: boolean;
  readonly loyaltyError?: string | null;
  readonly initialStepOverride?: CheckoutFlowStep;
  readonly demoCompletedResult?: CheckoutSuccessResult | null;
  readonly onDeclineLoyalty?: () => Promise<void> | void;
  readonly onLookupCustomer?: (phone: string) => Promise<LoyaltyCustomerDto | null>;
  readonly onCreateCustomer?: (
    phone: string,
    displayName?: string | null,
  ) => Promise<LoyaltyCustomerDto>;
  readonly onAttachCustomer?: (customer: LoyaltyCustomerDto) => Promise<void>;
  readonly onApplyRedeem?: (points: number) => Promise<void>;
  readonly onClearRedeem?: () => Promise<void>;
  readonly onOpenMemberCard?: (customerId: string) => void;
  readonly onRemoveLoyaltyCustomer?: () => Promise<void>;
  readonly onClose: () => void;
  readonly onConfirmCashPayment?: (tenderedVnd: number) => Promise<CheckoutSuccessResult>;
  readonly onConfirmQrPayment?: (bankReference: string) => Promise<CheckoutSuccessResult>;
  readonly onPrepareQrOrder?: () => Promise<PreparedQrOrder>;
  readonly onVerifySepayQrPayment?: (
    order: PreparedQrOrder,
  ) => Promise<AutoQrCheckoutCheckResult>;
  readonly onOpenCashShift?: () => void;
  readonly onOpenPrintQueue?: () => void;
  readonly onOpenLabelQueue?: () => void;
  readonly onOpenStoreSettings?: () => void;
}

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
  sepayStatus = null,
  operatorRole = 'STAFF',
  orderRevision = 0,
  loyaltyEnabled = false,
  loyaltyRules = null,
  rulesNotice = null,
  loyaltyDecision = 'undecided',
  loyaltyCustomer = null,
  loyaltySelection = null,
  loyaltyBusy = false,
  loyaltyError = null,
  initialStepOverride,
  demoCompletedResult = null,
  onDeclineLoyalty,
  onLookupCustomer,
  onCreateCustomer,
  onAttachCustomer,
  onApplyRedeem,
  onClearRedeem,
  onOpenMemberCard,
  onRemoveLoyaltyCustomer,
  onClose,
  onConfirmCashPayment,
  onConfirmQrPayment,
  onPrepareQrOrder,
  onVerifySepayQrPayment,
  onOpenCashShift,
  onOpenPrintQueue,
  onOpenStoreSettings,
}: CheckoutDialogProps) {
  const [step, setStep] = useState<CheckoutFlowStep>('payment');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'QR'>('CASH');
  const [rawTenderInput, setRawTenderInput] = useState(initialTenderInput);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [receiptPdfBusy, setReceiptPdfBusy] = useState(false);
  const [receiptPdfNotice, setReceiptPdfNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [completedPayment, setCompletedPayment] = useState<CheckoutSuccessResult | null>(
    demoCompletedResult,
  );
  const [qrImgFailed, setQrImgFailed] = useState(false);
  const [bankReference, setBankReference] = useState('');
  const [statementChecked, setStatementChecked] = useState(false);

  const [preparedQrOrder, setPreparedQrOrder] = useState<PreparedQrOrder | null>(null);
  const [isPreparingQr, setIsPreparingQr] = useState(false);

  const [isCheckingAutoQr, setIsCheckingAutoQr] = useState(false);
  const [autoQrPaused, setAutoQrPaused] = useState(false);
  const [, setAutoQrLastCheckedAt] = useState<string | null>(null);
  const [autoQrNotice, setAutoQrNotice] = useState<{
    readonly variant: 'info' | 'warning' | 'error';
    readonly title: string;
    readonly message: string;
  } | null>(null);

  const submitLockRef = useRef(false);
  const autoCheckLockRef = useRef(false);
  const mountedRef = useRef(true);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveTotalVnd = loyaltySelection ? loyaltySelection.total_vnd : totals.totalVnd;
  const isZeroTotalLoyalty = Boolean(
    loyaltySelection &&
      loyaltySelection.redeem_points > 0 &&
      loyaltySelection.total_vnd === 0 &&
      totals.subtotalVnd > 0,
  );

  const effectiveSettings = storeSettings ?? loadStoreSettings();
  const vietQrReady = isVietQrConfigured(effectiveSettings);

  const sepayEnabled = Boolean(sepayStatus?.configured && sepayStatus.enabled);
  const sepayAccountMismatch =
    sepayEnabled &&
    vietQrReady &&
    normalizeAccountDigits(effectiveSettings.bankAccountNumber) !==
      normalizeAccountDigits(sepayStatus?.account_number ?? '');
  const sepayActive =
    sepayEnabled && !sepayAccountMismatch && vietQrReady && Boolean(onVerifySepayQrPayment);

  const effectiveOrderCode = preparedQrOrder?.displayCode ?? preparedQrOrder?.orderCode ?? cartOrderCode;
  const transferReference = preparedQrOrder?.orderCode ?? (onPrepareQrOrder ? null : cartOrderCode);
  const transferOrderCode = transferReference && formatVietQrTransferCode(transferReference);
  const qrBankCode = effectiveSettings.bankCode;
  const qrAccountNumber = effectiveSettings.bankAccountNumber;

  const displayedQrUrl = useMemo(
    () => transferReference && buildVietQrImageDataUrl({ bankCode: qrBankCode, bankAccountNumber: qrAccountNumber }, effectiveTotalVnd, transferReference),
    [qrBankCode, qrAccountNumber, effectiveTotalVnd, transferReference],
  );
  const qrConfiguredForDisplay = vietQrReady;

  const evaluation = evaluateCashCheckout(effectiveTotalVnd, rawTenderInput);
  const suggestions = getQuickTenderSuggestions(effectiveTotalVnd);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      setStep('payment');
      setIsSubmitting(false);
      setPaymentError(null);
      setCompletedPayment(null);
      setPaymentMethod('CASH');
      setQrImgFailed(false);
      setBankReference('');
      setStatementChecked(false);
      setPreparedQrOrder(null);
      setIsPreparingQr(false);
      setIsCheckingAutoQr(false);
      setAutoQrPaused(false);
      setAutoQrLastCheckedAt(null);
      setAutoQrNotice(null);
      submitLockRef.current = false;
      autoCheckLockRef.current = false;
      return;
    }

    if (wasOpenRef.current) {
      return;
    }
    wasOpenRef.current = true;

    const nextStep: CheckoutFlowStep =
      initialStepOverride ??
      (loyaltyEnabled && loyaltyDecision === 'undecided' && !loyaltyCustomer && !demoCompletedResult
        ? 'loyalty_prompt'
        : 'payment');

    setStep(nextStep);
    setRawTenderInput(initialTenderInput);
    setIsSubmitting(false);
    setPaymentError(null);
    setCompletedPayment(demoCompletedResult);
    setPaymentMethod('CASH');
    setQrImgFailed(false);
    setBankReference('');
    setStatementChecked(false);
    setPreparedQrOrder(null);
    setIsPreparingQr(false);
    setIsCheckingAutoQr(false);
    setAutoQrPaused(false);
    setAutoQrLastCheckedAt(null);
    setAutoQrNotice(null);
    submitLockRef.current = false;
    autoCheckLockRef.current = false;
  }, [
    open,
    initialTenderInput,
    initialStepOverride,
    loyaltyEnabled,
    loyaltyDecision,
    loyaltyCustomer,
    demoCompletedResult,
  ]);

  // Reset prepared QR order if order total or revision changes (e.g. after applying/clearing loyalty points)
  useEffect(() => {
    setPreparedQrOrder(null);
    setAutoQrNotice(null);
    setAutoQrPaused(false);
  }, [effectiveTotalVnd, orderRevision]);

  // Force CASH mode when 0 VND loyalty order is active (no QR allowed)
  useEffect(() => {
    if (isZeroTotalLoyalty && paymentMethod !== 'CASH') {
      setPaymentMethod('CASH');
    }
  }, [isZeroTotalLoyalty, paymentMethod]);

  // Step 1 for QR: Persist unsaved cart automatically so order has a unique order_code.
  useEffect(() => {
    if (
      !open ||
      step !== 'payment' ||
      isZeroTotalLoyalty ||
      paymentMethod !== 'QR' ||
      completedPayment ||
      preparedQrOrder ||
      !onPrepareQrOrder
    ) {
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
  }, [
    open,
    step,
    isZeroTotalLoyalty,
    paymentMethod,
    completedPayment,
    preparedQrOrder,
    onPrepareQrOrder,
  ]);

  const runAutoQrCheck = useCallback(
    async (manualTrigger = false) => {
      if (
        !sepayActive ||
        !onVerifySepayQrPayment ||
        !preparedQrOrder ||
        isZeroTotalLoyalty ||
        completedPayment ||
        autoCheckLockRef.current ||
        submitLockRef.current
      ) {
        return;
      }

      autoCheckLockRef.current = true;
      setIsCheckingAutoQr(true);
      if (manualTrigger) {
        setAutoQrPaused(false);
        setPaymentError(null);
      }

      try {
        const result = await onVerifySepayQrPayment(preparedQrOrder);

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
        if (result.status === 'NOT_CONFIGURED') {
          setAutoQrPaused(true);
          setAutoQrNotice({
            variant: 'warning',
            title: 'Chưa bật SePay',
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
            : 'Không thể kiểm tra giao dịch trên SePay. Vui lòng thử lại.';
        setAutoQrLastCheckedAt(formatTimeClock(new Date()));
        const isAuthOrConfigError =
          message.toLowerCase().includes('token') ||
          message.toLowerCase().includes('401') ||
          message.toLowerCase().includes('hết hạn');
        if (isAuthOrConfigError) {
          setAutoQrPaused(true);
        }
        setAutoQrNotice({
          variant: 'error',
          title: 'Lỗi kiểm tra SePay',
          message,
        });
      } finally {
        autoCheckLockRef.current = false;
        if (mountedRef.current) {
          setIsCheckingAutoQr(false);
        }
      }
    },
    [sepayActive, completedPayment, onVerifySepayQrPayment, preparedQrOrder, isZeroTotalLoyalty],
  );

  // Automatic polling while QR view is visible and ready.
  useEffect(() => {
    if (
      !open ||
      step !== 'payment' ||
      isZeroTotalLoyalty ||
      paymentMethod !== 'QR' ||
      completedPayment ||
      !sepayActive ||
      !preparedQrOrder ||
      autoQrPaused
    ) {
      return;
    }

    let intervalId: number | null = null;
    const timeoutId = window.setTimeout(() => {
      void runAutoQrCheck(false);
      intervalId = window.setInterval(() => {
        void runAutoQrCheck(false);
      }, SEPAY_POLL_INTERVAL_MS);
    }, AUTO_CHECK_INITIAL_DELAY_MS);

    return () => {
      window.clearTimeout(timeoutId);
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
    };
  }, [
    open,
    step,
    isZeroTotalLoyalty,
    paymentMethod,
    completedPayment,
    sepayActive,
    preparedQrOrder,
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
    Boolean(transferReference) &&
    qrConfiguredForDisplay &&
    operatorRole === 'ADMIN' &&
    statementChecked &&
    bankReference.trim().length >= 4;

  const handleConfirmPayment = () => {
    if (submitLockRef.current || isSubmitting || loyaltyBusy || completedPayment) {
      return;
    }

    if (isZeroTotalLoyalty) {
      if (!onConfirmCashPayment) {
        setPaymentError('Chưa kết nối dịch vụ thanh toán.');
        return;
      }
      submitLockRef.current = true;
      setIsSubmitting(true);
      setPaymentError(null);

      void onConfirmCashPayment(0)
        .then((result) => {
          setCompletedPayment(result);
        })
        .catch((err) => {
          const message =
            err instanceof Error
              ? err.message
              : 'Không thể chốt đơn 0 ₫. Đơn hàng vẫn được giữ nguyên để thử lại.';
          setPaymentError(message);
        })
        .finally(() => {
          submitLockRef.current = false;
          setIsSubmitting(false);
        });
      return;
    }

    if (paymentMethod === 'QR') {
      if (sepayActive && !manualQrReady) {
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

    const latestEval = evaluateCashCheckout(effectiveTotalVnd, rawTenderInput);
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
    Boolean(preparedQrOrder) && !isPreparingQr && !isCheckingAutoQr;

  const canClickConfirm =
    !isSubmitting &&
    !loyaltyBusy &&
    completedPayment === null &&
    (isZeroTotalLoyalty
      ? true
      : paymentMethod === 'QR'
        ? sepayActive && !manualQrReady
          ? autoCheckReady
          : manualQrReady
        : evaluation.canConfirmDemo);

  const primaryButtonLabel = isZeroTotalLoyalty
    ? isSubmitting
      ? 'Đang chốt đơn…'
      : 'Chốt đơn 0 ₫ (trả bằng điểm)'
    : isSubmitting
      ? 'Đang thanh toán…'
      : paymentMethod === 'QR'
        ? sepayActive && !manualQrReady
          ? isCheckingAutoQr
            ? 'Đang kiểm tra SePay…'
            : 'Kiểm tra ngay'
          : 'Xác nhận đã nhận chuyển khoản'
        : 'Xác nhận thanh toán';

  const isMissingShiftError =
    Boolean(paymentError) &&
    (paymentError!.toLowerCase().includes('ca tiền mặt') ||
      paymentError!.toLowerCase().includes('cash shift'));

  if (completedPayment) {
    const isZeroPointDone =
      completedPayment.method === 'LOYALTY_POINTS' ||
      (completedPayment.amountVnd === 0 && Boolean(completedPayment.loyalty?.redeemPoints));
    const isQrDone = completedPayment.method === 'BANK_TRANSFER_QR';
    const isAutoVerified = completedPayment.verificationSource === 'SEPAY';
    const paidPaymentId = completedPayment.paymentId;

    // No receipt printer yet: "In hóa đơn" saves this order's bill as a PDF and opens it.
    // Falls back to the print queue when the bill job cannot be found.
    const handlePrintReceipt = async () => {
      setReceiptPdfBusy(true);
      setReceiptPdfNotice(null);
      try {
        const jobs = await listPrintJobs();
        const ofPayment = jobs.filter((j) => j.payment_id === paidPaymentId);
        const job = ofPayment.find((j) => j.status === 'PRINT_PENDING') ?? ofPayment[0];
        if (!job) {
          if (onOpenPrintQueue) {
            onClose();
            onOpenPrintQueue();
          } else {
            setReceiptPdfNotice({ ok: false, text: 'Chưa tìm thấy bill của đơn này trong hàng đợi in.' });
          }
          return;
        }
        const result = await exportReceiptPdf(job.print_job_id);
        setReceiptPdfNotice({ ok: true, text: `Đã lưu hóa đơn PDF: ${result.pdf_path ?? ''}` });
      } catch (err) {
        setReceiptPdfNotice({ ok: false, text: err instanceof Error ? err.message : 'Không tạo được file PDF.' });
      } finally {
        setReceiptPdfBusy(false);
      }
    };

    return (
      <Dialog
        open={open}
        onClose={onClose}
        title={isZeroPointDone ? 'Đã chốt đơn 0 ₫ (trả bằng điểm)' : 'Thanh toán thành công'}
        description={
          isZeroPointDone
            ? `Đơn ${completedPayment.orderCode} đã chốt 0 ₫ trong SQLite cục bộ bằng điểm thành viên.`
            : `Đơn ${completedPayment.orderCode}`
        }
        secondaryAction={
          !isZeroPointDone
            ? {
                label: 'In hóa đơn',
                onClick: () => void handlePrintReceipt(),
                loading: receiptPdfBusy,
                loadingText: 'Đang tạo PDF…',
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
          {!isZeroPointDone && (
            <>
              <div className="pos-checkout__summary-strip">
                <div className="pos-checkout__summary-meta">
                  <Badge variant="success">
                    {isQrDone
                      ? isAutoVerified
                        ? 'Đã thanh toán · SePay xác thực'
                        : 'Đã thanh toán · Chuyển khoản QR'
                      : 'Đã thanh toán · Tiền mặt'}
                  </Badge>
                  {isQrDone && completedPayment.bankReference && (
                    <span className="pos-checkout__bank-ref">
                      Mã giao dịch {completedPayment.bankReference}
                    </span>
                  )}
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

              {completedPayment.printStatus === 'PRINTED' && !receiptPdfNotice && (
                <p className="pos-checkout__pdf-note" role="status">Đã gửi lệnh in bill</p>
              )}
              {receiptPdfNotice && (
                <p
                  className={receiptPdfNotice.ok ? 'pos-checkout__pdf-note' : 'pos-checkout__pdf-note is-error'}
                  role={receiptPdfNotice.ok ? 'status' : 'alert'}
                >
                  {receiptPdfNotice.text}
                </p>
              )}
            </>
          )}

          {(isZeroPointDone || completedPayment.loyalty) && (
            <OrderReceiptPreview
              orderCode={completedPayment.orderCode}
              createdAt={completedPayment.createdAt}
              serviceMode={completedPayment.serviceMode}
              tableNameSnapshot={completedPayment.tableNameSnapshot}
              lines={completedPayment.lines ?? []}
              subtotalVnd={completedPayment.subtotalVnd ?? completedPayment.amountVnd}
              discountVnd={completedPayment.discountVnd ?? 0}
              totalVnd={completedPayment.amountVnd}
              paymentMethod={
                isZeroPointDone
                  ? 'LOYALTY_POINTS'
                  : isQrDone
                    ? 'BANK_TRANSFER_QR'
                    : 'CASH'
              }
              tenderedVnd={completedPayment.tenderedVnd}
              changeVnd={completedPayment.changeVnd}
              outboxStatus={completedPayment.outboxStatus}
              printStatus={completedPayment.printStatus}
              printError={completedPayment.printError}
              isZeroTotalLoyalty={isZeroPointDone}
              bankReference={completedPayment.bankReference}
              loyalty={
                completedPayment.loyalty
                  ? {
                      customerName: completedPayment.loyalty.customerName,
                      phoneMasked: completedPayment.loyalty.phoneMasked,
                      redeemPoints: completedPayment.loyalty.redeemPoints,
                      redeemValueVnd: completedPayment.loyalty.redeemValueVnd,
                    }
                  : null
              }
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

  if (step === 'loyalty_prompt' || step === 'loyalty_lookup') {
    const fallbackDecline = () => {
      void Promise.resolve(onDeclineLoyalty?.()).finally(() => {
        setStep('payment');
      });
    };

    return (
      <Dialog
        open={open}
        onClose={isSubmitting || loyaltyBusy ? () => {} : onClose}
        title="Tích điểm khách hàng"
        description={`Đơn ${effectiveOrderCode} · Tạm tính ${formatVnd(totals.subtotalVnd)}`}
        secondaryAction={{
          label: 'Đóng',
          onClick: onClose,
          variant: 'secondary',
          disabled: isSubmitting || loyaltyBusy,
        }}
      >
        <div className="pos-checkout">
          {rulesNotice && <p className="pos-checkout__loyalty-note" role="status">{rulesNotice}</p>}
          <LoyaltyCustomerLookup
            mode={step === 'loyalty_prompt' ? 'prompt' : 'lookup'}
            rules={loyaltyRules}
            initialCustomer={loyaltyCustomer}
            busy={loyaltyBusy}
            onModeChange={(next) => setStep(next === 'prompt' ? 'loyalty_prompt' : 'loyalty_lookup')}
            onDecline={fallbackDecline}
            onLookupCustomer={
              onLookupCustomer ??
              (async () => null)
            }
            onCreateCustomer={
              onCreateCustomer ??
              (async () => {
                throw new Error('Chưa kết nối dịch vụ tạo khách tích điểm.');
              })
            }
            onConfirmCustomer={async (customer) => {
              if (onAttachCustomer) {
                await onAttachCustomer(customer);
              }
              setStep('payment');
            }}
            onOpenMemberCard={onOpenMemberCard}
          />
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
          sepayActive
            ? 'Chỉ dùng khi SePay tạm gián đoạn và bạn đã thấy tiền về đúng số tiền trên app ngân hàng.'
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
      description={`Đơn ${effectiveOrderCode}`}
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
          (!isZeroTotalLoyalty &&
            paymentMethod === 'QR' &&
            sepayActive &&
            !manualQrReady &&
            isCheckingAutoQr),
        loadingText: isZeroTotalLoyalty ? 'Đang chốt đơn…' : undefined,
        variant: 'primary',
      }}
    >
      <div className="pos-checkout">
        <div className="pos-checkout__summary-strip">
          <div className="pos-checkout__summary-meta">
            <span className="pos-checkout__item-count">{totals.totalQuantity} món</span>
          </div>
          <div className="pos-checkout__due-block">
            <span className="pos-checkout__due-label">
              {isZeroTotalLoyalty ? 'Khách trả' : 'Tổng cần thu'}
            </span>
            <span className="pos-checkout__due-value">{formatVnd(effectiveTotalVnd)}</span>
          </div>
        </div>

        {rulesNotice && <p className="pos-checkout__loyalty-note" role="status">{rulesNotice}</p>}

        {(loyaltyEnabled || loyaltyCustomer) && onApplyRedeem && onClearRedeem && (
          <LoyaltyRedeemControl
            variant="dialog"
            rules={loyaltyRules}
            customer={loyaltyCustomer}
            selection={loyaltySelection}
            busy={loyaltyBusy || isSubmitting}
            error={loyaltyError}
            onOpenLookup={onLookupCustomer ? () => setStep('loyalty_lookup') : undefined}
            onApplyRedeem={onApplyRedeem}
            onClearRedeem={onClearRedeem}
            onOpenMemberCard={onOpenMemberCard}
            onRemoveCustomer={onRemoveLoyaltyCustomer}
          />
        )}

        {isZeroTotalLoyalty && loyaltySelection ? (
          <div className="pos-checkout__zero-box" role="region" aria-label="Thanh toán 0 ₫ bằng điểm">
            <div className="pos-checkout__zero-title">
              <Sparkles size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>Đơn 0 ₫ — trả toàn bộ bằng điểm thành viên</span>
            </div>
            <dl className="pos-checkout__zero-breakdown">
              <div>
                <dt>Tạm tính</dt>
                <dd className="tabular-nums">{formatVnd(totals.subtotalVnd)}</dd>
              </div>
              <div>
                <dt>Đổi điểm ({loyaltySelection.redeem_points.toLocaleString('vi-VN')} điểm)</dt>
                <dd className="tabular-nums">−{formatVnd(loyaltySelection.redeem_value_vnd)}</dd>
              </div>
              <div className="is-total">
                <dt>Khách trả</dt>
                <dd className="tabular-nums">{formatVnd(0)}</dd>
              </div>
            </dl>
            <p className="pos-checkout__zero-note">
              Chốt đơn để trừ điểm. Khách không cần chuyển khoản.
            </p>
          </div>
        ) : (
          <>
            <div className="pos-checkout__section">
              <div className="pos-checkout__section-label">Phương thức thanh toán</div>
              <div
                className="pos-checkout__methods"
                role="radiogroup"
                aria-label="Phương thức thanh toán"
              >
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
                      {vietQrReady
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
                    {isPreparingQr ? (
                      <div className="pos-sepay-live__title" role="status" aria-live="polite">
                        <RefreshCw
                          size={16}
                          strokeWidth={1.75}
                          className="pos-sepay-spin"
                          aria-hidden="true"
                        />
                        <span>Đang tạo mã đơn hàng duy nhất cho VietQR…</span>
                      </div>
                    ) : displayedQrUrl && !qrImgFailed ? (
                      <img
                        src={displayedQrUrl}
                        alt={`Mã VietQR thanh toán ${formatVnd(effectiveTotalVnd)}`}
                        width={220}
                        height={220}
                        className="pos-checkout__qr-img"
                        onError={() => setQrImgFailed(true)}
                      />
                    ) : (
                      <Alert
                        variant="info"
                        title="Không thể tạo mã VietQR"
                        message="Kiểm tra ngân hàng, số tài khoản và mã đơn. Có thể chuyển khoản theo thông tin bên dưới."
                      />
                    )}

                    <div className="pos-checkout__qr-details">
                      <div>
                        Ngân hàng: <strong>{effectiveSettings.bankCode}</strong> · STK:{' '}
                        <strong className="tabular-nums">
                          {effectiveSettings.bankAccountNumber}
                        </strong>
                      </div>
                      {effectiveSettings.bankAccountName && (
                        <div>
                          Chủ TK: <strong>{effectiveSettings.bankAccountName}</strong>
                        </div>
                      )}
                      <div>
                        Số tiền:{' '}
                        <strong className="tabular-nums">{formatVnd(effectiveTotalVnd)}</strong> ·
                        {transferOrderCode && <>Nội dung: <strong>TT {transferOrderCode}</strong></>}
                      </div>
                    </div>
                  </div>
                ) : (
                  <Alert
                    variant="warning"
                    title="Chưa cấu hình tài khoản ngân hàng VietQR"
                    message="Vào mục Cài đặt quán để nhập Ngân hàng & Số tài khoản trước khi nhận chuyển khoản."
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

                {sepayActive ? (
                  <>
                    {/* SePay is checked in the background every 4 s; the cashier only sees one quiet line
                        (owner request 16/12: no flashing box, no timestamps). */}
                    <div className="pos-sepay-quiet" aria-live="polite">
                      <span>
                        {autoQrPaused
                          ? 'Đã tạm dừng tự kiểm tra chuyển khoản'
                          : 'Đang chờ khách chuyển khoản — tự xác nhận khi tiền về'}
                      </span>
                      {manualQrReady && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={!autoCheckReady}
                          loading={isCheckingAutoQr}
                          loadingText="Đang kiểm tra…"
                          leadingIcon={<RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />}
                          onClick={() => void runAutoQrCheck(true)}
                        >
                          Kiểm tra lại
                        </Button>
                      )}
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
                        message="Bật SePay trong Cài đặt quán để BrewPOS tự đối chiếu giao dịch ngân hàng thật."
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
                            Cấu hình SePay
                          </Button>
                        }
                      />
                    )}
                  </>
                ) : (
                  <Alert
                    variant="warning"
                    title="Cần quản trị viên xác nhận"
                    message="Nhân viên không thể tự đánh dấu đã thanh toán chuyển khoản thủ công. Hãy nhờ Quản trị viên bật SePay trong Cài đặt quán, hoặc lưu đơn và nhờ Quản trị viên đối chiếu sao kê."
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
                      <div className="pos-checkout__change-value">
                        {formatVnd(evaluation.changeVnd)}
                      </div>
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
