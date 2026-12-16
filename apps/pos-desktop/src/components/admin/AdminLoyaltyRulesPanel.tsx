// "Tích điểm" inside the POS "Quản trị" screen (Claude, 2026-12-16).
// The loyalty rule lives in the Cloud (shared by every POS), so saving it needs the Admin Web account. It uses the
// same in-memory Cloud session as "Quản lý bàn": signing in on either screen signs in both.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Gift, LogOut, ShieldCheck } from 'lucide-react';
import {
  CloudAdminTablesError,
  tauriCloudAdminTablesService,
  type CloudAdminLoyaltyService,
  type CloudLoyaltyRuleDto,
  type CloudLoyaltyRuleInput,
} from '../../data/tables/cloudAdminTablesService';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Input } from '../ui';
import './adminTables.css';

export interface AdminLoyaltyRulesPanelProps {
  readonly service?: CloudAdminLoyaltyService;
}

type Phase = 'checking' | 'signed-out' | 'signed-in';
type Field = keyof CloudLoyaltyRuleInput;
type Draft = Record<Field, string>;

/** Rule B the owner chose (16/12/2026); only a starting point, nothing is saved until "Lưu quy tắc". */
const DEFAULT_DRAFT: Draft = {
  earn_unit_vnd: '10000',
  point_value_vnd: '500',
  min_redeem_points: '20',
  max_redeem_percent: '100',
  expiry_months: '12',
};

const LIMITS: Record<Field, [number, number, string]> = {
  earn_unit_vnd: [1_000, 1_000_000, 'Số tiền cho 1 điểm phải từ 1.000 ₫ đến 1.000.000 ₫.'],
  point_value_vnd: [1, 100_000, 'Giá trị 1 điểm phải từ 1 ₫ đến 100.000 ₫.'],
  min_redeem_points: [1, 100_000, 'Số điểm tối thiểu để đổi phải từ 1 đến 100.000.'],
  max_redeem_percent: [0, 100, 'Đổi tối đa phải từ 0% đến 100% hóa đơn.'],
  expiry_months: [0, 60, 'Thời hạn điểm phải từ 0 đến 60 tháng.'],
};

function toDraft(rule: CloudLoyaltyRuleDto): Draft {
  return {
    earn_unit_vnd: String(rule.earn_unit_vnd),
    point_value_vnd: String(rule.point_value_vnd),
    min_redeem_points: String(rule.min_redeem_points),
    max_redeem_percent: String(rule.max_redeem_percent),
    expiry_months: String(rule.expiry_months),
  };
}

function message(err: unknown): string {
  return err instanceof CloudAdminTablesError ? err.message : 'Có lỗi không mong muốn. Vui lòng thử lại.';
}

function needsLogin(err: unknown): boolean {
  return err instanceof CloudAdminTablesError && (err.kind === 'LOGIN_REQUIRED' || err.kind === 'INVALID_CREDENTIALS');
}

export function AdminLoyaltyRulesPanel({ service = tauriCloudAdminTablesService }: AdminLoyaltyRulesPanelProps) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [cloudUser, setCloudUser] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [active, setActive] = useState<CloudLoyaltyRuleDto | null>(null);
  const [draft, setDraft] = useState<Draft>(DEFAULT_DRAFT);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const toSignedOut = useCallback((reason: string | null) => {
    setPhase('signed-out');
    setCloudUser(null);
    setLoginError(reason);
  }, []);

  const loadRule = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rule = await service.getLoyaltyRule();
      setActive(rule);
      setDraft(rule ? toDraft(rule) : DEFAULT_DRAFT);
    } catch (err) {
      if (needsLogin(err)) toSignedOut(message(err));
      else setError(message(err));
    } finally {
      setLoading(false);
    }
  }, [service, toSignedOut]);

  useEffect(() => {
    if (!service.available) {
      setPhase('signed-out');
      return;
    }
    let cancelled = false;
    void service
      .status()
      .then((next) => {
        if (cancelled) return;
        setCloudUser(next.username);
        setPhase(next.signed_in ? 'signed-in' : 'signed-out');
        if (next.signed_in) void loadRule();
      })
      .catch((err) => {
        if (!cancelled) toSignedOut(message(err));
      });
    return () => {
      cancelled = true;
    };
  }, [service, loadRule, toSignedOut]);

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password) {
      setLoginError('Nhập tên đăng nhập và mật khẩu Admin Web.');
      return;
    }
    setSigningIn(true);
    setLoginError(null);
    try {
      const next = await service.login(username, password);
      setPassword('');
      setCloudUser(next.username);
      setPhase('signed-in');
      await loadRule();
    } catch (err) {
      setPassword('');
      setLoginError(message(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await service.logout();
    } catch {
      // The in-memory session is dropped by the Rust side even when the Cloud cannot be reached.
    }
    setNotice(null);
    toSignedOut(null);
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    const values = {} as Record<Field, number>;
    for (const field of Object.keys(LIMITS) as Field[]) {
      const value = Number(draft[field]);
      const [lo, hi, msg] = LIMITS[field];
      if (draft[field] === '' || !Number.isInteger(value) || value < lo || value > hi) {
        setError(msg);
        return;
      }
      values[field] = value;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await service.saveLoyaltyRule(values);
      setActive(saved);
      setDraft(toDraft(saved));
      setNotice('Máy này đã áp dụng ngay. Máy POS khác nhận quy tắc mới ở lần đồng bộ kế tiếp.');
    } catch (err) {
      if (needsLogin(err)) toSignedOut(message(err));
      else setError(message(err));
    } finally {
      setSaving(false);
    }
  };

  const set = (field: Field) => (e: { target: { value: string } }) =>
    setDraft((current) => ({ ...current, [field]: e.target.value.replace(/[^0-9]/g, '') }));

  const earn = Number(draft.earn_unit_vnd) || 0;
  const pointValue = Number(draft.point_value_vnd) || 0;
  const minPoints = Number(draft.min_redeem_points) || 0;
  const example =
    earn > 0
      ? `Ví dụ: hóa đơn ${formatVnd(100_000)} được ${Math.floor(100_000 / earn)} điểm; ${minPoints} điểm đổi được ${formatVnd(minPoints * pointValue)}.`
      : null;

  const hero = (
    <div className="dadmin-hero">
      <div>
        <h1>Tích điểm</h1>
        <p>Quy tắc tích và đổi điểm dùng chung cho mọi máy POS.</p>
      </div>
      {phase === 'signed-in' && (
        <div className="dadmin-inline-actions">
          <Badge variant="success">
            <ShieldCheck size={14} aria-hidden="true" /> Cloud: {cloudUser}
          </Badge>
          <Button variant="ghost" leadingIcon={<LogOut size={16} aria-hidden="true" />} onClick={() => void handleLogout()}>
            Đăng xuất Cloud
          </Button>
        </div>
      )}
    </div>
  );

  if (!service.available) {
    return (
      <div className="dadmin-stack">
        {hero}
        <Alert variant="info" title="Chỉ dùng trong ứng dụng POS"
          message="Cài quy tắc tích điểm cần ứng dụng BrewPOS trên máy tính để kết nối Cloud." />
      </div>
    );
  }

  if (phase === 'checking') {
    return (
      <div className="dadmin-stack" aria-busy="true">
        {hero}
        <p className="dadmin-empty-text">Đang kiểm tra kết nối Cloud…</p>
      </div>
    );
  }

  if (phase === 'signed-out') {
    return (
      <div className="dadmin-stack">
        {hero}
        <form className="dadmin-card dadmin-inline-form dadmin-tables-login" onSubmit={(e) => void handleLogin(e)} noValidate>
          <h2>Đăng nhập Admin Web để cài tích điểm</h2>
          <p className="dadmin-empty-text">
            Dùng <strong>tài khoản Admin Web</strong>, không phải tài khoản Quản trị viên của máy POS. Mật khẩu không được lưu.
          </p>
          {loginError && <Alert variant="error" title="Chưa đăng nhập được" message={loginError} />}
          <div className="dadmin-form-grid-3">
            <Input label="Tên đăng nhập Admin Web" value={username} autoComplete="username" spellCheck={false}
              autoCapitalize="none" onChange={(e) => setUsername(e.target.value)} disabled={signingIn} required />
            <Input label="Mật khẩu Admin Web" type="password" value={password} autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)} disabled={signingIn} required />
          </div>
          <div className="dadmin-inline-actions">
            <Button type="submit" loading={signingIn} loadingText="Đang đăng nhập…"
              leadingIcon={<ShieldCheck size={16} aria-hidden="true" />}>
              Đăng nhập Cloud
            </Button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="dadmin-stack">
      {hero}
      {!loading && !active && !error && (
        <Alert variant="warning" title="Chưa bật tích điểm"
          message="Cloud chưa có quy tắc nên máy bán hàng chưa tích điểm được. Kiểm tra các số bên dưới rồi bấm Lưu quy tắc." />
      )}
      {notice && <Alert variant="success" title="Đã lưu quy tắc tích điểm" message={notice} />}
      {error && (
        <Alert variant="error" title="Chưa thực hiện được" message={error}
          action={<Button variant="secondary" size="sm" onClick={() => void loadRule()}>Tải lại</Button>} />
      )}
      <form className="dadmin-card dadmin-inline-form" onSubmit={(e) => void handleSave(e)} noValidate
        aria-busy={loading} aria-label="Quy tắc tích điểm">
        <div className="dadmin-card__head">
          <h2>
            <Gift size={18} aria-hidden="true" /> Quy tắc
          </h2>
          {active && <Badge variant="neutral">{`Phiên bản ${active.rule_version}`}</Badge>}
        </div>
        <div className="dadmin-form-grid-3">
          <Input label="Mua bao nhiêu tiền được 1 điểm (₫)" value={draft.earn_unit_vnd} inputMode="numeric"
            onChange={set('earn_unit_vnd')} disabled={saving || loading} />
          <Input label="1 điểm đổi được (₫)" value={draft.point_value_vnd} inputMode="numeric"
            onChange={set('point_value_vnd')} disabled={saving || loading} />
          <Input label="Điểm tối thiểu để đổi" value={draft.min_redeem_points} inputMode="numeric"
            onChange={set('min_redeem_points')} disabled={saving || loading} />
          <Input label="Đổi tối đa (% hóa đơn)" value={draft.max_redeem_percent} inputMode="numeric"
            onChange={set('max_redeem_percent')} disabled={saving || loading} />
          <Input label="Điểm hết hạn sau (tháng, 0 = không hết hạn)" value={draft.expiry_months} inputMode="numeric"
            onChange={set('expiry_months')} disabled={saving || loading} />
        </div>
        {example && <p className="dadmin-empty-text tabular-nums">{example}</p>}
        <div className="dadmin-inline-actions">
          <Button type="submit" loading={saving} loadingText="Đang lưu…" disabled={loading}>
            Lưu quy tắc
          </Button>
        </div>
      </form>
    </div>
  );
}
