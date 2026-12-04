import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { loadPayrollDrafts, savePayrollDraft, type PayrollDraftConfig } from './api';

const vnd = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;

export function PayrollDraftsPanel({ staff, month, demoMode = false }: {
  staff: readonly { id: string; name: string }[]; month: string; demoMode?: boolean;
}) {
  const [data, setData] = useState<PayrollDraftConfig | null>(null);
  const [loading, setLoading] = useState(!demoMode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [staffId, setStaffId] = useState('');
  const [rate, setRate] = useState('');
  const [effectiveMonth, setEffectiveMonth] = useState(month);
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    if (demoMode) return;
    setLoading(true); setError('');
    try { setData(await loadPayrollDrafts()); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Không tải được đơn giá nháp.'); }
    finally { setLoading(false); }
  }, [demoMode]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { setEffectiveMonth(month); setStaffId(''); setRate(''); setNote(''); }, [month]);

  function chooseStaff(id: string) {
    setStaffId(id); setError(''); setNotice('');
    const current = data?.rates.find((item) => item.staff_id === id && item.effective_month === month);
    setRate(current ? String(current.hourly_rate_vnd) : '');
    setEffectiveMonth(current?.effective_month ?? month);
    setNote(current?.note ?? '');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedRate = Number(rate);
    if (!staff.some((item) => item.id === staffId) || !Number.isSafeInteger(parsedRate) ||
        parsedRate < 1 || parsedRate > 10_000_000 || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(effectiveMonth) || note.length > 500) {
      setError('Chọn nhân viên trong bảng công và nhập đơn giá theo giờ, tháng hiệu lực hợp lệ.'); return;
    }
    setSaving(true); setError(''); setNotice('');
    try {
      await savePayrollDraft(staffId, { hourly_rate_vnd: parsedRate, effective_month: effectiveMonth,
        note: note.trim() });
      await refresh(); setNotice('Đã lưu đơn giá nháp; chưa tính hoặc ghi nhận lương.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Không lưu được đơn giá nháp.'); }
    finally { setSaving(false); }
  }

  return <section className="admin-section" aria-labelledby="payroll-drafts-heading">
    <div className="admin-section-heading"><h2 id="payroll-drafts-heading">Đơn giá lương nháp</h2>
      <button type="button" className="admin-secondary-button" onClick={() => void refresh()} disabled={demoMode || loading || saving}><RefreshCw size={16} aria-hidden="true" /> Tải lại</button>
    </div>
    <div className="admin-notice" role="status"><AlertTriangle size={18} aria-hidden="true" /><div>
      <strong>Chưa tính bảng lương</strong><p>Giờ trực từ POS chỉ để đối chiếu. Đơn giá dưới đây chưa áp vào chi phí hoặc “lương thực nhận” trên bảng chi phí mẫu; cần chốt quy tắc tăng ca, nghỉ và làm tròn.</p>
    </div></div>
    {demoMode ? <p className="admin-table-state">Đăng nhập Admin trên Cloud để lưu đơn giá nháp.</p> : <>
      {loading && <p role="status" className="admin-table-state">Đang tải đơn giá nháp…</p>}
      {error && <p role="alert" className="admin-form-error">{error}</p>}
      {notice && <p role="status" aria-live="polite">{notice}</p>}
      {data && <>
        {data.rates.length === 0 ? <p className="admin-table-state">Chưa có đơn giá nháp. Chọn một nhân viên trong tháng để bắt đầu.</p> :
          <div className="admin-table-scroll"><table className="admin-menu-table"><thead><tr>
            <th scope="col">Mã nhân viên</th><th scope="col">Đơn giá/giờ</th><th scope="col">Tháng hiệu lực</th><th scope="col">Trạng thái</th>
          </tr></thead><tbody>{data.rates.map((item) => <tr key={`${item.staff_id}:${item.effective_month}`}>
            <td>{item.staff_id}</td><td data-label="Đơn giá/giờ" className="tabular-nums">{vnd(item.hourly_rate_vnd)}</td>
            <td data-label="Tháng hiệu lực">{item.effective_month}</td><td data-label="Trạng thái">Nháp · chưa áp dụng</td>
          </tr>)}</tbody></table></div>}
        <form className="inventory-drafts-form" onSubmit={(event) => void submit(event)}>
          <div className="admin-form-grid">
            <div><label htmlFor="payroll-staff">Nhân viên trong bảng công</label><select id="payroll-staff" name="payroll_staff" value={staffId} onChange={(e) => chooseStaff(e.target.value)} required><option value="">— Chọn nhân viên —</option>{staff.map((item) => <option key={item.id} value={item.id}>{item.name || item.id} ({item.id})</option>)}</select></div>
            <div><label htmlFor="payroll-rate">Đơn giá một giờ (₫)</label><input id="payroll-rate" name="payroll_rate" inputMode="numeric" autoComplete="off" value={rate} onChange={(e) => setRate(e.target.value)} required /></div>
            <div><label htmlFor="payroll-month">Tháng hiệu lực</label><input id="payroll-month" name="payroll_month" type="month" min="2000-01" max="2099-12" autoComplete="off" value={effectiveMonth} onChange={(e) => setEffectiveMonth(e.target.value)} required /></div>
            <div><label htmlFor="payroll-note">Ghi chú đối chiếu</label><input id="payroll-note" name="payroll_note" autoComplete="off" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>
          <div className="admin-form-actions"><button type="submit" className="admin-primary-button" disabled={saving || staff.length === 0}>{saving ? 'Đang lưu…' : 'Lưu đơn giá nháp'}</button></div>
        </form>
      </>}
    </>}
  </section>;
}
