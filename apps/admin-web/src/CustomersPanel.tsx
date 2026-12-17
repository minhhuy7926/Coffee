import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Eye, Pencil, RefreshCw, Search, Settings2, Star, UserRound } from 'lucide-react';
import {
  adjustLoyaltyPoints,
  loadLoyaltyCustomer,
  loadLoyaltyRules,
  revealLoyaltyPhone,
  saveLoyaltyRules,
  searchLoyaltyCustomers,
  updateLoyaltyCustomer,
  type LoyaltyCustomerDetail,
  type LoyaltyCustomerSummary,
  type LoyaltyEntryKind,
  type LoyaltyRule,
  type LoyaltyRuleInput,
} from './api';
import { BottomSheet } from './components/BottomSheet';

const vnd = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const points = (value: number) => new Intl.NumberFormat('vi-VN').format(value);
const signed = (value: number) => `${value > 0 ? '+' : '−'}${points(Math.abs(value))}`;
const dateTime = (epoch: number) =>
  new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(epoch * 1000));

const KIND_LABEL: Record<LoyaltyEntryKind, string> = {
  EARN: 'Tích điểm',
  REVERSE: 'Trừ do hoàn tiền',
  REDEEM: 'Đổi điểm',
  REDEEM_REVERSE: 'Trả lại điểm đã đổi',
  ADJUST: 'Điều chỉnh',
  EXPIRE: 'Hết hạn',
};

// Owner-approved defaults (rule B, redeem up to 100% of the bill). Saved only when the admin presses Save.
const APPROVED_DEFAULT: LoyaltyRuleInput = {
  earn_unit_vnd: 10_000,
  point_value_vnd: 500,
  min_redeem_points: 20,
  max_redeem_percent: 100,
  expiry_months: 12,
};

const DEMO_CUSTOMERS: readonly LoyaltyCustomerSummary[] = [
  { customer_id: 'demo-cust-0001', phone_masked: '09•• ••• 123', display_name: 'Khách mẫu A', balance: 46, entry_count: 7, last_activity_epoch: 1797400000 },
  { customer_id: 'demo-cust-0002', phone_masked: '03•• ••• 908', display_name: null, balance: 8, entry_count: 1, last_activity_epoch: 1797300000 },
];
const DEMO_DETAIL: LoyaltyCustomerDetail = {
  customer: { customer_id: 'demo-cust-0001', phone_masked: '09•• ••• 123', display_name: 'Khách mẫu A', marketing_consent: false, created_at_epoch: 1796000000 },
  balance: 46,
  earned: 66,
  redeemed: 20,
  balance_value_vnd: 23_000,
  ledger: [
    { entry_id: 'd1', kind: 'EARN', points: 8, order_id: 'ORD-0412', reason: null, occurred_at_epoch: 1797400000 },
    { entry_id: 'd2', kind: 'REDEEM', points: -20, order_id: 'ORD-0398', reason: null, occurred_at_epoch: 1797200000 },
    { entry_id: 'd3', kind: 'ADJUST', points: 5, order_id: null, reason: 'Bù điểm đơn mất mạng', occurred_at_epoch: 1797100000 },
  ],
};

function ruleSummary(rule: LoyaltyRule | LoyaltyRuleInput): string {
  return `1 điểm cho mỗi ${vnd(rule.earn_unit_vnd)} · 1 điểm = ${vnd(rule.point_value_vnd)} · đổi từ ${points(rule.min_redeem_points)} điểm · tối đa ${rule.max_redeem_percent}% hóa đơn · hết hạn sau ${rule.expiry_months} tháng`;
}

export function CustomersPanel({
  demoMode = false,
  autoFocusSearch = false,
}: {
  demoMode?: boolean;
  autoFocusSearch?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState<readonly LoyaltyCustomerSummary[] | null>(demoMode ? DEMO_CUSTOMERS : null);
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!autoFocusSearch || demoMode) return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [autoFocusSearch, demoMode]);

  const search = useCallback(
    async (text: string) => {
      if (demoMode) return;
      setLoading(true);
      setError('');
      try {
        const result = await searchLoyaltyCustomers(text);
        setCustomers(result.customers);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'Không tải được khách hàng.');
      } finally {
        setLoading(false);
      }
    },
    [demoMode],
  );

  useEffect(() => {
    void search('');
  }, [search]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSelectedId(null);
    void search(query);
  }

  return (
    <div className="admin-stack">
      <section className="admin-section" aria-labelledby="customers-heading">
        <div className="admin-section-heading">
          <h2 id="customers-heading">
            <UserRound size={18} strokeWidth={1.75} aria-hidden="true" /> Khách hàng tích điểm
          </h2>
          <button
            type="button"
            className="admin-secondary-button admin-icon-button"
            aria-label="Tải lại"
            onClick={() => void search(query)}
            disabled={demoMode || loading}
          >
            <RefreshCw size={17} strokeWidth={1.75} className={loading ? 'admin-spin' : undefined} aria-hidden="true" />
          </button>
        </div>

        <form className="loyalty-search" role="search" onSubmit={submitSearch}>
          <label htmlFor="loyalty-search-input" className="loyalty-visually-hidden">
            Tìm theo số điện thoại hoặc tên
          </label>
          <input
            ref={searchInputRef}
            id="loyalty-search-input"
            type="search"
            name="loyalty_search"
            autoComplete="off"
            spellCheck={false}
            placeholder="Số điện thoại hoặc tên khách…"
            value={query}
            maxLength={60}
            onChange={(event) => setQuery(event.target.value)}
            disabled={demoMode}
          />
          <button type="submit" className="admin-primary-button" disabled={demoMode || loading}>
            <Search size={16} strokeWidth={1.75} aria-hidden="true" /> Tìm
          </button>
        </form>

        {loading && <p role="status" className="admin-table-state">Đang tải khách hàng…</p>}
        {error && (
          <p role="alert" className="admin-form-error">
            <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
        {!loading && !error && customers && customers.length === 0 && (
          <p className="admin-table-state">
            {query.trim() ? 'Không có khách nào khớp.' : 'Chưa có khách tích điểm.'}
          </p>
        )}
        {customers && customers.length > 0 && (
          <div className="admin-table-scroll">
            <table className="admin-menu-table loyalty-table">
              <thead>
                <tr>
                  <th scope="col">Khách</th>
                  <th scope="col" className="loyalty-num">Điểm hiện có</th>
                  <th scope="col">Hoạt động gần nhất</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((item) => (
                  <tr key={item.customer_id} aria-selected={item.customer_id === selectedId}>
                    <td>
                      <strong>{item.display_name ?? 'Chưa có tên'}</strong>
                      <span className="loyalty-phone tabular-nums">{item.phone_masked}</span>
                    </td>
                    <td
                      data-label="Điểm hiện có"
                      className={`loyalty-num tabular-nums${item.balance < 0 ? ' loyalty-negative' : ''}`}
                    >
                      {points(item.balance)}
                    </td>
                    <td data-label="Gần nhất">{dateTime(item.last_activity_epoch)}</td>
                    <td data-label="Thao tác">
                      <button
                        type="button"
                        className="admin-table-action"
                        aria-pressed={item.customer_id === selectedId}
                        onClick={() => setSelectedId(item.customer_id === selectedId ? null : item.customer_id)}
                      >
                        Xem lịch sử
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <BottomSheet
        open={Boolean(selectedId)}
        title="Hồ sơ khách hàng"
        onClose={() => setSelectedId(null)}
      >
        {selectedId && (
          <CustomerDetail
            key={selectedId}
            customerId={selectedId}
            demoMode={demoMode}
            onChanged={() => void search(query)}
          />
        )}
      </BottomSheet>
    </div>
  );
}

export function LoyaltyRulesPanel({ demoMode = false }: { demoMode?: boolean }) {
  const [rule, setRule] = useState<LoyaltyRule | null>(null);
  const [loaded, setLoaded] = useState(demoMode);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (demoMode) return;
    setLoaded(false);
    setError('');
    try {
      const result = await loadLoyaltyRules();
      setRule(result.active);
      setLoaded(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không tải được quy tắc tích điểm.');
    }
  }, [demoMode]);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <div className="admin-stack">
      {error ? (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="admin-secondary-button" onClick={() => void refresh()}>
            Thử lại
          </button>
        </div>
      ) : (
        <LoyaltyRulesSection
          demoMode={demoMode}
          loaded={loaded}
          rule={demoMode ? APPROVED_DEFAULT : rule}
          onSaved={setRule}
        />
      )}
    </div>
  );
}

function LoyaltyRulesSection({
  demoMode,
  loaded,
  rule,
  onSaved,
}: {
  demoMode: boolean;
  loaded: boolean;
  rule: LoyaltyRule | LoyaltyRuleInput | null;
  onSaved: (rule: LoyaltyRule) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<keyof LoyaltyRuleInput, string>>(() => toForm(rule ?? APPROVED_DEFAULT));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!editing) setForm(toForm(rule ?? APPROVED_DEFAULT));
  }, [rule, editing]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = (key: keyof LoyaltyRuleInput) => Number(form[key].replace(/[.\s]/g, ''));
    const input: LoyaltyRuleInput = {
      earn_unit_vnd: value('earn_unit_vnd'),
      point_value_vnd: value('point_value_vnd'),
      min_redeem_points: value('min_redeem_points'),
      max_redeem_percent: value('max_redeem_percent'),
      expiry_months: value('expiry_months'),
    };
    const ok =
      Number.isSafeInteger(input.earn_unit_vnd) &&
      input.earn_unit_vnd >= 1000 &&
      input.earn_unit_vnd <= 1_000_000 &&
      Number.isSafeInteger(input.point_value_vnd) &&
      input.point_value_vnd >= 1 &&
      input.point_value_vnd <= 100_000 &&
      Number.isSafeInteger(input.min_redeem_points) &&
      input.min_redeem_points >= 1 &&
      Number.isSafeInteger(input.max_redeem_percent) &&
      input.max_redeem_percent >= 0 &&
      input.max_redeem_percent <= 100 &&
      Number.isSafeInteger(input.expiry_months) &&
      input.expiry_months >= 0 &&
      input.expiry_months <= 60;
    if (!ok) {
      setError('Kiểm tra lại: mức tích từ 1.000 ₫, giá trị điểm từ 1 ₫, tối đa 0–100%, hết hạn 0–60 tháng.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      onSaved(await saveLoyaltyRules(input));
      setEditing(false);
      setNotice('Đã lưu quy tắc.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không lưu được quy tắc.');
    } finally {
      setSaving(false);
    }
  }

  const field = (key: keyof LoyaltyRuleInput, label: string) => (
    <div>
      <label htmlFor={`loyalty-rule-${key}`}>{label}</label>
      <input
        id={`loyalty-rule-${key}`}
        name={`loyalty_${key}`}
        inputMode="numeric"
        autoComplete="off"
        className="tabular-nums"
        value={form[key]}
        onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))}
        required
      />
    </div>
  );

  return (
    <section className="admin-section" aria-labelledby="loyalty-rules-heading">
      <div className="admin-section-heading">
        <h2 id="loyalty-rules-heading">
          <Settings2 size={18} strokeWidth={1.75} aria-hidden="true" /> Quy tắc tích điểm
        </h2>
        {loaded && (
          <button
            type="button"
            className="admin-secondary-button"
            disabled={demoMode}
            onClick={() => {
              setEditing(true);
              setNotice('');
              setError('');
            }}
          >
            {rule && !demoMode ? 'Đổi quy tắc' : 'Thiết lập quy tắc'}
          </button>
        )}
      </div>

      {!loaded && <p role="status" className="admin-table-state">Đang tải quy tắc…</p>}
      {loaded && rule && <p className="loyalty-rule-summary tabular-nums">{ruleSummary(rule)}</p>}
      {loaded && !rule && (
        <div className="admin-notice admin-notice--compact" role="status">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          <div>
            <strong>Chưa bật tích điểm</strong>
          </div>
        </div>
      )}
      {notice && <p className="admin-inline-success" role="status" aria-live="polite">{notice}</p>}

      <BottomSheet
        open={editing}
        title="Quy tắc tích điểm"
        onClose={() => {
          setEditing(false);
          setError('');
        }}
      >
        <form className="admin-cloud-setup-form" onSubmit={(event) => void submit(event)}>
          <div className="admin-form-grid">
            {field('earn_unit_vnd', 'Số tiền để được 1 điểm (₫)')}
            {field('point_value_vnd', 'Giá trị 1 điểm khi đổi (₫)')}
            {field('min_redeem_points', 'Đổi tối thiểu (điểm)')}
            {field('max_redeem_percent', 'Trả tối đa bằng điểm (% hóa đơn)')}
            {field('expiry_months', 'Hết hạn sau (tháng)')}
          </div>
          {error && <p role="alert" className="admin-form-error">{error}</p>}
          <div className="admin-form-actions">
            <button
              type="button"
              className="admin-secondary-button"
              onClick={() => {
                setEditing(false);
                setError('');
              }}
              disabled={saving}
            >
              Hủy
            </button>
            <button type="submit" className="admin-primary-button" disabled={saving} aria-busy={saving}>
              {saving ? 'Đang lưu…' : 'Lưu quy tắc'}
            </button>
          </div>
        </form>
      </BottomSheet>
    </section>
  );
}

function toForm(rule: LoyaltyRuleInput): Record<keyof LoyaltyRuleInput, string> {
  return {
    earn_unit_vnd: String(rule.earn_unit_vnd),
    point_value_vnd: String(rule.point_value_vnd),
    min_redeem_points: String(rule.min_redeem_points),
    max_redeem_percent: String(rule.max_redeem_percent),
    expiry_months: String(rule.expiry_months),
  };
}

function CustomerDetail({
  customerId,
  demoMode,
  onChanged,
}: {
  customerId: string;
  demoMode: boolean;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<LoyaltyCustomerDetail | null>(demoMode ? DEMO_DETAIL : null);
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState('');
  const [phone, setPhone] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [direction, setDirection] = useState<'add' | 'subtract'>('add');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [adjustKey, setAdjustKey] = useState(() => crypto.randomUUID());
  const [pendingAdjustment, setPendingAdjustment] = useState<Parameters<typeof adjustLoyaltyPoints>[0] | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingProfile, setEditingProfile] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editLoadingPhone, setEditLoadingPhone] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const submitLockRef = useRef(false);

  const load = useCallback(async () => {
    if (demoMode) return;
    setLoading(true);
    setError('');
    try {
      setDetail(await loadLoyaltyCustomer(customerId));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không tải được hồ sơ khách.');
    } finally {
      setLoading(false);
    }
  }, [customerId, demoMode]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!confirmOpen || saving) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setConfirmOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirmOpen, saving]);

  async function reveal() {
    setRevealing(true);
    setError('');
    try {
      setPhone(await revealLoyaltyPhone(customerId));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không xem được số điện thoại.');
    } finally {
      setRevealing(false);
    }
  }

  function reviewAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || submitLockRef.current) return;
    const value = Number(amount.replace(/[.\s]/g, ''));
    const trimmed = reason.trim();
    if (!Number.isSafeInteger(value) || value <= 0 || value > 100_000) {
      setFormError('Nhập số điểm từ 1 đến 100.000.');
      return;
    }
    if (trimmed.length < 5 || trimmed.length > 200) {
      setFormError('Nhập lý do điều chỉnh (từ 5 đến 200 ký tự).');
      return;
    }
    const delta = direction === 'add' ? value : -value;
    const idempotencyKey =
      pendingAdjustment &&
      pendingAdjustment.customer_id === customerId &&
      pendingAdjustment.points === delta &&
      pendingAdjustment.reason === trimmed
        ? pendingAdjustment.idempotency_key
        : adjustKey;
    setFormError('');
    setNotice('');
    setPendingAdjustment({
      customer_id: customerId,
      points: delta,
      reason: trimmed,
      idempotency_key: idempotencyKey,
    });
    setConfirmOpen(true);
  }

  async function confirmAdjustment() {
    if (!pendingAdjustment || saving || submitLockRef.current) return;
    submitLockRef.current = true;
    setSaving(true);
    setFormError('');
    setNotice('');
    try {
      const balance = await adjustLoyaltyPoints(pendingAdjustment);
      setAmount('');
      setReason('');
      setPendingAdjustment(null);
      setConfirmOpen(false);
      setAdjustKey(crypto.randomUUID());
      setNotice(`Đã ghi điều chỉnh. Điểm hiện có: ${points(balance)}.`);
      await load();
      onChanged();
    } catch (failure) {
      setConfirmOpen(false);
      setFormError(failure instanceof Error ? failure.message : 'Không điều chỉnh được điểm.');
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  }

  async function startEditingProfile() {
    if (!detail || demoMode) return;
    setEditError('');
    setNotice('');
    setEditName(detail.customer.display_name ?? '');
    setEditingProfile(true);
    if (phone) {
      setEditPhone(phone);
      return;
    }
    setEditLoadingPhone(true);
    try {
      const revealed = await revealLoyaltyPhone(customerId);
      setPhone(revealed);
      setEditPhone(revealed);
    } catch {
      setEditPhone('');
    } finally {
      setEditLoadingPhone(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || editSaving || demoMode) return;
    const trimmedName = editName.trim();
    const compactPhone = editPhone.replace(/[\s.()-]/g, '');
    const normalizedLocal = /^\+84\d{9}$/.test(compactPhone)
      ? `0${compactPhone.slice(3)}`
      : /^84\d{9}$/.test(compactPhone)
        ? `0${compactPhone.slice(2)}`
        : compactPhone;
    if (trimmedName.length > 60) {
      setEditError('Tên khách hàng tối đa 60 ký tự.');
      return;
    }
    if (!/^0[35789]\d{8}$/.test(normalizedLocal)) {
      setEditError('Nhập số điện thoại di động Việt Nam hợp lệ (10 số, vd: 0901234567).');
      return;
    }
    setEditSaving(true);
    setEditError('');
    setNotice('');
    try {
      const updated = await updateLoyaltyCustomer(customerId, trimmedName, normalizedLocal);
      setPhone(normalizedLocal);
      setDetail((current) =>
        current
          ? {
              ...current,
              customer: {
                ...current.customer,
                display_name: updated.display_name,
                phone_masked: updated.phone_masked,
              },
            }
          : current,
      );
      setEditingProfile(false);
      setNotice('Đã cập nhật thông tin khách hàng.');
      onChanged();
    } catch (failure) {
      setEditError(failure instanceof Error ? failure.message : 'Không cập nhật được thông tin khách.');
    } finally {
      setEditSaving(false);
    }
  }

  return (
    <div className="loyalty-detail" aria-busy={loading}>
      {loading && <p role="status" className="admin-table-state">Đang tải hồ sơ…</p>}
      {error && <p role="alert" className="admin-form-error">{error}</p>}
      {detail && (
        <>
          <div className="loyalty-card">
            <div className="loyalty-card__row">
              <span className="loyalty-card__label">
                <Star size={14} strokeWidth={1.75} aria-hidden="true" /> {detail.customer.display_name ?? 'Khách hàng'}
              </span>
              <span className="tabular-nums">{phone ?? detail.customer.phone_masked}</span>
              <div className="admin-inline-actions">
                {!phone && (
                  <button
                    type="button"
                    className="loyalty-card__reveal"
                    onClick={() => void reveal()}
                    disabled={demoMode || revealing}
                  >
                    <Eye size={16} aria-hidden="true" /> {revealing ? 'Đang mở…' : 'Xem số đầy đủ'}
                  </button>
                )}
                {!editingProfile && (
                  <button
                    type="button"
                    className="loyalty-card__reveal"
                    onClick={() => void startEditingProfile()}
                    disabled={demoMode}
                  >
                    <Pencil size={15} aria-hidden="true" /> Sửa thông tin
                  </button>
                )}
              </div>
            </div>
            {editingProfile && (
              <form className="loyalty-edit-form" onSubmit={(event) => void saveProfile(event)}>
                <div className="admin-form-grid">
                  <div>
                    <label htmlFor="loyalty-edit-name">Tên khách hàng</label>
                    <input
                      id="loyalty-edit-name"
                      name="loyalty_edit_name"
                      autoComplete="off"
                      maxLength={60}
                      placeholder="Để trống nếu chưa có tên…"
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                      disabled={editSaving}
                    />
                  </div>
                  <div>
                    <label htmlFor="loyalty-edit-phone">Số điện thoại</label>
                    <input
                      id="loyalty-edit-phone"
                      name="loyalty_edit_phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="off"
                      className="tabular-nums"
                      placeholder={editLoadingPhone ? 'Đang tải số hiện tại…' : '09xxxxxxxx'}
                      value={editPhone}
                      onChange={(event) => setEditPhone(event.target.value)}
                      disabled={editSaving || editLoadingPhone}
                      required
                    />
                  </div>
                </div>
                {editError && <p role="alert" className="admin-form-error">{editError}</p>}
                <div className="admin-form-actions">
                  <button
                    type="button"
                    className="admin-secondary-button"
                    onClick={() => {
                      setEditingProfile(false);
                      setEditError('');
                    }}
                    disabled={editSaving}
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="admin-primary-button"
                    disabled={editSaving || editLoadingPhone}
                    aria-busy={editSaving}
                  >
                    {editSaving ? 'Đang lưu…' : 'Lưu thay đổi'}
                  </button>
                </div>
              </form>
            )}
            <div className="loyalty-card__balance">
              <span className="loyalty-card__label">Điểm hiện có</span>
              <strong className="tabular-nums">{points(detail.balance)}</strong>
              {detail.balance_value_vnd !== null && <span className="tabular-nums">≈ {vnd(detail.balance_value_vnd)}</span>}
            </div>
            <dl className="loyalty-card__stats">
              <div>
                <dt>Đã tích</dt>
                <dd className="tabular-nums">{points(detail.earned)}</dd>
              </div>
              <div>
                <dt>Đã đổi</dt>
                <dd className="tabular-nums">{points(detail.redeemed)}</dd>
              </div>
            </dl>
          </div>

          <h3 className="loyalty-subheading">Lịch sử điểm</h3>
          {detail.ledger.length === 0 ? (
            <p className="admin-table-state">Chưa có giao dịch điểm.</p>
          ) : (
            <div className="admin-ios-list">
              {detail.ledger.map((entry) => (
                <div key={entry.entry_id} className="admin-ios-row admin-ios-row--static">
                  <div className="admin-ios-row__main">
                    <div className="admin-ios-row__title-line">
                      <strong>{KIND_LABEL[entry.kind]}</strong>
                    </div>
                    <div className="admin-ios-row__sub">
                      <span className="tabular-nums">{dateTime(entry.occurred_at_epoch)}</span>
                      <span>·</span>
                      {entry.order_id ? (
                        <code className="admin-ios-code">{entry.order_id}</code>
                      ) : (
                        <span>{entry.reason ?? '—'}</span>
                      )}
                    </div>
                  </div>
                  <div className="admin-ios-row__aside">
                    <strong className={`tabular-nums${entry.points < 0 ? ' loyalty-negative' : ''}`}>
                      {signed(entry.points)}
                    </strong>
                  </div>
                </div>
              ))}
            </div>
          )}

          <form className="inventory-drafts-form" onSubmit={reviewAdjustment}>
            <h3>Điều chỉnh điểm</h3>
            <div className="admin-form-grid">
              <div>
                <label htmlFor="loyalty-adjust-direction">Loại điều chỉnh</label>
                <select
                  id="loyalty-adjust-direction"
                  name="loyalty_adjust_direction"
                  value={direction}
                  onChange={(event) => setDirection(event.target.value as 'add' | 'subtract')}
                  disabled={demoMode}
                >
                  <option value="add">Cộng điểm</option>
                  <option value="subtract">Trừ điểm</option>
                </select>
              </div>
              <div>
                <label htmlFor="loyalty-adjust-points">Số điểm</label>
                <input
                  id="loyalty-adjust-points"
                  name="loyalty_adjust_points"
                  inputMode="numeric"
                  autoComplete="off"
                  className="tabular-nums"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  disabled={demoMode}
                  required
                />
              </div>
              <div className="loyalty-reason">
                <label htmlFor="loyalty-adjust-reason">Lý do</label>
                <input
                  id="loyalty-adjust-reason"
                  name="loyalty_adjust_reason"
                  autoComplete="off"
                  maxLength={200}
                  placeholder="vd: Bù điểm đơn ORD-0412…"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  disabled={demoMode}
                  required
                />
              </div>
            </div>
            {formError && <p role="alert" className="admin-form-error">{formError}</p>}
            {notice && <p className="admin-inline-success" role="status" aria-live="polite">{notice}</p>}
            <div className="admin-form-actions">
              <button type="submit" className="admin-primary-button" disabled={demoMode || saving} aria-busy={saving}>
                {saving ? 'Đang ghi…' : direction === 'add' ? 'Cộng điểm' : 'Trừ điểm'}
              </button>
            </div>
          </form>
          {confirmOpen && pendingAdjustment && (
            <div className="admin-confirm-backdrop" role="presentation">
              <div
                className="admin-confirm-dialog"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="loyalty-adjust-confirm-title"
              >
                <h3 id="loyalty-adjust-confirm-title">
                  {`Xác nhận ${pendingAdjustment.points > 0 ? 'cộng' : 'trừ'} ${points(Math.abs(pendingAdjustment.points))} điểm?`}
                </h3>
                <dl className="admin-confirm-dialog__meta">
                  <div>
                    <dt>Khách hàng</dt>
                    <dd>{`${detail.customer.display_name ?? 'Chưa có tên'} · ${detail.customer.phone_masked}`}</dd>
                  </div>
                  <div>
                    <dt>Số dư điểm</dt>
                    <dd className="tabular-nums">
                      {`${points(detail.balance)} → ${points(detail.balance + pendingAdjustment.points)} điểm`}
                    </dd>
                  </div>
                </dl>
                <p className="admin-confirm-dialog__reason">
                  <strong>Lý do:</strong> {pendingAdjustment.reason}
                </p>
                <div className="admin-confirm-dialog__actions">
                  <button
                    type="button"
                    className="admin-secondary-button"
                    disabled={saving}
                    onClick={() => setConfirmOpen(false)}
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    className={pendingAdjustment.points < 0 ? 'admin-danger-button' : 'admin-primary-button'}
                    disabled={saving}
                    aria-busy={saving}
                    onClick={() => void confirmAdjustment()}
                  >
                    {saving
                      ? 'Đang ghi…'
                      : pendingAdjustment.points < 0
                        ? 'Xác nhận trừ điểm'
                        : 'Xác nhận cộng điểm'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
