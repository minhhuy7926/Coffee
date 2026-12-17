import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Banknote,
  LogOut,
  Calculator,
  CircleAlert,
  CircleCheck,
  Printer,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { createClientSaveKey } from '../../data/orders';
import {
  formatShiftTypeLabel,
  SHIFT_PRESETS,
  sqliteCashShiftService,
  type CashShiftDto,
  type CashShiftServicePort,
  type ShiftSummaryDto,
  type ShiftTypeCode,
} from '../../data/shifts';
import { parseCashTenderInput } from '../../domain/checkout';
import { exportDocumentPdf } from '../../data/printing/printService';
import { loadStoreSettings, loadStoreSettingsFromSqlite } from '../../data/settings/storeSettings';
import { buildShiftReportHtml, type ShiftReportData } from './shiftReportHtml';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Dialog, Input } from '../ui';
import './cashShiftClose.css';

export interface CashShiftDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly service?: CashShiftServicePort;
  readonly canManageCash?: boolean;
  readonly demoSummary?: ShiftSummaryDto | null;
  /** Owner 16/12/2026: closing the shift ends the cashier's session so the next person signs in. */
  readonly onLogoutAfterClose?: () => void;
}

const VND_DENOMINATIONS = [
  500_000, 200_000, 100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000,
] as const;

type DenominationCounts = Record<number, number>;

function createEmptyCounts(): DenominationCounts {
  return Object.fromEntries(VND_DENOMINATIONS.map((d) => [d, 0]));
}

function parseAmount(raw: string, allowZero: boolean): number | null {
  const result = parseCashTenderInput(raw);
  if (result.status !== 'valid') return null;
  if (!allowZero && result.amountVnd === 0) return null;
  return result.amountVnd;
}

function formatShiftDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
}

function formatDenomLabel(amount: number): string {
  return new Intl.NumberFormat('vi-VN').format(amount);
}

export function CashShiftDialog({
  open,
  onClose,
  service = sqliteCashShiftService,
  canManageCash = true,
  demoSummary = null,
  onLogoutAfterClose,
}: CashShiftDialogProps) {
  const [summary, setSummary] = useState<ShiftSummaryDto | null>(demoSummary);
  const [closedShift, setClosedShift] = useState<CashShiftDto | null>(null);
  const [activeTab, setActiveTab] = useState<'close' | 'movement'>('close');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [printNotice, setPrintNotice] = useState<string | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  // Snapshot of the counting sheet taken when the shift is closed, for the final A4 report.
  const [closedReport, setClosedReport] = useState<Omit<ShiftReportData, 'storeName'> | null>(null);

  // Open new shift fields (when no open shift exists)
  const [openingInput, setOpeningInput] = useState('');
  const [openingShiftType, setOpeningShiftType] = useState<ShiftTypeCode>('SANG');
  const [openingNote, setOpeningNote] = useState('');

  // Close shift 3-column fields
  const [confirming, setConfirming] = useState(false);
  const [closeNote, setCloseNote] = useState('');
  const [handoverRecipient, setHandoverRecipient] = useState('');
  const [handoverMode, setHandoverMode] = useState<'actual' | 'expected'>('actual');
  // Owner 16/12/2026: cash must be counted note by note; the total cannot be typed.
  const useDenominationCounter = true;
  const [denomCounts, setDenomCounts] = useState<DenominationCounts>(createEmptyCounts);

  // Cash in/out movement fields
  const [movementKind, setMovementKind] = useState<'CASH_IN' | 'CASH_OUT'>('CASH_IN');
  const [movementInput, setMovementInput] = useState('');
  const [movementReason, setMovementReason] = useState('');

  const openKeyRef = useRef(createClientSaveKey());
  const movementKeyRef = useRef(createClientSaveKey());
  const closeKeyRef = useRef(createClientSaveKey());
  const requestLockRef = useRef(false);

  const refresh = useCallback(async () => {
    if (demoSummary) {
      setSummary(demoSummary);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setSummary(await service.getOpenShift());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đọc ca tiền mặt.');
    } finally {
      setLoading(false);
    }
  }, [demoSummary, service]);

  useEffect(() => {
    if (open) {
      setClosedShift(null);
      setClosedReport(null);
      setPrintNotice(null);
      setActiveTab('close');
      setCloseNote('');
      setConfirming(false);
      setDenomCounts(createEmptyCounts());
      setHandoverRecipient('');
      setHandoverMode('actual');
      void refresh();
    }
  }, [open, refresh]);

  const denomTotalVnd = useMemo(
    () => VND_DENOMINATIONS.reduce((sum, denom) => sum + denom * (denomCounts[denom] ?? 0), 0),
    [denomCounts],
  );

  const parsedCountedVnd = denomTotalVnd;

  const liveVarianceVnd = useMemo(() => {
    if (!summary || parsedCountedVnd === null) return null;
    return parsedCountedVnd - summary.expected_cash_vnd;
  }, [parsedCountedVnd, summary]);

  const handoverAmountVnd = useMemo(() => {
    if (!summary) return 0;
    if (handoverMode === 'expected') return summary.expected_cash_vnd;
    return parsedCountedVnd ?? 0;
  }, [handoverMode, parsedCountedVnd, summary]);

  const updateDenomCount = (denom: number, rawValue: string) => {
    const digits = rawValue.replace(/[^\d]/g, '');
    const nextQty = digits === '' ? 0 : Math.min(9999, Number(digits));
    setDenomCounts((prev) => ({ ...prev, [denom]: nextQty }));
    closeKeyRef.current = createClientSaveKey();
  };

  const stepDenomCount = (denom: number, delta: number) => {
    const current = denomCounts[denom] ?? 0;
    const nextQty = Math.max(0, Math.min(9999, current + delta));
    updateDenomCount(denom, String(nextQty));
  };

  const resetDenominations = () => {
    setDenomCounts(createEmptyCounts());
    closeKeyRef.current = createClientSaveKey();
  };

  const runAction = async (action: () => Promise<void>) => {
    if (requestLockRef.current) return;
    requestLockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Thao tác ca tiền mặt thất bại. Kiểm tra và thử lại.',
      );
    } finally {
      requestLockRef.current = false;
      setBusy(false);
    }
  };

  const handleOpenShift = () => {
    const amount = parseAmount(openingInput, true);
    if (amount === null) {
      setError('Nhập số tiền đầu ca là số nguyên VND không âm.');
      return;
    }
    const requestKey = openKeyRef.current;
    const preset = SHIFT_PRESETS.find((p) => p.code === openingShiftType) ?? SHIFT_PRESETS[0];
    void runAction(async () => {
      await service.openShift({
        opening_float_vnd: amount,
        idempotency_key: requestKey,
        shift_type: openingShiftType,
        planned_start_hm: preset.startHm || undefined,
        planned_end_hm: preset.endHm || undefined,
        opening_note: openingNote.trim() || undefined,
      });
      openKeyRef.current = createClientSaveKey();
      setOpeningInput('');
      setOpeningNote('');
      await refresh();
    });
  };

  const handleMovement = () => {
    if (!summary) return;
    const amount = parseAmount(movementInput, false);
    if (amount === null || !movementReason.trim()) {
      setError('Nhập số tiền thu/chi lớn hơn 0 và lý do rõ ràng.');
      return;
    }
    const requestKey = movementKeyRef.current;
    const requestKind = movementKind;
    const requestReason = movementReason.trim();
    const shiftId = summary.shift.shift_id;
    void runAction(async () => {
      await service.recordMovement({
        shift_id: shiftId,
        kind: requestKind,
        amount_vnd: amount,
        reason: requestReason,
        idempotency_key: requestKey,
      });
      movementKeyRef.current = createClientSaveKey();
      setMovementInput('');
      setMovementReason('');
      await refresh();
    });
  };

  const handleCloseShift = () => {
    if (!summary) return;
    const counted = parseAmount(String(denomTotalVnd), true);
    if (counted === null) {
      setError('Nhập tiền thực đếm là số nguyên VND không âm.');
      return;
    }
    if (!handoverRecipient.trim()) {
      setError('Vui lòng nhập người nhận bàn giao trước khi đóng ca.');
      return;
    }
    if (counted !== summary.expected_cash_vnd && !closeNote.trim()) {
      setError('Ca có chênh lệch tiền mặt. Hãy ghi chú trước khi chốt ca.');
      return;
    }
    if (!confirming) {
      setError(null);
      setConfirming(true);
      return;
    }
    const requestKey = closeKeyRef.current;
    const baseNote = closeNote.trim();
    const recipientText = handoverRecipient.trim();
    const composedNote = recipientText
      ? `${baseNote ? `${baseNote} · ` : ''}Người nhận bàn giao: ${recipientText} (${
          handoverMode === 'expected' ? 'theo sổ' : 'thực tế trong két'
        })`
      : baseNote;
    const shiftId = summary.shift.shift_id;
    const reportSnapshot = buildReportBase(counted, composedNote);
    void runAction(async () => {
      const result = await service.closeShift({
        shift_id: shiftId,
        counted_cash_vnd: counted,
        reviewed_expected_vnd: summary.expected_cash_vnd,
        note: composedNote,
        idempotency_key: requestKey,
      });
      closeKeyRef.current = createClientSaveKey();
      setConfirming(false);
      setClosedShift(result);
      if (reportSnapshot) setClosedReport({ ...reportSnapshot, closedShift: result, note: result.close_note || composedNote });
      setSummary(null);
    });
  };

  function buildReportBase(
    countedCashVnd: number,
    note: string,
  ): Omit<ShiftReportData, 'storeName'> | null {
    if (!summary) return null;
    return {
      summary,
      closedShift: null,
      countedCashVnd,
      denominations: VND_DENOMINATIONS.map((value) => ({ value, count: denomCounts[value] ?? 0 })).filter(
        (d) => d.count > 0,
      ),
      handoverRecipient: handoverRecipient.trim(),
      handoverByBook: handoverMode === 'expected',
      note,
    };
  }

  // No printer yet: the report is saved as an A4 PDF (Documents\\BrewPOS\\BienBanCa) and opened.
  const printShiftReport = async (base: Omit<ShiftReportData, 'storeName'> | null) => {
    if (!base || reportBusy) return;
    setReportBusy(true);
    setError(null);
    setPrintNotice(null);
    try {
      const store = await loadStoreSettingsFromSqlite().catch(() => loadStoreSettings());
      const html = buildShiftReportHtml({
        ...base,
        storeName: store.storeName,
        storeAddress: store.storeAddress,
        storePhone: store.storePhone,
        printedAt: new Date(),
      });
      const code = (base.closedShift ?? base.summary.shift).shift_code || 'Ca';
      const path = await exportDocumentPdf('shift-report', `BienBan-${code}`, html);
      setPrintNotice(`Đã lưu biên bản PDF và mở file: ${path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được biên bản PDF.');
    } finally {
      setReportBusy(false);
    }
  };

  const handlePrintShiftSlip = () => {
    void printShiftReport(buildReportBase(parsedCountedVnd ?? 0, closeNote.trim()));
  };

  return (
    <Dialog
      open={open}
      onClose={closedShift && onLogoutAfterClose && !canManageCash ? onLogoutAfterClose : onClose}
      title="Ca tiền mặt"
      description={
        summary
          ? `Đóng ca làm việc (${formatShiftDateTime(summary.shift.opened_at)} – hiện tại) · Người phụ trách: ${
              summary.shift.current_staff_name_snapshot ||
              summary.shift.opened_by_name_snapshot ||
              'Quản trị viên'
            }`
          : 'Mở ca, thu/chi két và chốt ca trên máy'
      }
      busy={busy}
      className={summary ? 'pos-shift-dialog pos-shift-dialog--wide' : 'pos-shift-dialog'}
    >
      <div className="pos-shift">
        {error && <Alert variant="error" title="Không thể hoàn tất" message={error} />}
        {printNotice && <Alert variant="info" title="Biên bản đóng ca" message={printNotice} />}
        {loading && <p role="status">Đang đọc dữ liệu ca…</p>}

        {closedShift && (
          <div className="pos-shift__closed" role="status">
            {closedShift.variance_vnd === 0 ? (
              <CircleCheck size={20} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <CircleAlert size={20} strokeWidth={1.75} aria-hidden="true" />
            )}
            <div>
              <strong>Đã chốt ca</strong>
              <p>Tiền kỳ vọng: {formatVnd(closedShift.expected_cash_vnd ?? 0)}</p>
              <p>Tiền thực đếm: {formatVnd(closedShift.counted_cash_vnd ?? 0)}</p>
              <p className="pos-shift__variance">
                Chênh lệch: {formatVnd(closedShift.variance_vnd ?? 0)}
              </p>
              {closedShift.close_note && <p>Ghi chú: {closedShift.close_note}</p>}
              <div className="pos-shift__closed-actions">
                {onLogoutAfterClose && (
                  <Button
                    variant="primary"
                    size="sm"
                    leadingIcon={<LogOut size={16} strokeWidth={1.75} aria-hidden="true" />}
                    onClick={onLogoutAfterClose}
                  >
                    Đăng xuất
                  </Button>
                )}
                {closedReport && (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={reportBusy}
                    leadingIcon={<Printer size={16} strokeWidth={1.75} aria-hidden="true" />}
                    onClick={() => void printShiftReport(closedReport)}
                  >
                    In biên bản
                  </Button>
                )}
                {(canManageCash || !onLogoutAfterClose) && (
                  <Button
                    variant={onLogoutAfterClose ? 'secondary' : 'primary'}
                    size="sm"
                    leadingIcon={<Banknote size={16} strokeWidth={1.75} aria-hidden="true" />}
                    onClick={() => setClosedShift(null)}
                  >
                    Mở ca mới
                  </Button>
                )}
                {(canManageCash || !onLogoutAfterClose) && (
                  <Button variant="secondary" size="sm" onClick={onClose}>
                    Đóng
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}

        {!loading && !summary && !closedShift && (
          <section className="pos-shift__section" aria-label="Mở ca tiền mặt">
            <p>Chưa có ca đang mở. Chọn ca và nhập tiền đầu ca để bắt đầu theo dõi két.</p>
            <label className="pos-shift__label" htmlFor="shift-open-type">
              Ca làm việc
            </label>
            <select
              id="shift-open-type"
              value={openingShiftType}
              onChange={(event) => {
                setOpeningShiftType(event.target.value as ShiftTypeCode);
                openKeyRef.current = createClientSaveKey();
              }}
            >
              {SHIFT_PRESETS.map((preset) => (
                <option key={preset.code} value={preset.code}>
                  {preset.label}
                  {preset.startHm
                    ? ` (${preset.startHm}–${preset.endHm}${preset.crossesMidnight ? ' · qua đêm' : ''})`
                    : ''}
                </option>
              ))}
            </select>
            <Input
              label="Tiền đầu ca (VND)"
              inputMode="numeric"
              value={openingInput}
              onChange={(event) => {
                setOpeningInput(event.target.value);
                openKeyRef.current = createClientSaveKey();
              }}
              helperText="Có thể nhập 0 hoặc số nguyên VND, ví dụ 200000."
            />
            <Input
              label="Ghi chú / lý do chênh lệch đầu ca"
              value={openingNote}
              maxLength={240}
              onChange={(event) => {
                setOpeningNote(event.target.value);
                openKeyRef.current = createClientSaveKey();
              }}
              helperText="Bắt buộc nếu tiền đếm đầu ca khác mốc chốt ca trước."
            />
            <Button
              variant="primary"
              disabled={busy}
              leadingIcon={<Banknote size={16} aria-hidden="true" />}
              onClick={handleOpenShift}
            >
              Mở ca tiền mặt
            </Button>
          </section>
        )}

        {summary && confirming && (
          <section className="pos-shift__section" aria-label="Xác nhận kết ca">
            <h3>Xác nhận kết ca {summary.shift.shift_code}</h3>
            <p>Tiền kỳ vọng: {formatVnd(summary.expected_cash_vnd)}</p>
            <p>Tiền thực đếm: {formatVnd(denomTotalVnd)}</p>
            <p>Chênh lệch cuối ca: {formatVnd(denomTotalVnd - summary.expected_cash_vnd)}</p>
            <p>Người nhận bàn giao: {handoverRecipient}</p>
            {closeNote && <p>Ghi chú bàn giao: {closeNote}</p>}
            <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>Kiểm đếm lại</Button>
            <Button variant="primary" loading={busy} onClick={handleCloseShift}>Xác nhận kết ca</Button>
          </section>
        )}

        {summary && !confirming && (
          <>
            <div className="pos-shift-close__topbar">
              <div className="pos-shift-close__meta">
                <Badge variant="success">
                  Đang mở{summary.shift.shift_code ? ` · ${summary.shift.shift_code}` : ''}
                </Badge>
                {summary.shift.shift_type && (
                  <span className="pos-shift-close__meta-pill">
                    {formatShiftTypeLabel(summary.shift.shift_type)}
                    {summary.shift.planned_start_hm && summary.shift.planned_end_hm
                      ? ` (${summary.shift.planned_start_hm}–${summary.shift.planned_end_hm}${
                          summary.shift.crosses_midnight ? ' · qua đêm' : ''
                        })`
                      : ''}
                  </span>
                )}
                {summary.shift.needs_admin_review && (
                  <Badge variant="warning">Cần Admin duyệt chênh lệch</Badge>
                )}
              </div>

              <div className="pos-shift-close__tabs">
                <div className="pos-shift-close__seg" role="group" aria-label="Chế độ ca">
                  <button
                    type="button"
                    aria-pressed={activeTab === 'close'}
                    onClick={() => setActiveTab('close')}
                  >
                    <Calculator size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span>Đóng ca & kiểm đếm</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={activeTab === 'movement'}
                    onClick={() => setActiveTab('movement')}
                  >
                    <ArrowDownUp size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span>Thu / Chi két</span>
                  </button>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  leadingIcon={<RefreshCw size={15} aria-hidden="true" />}
                  onClick={() => void refresh()}
                >
                  Cập nhật
                </Button>
              </div>
            </div>

            {!canManageCash && activeTab === 'movement' && (
              <Alert
                variant="warning"
                title="Cần quản trị viên"
                message="Thu/chi két yêu cầu tài khoản quản trị viên."
              />
            )}

            {activeTab === 'movement' ? (
              canManageCash ? (
                <section className="pos-shift__section" aria-label="Ghi thu chi tiền mặt">
                  <h3>Ghi nhận thu hoặc chi két trong ca</h3>
                  <p className="pos-dialog-card__meta">
                    Khoản thu/chi két cập nhật tiền mặt kỳ vọng của ca, không làm thay đổi doanh thu bán hàng.
                  </p>
                  <label className="pos-shift__label" htmlFor="shift-movement-kind">
                    Loại giao dịch
                  </label>
                  <select
                    id="shift-movement-kind"
                    value={movementKind}
                    onChange={(event) => {
                      setMovementKind(event.target.value as 'CASH_IN' | 'CASH_OUT');
                      movementKeyRef.current = createClientSaveKey();
                    }}
                  >
                    <option value="CASH_IN">Thu vào két (bổ sung tiền lẻ…)</option>
                    <option value="CASH_OUT">Chi từ két (mua đá, rút quỹ…)</option>
                  </select>
                  <Input
                    label="Số tiền (VND)"
                    inputMode="numeric"
                    value={movementInput}
                    onChange={(event) => {
                      setMovementInput(event.target.value);
                      movementKeyRef.current = createClientSaveKey();
                    }}
                  />
                  <Input
                    label="Lý do thu/chi"
                    value={movementReason}
                    maxLength={120}
                    onChange={(event) => {
                      setMovementReason(event.target.value);
                      movementKeyRef.current = createClientSaveKey();
                    }}
                  />
                  <Button variant="secondary" disabled={busy} onClick={handleMovement}>
                    Ghi giao dịch thu/chi
                  </Button>
                </section>
              ) : null
            ) : (
              <div className="pos-shift-close__grid">
                {/* COLUMN 1: GIAO DỊCH TRONG CA */}
                <section className="pos-shift-close__col" aria-label="Giao dịch trong ca">
                  <h3 className="pos-shift-close__col-title">Giao dịch trong ca</h3>
                  <dl className="pos-shift-close__list">
                    <div>
                      <dt>Bán tiền mặt</dt>
                      <dd className="tabular-nums">{formatVnd(summary.cash_sales_vnd)}</dd>
                    </div>
                    {summary.confirmed_qr_vnd > 0 && <div>
                      <dt>Chuyển khoản đã xác nhận (ngoài két)</dt>
                      <dd className="tabular-nums">{formatVnd(summary.confirmed_qr_vnd)}</dd>
                    </div>}
                    {summary.cash_refunds_vnd > 0 && <div>
                      <dt>Hoàn tiền mặt</dt>
                      <dd className="tabular-nums">{formatVnd(summary.cash_refunds_vnd)}</dd>
                    </div>}
                    {summary.cash_in_vnd > 0 && <div>
                      <dt>Thu vào két</dt>
                      <dd className="tabular-nums">{formatVnd(summary.cash_in_vnd)}</dd>
                    </div>}
                    {summary.cash_out_vnd > 0 && <div>
                      <dt>Chi từ két</dt>
                      <dd className="tabular-nums">{formatVnd(summary.cash_out_vnd)}</dd>
                    </div>}
                  </dl>

                  {summary.shift.opening_note?.trim() && summary.shift.opening_note.trim() !== '0' && (
                    <div className="pos-shift-close__note-box">
                      <span>Ghi chú mở ca</span>
                      <p>{summary.shift.opening_note}</p>
                    </div>
                  )}

                  {(summary.handovers?.length ?? 0) > 0 && (
                    <div className="pos-shift-close__note-box">
                      <span>Bàn giao giữa ca ({summary.handovers!.length})</span>
                      {summary.handovers!.map((h) => (
                        <p key={h.handover_id}>
                          {h.from_staff_name_snapshot || 'Ca cũ'} →{' '}
                          <strong>{h.to_staff_name_snapshot}</strong> · Đếm{' '}
                          <span className="tabular-nums">{formatVnd(h.counted_cash_vnd)}</span>
                        </p>
                      ))}
                    </div>
                  )}
                </section>

                {/* COLUMN 2: BÀN GIAO CA */}
                <section className="pos-shift-close__col" aria-label="Bàn giao ca">
                  <h3 className="pos-shift-close__col-title">Bàn giao ca</h3>

                  <dl className="pos-shift-close__list">
                    <div>
                      <dt>Tiền đầu ca</dt>
                      <dd className="tabular-nums">{formatVnd(summary.shift.opening_float_vnd)}</dd>
                    </div>
                    <div className="is-highlight">
                      <dt>Tiền mặt kỳ vọng</dt>
                      <dd className="tabular-nums">{formatVnd(summary.expected_cash_vnd)}</dd>
                    </div>
                  </dl>

                  <div className="pos-shift-close__form">
                    <Input
                      label="Tiền thực đếm (VND)"
                      readOnly
                      aria-readonly="true"
                      className="tabular-nums"
                      helperText="Tự tính từ số tờ ở bảng đếm"
                      value={formatVnd(parsedCountedVnd ?? 0)}
                    />
                    <div
                      className={`pos-shift-close__variance-row ${
                        liveVarianceVnd === null
                          ? ''
                          : liveVarianceVnd === 0
                            ? 'is-ok'
                            : 'is-diff'
                      }`}
                      aria-live="polite"
                    >
                      <span>Chênh lệch cuối ca</span>
                      <strong className="tabular-nums">
                        {liveVarianceVnd === null
                          ? '—'
                          : `${liveVarianceVnd > 0 ? '+' : ''}${formatVnd(liveVarianceVnd)}`}
                      </strong>
                    </div>

                    <fieldset className="pos-shift-close__radio-group">
                      <legend>Bàn giao lại theo</legend>
                      <label>
                        <input
                          type="radio"
                          name="handover-mode"
                          checked={handoverMode === 'actual'}
                          onChange={() => setHandoverMode('actual')}
                        />
                        <span>Thực tế trong két</span>
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="handover-mode"
                          checked={handoverMode === 'expected'}
                          onChange={() => setHandoverMode('expected')}
                        />
                        <span>Trên sổ</span>
                      </label>
                    </fieldset>

                    <div className="pos-shift-close__handover-total">
                      <span>Tiền bàn giao dự kiến</span>
                      <strong className="tabular-nums">{formatVnd(handoverAmountVnd)}</strong>
                    </div>

                    <Input
                      label="Người nhận bàn giao"
                      placeholder="Ví dụ: Thu ngân ca sau / Chủ quán…"
                      value={handoverRecipient}
                      maxLength={80}
                      required
                      onChange={(event) => setHandoverRecipient(event.target.value)}
                    />

                    <Input
                      label="Ghi chú bàn giao / chênh lệch"
                      placeholder="Bắt buộc khi thực đếm khác tiền kỳ vọng…"
                      value={closeNote}
                      maxLength={240}
                      onChange={(event) => {
                        setCloseNote(event.target.value);
                        closeKeyRef.current = createClientSaveKey();
                      }}
                    />
                  </div>
                </section>

                {/* COLUMN 3: CHI TIẾT KIỂM ĐẾM MỆNH GIÁ */}
                <section className="pos-shift-close__col" aria-label="Chi tiết kiểm đếm mệnh giá">
                  <div className="pos-shift-close__col-head">
                    <span className="pos-shift-close__toggle">Đếm số tờ</span>
                    <button
                      type="button"
                      className="pos-shift-close__reset-btn"
                      onClick={resetDenominations}
                      disabled={!useDenominationCounter || busy}
                    >
                      <RotateCcw size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>Đặt lại</span>
                    </button>
                  </div>

                  <div
                    className={`pos-shift-denom ${useDenominationCounter ? '' : 'is-disabled'}`}
                  >
                    <div className="pos-shift-denom__header" aria-hidden="true">
                      <span>Mệnh giá</span>
                      <span>SL tờ</span>
                      <span>Thành tiền</span>
                    </div>
                    <div className="pos-shift-denom__rows">
                      {VND_DENOMINATIONS.map((denom) => {
                        const qty = denomCounts[denom] ?? 0;
                        const subtotal = denom * qty;
                        return (
                          <div
                            key={denom}
                            className={`pos-shift-denom__row ${qty > 0 ? 'has-qty' : ''}`}
                          >
                            <span className="pos-shift-denom__label tabular-nums">
                              {formatDenomLabel(denom)}
                            </span>
                            <div className="pos-shift-denom__stepper">
                              <button
                                type="button"
                                aria-label={`Giảm tờ ${formatDenomLabel(denom)} đồng`}
                                disabled={!useDenominationCounter || busy || qty === 0}
                                onClick={() => stepDenomCount(denom, -1)}
                              >
                                −
                              </button>
                              <input
                                type="text"
                                inputMode="numeric"
                                aria-label={`Số tờ mệnh giá ${formatDenomLabel(denom)} đồng`}
                                value={String(qty)}
                                disabled={!useDenominationCounter || busy}
                                onChange={(e) => updateDenomCount(denom, e.target.value)}
                              />
                              <button
                                type="button"
                                aria-label={`Tăng tờ ${formatDenomLabel(denom)} đồng`}
                                disabled={!useDenominationCounter || busy}
                                onClick={() => stepDenomCount(denom, 1)}
                              >
                                +
                              </button>
                            </div>
                            <span className="pos-shift-denom__subtotal tabular-nums">
                              {formatDenomLabel(subtotal)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="pos-shift-denom__footer">
                      <span>Tổng kiểm đếm</span>
                      <strong className="tabular-nums">{formatVnd(denomTotalVnd)}</strong>
                    </div>
                  </div>
                </section>
              </div>
            )}

            <footer className="pos-shift-close__footer">
              <Button
                variant="secondary"
                size="md"
                disabled={busy}
                loading={reportBusy}
                leadingIcon={<Printer size={16} strokeWidth={1.75} aria-hidden="true" />}
                onClick={handlePrintShiftSlip}
              >
                In biên bản nháp
              </Button>
              <div className="pos-shift-close__footer-right">
                <Button variant="secondary" size="md" disabled={busy} onClick={onClose}>
                  Hủy bỏ
                </Button>
                {activeTab === 'close' && (
                  <Button
                    variant="primary"
                    size="md"
                    disabled={busy || loading}
                    onClick={handleCloseShift}
                  >
                    Kiểm tra kết ca
                  </Button>
                )}
              </div>
            </footer>
          </>
        )}
      </div>
    </Dialog>
  );
}
