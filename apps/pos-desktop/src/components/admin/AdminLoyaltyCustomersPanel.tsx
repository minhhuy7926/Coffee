import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, EyeOff, LogOut, Search } from 'lucide-react';
import {
  CloudAdminTablesError, tauriCloudAdminTablesService,
  type CloudAdminStatusDto, type CloudCustomerService, type LoyaltyCustomerDetail,
  type LoyaltyCustomerRow, type LoyaltyAdjustment,
} from '../../data/tables/cloudAdminTablesService';
import { Alert, Button, Dialog, Input } from '../ui';
import './adminLoyaltyCustomers.css';

const pageSize = 6;
const kinds = {
  EARN: 'Tích điểm', REDEEM: 'Đổi điểm', REVERSE: 'Thu hồi điểm',
  REDEEM_REVERSE: 'Hoàn điểm', ADJUST: 'Điều chỉnh', EXPIRE: 'Hết hạn',
};
const date = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh',
});
const signed = new Intl.NumberFormat('vi-VN', { signDisplay: 'always' });
function message(e: unknown) {
  if (!(e instanceof CloudAdminTablesError)) return 'Không tải được dữ liệu. Vui lòng thử lại.';
  if (e.kind === 'NETWORK') return 'Chưa kết nối được Cloud. Kiểm tra mạng rồi thử lại.';
  return e.message;
}

// last_activity_epoch also counts manual adjustments. Only use order-linked entries.
function lastPurchase(detail: LoyaltyCustomerDetail) {
  const times = detail.ledger.filter(e => e.order_id && (e.kind === 'EARN' || e.kind === 'REDEEM'))
    .map(e => e.occurred_at_epoch);
  return times.length ? date.format(Math.max(...times) * 1000) : '—';
}

type Props = { service?: CloudCustomerService };
type Access = { service: CloudCustomerService; onError: (e: unknown) => void };

export function AdminLoyaltyCustomersPanel({ service = tauriCloudAdminTablesService }: Props) {
  const [session, setSession] = useState<CloudAdminStatusDto | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const signOut = useCallback((why: string) => {
    setSession({ signed_in: false, username: null, expires_in_seconds: null });
    setError(why);
  }, []);
  useEffect(() => {
    if (!service.available) return;
    let active = true;
    service.status().then(s => { if (active) setSession(s); })
      .catch(e => { if (active) signOut(message(e)); });
    return () => { active = false; };
  }, [service, signOut]);
  useEffect(() => {
    if (!session?.signed_in || session.expires_in_seconds === null) return;
    const timeout = window.setTimeout(() => signOut('Phiên Admin Web đã hết hạn.'),
      Math.max(0, session.expires_in_seconds - 60) * 1000);
    return () => window.clearTimeout(timeout);
  }, [session, signOut]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    form.reset();
    setBusy(true);
    setError('');
    try {
      setSession(await service.login(String(data.get('username')).trim(), String(data.get('password'))));
    } catch (e) { signOut(message(e)); }
    finally { setBusy(false); }
  }
  async function logout() {
    signOut('');
    setBusy(true);
    try { await service.logout(); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  return <div className="dadmin-stack members">
    <div className="dadmin-hero">
      <h1>Khách tích điểm</h1>
      {session?.signed_in && <Button variant="ghost" leadingIcon={<LogOut size={18} />}
        onClick={() => void logout()}>Đăng xuất Cloud</Button>}
    </div>
    {!service.available ? <p>Mở ứng dụng POS để quản lý khách.</p>
      : !session ? <p role="status">Đang kiểm tra phiên Cloud…</p>
      : session.signed_in ? <Directory service={service} onExpired={signOut} />
      : <form className="dadmin-card members-login" onSubmit={e => void login(e)}>
        <h2>Đăng nhập Admin Web</h2>
        {error && <Alert variant="error" title="Chưa đăng nhập" message={error} />}
        <Input label="Tên đăng nhập" name="username" autoComplete="username" required disabled={busy} />
        <Input label="Mật khẩu" name="password" type="password" autoComplete="current-password" required disabled={busy} />
        <Button type="submit" loading={busy}>Đăng nhập</Button>
      </form>}
  </div>;
}

function Directory({ service, onExpired }: { service: CloudCustomerService; onExpired: (s: string) => void }) {
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState({ text: '' });
  const [rows, setRows] = useState<LoyaltyCustomerRow[] | null>(null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState('');
  const onError = useCallback((e: unknown) => {
    if (e instanceof CloudAdminTablesError && ['LOGIN_REQUIRED', 'LOCAL_ADMIN_REQUIRED'].includes(e.kind)) {
      onExpired('Đăng nhập lại để xem danh sách khách.');
    } else setError(message(e));
  }, [onExpired]);
  useEffect(() => {
    if (selected) return;
    let active = true;
    setError('');
    setRows(null);
    service.listCustomers(query.text).then(list => {
      if (!active) return;
      setPage(p => Math.max(0, Math.min(p, Math.ceil(list.length / pageSize) - 1)));
      setRows(list);
    }).catch(e => { if (active) onError(e); });
    return () => { active = false; };
  }, [query, selected, service, onError]);

  if (selected) return <MemberDetail service={service} id={selected} onError={onError}
    error={error} clearError={() => setError('')} back={() => { setRows(null); setSelected(null); setError(''); }} />;
  return <section className="dadmin-card">
    <form className="members-search" onSubmit={e => {
      e.preventDefault();
      setPage(0);
      setQuery({ text: term.trim() });
    }}>
      <Input label="Số điện thoại hoặc tên" autoComplete="off" maxLength={60}
        value={term} onChange={e => setTerm(e.target.value)} />
      <Button type="submit" leadingIcon={<Search size={18} />}>Tìm</Button>
      <Button variant="outline" onClick={() => { setTerm(''); setQuery({ text: '' }); setPage(0); }}>Tất cả</Button>
    </form>
    {error ? <Alert variant="error" title="Chưa tải được danh sách" message={error} />
      : !rows ? <p role="status">Đang tải khách…</p>
      : !rows.length ? <p role="status">{query.text ? 'Không tìm thấy khách.' : 'Chưa có khách tích điểm.'}</p>
      : <>
        <div className="dadmin-table-wrap">
          <table className="dadmin-table members-list" aria-label="Danh sách khách">
            <thead><tr><th>Khách</th><th>SĐT</th><th className="is-num">Điểm</th>
              <th>Lần mua có điểm gần nhất</th><th>Chi tiết</th></tr></thead>
            <tbody>{rows.slice(page * pageSize, (page + 1) * pageSize).map(row =>
              <tr key={row.customer_id}>
                <td>{row.display_name || 'Chưa đặt tên'}</td><td>{row.phone_masked}</td>
                <td className="is-num"><strong>{row.balance.toLocaleString('vi-VN')}</strong></td>
                <td>{row.entry_count ? <PurchaseDate row={row} service={service} onExpired={onExpired} /> : '—'}</td>
                <td><Button variant="outline" aria-label={'Xem ' + (row.display_name || row.phone_masked)}
                  onClick={() => setSelected(row.customer_id)}>Xem</Button></td>
              </tr>)}</tbody>
          </table>
        </div>
        <div className="members-bar">
          <small>{rows.length === 50 ? '50 kết quả đầu · Tìm cụ thể hơn để thu hẹp' : rows.length + ' khách'}</small>
          {rows.length > pageSize && <div className="dadmin-inline-actions">
            <Button aria-label="Trang trước" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
            {page + 1} / {Math.ceil(rows.length / pageSize)}
            <Button aria-label="Trang sau" variant="outline" disabled={(page + 1) * pageSize >= rows.length}
              onClick={() => setPage(page + 1)}><ChevronRight /></Button>
          </div>}
        </div>
      </>}
  </section>;
}

function PurchaseDate({ row, service, onExpired }: {
  row: LoyaltyCustomerRow; service: CloudCustomerService; onExpired: (s: string) => void;
}) {
  const [value, setValue] = useState('…');
  useEffect(() => {
    let active = true;
    service.getCustomer(row.customer_id).then(detail => { if (active) setValue(lastPurchase(detail)); })
      .catch(e => {
        if (!active) return;
        if (e instanceof CloudAdminTablesError && ['LOGIN_REQUIRED', 'LOCAL_ADMIN_REQUIRED'].includes(e.kind)) {
          onExpired('Đăng nhập lại để xem khách.');
        } else setValue('Chưa tải được');
      });
    return () => { active = false; };
  }, [row, service, onExpired]);
  return <span title="Dựa trên tối đa 100 giao dịch điểm gần nhất">{value}</span>;
}

function MemberDetail({ service, id, onError, error, clearError, back }: Access & {
  id: string; error: string; clearError: () => void; back: () => void;
}) {
  const [detail, setDetail] = useState<LoyaltyCustomerDetail | null>(null);
  const [phone, setPhone] = useState('');
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [sign, setSign] = useState(1);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState<LoyaltyAdjustment | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const lock = useRef(false);

  useEffect(() => {
    let active = true;
    service.getCustomer(id).then(data => { if (active) setDetail(data); })
      .catch(e => { if (active) onError(e); });
    return () => { active = false; };
  }, [service, id, revision, onError]);

  // Layout effect: the blur listener must exist as soon as the full phone number is on screen.
  // A passive effect runs later, so a blur in that gap left the number visible until the timer.
  useLayoutEffect(() => {
    if (!phone) return;
    const hide = () => setPhone('');
    const timer = window.setTimeout(hide, 30000);
    window.addEventListener('blur', hide);
    return () => { window.clearTimeout(timer); window.removeEventListener('blur', hide); };
  }, [phone]);

  async function reveal() {
    if (phone) { setPhone(''); return; }
    if (busy) return;
    setBusy(true);
    clearError();
    try { setPhone(await service.revealPhone(id)); }
    catch (e) { onError(e); }
    finally { setBusy(false); }
  }

  async function startEdit() {
    if (!detail || busy) return;
    setBusy(true);
    clearError();
    try {
      setEditName(detail.customer.display_name || '');
      setEditPhone(await service.revealPhone(id));
      setEditing(true);
    } catch (e) { onError(e); }
    finally { setBusy(false); }
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (busy || !/^0[35789]\d{8}$/.test(editPhone)) return;
    setBusy(true);
    clearError();
    try {
      const customer = await service.updateCustomer(id, editName.normalize('NFC').trim(), editPhone);
      setDetail(previous => previous ? { ...previous, customer } : previous);
      setPhone('');
      setEditPhone('');
      setEditing(false);
      setNotice('Đã cập nhật thông tin khách.');
    } catch (e) { onError(e); }
    finally { setBusy(false); }
  }

  const clean = reason.normalize('NFC').trim();
  const points = Number(amount) * sign;
  const valid = /^[0-9]{1,6}$/.test(amount) && Math.abs(points) >= 1 && Math.abs(points) <= 100000
    && clean.length >= 5 && clean.length <= 200;
  function review(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    clearError();
    setNotice('');
    setPhone('');
    // A lost response must not turn the same retry into a second adjustment.
    if (!pending || pending.points !== points || pending.reason !== clean) {
      setPending({ customer_id: id, points, reason: clean, idempotency_key: crypto.randomUUID() });
    }
    setConfirm(true);
  }

  async function save() {
    if (!pending || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await service.adjustPoints(pending);
      setNotice((result.status === 'duplicate' ? 'Đã ghi trước đó' : 'Đã cập nhật') +
        ' · Số dư ' + result.balance.toLocaleString('vi-VN') + ' điểm');
      setAmount('');
      setReason('');
      setPending(null);
      setDetail(null);
      setRevision(r => r + 1);
    } catch (e) {
      onError(e);
      if (!(e instanceof CloudAdminTablesError) || ['NETWORK', 'SERVER'].includes(e.kind)) {
        setNotice('Chưa rõ kết quả. Thử lại với cùng số điểm và lý do để tránh ghi hai lần.');
      }
    } finally {
      lock.current = false;
      setBusy(false);
      setConfirm(false);
    }
  }

  return <section className="dadmin-card">
    <div className="members-bar">
      <Button variant="ghost" disabled={busy} leadingIcon={<ArrowLeft size={18} />} onClick={back}>Danh sách</Button>
      {detail && <strong className="members-balance">{detail.balance.toLocaleString('vi-VN')} điểm</strong>}
    </div>
    {notice && <div role="status">{notice}</div>}
    {error && <Alert variant="error" title="Chưa hoàn tất" message={error} />}
    {!detail ? error ? <Button variant="outline" onClick={() => { clearError(); setRevision(r => r + 1); }}>Tải lại</Button>
      : <p role="status">Đang tải lịch sử…</p> : <>
      <div className="members-bar">
        <h2>{detail.customer.display_name || 'Chưa đặt tên'}</h2>
        <div className="dadmin-inline-actions">
          <span>{phone || detail.customer.phone_masked}</span>
          <Button disabled={busy} variant="outline" onClick={() => void startEdit()}>Sửa thông tin</Button>
          <Button disabled={busy} variant="outline" leadingIcon={phone ? <EyeOff size={18} /> : <Eye size={18} />}
            onClick={() => void reveal()}>{phone ? 'Ẩn SĐT' : 'Hiện SĐT'}</Button>
        </div>
      </div>
      {editing && <form className="members-edit" onSubmit={e => void saveEdit(e)}>
        <Input label="Tên khách" value={editName} maxLength={60} disabled={busy}
          onChange={e => setEditName(e.target.value)} />
        <Input label="Số điện thoại" value={editPhone} inputMode="tel" autoComplete="off" required
          maxLength={10} disabled={busy} onChange={e => setEditPhone(e.target.value)} />
        <Button type="submit" disabled={busy || !/^0[35789]\d{8}$/.test(editPhone)}>Lưu thông tin</Button>
        <Button variant="ghost" disabled={busy} onClick={() => { setEditing(false); setEditPhone(''); }}>Hủy</Button>
      </form>}
      <form className="members-adjust" onSubmit={review}>
        <div role="group" aria-label="Loại điều chỉnh">
          {[1, -1].map(s => <Button key={s} variant={sign === s ? 'primary' : 'outline'}
            aria-pressed={sign === s} disabled={busy} onClick={() => setSign(s)}>{s === 1 ? 'Cộng' : 'Trừ'}</Button>)}
        </div>
        <Input label="Số điểm" inputMode="numeric" placeholder="1 – 100.000" required value={amount}
          disabled={busy} onChange={e => setAmount(e.target.value)} />
        <Input label="Lý do" placeholder="5 – 200 ký tự" autoComplete="off" required
          maxLength={200} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} />
        <Button type="submit" disabled={busy || !valid}>Điều chỉnh</Button>
      </form>
      <h2>Lịch sử điểm</h2>
      {!detail.ledger.length ? <p>Chưa có giao dịch điểm.</p> : <div className="dadmin-table-wrap">
        <table className="dadmin-table" aria-label="Lịch sử điểm">
          <thead><tr><th>Thời gian</th><th>Giao dịch</th><th>Đơn / Lý do</th><th className="is-num">Điểm</th></tr></thead>
          <tbody>{detail.ledger.map(entry => <tr key={entry.entry_id}>
            <td>{date.format(entry.occurred_at_epoch * 1000)}</td>
            <td>{kinds[entry.kind] ?? entry.kind}</td><td>{entry.reason || entry.order_id || '—'}</td>
            <td className={'is-num ' + (entry.points < 0 ? 'members-debit' : 'members-credit')}>{signed.format(entry.points)}</td>
          </tr>)}</tbody>
        </table>
        {detail.ledger.length === 100 && <small>100 giao dịch gần nhất</small>}
      </div>}
      <Dialog open={confirm} busy={busy} title={'Xác nhận ' + (points < 0 ? 'trừ ' : 'cộng ') +
        Math.abs(points).toLocaleString('vi-VN') + ' điểm?'}
        description={(detail.customer.display_name || 'Khách') + ' · ' + detail.customer.phone_masked}
        onClose={() => setConfirm(false)}
        secondaryAction={{ label: 'Hủy', onClick: () => setConfirm(false), disabled: busy }}
        primaryAction={{ label: 'Xác nhận', variant: points < 0 ? 'destructive' : 'primary',
          onClick: () => void save(), loading: busy }}>
        <p className="members-reason">{clean}</p>
      </Dialog>
    </>}
  </section>;
}
