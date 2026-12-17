import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, ChevronRight, RefreshCw } from 'lucide-react';
import {
  approveAdminShift,
  loadAdminShifts,
  ShiftReviewError,
  type AdminShiftReviewResult,
  type AdminShiftsResponse,
  type AdminShiftSummary,
} from './api';
import { BottomSheet } from './components/BottomSheet';
import { SYNTHETIC_SHIFTS } from './demoFixtures';
import { TimekeepingPanel } from './TimekeepingPanel';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;

const SHIFT_TYPE_LABELS: Record<AdminShiftSummary['shift_type'], string> = {
  SANG: 'Ca sáng',
  CHIEU: 'Ca chiều',
  TOI: 'Ca tối',
  KHAC: 'Ca khác',
};

function formatDateTimeVn(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(parsed);
}

function formatEpochVn(epoch: number | null | undefined): string {
  if (typeof epoch !== 'number' || !Number.isFinite(epoch)) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(epoch * 1000));
}

const canReview = (shift: AdminShiftSummary) =>
  shift.needs_admin_review && shift.review_status !== 'APPROVED';

function signedMoney(value: number) {
  return (value > 0 ? '+' : '') + money(value).replace('-', '−');
}

function varianceSummary(value: number | null | undefined, emptyLabel = 'Chờ nhận ca'): string {
  if (value === null || value === undefined) return emptyLabel;
  if (value === 0) return 'Khớp';
  return `${value > 0 ? 'Thừa' : 'Thiếu'} ${signedMoney(value)}`;
}

function handoverParticipantText(shift: AdminShiftSummary): string | null {
  const lastHandover = shift.handovers.at(-1);
  if (lastHandover) {
    const from = lastHandover.from_staff_name_snapshot || shift.opened_by_name_snapshot || 'Ca trước';
    const to = lastHandover.to_staff_name_snapshot || 'Nhân viên';
    return `${from} → ${to}`;
  }
  if (shift.status === 'SHIFT_CLOSED') {
    const closedBy = shift.closed_by_name_snapshot || shift.current_staff_name_snapshot || shift.opened_by_name_snapshot;
    if (shift.next_cashier) {
      return `${closedBy || 'Ca trước'} → ${shift.next_cashier}`;
    }
    return closedBy || null;
  }
  return null;
}

function renderShiftRow(shift: AdminShiftSummary, onSelect: (shift: AdminShiftSummary) => void) {
  const variance = shift.closing_variance_vnd ?? shift.opening_variance_vnd;
  const staff =
    (shift.opened_by_name_snapshot || '—') +
    (shift.current_staff_name_snapshot && shift.current_staff_name_snapshot !== shift.opened_by_name_snapshot
      ? ` → ${shift.current_staff_name_snapshot}`
      : '');
  const schedule =
    shift.planned_start_hm && shift.planned_end_hm
      ? `${shift.planned_start_hm}–${shift.planned_end_hm}${shift.crosses_midnight ? ' (qua đêm)' : ''}`
      : formatDateTimeVn(shift.opened_at);
  const handover = handoverParticipantText(shift);
  const notePreview = shift.closing_note || shift.handovers.at(-1)?.note || shift.opening_note || '';
  return (
    <button
      key={shift.shift_id}
      type="button"
      className="admin-ios-row"
      onClick={() => onSelect(shift)}
    >
      <span className="admin-ios-row__main">
        <span className="admin-ios-row__title-line">
          <strong>
            {shift.shift_code || shift.shift_id.slice(0, 8)} · {SHIFT_TYPE_LABELS[shift.shift_type]}
          </strong>
          <span
            className={
              canReview(shift)
                ? 'admin-state-warning'
                : shift.review_status === 'APPROVED' || shift.status === 'SHIFT_OPEN'
                  ? 'admin-state-active'
                  : 'admin-state-hidden'
            }
          >
            {canReview(shift)
              ? 'Cần duyệt'
              : shift.review_status === 'APPROVED'
                ? 'Đã duyệt'
                : shift.status === 'SHIFT_OPEN'
                  ? 'Đang mở'
                  : 'Đã chốt'}
          </span>
        </span>
        <span className="admin-ios-row__sub admin-ios-row__sub--block">
          <span>Trực: {staff} · {schedule}</span>
          <span className="tabular-nums">
            Đầu ca {money(shift.opening_float_vnd)} · Cuối ca{' '}
            {shift.counted_cash_vnd === null ? 'Chưa chốt' : money(shift.counted_cash_vnd)}
          </span>
          {handover && <span>Bàn giao: {handover}</span>}
          {notePreview && <span className="admin-shift-note-preview">Ghi chú: {notePreview}</span>}
        </span>
      </span>
      <span className="admin-ios-row__aside">
        <strong className={`tabular-nums ${variance < 0 ? 'admin-text-danger' : variance > 0 ? 'admin-text-warning' : ''}`}>
          {shift.closing_variance_vnd !== null && shift.opening_variance_vnd !== 0
            ? <>Đầu {signedMoney(shift.opening_variance_vnd)}<br />Cuối {varianceSummary(shift.closing_variance_vnd, 'Chưa chốt')}</>
            : varianceSummary(variance, 'Chưa chốt')}
        </strong>
        <span className="admin-ios-row__chevron">
          <span>Xem</span>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}

export function ShiftsAndStaffPanel({
  initialTab = 'all',
  demoMode = false,
}: {
  initialTab?: 'review' | 'all' | 'timekeeping';
  demoMode?: boolean;
}) {
  const [tab, setTab] = useState<'review' | 'all' | 'timekeeping'>(initialTab);
  const [data, setData] = useState<AdminShiftsResponse | null>(demoMode ? SYNTHETIC_SHIFTS : null);
  const [selected, setSelected] = useState<AdminShiftSummary | null>(null);
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const refresh = useCallback(async () => {
    if (demoMode) {
      setData(SYNTHETIC_SHIFTS);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      setData(await loadAdminShifts());
    } catch (failure) {
      setData(null);
      setError(failure instanceof Error ? failure.message : 'Không thể tải dữ liệu ca.');
    } finally {
      setLoading(false);
    }
  }, [demoMode]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openShift = data?.open_shift ?? null;
  const pendingShifts = data
    ? data.shifts.filter(canReview)
    : [];
  if (
    openShift &&
    canReview(openShift) &&
    !pendingShifts.some((shift) => shift.shift_id === openShift.shift_id)
  ) {
    pendingShifts.unshift(openShift);
  }
  const reviewCount = data ? Math.max(data.review_pending_count, pendingShifts.length) : 0;

  return (
    <div className="admin-stack">
      <div className="admin-menu-toolbar">
        <div className="admin-menu-tabs" role="group" aria-label="Chế độ xem ca làm">
          <button type="button" aria-pressed={tab === 'review'} onClick={() => setTab('review')}>
            <span>Cần duyệt</span>
            {reviewCount > 0 && <span className="admin-tab-count tabular-nums">{reviewCount}</span>}
          </button>
          <button type="button" aria-pressed={tab === 'all'} onClick={() => setTab('all')}>
            Tất cả ca
          </button>
          <button type="button" aria-pressed={tab === 'timekeeping'} onClick={() => setTab('timekeeping')}>
            Chấm công
          </button>
        </div>
        {tab !== 'timekeeping' && (
          <button
            className="admin-secondary-button admin-icon-button"
            type="button"
            aria-label="Làm mới ca làm"
            onClick={() => {
              setNotice('');
              void refresh();
            }}
            disabled={loading}
          >
            <RefreshCw size={17} strokeWidth={1.75} className={loading ? 'admin-spin' : undefined} aria-hidden="true" />
          </button>
        )}
      </div>

      {notice && (
        <p className="admin-inline-success" role="status" aria-live="polite">
          {notice}
        </p>
      )}

      {tab === 'timekeeping' ? (
        <TimekeepingPanel demoMode={demoMode} />
      ) : (
        <>
          {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải ca làm…</p>}
          {error && (
            <div className="admin-inline-error" role="alert">
              <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {data && !loading && (
            <>
              {reviewCount > 0 ? (
                <button
                  type="button"
                  className="admin-shift-banner"
                  onClick={() => setTab('review')}
                >
                  <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    <strong>Có {reviewCount} ca cần Admin duyệt</strong>
                    {data.sync.stale && <small> · Chưa đồng bộ mới nhất</small>}
                  </span>
                  <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
              ) : (
                data.sync.stale && (
                  <p className="admin-sync-quiet" role="status">
                    <AlertTriangle size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span>Dữ liệu ca chưa đồng bộ mới nhất</span>
                  </p>
                )
              )}

              {tab === 'review' ? (
                <section className="admin-section admin-section--inset" aria-labelledby="shifts-review-heading">
                  <div className="admin-section-heading">
                    <h2 id="shifts-review-heading">Ca chờ duyệt</h2>
                    <span className="tabular-nums">{pendingShifts.length} ca</span>
                  </div>
                  {pendingShifts.length === 0 ? (
                    <div className="admin-empty-state">
                      <CheckCircle2 size={28} strokeWidth={1.75} aria-hidden="true" />
                      <strong>Không có ca nào cần duyệt</strong>
                      <p>Các ca đã đồng bộ hiện không còn yêu cầu duyệt.</p>
                    </div>
                  ) : (
                    <div className="admin-ios-list">
                      {pendingShifts.map((shift) => renderShiftRow(shift, setSelected))}
                    </div>
                  )}
                </section>
              ) : (
                <>
                  {openShift && !data.shifts.some((shift) => shift.shift_id === openShift.shift_id) && (
                    <div className="admin-ios-list">
                      <button
                        type="button"
                        className="admin-ios-row"
                        onClick={() => setSelected(openShift)}
                      >
                        <span className="admin-ios-row__main">
                          <span className="admin-ios-row__title-line">
                            <strong>
                              Đang mở · {openShift.shift_code || 'CA'} · {SHIFT_TYPE_LABELS[openShift.shift_type]}
                            </strong>
                            <span className="admin-state-active">Đang trực</span>
                          </span>
                          <span className="admin-ios-row__sub">
                            {openShift.current_staff_name_snapshot || 'Đang trực'} · Két {money(openShift.expected_cash_vnd)}
                          </span>
                        </span>
                        <span className="admin-ios-row__chevron">
                          <span>Xem</span>
                          <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
                        </span>
                      </button>
                    </div>
                  )}

                  <section className="admin-section admin-section--inset" aria-labelledby="shifts-table-heading">
                    <div className="admin-section-heading">
                      <h2 id="shifts-table-heading">Lịch sử ca</h2>
                      <span className="tabular-nums">{data.shifts.length} ca</span>
                    </div>

                    {data.shifts.length === 0 ? (
                      <div className="admin-empty-state">
                        <CheckCircle2 size={28} strokeWidth={1.75} aria-hidden="true" />
                        <strong>Chưa có ca nào được đồng bộ</strong>
                        <p>Dữ liệu ca từ POS sẽ hiển thị tại đây sau khi đồng bộ.</p>
                      </div>
                    ) : (
                      <div className="admin-ios-list">
                        {data.shifts.map((shift) => renderShiftRow(shift, setSelected))}
                      </div>
                    )}
                  </section>
                </>
              )}
            </>
          )}
        </>
      )}

      <ShiftDetailSheet
        selected={selected}
        onClose={() => setSelected(null)}
        demoMode={demoMode}
        onReload={async () => setData(await loadAdminShifts())}
        onApproved={async (result) => {
          const code = selected?.shift_code || result.shift_id.slice(0, 8);
          setSelected(null);
          setNotice(result.already_reviewed ? 'Ca ' + code + ' đã được duyệt trước đó.' : 'Đã duyệt ca ' + code + '.');
          await refresh();
        }}
      />
    </div>
  );
}

type ShiftDetailProps = {
  selected: AdminShiftSummary;
  onClose: () => void;
  onApproved: (result: AdminShiftReviewResult) => void | Promise<void>;
  onReload: () => Promise<void>;
  demoMode: boolean;
};

export function ShiftDetailSheet({ selected, ...props }: Omit<ShiftDetailProps, 'selected'> & {
  selected: AdminShiftSummary | null;
}) {
  return selected ? <ShiftDetails key={selected.shift_id} selected={selected} {...props} /> : null;
}

function ShiftDetails({ selected, onClose, onApproved, onReload, demoMode }: ShiftDetailProps) {
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<'detail' | 'confirm' | 'draft'>('detail');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ShiftReviewError | null>(null);
  const [reloadFailed, setReloadFailed] = useState(false);
  const busy = useRef(false);
  const key = useRef<string | null>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const code = selected.shift_code || selected.shift_id.slice(0, 8);
  const confirming = mode !== 'detail';
  const notRequired = error?.error === 'SHIFT_REVIEW_NOT_REQUIRED';
  const approved = selected.review_status === 'APPROVED';

  function begin(next: 'confirm' | 'draft') {
    if (confirming || busy.current) return;
    key.current = crypto.randomUUID();
    setMode(next);
  }

  useEffect(() => {
    if (mode === 'confirm') cancelButton.current?.focus({ preventScroll: true });
  }, [mode]);

  function dismiss() {
    if (busy.current) return;
    if (!confirming || notRequired) {
      onClose();
      return;
    }
    key.current = null;
    setMode('detail');
    setNote('');
    setError(null);
    requestAnimationFrame(() => startButton.current?.focus({ preventScroll: true }));
  }

  async function handleApprove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || demoMode || !confirming || !key.current || !canReview(selected) || notRequired) return;
    busy.current = true;
    setSubmitting(true);
    setError(null);
    let result: AdminShiftReviewResult;
    try {
      result = await approveAdminShift(selected.shift_id, note, key.current);
    } catch (failure) {
      const reason = failure instanceof ShiftReviewError
        ? failure : new ShiftReviewError('NETWORK_ERROR', 'Không thể duyệt ca. Kiểm tra mạng rồi thử lại.');
      setError(reason);
      if (reason.error === 'IDEMPOTENCY_KEY_REUSED') key.current = crypto.randomUUID();
      if (reason.error === 'SHIFT_REVIEW_NOT_REQUIRED') {
        try {
          await onReload();
        } catch {
          setReloadFailed(true);
        }
      }
      busy.current = false;
      setSubmitting(false);
      return;
    }
    // The POST succeeded. Never turn a failed list refresh into another approval.
    await onApproved(result);
  }

  return (
    <BottomSheet
      open
      dismissible={!submitting}
      title={(confirming ? 'Duyệt ca ' : 'Chi tiết ') + code}
      subtitle={SHIFT_TYPE_LABELS[selected.shift_type] + ' · ' + formatDateTimeVn(selected.opened_at)}
      onClose={dismiss}
    >
      <div className="admin-order-detail">
        {approved ? (
          <section className="admin-review-approved" aria-label="Trạng thái duyệt ca">
            <div className="admin-review-approved__head">
              <CheckCircle2 size={20} strokeWidth={1.75} aria-hidden="true" />
              <strong>Đã duyệt bởi {selected.reviewed_by || '—'} lúc {formatEpochVn(selected.reviewed_at_epoch)}</strong>
            </div>
            <dl className="admin-detail-list">
              <div><dt>Ghi chú duyệt</dt><dd>{selected.review_note || 'Không có ghi chú'}</dd></div>
            </dl>
          </section>
        ) : canReview(selected) && (
          <section className="admin-review-box" aria-label="Đối chiếu duyệt ca">
            <div className="admin-review-box__head">
              <AlertTriangle size={20} strokeWidth={1.75} aria-hidden="true" />
              <strong>{confirming ? 'Đối chiếu duyệt ca' : 'Cần Admin duyệt'}</strong>
              {!confirming && (
                <button type="button" className="admin-primary-button admin-review-start"
                  ref={startButton} onClick={() => begin('confirm')}>
                  <CheckCircle2 size={20} strokeWidth={1.75} aria-hidden="true" />
                  Duyệt
                </button>
              )}
            </div>
            {!confirming && <h3 className="admin-review-heading">Đối chiếu duyệt ca</h3>}
            <dl className="admin-detail-list">
              <div>
                <dt>Mốc ca trước</dt>
                <dd className="tabular-nums">
                  {selected.reference_handover_vnd === null ? '—' : money(selected.reference_handover_vnd)}
                </dd>
              </div>
              <div>
                <dt>Quỹ đầu ca</dt>
                <dd className="tabular-nums">{money(selected.opening_float_vnd)}</dd>
              </div>
            </dl>
            <div className="admin-review-reasons">
              <div><strong>Chênh lệch đầu ca</strong>
                <b className="tabular-nums">{signedMoney(selected.opening_variance_vnd)}</b></div>
              <p>{selected.opening_note || 'Chưa ghi lý do đầu ca.'}</p>
              {selected.closing_variance_vnd !== null && (
                <>
                  <div><strong>Chênh lệch cuối ca</strong>
                    <b className="tabular-nums">{signedMoney(selected.closing_variance_vnd)}</b></div>
                  <p>{selected.closing_note || 'Chưa ghi lý do cuối ca.'}</p>
                </>
              )}
            </div>
            <form className="admin-review-form" onSubmit={handleApprove} aria-busy={submitting}>
              <div className="admin-review-label">
                <label htmlFor="shift-review-note">Ghi chú duyệt (tùy chọn)</label>
                <span className="tabular-nums" id="shift-review-count">{note.length}/300</span>
              </div>
              <textarea
                id="shift-review-note" name="shiftReviewNote" autoComplete="off"
                maxLength={300} rows={2} aria-describedby="shift-review-count"
                placeholder="Nhập kết quả đối chiếu…" value={note}
                onChange={event => {
                  // A note started from the detail view opens the same confirmation step.
                  if (!confirming) begin('draft');
                  setNote(event.target.value.slice(0, 300));
                }}
                disabled={submitting || notRequired || demoMode}
                readOnly={error?.error === 'NETWORK_ERROR' || error?.error === 'INVALID_RESPONSE'}
              />
              {error && (
                <div className="admin-inline-error" role="alert">
                  <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{error.message}{reloadFailed && ' Tải lại thất bại. Hãy đóng và làm mới danh sách.'}</span>
                </div>
              )}
              {confirming && (
                <>
                  {!notRequired && <p className="admin-review-box__note">
                    {demoMode ? 'Dữ liệu mẫu. Không thể gửi duyệt.' : 'Sau khi xác nhận, bạn không thể hủy quyết định duyệt ca.'}
                  </p>}
                  <div className="admin-review-actions">
                    <button className="admin-secondary-button" type="button" ref={cancelButton}
                      disabled={submitting} onClick={dismiss}>{notRequired ? 'Đóng' : 'Hủy'}</button>
                    {!notRequired && (
                      <button type="submit" className="admin-primary-button"
                        disabled={submitting || demoMode} aria-busy={submitting}>
                        {submitting ? 'Đang gửi duyệt…' : error ? 'Thử lại'
                          : mode === 'draft' ? 'Xác nhận duyệt ca' : 'Xác nhận duyệt'}
                      </button>
                    )}
                  </div>
                </>
              )}
            </form>
          </section>
        )}
        {!confirming && <>
          <dl className="admin-detail-list">
            <div>
              <dt>Người mở ca</dt>
              <dd>{selected.opened_by_name_snapshot || '—'}</dd>
            </div>
            <div>
              <dt>Đang trực / Chốt ca</dt>
              <dd>{selected.closed_by_name_snapshot || selected.current_staff_name_snapshot || '—'}</dd>
            </div>
            <div>
              <dt>Mở lúc</dt>
              <dd className="tabular-nums">{formatDateTimeVn(selected.opened_at)}</dd>
            </div>
            <div>
              <dt>Chốt lúc</dt>
              <dd className="tabular-nums">{formatDateTimeVn(selected.closed_at)}</dd>
            </div>
            <div>
              <dt>Quỹ đầu ca</dt>
              <dd className="tabular-nums">{money(selected.opening_float_vnd)}</dd>
            </div>
            <div>
              <dt>Chênh lệch đầu ca</dt>
              <dd className="tabular-nums">
                {selected.opening_variance_vnd > 0 ? '+' : ''}
                {money(selected.opening_variance_vnd)}
              </dd>
            </div>
            <div>
              <dt>Tiền dự kiến / Thực đếm</dt>
              <dd className="tabular-nums">
                {money(selected.expected_cash_vnd)} /{' '}
                {selected.counted_cash_vnd === null ? 'Chưa chốt' : money(selected.counted_cash_vnd)}
              </dd>
            </div>
            <div>
              <dt>QR ngoài két</dt>
              <dd className="tabular-nums">{money(selected.confirmed_qr_vnd)}</dd>
            </div>
            {selected.status === 'SHIFT_CLOSED' && (
              <>
                <div>
                  <dt>Thực bàn giao</dt>
                  <dd className="tabular-nums">
                    {selected.counted_cash_vnd !== null && selected.handover_withdrawn_vnd != null
                      ? money(Math.max(0, selected.counted_cash_vnd - selected.handover_withdrawn_vnd))
                      : selected.next_opening_vnd != null
                        ? money(selected.next_opening_vnd)
                        : 'Chờ nhận ca'}
                  </dd>
                </div>
                <div>
                  <dt>Lệch chốt ca</dt>
                  <dd className="tabular-nums">{varianceSummary(selected.closing_variance_vnd, '—')}</dd>
                </div>
                <div>
                  <dt>Lệch bàn giao</dt>
                  <dd className="tabular-nums">{varianceSummary(selected.handover_difference_vnd, 'Chờ nhận ca')}</dd>
                </div>
                <div>
                  <dt>Người bàn giao</dt>
                  <dd>{handoverParticipantText(selected) || '—'}</dd>
                </div>
                {selected.next_opened_at && (
                  <div><dt>Ca nhận bàn giao</dt><dd>
                    {selected.next_cashier || '—'} · {formatDateTimeVn(selected.next_opened_at)}
                    {selected.handover_withdrawn_vnd != null && <> · Đã rút {money(selected.handover_withdrawn_vnd)}</>}
                    {selected.next_opening_vnd != null && <> · Thực nhận {money(selected.next_opening_vnd)}</>}
                  </dd></div>
                )}
              </>
            )}
            {selected.opening_note && (
              <div>
                <dt>Ghi chú mở ca</dt>
                <dd>{selected.opening_note}</dd>
              </div>
            )}
            {selected.closing_note && (
              <div>
                <dt>Ghi chú bàn giao</dt>
                <dd>{selected.closing_note}</dd>
              </div>
            )}
          </dl>

          {selected.handovers.length > 0 && (
            <>
              <h3>Bàn giao ({selected.handovers.length})</h3>
              <ul>
                {selected.handovers.map((h, idx) => (
                  <li key={h.handover_id ?? idx}>
                    <strong>
                      {h.from_staff_name_snapshot || 'Ca trước'} → {h.to_staff_name_snapshot || 'Nhân viên'}
                    </strong>{' '}
                    ({formatDateTimeVn(h.handed_over_at ?? null)}) ·{' '}
                    <span className="tabular-nums">{money(h.counted_cash_vnd ?? 0)}</span>
                    {h.note ? ` · "${h.note}"` : ''}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>}
      </div>
    </BottomSheet>
  );
}
