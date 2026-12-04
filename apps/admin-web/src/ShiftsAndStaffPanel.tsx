import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Clock, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { loadAdminShifts, type AdminShiftsResponse, type AdminShiftSummary } from './api';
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

export function ShiftsAndStaffPanel({ demoMode = false }: { demoMode?: boolean }) {
  const [data, setData] = useState<AdminShiftsResponse | null>(demoMode ? SYNTHETIC_SHIFTS : null);
  const [selected, setSelected] = useState<AdminShiftSummary | null>(
    demoMode ? SYNTHETIC_SHIFTS.shifts[0] ?? null : null,
  );
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (demoMode) {
      setData(SYNTHETIC_SHIFTS);
      setSelected(SYNTHETIC_SHIFTS.shifts[0] ?? null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const loaded = await loadAdminShifts();
      setData(loaded);
      setSelected((prev) => loaded.shifts.find((s) => s.shift_id === prev?.shift_id) ?? loaded.shifts[0] ?? null);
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

  return (
    <div className="admin-stack">
      <div className="admin-toolbar-row">
        <p className="admin-revenue-caption">
          Nguồn: Dữ liệu ca đồng bộ từ máy POS. Tên người mở/đóng được lưu nguyên trạng tại thời điểm thao tác.
        </p>
        <button className="admin-secondary-button" type="button" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" /> Làm mới
        </button>
      </div>

      {loading && <p className="admin-table-state" role="status" aria-busy="true">Đang tải lịch sử ca và bàn giao…</p>}
      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          {error}
        </div>
      )}

      {data && !loading && (
        <>
          {data.review_pending_count > 0 && (
            <div className="admin-notice" role="status">
              <AlertTriangle size={20} strokeWidth={1.75} aria-hidden="true" />
              <div>
                <strong>Có {data.review_pending_count} ca gắn cờ CẦN ADMIN DUYỆT</strong>
                <p>Phát sinh chênh lệch tiền mặt lúc mở ca hoặc bàn giao. Vui lòng đối chiếu lý do ghi nhận trên từng ca bên dưới.</p>
              </div>
            </div>
          )}

          {data.sync.stale && (
            <div className="admin-notice" role="status">
              <AlertTriangle size={20} strokeWidth={1.75} aria-hidden="true" />
              <div>
                <strong>Trạng thái ca từ POS có thể chưa cập nhật mới nhất</strong>
                <p>Thiết bị bán hàng đang có dữ liệu chờ đồng bộ hoặc quá {data.sync.stale_after_seconds} giây chưa báo trạng thái.</p>
              </div>
            </div>
          )}

          <div className="admin-revenue-cards">
            <section className="admin-revenue-card">
              <h2>Ca đang mở hiện tại</h2>
              <strong>{data.open_shift ? `${data.open_shift.shift_code || 'CA'} · ${SHIFT_TYPE_LABELS[data.open_shift.shift_type]}` : 'Không có ca mở'}</strong>
              <p>
                {data.open_shift
                  ? `Đang trực: ${data.open_shift.current_staff_name_snapshot || 'Chưa ghi nhận'} · Mở lúc ${formatDateTimeVn(data.open_shift.opened_at)}`
                  : 'POS chưa gửi trạng thái ca đang mở nào lên Cloud.'}
              </p>
            </section>
            <section className="admin-revenue-card">
              <h2>Tiền mặt kỳ vọng trong két</h2>
              <strong>{data.open_shift ? money(data.open_shift.expected_cash_vnd) : '0\u00a0₫'}</strong>
              <p>
                {data.open_shift
                  ? `Quỹ đầu ca ${money(data.open_shift.opening_float_vnd)} · Chuyển khoản QR ngoài két ${money(data.open_shift.confirmed_qr_vnd)}`
                  : 'Chỉ tính tiền mặt thuộc ca đang mở.'}
              </p>
            </section>
            <section className="admin-revenue-card">
              <h2>Chênh lệch đầu ca hiện tại</h2>
              <strong>
                {data.open_shift
                  ? `${data.open_shift.opening_variance_vnd > 0 ? '+' : ''}${money(data.open_shift.opening_variance_vnd)}`
                  : '0\u00a0₫'}
              </strong>
              <p>{data.open_shift?.opening_note || 'Khớp mốc chốt ca trước hoặc chưa có ghi chú.'}</p>
            </section>
            <section className="admin-revenue-card">
              <h2>Ca cần Admin duyệt</h2>
              <strong>{data.review_pending_count}</strong>
              <p>Tổng {data.shifts.length} ca đã đồng bộ gần nhất từ thiết bị POS.</p>
            </section>
          </div>

          <div className="admin-split-layout">
            <section className="admin-section" aria-labelledby="shifts-table-heading">
              <div className="admin-section-heading">
                <h2 id="shifts-table-heading">Lịch sử ca & chênh lệch két</h2>
                <span className="tabular-nums">{data.shifts.length} ca</span>
              </div>

              {data.shifts.length === 0 ? (
                <p className="admin-table-state">
                  Chưa có ca nào được POS đồng bộ lên Cloud. Ca mở và chốt trên máy POS sẽ xuất hiện tại đây sau khi đồng bộ xong.
                </p>
              ) : (
                <div className="admin-table-scroll">
                  <table className="admin-menu-table">
                    <thead>
                      <tr>
                        <th scope="col">Ca làm</th>
                        <th scope="col">Người mở / Đang trực</th>
                        <th scope="col" className="admin-col-num">Đầu ca</th>
                        <th scope="col" className="admin-col-num">Chênh lệch</th>
                        <th scope="col">Trạng thái</th>
                        <th scope="col">Chi tiết</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.shifts.map((shift) => {
                        const variance = shift.closing_variance_vnd ?? shift.opening_variance_vnd;
                        const isSelected = selected?.shift_id === shift.shift_id;
                        return (
                          <tr key={shift.shift_id} className={isSelected ? 'admin-row-selected' : undefined}>
                            <td>
                              <strong>
                                {shift.shift_code || shift.shift_id.slice(0, 8)} · {SHIFT_TYPE_LABELS[shift.shift_type]}
                              </strong>
                              <code>
                                {shift.planned_start_hm && shift.planned_end_hm
                                  ? `${shift.planned_start_hm}–${shift.planned_end_hm}${shift.crosses_midnight ? ' (qua đêm)' : ''}`
                                  : formatDateTimeVn(shift.opened_at)}
                              </code>
                            </td>
                            <td data-label="Người trực">
                              {shift.opened_by_name_snapshot || 'Ca cũ'}
                              {shift.current_staff_name_snapshot &&
                              shift.current_staff_name_snapshot !== shift.opened_by_name_snapshot
                                ? ` → ${shift.current_staff_name_snapshot}`
                                : ''}
                            </td>
                            <td data-label="Đầu ca" className="admin-col-num">
                              {money(shift.opening_float_vnd)}
                            </td>
                            <td data-label="Chênh lệch" className="admin-col-num">
                              {variance > 0 ? '+' : ''}
                              {money(variance)}
                            </td>
                            <td data-label="Trạng thái">
                              <span
                                className={
                                  shift.needs_admin_review
                                    ? 'admin-state-warning'
                                    : shift.status === 'SHIFT_OPEN'
                                      ? 'admin-state-active'
                                      : 'admin-state-hidden'
                                }
                              >
                                {shift.needs_admin_review
                                  ? 'Cần duyệt'
                                  : shift.status === 'SHIFT_OPEN'
                                    ? 'Đang mở'
                                    : 'Đã chốt'}
                              </span>
                            </td>
                            <td data-label="Chi tiết">
                              <button
                                className="admin-table-action"
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => setSelected(shift)}
                              >
                                Xem
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="admin-section admin-side-detail" aria-labelledby="shift-detail-heading">
              <div className="admin-section-heading">
                <h2 id="shift-detail-heading">
                  <Clock size={18} strokeWidth={1.75} aria-hidden="true" /> Chi tiết ca
                </h2>
                {selected?.needs_admin_review && <span className="admin-state-warning">Cần Admin duyệt</span>}
              </div>

              {!selected ? (
                <p className="admin-table-state">Chọn một ca bên trái để xem chi tiết quỹ tiền mặt, lý do chênh lệch và nhật ký bàn giao.</p>
              ) : (
                <div className="admin-order-detail">
                  <dl className="admin-detail-list">
                    <div>
                      <dt>Mã ca & loại ca</dt>
                      <dd>{selected.shift_code || selected.shift_id} · {SHIFT_TYPE_LABELS[selected.shift_type]}</dd>
                    </div>
                    <div>
                      <dt>Người mở ca</dt>
                      <dd>{selected.opened_by_name_snapshot || 'Không ghi nhận (ca cũ)'}</dd>
                    </div>
                    <div>
                      <dt>Người trực hiện tại / Chốt ca</dt>
                      <dd>{selected.closed_by_name_snapshot || selected.current_staff_name_snapshot || '—'}</dd>
                    </div>
                    <div>
                      <dt>Giờ mở thực tế (POS)</dt>
                      <dd className="tabular-nums">{formatDateTimeVn(selected.opened_at)}</dd>
                    </div>
                    <div>
                      <dt>Giờ chốt ca</dt>
                      <dd className="tabular-nums">{formatDateTimeVn(selected.closed_at)}</dd>
                    </div>
                    <div>
                      <dt>Mốc tham khảo ca trước</dt>
                      <dd className="tabular-nums">
                        {selected.reference_handover_vnd === null ? 'Không có' : money(selected.reference_handover_vnd)}
                      </dd>
                    </div>
                    <div>
                      <dt>Tiền quỹ đầu ca thực đếm</dt>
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
                      <dt>Lý do / Ghi chú mở ca</dt>
                      <dd>{selected.opening_note || 'Không có'}</dd>
                    </div>
                    <div>
                      <dt>Tiền mặt kỳ vọng / Thực đếm cuối ca</dt>
                      <dd className="tabular-nums">
                        {money(selected.expected_cash_vnd)} /{' '}
                        {selected.counted_cash_vnd === null ? 'Chưa chốt' : money(selected.counted_cash_vnd)}
                      </dd>
                    </div>
                    <div>
                      <dt>Chuyển khoản QR (ngoài két)</dt>
                      <dd className="tabular-nums">{money(selected.confirmed_qr_vnd)}</dd>
                    </div>
                  </dl>

                  <h3>Nhật ký bàn giao ca ({selected.handovers.length})</h3>
                  {selected.handovers.length === 0 ? (
                    <p className="admin-revenue-caption">Không có lượt bàn giao giữa ca.</p>
                  ) : (
                    <ul>
                      {selected.handovers.map((h, idx) => (
                        <li key={h.handover_id ?? idx}>
                          <strong>
                            {h.from_staff_name_snapshot || 'Ca cũ'} → {h.to_staff_name_snapshot || 'Nhân viên'}
                          </strong>{' '}
                          ({formatDateTimeVn(h.handed_over_at ?? null)}) · Thực đếm{' '}
                          <span className="tabular-nums">{money(h.counted_cash_vnd ?? 0)}</span>
                          {h.note ? ` · "${h.note}"` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          </div>

          <TimekeepingPanel demoMode={demoMode} />

          <section className="admin-section" aria-labelledby="rbac-boundary-heading">
            <div className="admin-section-heading">
              <h2 id="rbac-boundary-heading">
                <Users size={18} strokeWidth={1.75} aria-hidden="true" /> Tài khoản, phân quyền & bảo mật lương
              </h2>
              <span className="admin-status-tag">
                <ShieldCheck size={14} strokeWidth={1.75} aria-hidden="true" /> Quyền truy cập được bảo vệ
              </span>
            </div>
            <p className="admin-revenue-caption">{data.role_boundary_note}</p>
            <dl className="admin-detail-list">
              <div>
                <dt>Quản lý tài khoản nhân viên POS, đổi mật khẩu / mở khóa</dt>
                <dd>Thực hiện trực tiếp trên máy POS bằng tài khoản Quản trị viên (lưu trên máy & ghi nhật ký kiểm tra)</dd>
              </div>
              <div>
                <dt>Quyền xem bảng lương & chi phí cửa hàng</dt>
                <dd>Chỉ Quản trị viên được xem bảng lương và chi phí cửa hàng.</dd>
              </div>
            </dl>
          </section>
        </>
      )}
    </div>
  );
}
