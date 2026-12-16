import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Gift, RefreshCw } from 'lucide-react';
import { loadPromotionDrafts, savePromotionDraft, type PromotionDraft, type PromotionDraftConfig } from './api';

const vnd = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
function percentageBasisPoints(raw: string): number | null {
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(raw.trim())) return null;
  const [whole, fraction = ''] = raw.trim().replace(',', '.').split('.');
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return value > 0 && value <= 10000 ? value : null;
}

export function PromotionDraftsPanel({ demoMode = false }: { demoMode?: boolean }) {
  const [data, setData] = useState<PromotionDraftConfig | null>(null);
  const [loading, setLoading] = useState(!demoMode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<PromotionDraft['discount_kind']>('PERCENT');
  const [value, setValue] = useState('');
  const [cap, setCap] = useState('');

  const refresh = useCallback(async () => {
    if (demoMode) return;
    setLoading(true); setError('');
    try { setData(await loadPromotionDrafts()); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Không tải được ưu đãi.'); }
    finally { setLoading(false); }
  }, [demoMode]);
  useEffect(() => { void refresh(); }, [refresh]);

  function edit(item: PromotionDraft) {
    setEditingId(item.promotion_id); setCode(item.code); setTitle(item.title);
    setKind(item.discount_kind);
    setValue(item.discount_kind === 'PERCENT' ? String(item.discount_value / 100) : String(item.discount_value));
    setCap(item.max_discount_vnd === null ? '' : String(item.max_discount_vnd));
    setError(''); setNotice('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const discountValue = kind === 'PERCENT' ? percentageBasisPoints(value) : Number(value);
    const maxDiscount = cap.trim() === '' ? null : Number(cap);
    if (!/^[A-Z0-9_-]{4,24}$/.test(code.trim().toUpperCase()) || !title.trim() ||
        discountValue === null || !Number.isSafeInteger(discountValue) || discountValue <= 0 ||
        (kind === 'FIXED' && discountValue > 1_000_000_000) ||
        (maxDiscount !== null && (!Number.isSafeInteger(maxDiscount) || maxDiscount <= 0 || maxDiscount > 1_000_000_000))) {
      setError('Nhập mã 4–24 ký tự, tên và mức giảm hợp lệ; phần trăm tối đa 100%.'); return;
    }
    setSaving(true); setError(''); setNotice('');
    try {
      await savePromotionDraft({ code: code.trim().toUpperCase(), title: title.trim(),
        discount_kind: kind, discount_value: discountValue, max_discount_vnd: kind === 'PERCENT' ? maxDiscount : null },
      editingId ?? undefined);
      setEditingId(null); setCode(''); setTitle(''); setValue(''); setCap('');
      await refresh(); setNotice('Đã lưu ưu đãi nháp. POS chưa áp mã này khi thanh toán.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Không lưu được ưu đãi.'); }
    finally { setSaving(false); }
  }

  return <div className="admin-stack">
    <div className="admin-notice" role="status"><AlertTriangle size={18} aria-hidden="true" /><div>
      <strong>Ưu đãi chưa được áp dụng khi bán</strong>
      <p>Chốt điều kiện, hạn mức giảm cho nhân viên và cách xử lý hoàn tiền trước khi bật. Tích điểm theo số điện thoại nằm ở mục Khách hàng.</p>
    </div></div>
    <section className="admin-section" aria-labelledby="promotions-heading">
      <div className="admin-section-heading"><h2 id="promotions-heading"><Gift size={18} aria-hidden="true" /> Mã giảm giá nháp</h2>
        <button type="button" className="admin-secondary-button" onClick={() => void refresh()} disabled={demoMode || loading || saving}><RefreshCw size={16} aria-hidden="true" /> Tải lại</button>
      </div>
      {demoMode ? <p className="admin-table-state">Chế độ mẫu chỉ cho xem giao diện. Đăng nhập Admin trên Cloud để lưu ưu đãi.</p> : <>
        {loading && <p role="status" className="admin-table-state">Đang tải ưu đãi nháp…</p>}
        {error && <p role="alert" className="admin-form-error">{error}</p>}
        {notice && <p role="status" aria-live="polite">{notice}</p>}
        {data && <>
          {data.promotions.length === 0 ? <p className="admin-table-state">Chưa có mã nháp. Tạo mã đầu tiên ở biểu mẫu bên dưới.</p> :
            <div className="admin-table-scroll"><table className="admin-menu-table"><thead><tr>
              <th scope="col">Mã & tên</th><th scope="col">Mức giảm</th><th scope="col">Giới hạn</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th>
            </tr></thead><tbody>{data.promotions.map((item) => <tr key={item.promotion_id}>
              <td><strong>{item.title}</strong><code>{item.code}</code></td>
              <td data-label="Mức giảm" className="tabular-nums">{item.discount_kind === 'PERCENT' ? `${item.discount_value / 100}%` : vnd(item.discount_value)}</td>
              <td data-label="Giới hạn">{item.max_discount_vnd === null ? '—' : vnd(item.max_discount_vnd)}</td>
              <td data-label="Trạng thái">Nháp · chưa áp dụng</td>
              <td data-label="Thao tác"><button type="button" className="admin-secondary-button" onClick={() => edit(item)}>Sửa</button></td>
            </tr>)}</tbody></table></div>}
          <form className="inventory-drafts-form" onSubmit={(event) => void submit(event)}>
            <h3>{editingId ? 'Sửa mã giảm giá' : 'Tạo mã giảm giá nháp'}</h3>
            <div className="admin-form-grid">
              <div><label htmlFor="promo-code">Mã ưu đãi</label><input id="promo-code" name="promotion_code" autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} maxLength={24} required /></div>
              <div><label htmlFor="promo-title">Tên ưu đãi</label><input id="promo-title" name="promotion_title" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} required /></div>
              <div><label htmlFor="promo-kind">Loại giảm</label><select id="promo-kind" name="promotion_kind" value={kind} onChange={(e) => { setKind(e.target.value as PromotionDraft['discount_kind']); setValue(''); setCap(''); }}><option value="PERCENT">Theo phần trăm</option><option value="FIXED">Theo số tiền</option></select></div>
              <div><label htmlFor="promo-value">{kind === 'PERCENT' ? 'Mức giảm (%)' : 'Mức giảm (₫)'}</label><input id="promo-value" name="promotion_value" inputMode="decimal" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} required /></div>
              {kind === 'PERCENT' && <div><label htmlFor="promo-cap">Giảm tối đa (₫, để trống nếu chưa chốt)</label><input id="promo-cap" name="promotion_cap" inputMode="numeric" autoComplete="off" value={cap} onChange={(e) => setCap(e.target.value)} /></div>}
            </div>
            <div className="admin-form-actions">
              {editingId && <button type="button" className="admin-secondary-button" onClick={() => { setEditingId(null); setCode(''); setTitle(''); setValue(''); setCap(''); }}>Hủy sửa</button>}
              <button type="submit" className="admin-primary-button" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu mã nháp'}</button>
            </div>
          </form>
        </>}
      </>}
    </section>
  </div>;
}
