import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  LogOut,
  Moon,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  Users,
} from 'lucide-react';
import { createClientSaveKey } from '../../data/orders';
import {
  formatShiftTypeLabel,
  SHIFT_PRESETS,
  sqliteCashShiftService,
  type CashShiftServicePort,
  type ShiftOpeningContextDto,
  type ShiftTypeCode,
} from '../../data/shifts';
import { parseCashTenderInput } from '../../domain/checkout';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Input } from '../ui';
import { BrewPosLogo } from '../ui/BrewPosLogo';
import './shiftOpening.css';

export interface ShiftOpeningGateProps {
  readonly service?: CashShiftServicePort;
  readonly demoState?: 'open' | 'owned' | 'handover' | 'error';
  readonly onReadyForPos: () => void;
  readonly onLogout: () => void;
}

function formatIsoTimeVn(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(parsed);
}

function defaultShiftTypeByLocalHour(): ShiftTypeCode {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 13) return 'SANG';
  if (hour >= 13 && hour < 21) return 'CHIEU';
  return 'TOI';
}

function buildDemoContext(mode: 'open' | 'owned' | 'handover'): ShiftOpeningContextDto {
  const staff = {
    staff_id: 'cashier01',
    display_name: 'Nguyễn Thu Ngân',
    role: 'STAFF' as const,
  };
  if (mode === 'open') {
    return {
      current_staff: staff,
      active_shift: null,
      last_closed_shift: {
        shift_id: 'shift-prev-03',
        shift_code: 'CA-0003',
        shift_type: 'TOI',
        closed_at: '2026-12-01T19:05:00.000Z',
        closed_by_name_snapshot: 'Quản trị viên',
        counted_cash_vnd: 500000,
      },
      recent_shifts: [],
    };
  }
  if (mode === 'owned') {
    return {
      current_staff: staff,
      active_shift: {
        shift: {
          shift_id: 'shift-open-04',
          shift_code: 'CA-0004',
          status: 'SHIFT_OPEN',
          shift_type: 'SANG',
          planned_start_hm: '06:30',
          planned_end_hm: '14:00',
          crosses_midnight: false,
          opened_by_staff_id: 'cashier01',
          opened_by_name_snapshot: 'Nguyễn Thu Ngân',
          current_staff_id: 'cashier01',
          current_staff_name_snapshot: 'Nguyễn Thu Ngân',
          reference_shift_id: 'shift-prev-03',
          reference_handover_vnd: 500000,
          opening_float_vnd: 500000,
          opening_variance_vnd: 0,
          opening_note: '',
          needs_admin_review: false,
          expected_cash_vnd: null,
          counted_cash_vnd: null,
          variance_vnd: null,
          close_note: '',
          closed_by_staff_id: null,
          closed_by_name_snapshot: '',
          opened_at: '2026-12-02T00:02:00.000Z',
          closed_at: null,
        },
        cash_sales_vnd: 185000,
        cash_in_vnd: 0,
        cash_out_vnd: 0,
        cash_refunds_vnd: 0,
        confirmed_qr_vnd: 120000,
        expected_cash_vnd: 685000,
        handovers: [],
      },
      last_closed_shift: null,
      recent_shifts: [],
    };
  }
  return {
    current_staff: staff,
    active_shift: {
      shift: {
        shift_id: 'shift-open-05',
        shift_code: 'CA-0005',
        status: 'SHIFT_OPEN',
        shift_type: 'SANG',
        planned_start_hm: '06:30',
        planned_end_hm: '14:00',
        crosses_midnight: false,
        opened_by_staff_id: 'cashier02',
        opened_by_name_snapshot: 'Trần Minh Ca Sáng',
        current_staff_id: 'cashier02',
        current_staff_name_snapshot: 'Trần Minh Ca Sáng',
        reference_shift_id: 'shift-prev-03',
        reference_handover_vnd: 500000,
        opening_float_vnd: 500000,
        opening_variance_vnd: 0,
        opening_note: '',
        needs_admin_review: false,
        expected_cash_vnd: null,
        counted_cash_vnd: null,
        variance_vnd: null,
        close_note: '',
        closed_by_staff_id: null,
        closed_by_name_snapshot: '',
        opened_at: '2026-12-02T00:05:00.000Z',
        closed_at: null,
      },
      cash_sales_vnd: 240000,
      cash_in_vnd: 0,
      cash_out_vnd: 30000,
      cash_refunds_vnd: 0,
      confirmed_qr_vnd: 150000,
      expected_cash_vnd: 710000,
      handovers: [],
    },
    last_closed_shift: null,
    recent_shifts: [],
  };
}

function parseNonNegativeVnd(raw: string): number | null {
  const res = parseCashTenderInput(raw);
  if (res.status !== 'valid') return null;
  return res.amountVnd;
}

function computeCustomCrossesMidnight(startHm: string, endHm: string): boolean {
  const s = /^(\d{2}):(\d{2})$/.exec(startHm.trim());
  const e = /^(\d{2}):(\d{2})$/.exec(endHm.trim());
  if (!s || !e) return false;
  const sm = Number(s[1]) * 60 + Number(s[2]);
  const em = Number(e[1]) * 60 + Number(e[2]);
  return em < sm;
}

export function ShiftOpeningGate({
  service = sqliteCashShiftService,
  demoState,
  onReadyForPos,
  onLogout,
}: ShiftOpeningGateProps) {
  const [context, setContext] = useState<ShiftOpeningContextDto | null>(() =>
    demoState && demoState !== 'error' ? buildDemoContext(demoState) : null,
  );
  const [loading, setLoading] = useState(!demoState);
  const [loadError, setLoadError] = useState<string | null>(() =>
    demoState === 'error'
      ? 'Không thể đọc trạng thái ca trên máy. Hãy kiểm tra tệp dữ liệu và thử lại.'
      : null,
  );

  // Open shift form
  const [shiftType, setShiftType] = useState<ShiftTypeCode>(defaultShiftTypeByLocalHour);
  const [customStartHm, setCustomStartHm] = useState('08:00');
  const [customEndHm, setCustomEndHm] = useState('16:00');
  const [openingCashRaw, setOpeningCashRaw] = useState('');
  const [showOpeningNote, setShowOpeningNote] = useState(false);
  const [withdrawalRaw, setWithdrawalRaw] = useState('');
  const [openingNote, setOpeningNote] = useState('');
  const openKeyRef = useRef(createClientSaveKey());

  // Handover form
  const [handoverCashRaw, setHandoverCashRaw] = useState('');
  const [handoverNote, setHandoverNote] = useState('');
  const handoverKeyRef = useRef(createClientSaveKey());

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  const loadContext = useCallback(async () => {
    if (demoState) return;
    setLoading(true);
    setLoadError(null);
    try {
      if (!service.getOpeningContext) {
        throw new Error('Dịch vụ kiểm tra ca chưa sẵn sàng.');
      }
      const next = await service.getOpeningContext();
      setContext(next);
    } catch (err) {
      setContext(null);
      setLoadError(
        err instanceof Error ? err.message : 'Không thể tải trạng thái ca trên máy.',
      );
    } finally {
      setLoading(false);
    }
  }, [demoState, service]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  const selectedPreset = SHIFT_PRESETS.find((p) => p.code === shiftType) ?? SHIFT_PRESETS[0];
  const effectiveStartHm = shiftType === 'KHAC' ? customStartHm : selectedPreset.startHm;
  const effectiveEndHm = shiftType === 'KHAC' ? customEndHm : selectedPreset.endHm;
  const effectiveCrossesMidnight =
    shiftType === 'KHAC'
      ? computeCustomCrossesMidnight(customStartHm, customEndHm)
      : selectedPreset.crossesMidnight;

  const parsedOpeningVnd = parseNonNegativeVnd(openingCashRaw);
  const referenceVnd = context?.last_closed_shift?.counted_cash_vnd ?? null;
  const withdrawn = withdrawalRaw.trim() ? parseNonNegativeVnd(withdrawalRaw) : 0;
  const invalidWithdrawal = withdrawn === null || withdrawn > (referenceVnd ?? 0);
  const openingVarianceVnd =
    parsedOpeningVnd !== null && referenceVnd !== null ? parsedOpeningVnd - (referenceVnd - (withdrawn ?? 0)) : 0;
  const openingHasVariance =
    parsedOpeningVnd !== null && referenceVnd !== null && openingVarianceVnd !== 0;

  const activeShift = context?.active_shift ?? null;
  const isOwnedByCurrentUser =
    Boolean(activeShift) &&
    Boolean(activeShift?.shift.current_staff_id) &&
    activeShift?.shift.current_staff_id === context?.current_staff.staff_id;

  const parsedHandoverVnd = parseNonNegativeVnd(handoverCashRaw);
  const handoverVarianceVnd =
    parsedHandoverVnd !== null && activeShift
      ? parsedHandoverVnd - activeShift.expected_cash_vnd
      : 0;
  const handoverHasVariance =
    parsedHandoverVnd !== null && activeShift !== null && handoverVarianceVnd !== 0;

  const handleSubmitOpenShift = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitLockRef.current || submitting) return;
    setFormError(null);

    if (invalidWithdrawal) {
      setFormError('Số tiền rút phải nằm trong số tiền chốt ca trước.');
      return;
    }
    if (parsedOpeningVnd === null) {
      setFormError('Nhập tiền mặt thực có trong két là số nguyên VND không âm (ví dụ: 500000).');
      return;
    }
    if (shiftType === 'KHAC') {
      if (!/^\d{2}:\d{2}$/.test(customStartHm) || !/^\d{2}:\d{2}$/.test(customEndHm)) {
        setFormError('Nhập giờ bắt đầu và kết thúc dự kiến hợp lệ (HH:MM).');
        return;
      }
      if (customStartHm === customEndHm) {
        setFormError('Giờ kết thúc dự kiến phải khác giờ bắt đầu.');
        return;
      }
    }
    if (openingHasVariance && !openingNote.trim()) {
      setFormError(
        'Tiền đếm đầu ca khác mốc chốt ca trước. Vui lòng ghi rõ lý do chênh lệch trước khi mở ca.',
      );
      return;
    }

    if (demoState) {
      onReadyForPos();
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await service.openShift({
        opening_float_vnd: parsedOpeningVnd,
        handover: context?.last_closed_shift ? { previous_shift_id: context.last_closed_shift.shift_id, withdrawn_vnd: withdrawn } : undefined,
        idempotency_key: openKeyRef.current,
        shift_type: shiftType,
        planned_start_hm: effectiveStartHm,
        planned_end_hm: effectiveEndHm,
        opening_note: openingNote.trim(),
      });
      openKeyRef.current = createClientSaveKey();
      onReadyForPos();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Không thể mở ca trên máy. Dữ liệu form vẫn được giữ để bạn thử lại.',
      );
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmitHandover = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitLockRef.current || submitting || !activeShift) return;
    setFormError(null);

    if (parsedHandoverVnd === null) {
      setFormError('Nhập tiền mặt thực đếm khi bàn giao là số nguyên VND không âm.');
      return;
    }
    if (handoverHasVariance && !handoverNote.trim()) {
      setFormError(
        'Tiền đếm khi bàn giao khác tiền kỳ vọng trong két. Vui lòng ghi rõ lý do chênh lệch.',
      );
      return;
    }

    if (demoState) {
      onReadyForPos();
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      if (!service.handoverShift) {
        throw new Error('Dịch vụ bàn giao ca chưa khả dụng.');
      }
      await service.handoverShift({
        shift_id: activeShift.shift.shift_id,
        counted_cash_vnd: parsedHandoverVnd,
        note: handoverNote.trim(),
        idempotency_key: handoverKeyRef.current,
      });
      handoverKeyRef.current = createClientSaveKey();
      onReadyForPos();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Không thể ghi nhận bàn giao ca trên máy. Dữ liệu form vẫn được giữ để thử lại.',
      );
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <main className="shift-gate-shell">
      <div className="shift-gate-frame">
        <header className="shift-gate-header">
          <div className="shift-gate-brand">
            <BrewPosLogo size={36} />
            <span className="shift-gate-brand__name" translate="no">
              BrewPOS
            </span>
          </div>

          <div className="shift-gate-operator">
            {context && (
              <div className="shift-gate-operator__badge">
                <UserCheck size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>
                  <strong>{context.current_staff.display_name}</strong> ({context.current_staff.staff_id})
                </span>
              </div>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leadingIcon={<LogOut size={15} strokeWidth={1.75} aria-hidden="true" />}
              onClick={onLogout}
              disabled={submitting}
            >
              Đăng xuất
            </Button>
          </div>
        </header>

        <section className="shift-gate-card" aria-labelledby="shift-gate-title">
          {loading ? (
            <div className="shift-gate-state" role="status" aria-busy="true">
              <RefreshCw size={24} strokeWidth={1.75} className="shift-gate-spin" aria-hidden="true" />
              <h1 id="shift-gate-title">Đang kiểm tra trạng thái ca…</h1>
              <p>Đang đọc thông tin ca tiền mặt và mốc bàn giao gần nhất trên máy.</p>
            </div>
          ) : loadError ? (
            <div className="shift-gate-state">
              <Alert variant="error" title="Không thể kiểm tra ca làm việc" message={loadError} />
              <div className="shift-gate-actions">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={onLogout}
                  leadingIcon={<LogOut size={16} strokeWidth={1.75} aria-hidden="true" />}
                >
                  Quay lại đăng nhập
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => void loadContext()}
                  leadingIcon={<RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />}
                >
                  Thử tải lại
                </Button>
              </div>
            </div>
          ) : !context ? null : activeShift && isOwnedByCurrentUser ? (
            <div className="shift-gate-stack">
              <div className="shift-gate-heading">
                <div>
                  <h1 id="shift-gate-title">Ca làm việc đang mở của bạn</h1>
                  <p>
                    Phiên xác thực khớp người đang chịu trách nhiệm két tiền. Bạn có thể tiếp tục bán hàng ngay.
                  </p>
                </div>
                <Badge variant="success">Đang mở · {activeShift.shift.shift_code || 'CA'}</Badge>
              </div>

              <dl className="shift-gate-summary-grid">
                <div>
                  <dt>Người chịu trách nhiệm</dt>
                  <dd>
                    {activeShift.shift.current_staff_name_snapshot} ({activeShift.shift.current_staff_id})
                  </dd>
                </div>
                <div>
                  <dt>Loại ca & khung giờ dự kiến</dt>
                  <dd>
                    {formatShiftTypeLabel(activeShift.shift.shift_type ?? 'KHAC')}
                    {activeShift.shift.planned_start_hm && activeShift.shift.planned_end_hm
                      ? ` · ${activeShift.shift.planned_start_hm}–${activeShift.shift.planned_end_hm}`
                      : ''}
                    {activeShift.shift.crosses_midnight ? ' (qua đêm)' : ''}
                  </dd>
                </div>
                <div>
                  <dt>Giờ mở thực tế</dt>
                  <dd className="tabular-nums">{formatIsoTimeVn(activeShift.shift.opened_at)}</dd>
                </div>
                <div>
                  <dt>Tiền quỹ đầu ca</dt>
                  <dd className="tabular-nums">{formatVnd(activeShift.shift.opening_float_vnd)}</dd>
                </div>
                <div>
                  <dt>Tiền mặt kỳ vọng hiện tại</dt>
                  <dd className="tabular-nums">{formatVnd(activeShift.expected_cash_vnd)}</dd>
                </div>
                <div>
                  <dt>Chuyển khoản QR (ngoài két)</dt>
                  <dd className="tabular-nums">{formatVnd(activeShift.confirmed_qr_vnd)}</dd>
                </div>
              </dl>

              {activeShift.shift.needs_admin_review && (
                <Alert
                  variant="warning"
                  title="Ca có ghi nhận chênh lệch · Chờ Quản trị viên duyệt"
                  message={
                    activeShift.shift.opening_note
                      ? `Lý do mở ca: ${activeShift.shift.opening_note}`
                      : 'Chênh lệch đã được ghi nhận nguyên vẹn trong sổ ca để Quản trị viên đối chiếu.'
                  }
                />
              )}

              <div className="shift-gate-actions">
                <Button type="button" variant="secondary" onClick={onLogout}>
                  Đăng xuất
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  leadingIcon={<ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={onReadyForPos}
                >
                  Tiếp tục bán hàng
                </Button>
              </div>
            </div>
          ) : activeShift ? (
            <form onSubmit={(e) => void handleSubmitHandover(e)} className="shift-gate-stack">
              <div className="shift-gate-heading">
                <div>
                  <h1 id="shift-gate-title">Ca đang mở thuộc người trực khác</h1>
                  <p>
                    Hệ thống không tạo ca thứ hai song song. Kiểm đếm tiền trong két để ghi nhận sự kiện bàn giao ca.
                  </p>
                </div>
                <Badge variant="warning">Cần bàn giao · {activeShift.shift.shift_code || 'CA'}</Badge>
              </div>

              <Alert
                variant="info"
                title="Thông tin ca đang hoạt động"
                message={`Người đang giữ ca: ${
                  activeShift.shift.current_staff_name_snapshot || 'Chưa ghi nhận (ca cũ trước nâng cấp)'
                } · Mở lúc ${formatIsoTimeVn(activeShift.shift.opened_at)} · Tiền đầu ca ${formatVnd(
                  activeShift.shift.opening_float_vnd,
                )}.`}
              />

              <dl className="shift-gate-summary-grid">
                <div>
                  <dt>Người nhận bàn giao</dt>
                  <dd>
                    {context.current_staff.display_name} ({context.current_staff.staff_id})
                  </dd>
                </div>
                <div>
                  <dt>Tiền mặt kỳ vọng trong két</dt>
                  <dd className="tabular-nums">{formatVnd(activeShift.expected_cash_vnd)}</dd>
                </div>
                <div>
                  <dt>Bán tiền mặt trong ca</dt>
                  <dd className="tabular-nums">{formatVnd(activeShift.cash_sales_vnd)}</dd>
                </div>
                <div>
                  <dt>Chuyển khoản QR (ngoài két)</dt>
                  <dd className="tabular-nums">{formatVnd(activeShift.confirmed_qr_vnd)}</dd>
                </div>
              </dl>

              <div className="shift-gate-section">
                <Input
                  id="handover-counted-cash"
                  label="Tiền mặt thực đếm khi nhận bàn giao (VND)"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="Ví dụ: 710000 hoặc 710.000"
                  value={handoverCashRaw}
                  disabled={submitting}
                  onChange={(e) => {
                    setHandoverCashRaw(e.target.value);
                    handoverKeyRef.current = createClientSaveKey();
                    setFormError(null);
                  }}
                  helperText="Đếm tiền mặt thực có trong két (không gồm tiền chuyển khoản QR)."
                  required
                />

                {parsedHandoverVnd !== null && (
                  <div
                    className={`shift-gate-variance ${handoverHasVariance ? 'is-diff' : 'is-match'}`}
                    aria-live="polite"
                  >
                    {handoverHasVariance ? (
                      <ShieldAlert size={18} strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <CheckCircle2 size={18} strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <div>
                      <strong>
                        {handoverHasVariance
                          ? `Chênh lệch bàn giao: ${handoverVarianceVnd > 0 ? '+' : ''}${formatVnd(handoverVarianceVnd)}`
                          : 'Khớp chính xác tiền mặt kỳ vọng trong két (0 ₫)'}
                      </strong>
                      <span>
                        {handoverHasVariance
                          ? 'Bắt buộc ghi rõ lý do. Ca sẽ được gắn cờ CẦN ADMIN DUYỆT và giữ nguyên lịch sử.'
                          : 'Sự kiện bàn giao sẽ được lưu riêng vào nhật ký ca.'}
                      </span>
                    </div>
                  </div>
                )}

                <Input
                  id="handover-note"
                  label={
                    handoverHasVariance
                      ? 'Lý do chênh lệch khi bàn giao (bắt buộc)'
                      : 'Ghi chú bàn giao (tùy chọn)'
                  }
                  value={handoverNote}
                  maxLength={240}
                  disabled={submitting}
                  required={handoverHasVariance}
                  placeholder="Ví dụ: Đủ tiền lẻ, đã bàn giao chìa khóa két…"
                  onChange={(e) => {
                    setHandoverNote(e.target.value);
                    handoverKeyRef.current = createClientSaveKey();
                    setFormError(null);
                  }}
                />
              </div>

              {formError && <Alert variant="error" title="Không thể nhận bàn giao" message={formError} />}

              <div className="shift-gate-actions">
                <Button type="button" variant="secondary" onClick={onLogout} disabled={submitting}>
                  Đăng xuất
                </Button>
                {context.current_staff.role === 'ADMIN' && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={onReadyForPos}
                    disabled={submitting}
                  >
                    Vào quản lý không bàn giao
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  disabled={submitting || parsedHandoverVnd === null || (handoverHasVariance && !handoverNote.trim())}
                  leadingIcon={<Users size={16} strokeWidth={1.75} aria-hidden="true" />}
                >
                  {submitting ? 'Đang ghi nhận…' : 'Xác nhận nhận bàn giao & Vào bán'}
                </Button>
              </div>
            </form>
          ) : (
            <form onSubmit={(e) => void handleSubmitOpenShift(e)} className="shift-gate-stack">
              <div className="shift-gate-heading">
                <div>
                  <h1 id="shift-gate-title">Kiểm tra và mở ca làm việc</h1>
                </div>
                <Badge variant="neutral">Chưa có ca mở</Badge>
              </div>

              <div className="shift-gate-section">
                <div className="shift-gate-section__label">Ca làm việc</div>
                <div className="shift-gate-presets" role="radiogroup" aria-label="Chọn ca làm việc">
                  {SHIFT_PRESETS.map((preset) => {
                    const selected = shiftType === preset.code;
                    return (
                      <button
                        key={preset.code}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={submitting}
                        className={`shift-preset-btn ${selected ? 'is-selected' : ''}`}
                        onClick={() => {
                          setShiftType(preset.code);
                          openKeyRef.current = createClientSaveKey();
                          setFormError(null);
                        }}
                      >
                        <span className="shift-preset-btn__top">
                          <strong>{preset.label}</strong>
                          {preset.crossesMidnight && (
                            <span className="shift-preset-btn__midnight">
                              <Moon size={13} strokeWidth={1.75} aria-hidden="true" />
                              Qua đêm
                            </span>
                          )}
                        </span>
                        <span className="shift-preset-btn__time tabular-nums">
                          {preset.code === 'KHAC'
                            ? 'Tự nhập giờ dự kiến'
                            : `${preset.startHm} – ${preset.endHm}`}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {shiftType === 'KHAC' && (
                  <div className="shift-gate-custom-time">
                    <Input
                      id="shift-custom-start"
                      label="Giờ vào dự kiến"
                      type="time"
                      value={customStartHm}
                      disabled={submitting}
                      onChange={(e) => {
                        setCustomStartHm(e.target.value);
                        openKeyRef.current = createClientSaveKey();
                      }}
                      required
                    />
                    <Input
                      id="shift-custom-end"
                      label="Giờ ra dự kiến"
                      type="time"
                      value={customEndHm}
                      disabled={submitting}
                      onChange={(e) => {
                        setCustomEndHm(e.target.value);
                        openKeyRef.current = createClientSaveKey();
                      }}
                      helperText={
                        effectiveCrossesMidnight ? 'Ca qua nửa đêm (hợp lệ).' : 'Cùng ngày.'
                      }
                      required
                    />
                  </div>
                )}
              </div>

              <div className="shift-gate-section">
                <div className="shift-gate-section__label">Quỹ tiền mặt đầu ca</div>

                {context.last_closed_shift ? (
                  <div className="shift-gate-reference">
                    <div className="shift-gate-reference__head">
                      <span>Mốc chốt ca trước</span>
                      <strong className="tabular-nums">
                        {formatVnd(context.last_closed_shift.counted_cash_vnd)}
                      </strong>
                    </div>
                    <p>
                      {context.last_closed_shift.shift_code || 'Ca trước'} ·{' '}
                      {formatShiftTypeLabel(context.last_closed_shift.shift_type)} · Chốt lúc{' '}
                      {formatIsoTimeVn(context.last_closed_shift.closed_at)}
                      {context.last_closed_shift.closed_by_name_snapshot
                        ? ` bởi ${context.last_closed_shift.closed_by_name_snapshot}`
                        : ''}
                      .
                    </p>
                    {context.last_closed_shift.close_note && <p>Ghi chú bàn giao: {context.last_closed_shift.close_note}</p>}
                  </div>
                ) : (
                  <Alert
                    variant="info"
                    title="Chưa có mốc ca chốt trước đó"
                    message="Nhập đúng số tiền mặt thực có trong két hiện tại (có thể là 0 ₫). Tiền đầu ca không được tính là doanh thu."
                  />
                )}

                <div className="shift-gate-input-row">
                  {referenceVnd !== null && (
                    <Input label="Tiền đã rút giữa hai ca (VND)" inputMode="numeric"
                      value={withdrawalRaw} placeholder="0" disabled={submitting}
                      helperText="Chỉ ghi tiền lấy khỏi két sau khi chốt ca trước."
                      onChange={(e) => { setWithdrawalRaw(e.target.value); openKeyRef.current = createClientSaveKey(); }}
                    />
                  )}
                  <Input
                    id="opening-cash-input"
                    label="Tiền mặt thực có trong két (VND)"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="Ví dụ: 500000 hoặc 500.000"
                    value={openingCashRaw}
                    disabled={submitting}
                    onChange={(e) => {
                      setOpeningCashRaw(e.target.value);
                      openKeyRef.current = createClientSaveKey();
                      setFormError(null);
                    }}
                    helperText="Chỉ đếm tiền mặt, kể cả khi két trống (0 ₫)."
                    required
                  />

                  {openingHasVariance || showOpeningNote || openingNote.length > 0 ? (
                    <Input
                      id="opening-note-input"
                      label={
                        openingHasVariance
                          ? 'Lý do chênh lệch đầu ca (bắt buộc)'
                          : 'Ghi chú mở ca (tùy chọn)'
                      }
                      value={openingNote}
                      maxLength={240}
                      disabled={submitting}
                      required={openingHasVariance}
                      placeholder={
                        openingHasVariance
                          ? 'Ví dụ: Chủ quán rút 300.000 ₫ đầu ngày…'
                          : 'Ví dụ: Đủ tiền lẻ 10k, 20k…'
                      }
                      helperText={
                        openingHasVariance
                          ? 'Bắt buộc khi lệch so với mốc ca trước.'
                          : 'Lưu nguyên văn vào sổ ca trên máy.'
                      }
                      onChange={(e) => {
                        setOpeningNote(e.target.value);
                        openKeyRef.current = createClientSaveKey();
                        setFormError(null);
                      }}
                    />
                  ) : (
                    <Button type="button" variant="ghost" disabled={submitting} onClick={() => setShowOpeningNote(true)}>
                      Thêm ghi chú mở ca
                    </Button>
                  )}
                </div>

                {parsedOpeningVnd !== null && referenceVnd !== null && (
                  <div
                    className={`shift-gate-variance ${openingHasVariance ? 'is-diff' : 'is-match'}`}
                    aria-live="polite"
                  >
                    {openingHasVariance ? (
                      <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <CheckCircle2 size={18} strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <div>
                      <strong>
                        {openingHasVariance
                          ? `Chênh lệch so với mốc ca trước: ${openingVarianceVnd > 0 ? '+' : ''}${formatVnd(openingVarianceVnd)}`
                          : 'Khớp mốc chốt ca trước (0 ₫)'}
                      </strong>
                      <span>
                        {openingHasVariance
                          ? 'Vui lòng ghi rõ lý do chênh lệch. Ca mới sẽ gắn cờ CẦN ADMIN DUYỆT và không sửa ca cũ.'
                          : 'Tiền đầu ca trùng khớp số tiền thực đếm chốt ca trước.'}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <details className="shift-gate-review">
                <summary>Xem tóm tắt mở ca</summary>
                <dl className="shift-gate-summary-grid">
                  <div>
                    <dt>Người trực chính</dt>
                    <dd>
                      {context.current_staff.display_name} ({context.current_staff.staff_id})
                    </dd>
                  </div>
                  <div>
                    <dt>Ca & khung giờ dự kiến</dt>
                    <dd className="tabular-nums">
                      {selectedPreset.label} · {effectiveStartHm || '—'}–{effectiveEndHm || '—'}
                      {effectiveCrossesMidnight ? ' (qua đêm)' : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>Tiền quỹ đầu ca thực đếm</dt>
                    <dd className="tabular-nums">
                      {parsedOpeningVnd !== null ? formatVnd(parsedOpeningVnd) : 'Chưa nhập'}
                    </dd>
                  </div>
                  <div>
                    <dt>Chênh lệch so với ca trước</dt>
                    <dd className="tabular-nums">
                      {referenceVnd === null
                        ? 'Không có mốc trước'
                        : parsedOpeningVnd === null
                          ? '—'
                          : `${openingVarianceVnd > 0 ? '+' : ''}${formatVnd(openingVarianceVnd)}`}
                    </dd>
                  </div>
                </dl>
              </details>

              {formError && <Alert variant="error" title="Không thể mở ca" message={formError} />}

              <div className="shift-gate-actions">
                {context.current_staff.role === 'ADMIN' && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={onReadyForPos}
                    disabled={submitting}
                  >
                    Vào quản lý không mở ca
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  disabled={
                    submitting ||
                    parsedOpeningVnd === null ||
                    invalidWithdrawal || (openingHasVariance && !openingNote.trim())
                  }
                  leadingIcon={<Banknote size={16} strokeWidth={1.75} aria-hidden="true" />}
                >
                  {submitting ? 'Đang lưu mở ca…' : 'Xác nhận mở ca & Vào bán'}
                </Button>
              </div>
            </form>
          )}
        </section>

        <footer className="shift-gate-footer">
          BrewPOS · Mọi thao tác mở ca & bàn giao được lưu trực tiếp trên máy
        </footer>
      </div>
    </main>
  );
}
