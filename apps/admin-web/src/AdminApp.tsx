import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  BookOpen,
  ChefHat,
  CheckCircle2,
  Clock,
  Ellipsis,
  Eye,
  EyeOff,
  Gift,
  HelpCircle,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Package,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Star,
  UserRound,
  Wallet,
  X,
} from 'lucide-react';
import {
  changeAdminPassword,
  clearSessionToken,
  configureAdminLogin,
  fetchAdminAlertSnapshot,
  loginAdmin,
  logoutAdmin,
  readSessionToken,
  registerAdminPushDevice,
  saveSessionToken,
  sendAdminTestPush,
  subscribeSessionExpired,
  verifyAdminToken,
  type AdminConfig,
} from './api';
import { BottomSheet } from './components/BottomSheet';
import { BrewPosLogo } from './components/BrewPosLogo';
import { NotificationSheet, type PushSyncState } from './components/NotificationSheet';
import { QuickPurchaseSheet } from './components/QuickPurchaseSheet';
import { CostsAndProfitPanel } from './CostsAndProfitPanel';
import { SYNTHETIC_INVENTORY_STOCK, SYNTHETIC_SHIFTS } from './demoFixtures';
import { GuidePanel } from './GuidePanel';
import { IngredientsPanel } from './IngredientsPanel';
import { MenuManager } from './MenuManager';
import {
  buildAdminAlerts,
  dispatchDeviceAlert,
  getNotificationPermission,
  hasNativeNotificationBridge,
  readAlertsEnabled,
  requestDeviceNotificationPermission,
  saveAlertsEnabled,
  subscribeNativeNotificationPermission,
  subscribeNativePushEvents,
  syncAppBadge,
  type AdminAlertSnapshot,
  type NotificationPermissionState,
  type PushDeviceRegistration,
} from './notifications';
import type { Range } from './overviewData';
import { OrderHistory } from './OrderHistory';
import { OverviewPanel, type AdminNavTarget } from './OverviewPanel';
import { RevenueDashboard } from './RevenueDashboard';
import { ShiftsAndStaffPanel } from './ShiftsAndStaffPanel';
import { CustomersPanel, LoyaltyRulesPanel } from './CustomersPanel';

type Section = AdminNavTarget;

const NAV: readonly { id: Section; label: string; icon: typeof BarChart3 }[] = [
  { id: 'overview', label: 'Tổng quan', icon: BarChart3 },
  { id: 'orders', label: 'Đơn hàng', icon: ReceiptText },
  { id: 'shifts', label: 'Ca & nhân viên', icon: Clock },
  { id: 'menu', label: 'Thực đơn', icon: BookOpen },
  { id: 'loyalty', label: 'Tích điểm', icon: Gift },
  { id: 'customers', label: 'Khách tích điểm', icon: Star },
  { id: 'inventory', label: 'Kho nguyên liệu', icon: Package },
  { id: 'recipes', label: 'Công thức món', icon: ChefHat },
  { id: 'costs', label: 'Chi phí & Lợi nhuận', icon: Wallet },
  { id: 'sync', label: 'Đồng bộ & Sao lưu', icon: RefreshCw },
  { id: 'guide', label: 'Hướng dẫn', icon: HelpCircle },
];

function readDemoAdminSection(): Section | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('demoAdmin');
  if (
    param === 'overview' ||
    param === 'orders' ||
    param === 'shifts' ||
    param === 'menu' ||
    param === 'loyalty' ||
    param === 'customers' ||
    param === 'costs' ||
    param === 'inventory' ||
    param === 'recipes' ||
    param === 'sync' ||
    param === 'guide'
  ) {
    return param;
  }
  return null;
}

const CLOUD_USERNAME_PATTERN = /^[a-z0-9_-]{3,32}$/;

function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

function preventComposingEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) {
    event.preventDefault();
  }
}

interface LoginFieldErrors {
  username?: string;
  password?: string;
  code?: string;
}

function Login({
  initialNotice = '',
  onAuthorized,
}: {
  initialNotice?: string;
  onAuthorized: (token: string, config: AdminConfig, usedAccessCode: boolean) => void;
}) {
  const [useAccessCode, setUseAccessCode] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [error, setError] = useState(initialNotice);
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialNotice) setError(initialNotice);
  }, [initialNotice]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;

    const nextFieldErrors: LoginFieldErrors = {};
    const normalizedUsername = normalizeUsername(username);
    const trimmedCode = code.trim();

    if (useAccessCode) {
      if (!trimmedCode) {
        nextFieldErrors.code = 'Nhập mã truy cập Admin.';
      }
    } else {
      if (!normalizedUsername) {
        nextFieldErrors.username = 'Nhập tên đăng nhập Admin.';
      } else if (!CLOUD_USERNAME_PATTERN.test(normalizedUsername)) {
        nextFieldErrors.username = 'Tên đăng nhập gồm 3–32 ký tự chữ thường, số, _ hoặc -.';
      }
      if (!password) {
        nextFieldErrors.password = 'Nhập mật khẩu.';
      } else if (password.length < 6 || password.length > 64) {
        nextFieldErrors.password = 'Mật khẩu gồm 6–64 ký tự.';
      }
    }

    if (Object.values(nextFieldErrors).some(Boolean)) {
      setFieldErrors(nextFieldErrors);
      setError('Kiểm tra lại thông tin đăng nhập được đánh dấu.');
      return;
    }

    setError('');
    setFieldErrors({});
    setLoading(true);
    try {
      const { token, config } = useAccessCode
        ? { token: trimmedCode, config: await verifyAdminToken(trimmedCode) }
        : await loginAdmin(normalizedUsername, password);
      saveSessionToken(token);
      setCode('');
      setPassword('');
      setShowSecret(false);
      onAuthorized(token, config, useAccessCode);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể xác thực. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="admin-login-layout">
      <section className="admin-login-panel" aria-labelledby="login-heading">
        <div className="admin-login-brand-row">
          <BrewPosLogo size={42} />
          <div className="admin-login-brand-text">
            <span className="admin-login-brand-name" translate="no">BrewPOS</span>
            <span>Quản trị cửa hàng</span>
          </div>
        </div>

        <header className="admin-login-header">
          <h1 id="login-heading">{useAccessCode ? 'Đăng nhập bằng mã Admin' : 'Đăng nhập Quản trị'}</h1>
          <p className="admin-login-subtitle">
            {useAccessCode
              ? 'Dùng mã truy cập Admin để vào phiên và thiết lập tài khoản lần đầu.'
              : 'Tài khoản Cloud dành cho chủ quán.'}
          </p>
        </header>

        <form onSubmit={submit} onKeyDown={preventComposingEnter} noValidate aria-busy={loading}>
          {!useAccessCode ? (
            <>
              <div className="admin-login-field">
                <label htmlFor="admin-username" className="admin-login-label--required">
                  Tên đăng nhập Admin
                </label>
                <div className="admin-input-wrap">
                  <UserRound size={18} strokeWidth={1.75} className="admin-input-icon" aria-hidden="true" />
                  <input
                    id="admin-username"
                    name="username"
                    value={username}
                    placeholder="vd: admin123"
                    onChange={(event) => {
                      setUsername(event.target.value);
                      setError('');
                      if (fieldErrors.username) {
                        setFieldErrors((prev) => ({ ...prev, username: undefined }));
                      }
                    }}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="next"
                    maxLength={32}
                    disabled={loading}
                    required
                    aria-invalid={Boolean(fieldErrors.username || error)}
                    aria-describedby={
                      fieldErrors.username
                        ? 'admin-username-error'
                        : error
                          ? 'admin-login-error'
                          : undefined
                    }
                  />
                </div>
                {fieldErrors.username && (
                  <p className="admin-field-error" id="admin-username-error">
                    {fieldErrors.username}
                  </p>
                )}
              </div>

              <div className="admin-login-field">
                <label htmlFor="admin-password" className="admin-login-label--required">
                  Mật khẩu
                </label>
                <div className="admin-input-wrap admin-input-wrap--secret">
                  <Lock size={18} strokeWidth={1.75} className="admin-input-icon" aria-hidden="true" />
                  <input
                    id="admin-password"
                    name="password"
                    type={showSecret ? 'text' : 'password'}
                    value={password}
                    placeholder="Nhập mật khẩu…"
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setError('');
                      if (fieldErrors.password) {
                        setFieldErrors((prev) => ({ ...prev, password: undefined }));
                      }
                    }}
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoComplete="current-password"
                    spellCheck={false}
                    enterKeyHint="done"
                    maxLength={64}
                    disabled={loading}
                    required
                    aria-invalid={Boolean(fieldErrors.password || error)}
                    aria-describedby={
                      fieldErrors.password
                        ? 'admin-password-error'
                        : error
                          ? 'admin-login-error'
                          : undefined
                    }
                  />
                  <button
                    type="button"
                    className="admin-secret-toggle-inline"
                    aria-label={showSecret ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    aria-pressed={showSecret}
                    disabled={loading}
                    onClick={() => setShowSecret((v) => !v)}
                  >
                    {showSecret ? (
                      <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p className="admin-field-error" id="admin-password-error">
                    {fieldErrors.password}
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="admin-login-field">
              <label htmlFor="admin-code" className="admin-login-label--required">
                Mã truy cập Admin
              </label>
              <div className="admin-input-wrap admin-input-wrap--secret">
                <KeyRound size={18} strokeWidth={1.75} className="admin-input-icon" aria-hidden="true" />
                <input
                  id="admin-code"
                  name="adminAccessCode"
                  type={showSecret ? 'text' : 'password'}
                  value={code}
                  placeholder="Nhập mã truy cập Admin…"
                  onChange={(event) => {
                    setCode(event.target.value);
                    setError('');
                    if (fieldErrors.code) {
                      setFieldErrors((prev) => ({ ...prev, code: undefined }));
                    }
                  }}
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  disabled={loading}
                  required
                  aria-invalid={Boolean(fieldErrors.code || error)}
                  aria-describedby={
                    fieldErrors.code
                      ? 'admin-code-error'
                      : error
                        ? 'admin-login-error'
                        : undefined
                  }
                />
                <button
                  type="button"
                  className="admin-secret-toggle-inline"
                  aria-label={showSecret ? 'Ẩn mã truy cập' : 'Hiện mã truy cập'}
                  aria-pressed={showSecret}
                  disabled={loading}
                  onClick={() => setShowSecret((v) => !v)}
                >
                  {showSecret ? (
                    <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>
              </div>
              {fieldErrors.code && (
                <p className="admin-field-error" id="admin-code-error">
                  {fieldErrors.code}
                </p>
              )}
            </div>
          )}

          {error && (
            <p className="admin-form-error" id="admin-login-error" role="alert">
              <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          <button
            className="admin-primary-button admin-login-submit"
            type="submit"
            disabled={loading}
          >
            {loading && <Loader2 size={18} className="admin-spin" strokeWidth={2} aria-hidden="true" />}
            <span>{loading ? 'Đang xác thực…' : 'Đăng nhập'}</span>
          </button>
        </form>

        <div className="admin-login-footer">
          <button
            className="admin-login-switch"
            type="button"
            disabled={loading}
            onClick={() => {
              setUseAccessCode((value) => !value);
              setError('');
              setFieldErrors({});
              setPassword('');
              setCode('');
              setShowSecret(false);
              setHelpOpen(false);
            }}
          >
            {useAccessCode ? 'Quay lại đăng nhập bằng tài khoản' : 'Thiết lập đăng nhập lần đầu bằng mã Admin'}
          </button>
          <button
            type="button"
            className="admin-login-help-toggle"
            aria-expanded={helpOpen}
            aria-controls="admin-login-help"
            disabled={loading}
            onClick={() => setHelpOpen((value) => !value)}
          >
            Trợ giúp đăng nhập
          </button>
          {helpOpen && (
            <p className="admin-login-help-note" id="admin-login-help">
              Tài khoản Cloud dùng riêng với tài khoản máy quầy Windows. Nếu quên mật khẩu hoặc thiết lập lần đầu, hãy chọn đăng nhập bằng mã Admin.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}

interface CloudSetupFieldErrors {
  username?: string;
  password?: string;
  confirmPassword?: string;
}

function CloudAccountSetupSheet({
  open,
  demoMode,
  onClose,
  onConfigured,
  onRequireRelogin,
}: {
  open: boolean;
  demoMode: boolean;
  onClose: () => void;
  onConfigured: (savedUsername: string) => void;
  onRequireRelogin: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<CloudSetupFieldErrors>({});
  const [savedUsername, setSavedUsername] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    if (!open) return;
    setUsername('');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setLoading(false);
    setError('');
    setFieldErrors({});
    setSavedUsername(null);
    setSessionExpired(false);
  }, [open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;

    const normalized = normalizeUsername(username);
    const nextErrors: CloudSetupFieldErrors = {};

    if (!normalized) {
      nextErrors.username = 'Nhập tên đăng nhập Cloud.';
    } else if (!CLOUD_USERNAME_PATTERN.test(normalized)) {
      nextErrors.username = 'Tên đăng nhập gồm 3–32 ký tự chữ thường (a-z), số (0-9), _ hoặc -.';
    }

    if (password.length < 6 || password.length > 64 || !/[A-Z]/.test(password)
        || !/[a-z]/.test(password) || !/\d/.test(password)
        || !/[^A-Za-z0-9\s]/.test(password) || /\s/.test(password)) {
      nextErrors.password = 'Dùng 6–64 ký tự, gồm chữ hoa, chữ thường, số, ký tự đặc biệt và không có dấu cách.';
    }

    if (confirmPassword !== password) {
      nextErrors.confirmPassword = 'Mật khẩu xác nhận chưa khớp.';
    }

    if (Object.values(nextErrors).some(Boolean)) {
      setFieldErrors(nextErrors);
      setError('Kiểm tra lại thông tin được đánh dấu bên dưới.');
      return;
    }

    if (demoMode) {
      setError('Chế độ dữ liệu mẫu không hỗ trợ lưu tài khoản Cloud.');
      return;
    }

    setError('');
    setFieldErrors({});
    setSessionExpired(false);
    setLoading(true);
    try {
      await configureAdminLogin(normalized, password);
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setSavedUsername(normalized);
      onConfigured(normalized);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể lưu tài khoản Cloud. Vui lòng thử lại.');
      if (!readSessionToken()) {
        setSessionExpired(true);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      title="Thiết lập tài khoản Cloud"
      subtitle="Tạo tài khoản Cloud để đăng nhập trên iPhone."
      onClose={onClose}
    >
      {savedUsername ? (
        <div className="admin-setup-success">
          <div className="admin-setup-success__badge">
            <CheckCircle2 size={20} strokeWidth={1.85} aria-hidden="true" />
            <span>Đã lưu tài khoản Cloud</span>
          </div>
          <p>
            Tên đăng nhập <strong translate="no">{savedUsername}</strong> đã sẵn sàng. Từ lần sau bạn có thể đăng
            nhập trực tiếp bằng tài khoản và mật khẩu này mà không cần nhập lại mã Admin.
          </p>
          <button type="button" className="admin-primary-button" onClick={onClose}>
            Hoàn tất
          </button>
        </div>
      ) : (
        <form className="admin-cloud-setup-form" onSubmit={handleSubmit} onKeyDown={preventComposingEnter} noValidate aria-busy={loading}>
          <div className="admin-login-field">
            <label htmlFor="cloud-setup-username">Tên đăng nhập Cloud</label>
            <input
              id="cloud-setup-username"
              name="cloudSetupUsername"
              value={username}
              placeholder="vd: chuquan01"
              onChange={(event) => {
                setUsername(event.target.value);
                setError('');
                if (fieldErrors.username) {
                  setFieldErrors((prev) => ({ ...prev, username: undefined }));
                }
              }}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={32}
              disabled={loading}
              aria-invalid={Boolean(fieldErrors.username)}
              aria-describedby={fieldErrors.username ? 'cloud-setup-username-error' : 'cloud-setup-username-hint'}
            />
            <p className="admin-field-hint" id="cloud-setup-username-hint">
              3–32 ký tự: chữ thường (a–z), số (0–9), _ hoặc -.
            </p>
            {fieldErrors.username && (
              <p className="admin-field-error" id="cloud-setup-username-error">
                {fieldErrors.username}
              </p>
            )}
          </div>

          <div className="admin-login-field">
            <label htmlFor="cloud-setup-password">Mật khẩu mới</label>
            <div className="admin-input-wrap admin-input-wrap--secret admin-input-wrap--no-lead">
              <input
                id="cloud-setup-password"
                name="cloudSetupPassword"
                type={showPassword ? 'text' : 'password'}
                value={password}
              placeholder="Chữ hoa, chữ thường, số, ký tự đặc biệt…"
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError('');
                  if (fieldErrors.password) {
                    setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  }
                }}
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="new-password"
                spellCheck={false}
                maxLength={64}
                disabled={loading}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'cloud-setup-password-error' : undefined}
              />
              <button
                type="button"
                className="admin-secret-toggle-inline"
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-pressed={showPassword}
                disabled={loading}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? (
                  <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            </div>
            {fieldErrors.password && (
              <p className="admin-field-error" id="cloud-setup-password-error">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <div className="admin-login-field">
            <label htmlFor="cloud-setup-confirm">Xác nhận mật khẩu</label>
            <input
              id="cloud-setup-confirm"
              name="cloudSetupConfirm"
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              placeholder="Nhập lại mật khẩu mới…"
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                setError('');
                if (fieldErrors.confirmPassword) {
                  setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                }
              }}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="new-password"
              spellCheck={false}
              maxLength={64}
              disabled={loading}
              aria-invalid={Boolean(fieldErrors.confirmPassword)}
              aria-describedby={fieldErrors.confirmPassword ? 'cloud-setup-confirm-error' : undefined}
            />
            {fieldErrors.confirmPassword && (
              <p className="admin-field-error" id="cloud-setup-confirm-error">
                {fieldErrors.confirmPassword}
              </p>
            )}
          </div>

          {error && (
            <div className="admin-form-error-box">
              <p className="admin-form-error" role="alert">
                <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>{error}</span>
              </p>
              {sessionExpired && (
                <button
                  type="button"
                  className="admin-secondary-button admin-setup-relogin-btn"
                  onClick={onRequireRelogin}
                >
                  Đăng nhập lại
                </button>
              )}
            </div>
          )}

          <div className="admin-setup-actions">
            <button type="button" className="admin-secondary-button" disabled={loading} onClick={onClose}>
              Hủy
            </button>
            <button type="submit" className="admin-primary-button" disabled={loading}>
              {loading && <Loader2 size={18} className="admin-spin" strokeWidth={2} aria-hidden="true" />}
              <span>{loading ? 'Đang lưu…' : 'Lưu tài khoản'}</span>
            </button>
          </div>
        </form>
      )}
    </BottomSheet>
  );
}

interface PasswordChangeFieldErrors {
  currentPassword?: string;
  newPassword?: string;
  confirmPassword?: string;
}

function ChangeCloudPasswordSheet({
  open,
  demoMode,
  onClose,
  onRequireRelogin,
}: {
  open: boolean;
  demoMode: boolean;
  onClose: () => void;
  onRequireRelogin: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<PasswordChangeFieldErrors>({});
  const [changed, setChanged] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setLoading(false);
    setError('');
    setFieldErrors({});
    setChanged(false);
    setSessionExpired(false);
  }, [open]);

  function clearField(field: keyof PasswordChangeFieldErrors) {
    setError('');
    if (fieldErrors[field]) setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const nextErrors: PasswordChangeFieldErrors = {};
    if (!currentPassword) nextErrors.currentPassword = 'Nhập mật khẩu hiện tại.';
    if (newPassword.length < 6 || newPassword.length > 64 || !/[A-Z]/.test(newPassword)
        || !/[a-z]/.test(newPassword) || !/\d/.test(newPassword)
        || !/[^A-Za-z0-9\s]/.test(newPassword) || /\s/.test(newPassword)) {
      nextErrors.newPassword = 'Dùng 6–64 ký tự, gồm chữ hoa, chữ thường, số, ký tự đặc biệt và không có dấu cách.';
    } else if (newPassword === currentPassword) {
      nextErrors.newPassword = 'Mật khẩu mới phải khác mật khẩu hiện tại.';
    }
    if (confirmPassword !== newPassword) nextErrors.confirmPassword = 'Mật khẩu xác nhận chưa khớp.';
    if (Object.values(nextErrors).some(Boolean)) {
      setFieldErrors(nextErrors);
      setError('Kiểm tra lại thông tin được đánh dấu bên dưới.');
      return;
    }
    if (demoMode) {
      setError('Chế độ dữ liệu mẫu không hỗ trợ đổi mật khẩu Cloud.');
      return;
    }
    setError('');
    setFieldErrors({});
    setSessionExpired(false);
    setLoading(true);
    try {
      await changeAdminPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setChanged(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể đổi mật khẩu. Vui lòng thử lại.');
      if (!readSessionToken()) setSessionExpired(true);
    } finally {
      setLoading(false);
    }
  }

  const secretInputProps = {
    type: showPassword ? 'text' : 'password',
    autoCapitalize: 'none',
    autoCorrect: 'off',
    spellCheck: false,
    maxLength: 64,
    disabled: loading,
  } as const;

  return (
    <BottomSheet
      open={open}
      title="Đổi mật khẩu Cloud"
      subtitle="Áp dụng cho đăng nhập Cloud trên Web và iPhone."
      onClose={onClose}
    >
      {changed ? (
        <div className="admin-setup-success">
          <div className="admin-setup-success__badge">
            <CheckCircle2 size={20} strokeWidth={1.85} aria-hidden="true" />
            <span>Đã đổi mật khẩu Cloud</span>
          </div>
          <p>
            Mọi phiên đăng nhập khác và mã truy cập Admin cũ đã bị thu hồi. Thiết bị này vẫn đăng nhập bằng phiên
            mới; các thiết bị khác cần đăng nhập lại bằng mật khẩu mới.
          </p>
          <button type="button" className="admin-primary-button" onClick={onClose}>
            Hoàn tất
          </button>
        </div>
      ) : (
        <form className="admin-cloud-setup-form" onSubmit={handleSubmit} onKeyDown={preventComposingEnter} noValidate aria-busy={loading}>
          <div className="admin-login-field">
            <label htmlFor="cloud-change-current">Mật khẩu hiện tại</label>
            <div className="admin-input-wrap admin-input-wrap--secret admin-input-wrap--no-lead">
              <input
                id="cloud-change-current"
                name="cloudChangeCurrent"
                {...secretInputProps}
                value={currentPassword}
                placeholder="Nhập mật khẩu đang dùng…"
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                  clearField('currentPassword');
                }}
                autoComplete="current-password"
                aria-invalid={Boolean(fieldErrors.currentPassword)}
                aria-describedby={fieldErrors.currentPassword ? 'cloud-change-current-error' : undefined}
              />
              <button
                type="button"
                className="admin-secret-toggle-inline"
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-pressed={showPassword}
                disabled={loading}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? (
                  <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            </div>
            {fieldErrors.currentPassword && (
              <p className="admin-field-error" id="cloud-change-current-error">
                {fieldErrors.currentPassword}
              </p>
            )}
          </div>

          <div className="admin-login-field">
            <label htmlFor="cloud-change-new">Mật khẩu mới</label>
            <input
              id="cloud-change-new"
              name="cloudChangeNew"
              {...secretInputProps}
              value={newPassword}
              placeholder="Chữ hoa, chữ thường, số, ký tự đặc biệt…"
              onChange={(event) => {
                setNewPassword(event.target.value);
                clearField('newPassword');
              }}
              autoComplete="new-password"
              aria-invalid={Boolean(fieldErrors.newPassword)}
              aria-describedby={fieldErrors.newPassword ? 'cloud-change-new-error' : undefined}
            />
            {fieldErrors.newPassword && (
              <p className="admin-field-error" id="cloud-change-new-error">
                {fieldErrors.newPassword}
              </p>
            )}
          </div>

          <div className="admin-login-field">
            <label htmlFor="cloud-change-confirm">Xác nhận mật khẩu mới</label>
            <input
              id="cloud-change-confirm"
              name="cloudChangeConfirm"
              {...secretInputProps}
              value={confirmPassword}
              placeholder="Nhập lại mật khẩu mới…"
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                clearField('confirmPassword');
              }}
              autoComplete="new-password"
              aria-invalid={Boolean(fieldErrors.confirmPassword)}
              aria-describedby={fieldErrors.confirmPassword ? 'cloud-change-confirm-error' : undefined}
            />
            {fieldErrors.confirmPassword && (
              <p className="admin-field-error" id="cloud-change-confirm-error">
                {fieldErrors.confirmPassword}
              </p>
            )}
          </div>

          {error && (
            <div className="admin-form-error-box">
              <p className="admin-form-error" role="alert">
                <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>{error}</span>
              </p>
              {sessionExpired && (
                <button
                  type="button"
                  className="admin-secondary-button admin-setup-relogin-btn"
                  onClick={onRequireRelogin}
                >
                  Đăng nhập lại
                </button>
              )}
            </div>
          )}

          <div className="admin-setup-actions">
            <button type="button" className="admin-secondary-button" disabled={loading} onClick={onClose}>
              Hủy
            </button>
            <button type="submit" className="admin-primary-button" disabled={loading}>
              {loading && <Loader2 size={18} className="admin-spin" strokeWidth={2} aria-hidden="true" />}
              <span>{loading ? 'Đang đổi…' : 'Đổi mật khẩu'}</span>
            </button>
          </div>
        </form>
      )}
    </BottomSheet>
  );
}

export function AdminApp() {
  const demoInitial = readDemoAdminSection();
  const isDemoMode = demoInitial !== null;
  const [config, setConfig] = useState<AdminConfig | null>(
    isDemoMode ? { mode: 'development', cloud_sync_enabled: false } : null,
  );
  const [sessionState, setSessionState] = useState<'checking' | 'signed_out' | 'signed_in'>(
    isDemoMode ? 'signed_in' : 'checking',
  );
  const [section, selectSection] = useState<Section>(demoInitial ?? 'overview');
  const [orderRange, setOrderRange] = useState<Range>();
  const [shiftsInitialTab, setShiftsInitialTab] = useState<'review' | 'all' | 'timekeeping'>('all');
  const [quickPurchaseOpen, setQuickPurchaseOpen] = useState(false);
  const [costsRefreshNonce, setCostsRefreshNonce] = useState(0);
  const [focusCustomerSearch, setFocusCustomerSearch] = useState(false);
  const [inventoryOnlyLow, setInventoryOnlyLow] = useState(false);
  const [alerts, setAlerts] = useState<AdminAlertSnapshot>({
    pendingShifts: [],
    lowStockItems: [],
    totalCount: 0,
  });
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(() => readAlertsEnabled());
  const [devicePerm, setDevicePerm] = useState<NotificationPermissionState>(() => getNotificationPermission());
  const [pushDevice, setPushDevice] = useState<PushDeviceRegistration | null>(null);
  const [pushSyncState, setPushSyncState] = useState<PushSyncState>('idle');
  const [pushDetail, setPushDetail] = useState('');
  const [testPushLoading, setTestPushLoading] = useState(false);
  const [testPushMessage, setTestPushMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [toastAlert, setToastAlert] = useState<{
    title: string;
    body: string;
    target: 'shifts' | 'inventory' | 'sheet';
  } | null>(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const alertsEnabledRef = useRef(alertsEnabled);
  alertsEnabledRef.current = alertsEnabled;
  const nativeBridge = hasNativeNotificationBridge();
  function setSection(next: Section, range?: Range) {
    setOrderRange(range);
    if (next === 'shifts') setShiftsInitialTab('all');
    if (next === 'inventory') setInventoryOnlyLow(false);
    setFocusCustomerSearch(false);
    setToastAlert((prev) => (prev && prev.target === next ? null : prev));
    selectSection(next);
  }
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [signedInWithAccessCode, setSignedInWithAccessCode] = useState(false);
  const [setupBannerDismissed, setSetupBannerDismissed] = useState(false);
  const [cloudSetupOpen, setCloudSetupOpen] = useState(false);
  const [passwordChangeOpen, setPasswordChangeOpen] = useState(false);
  const [configuredCloudUsername, setConfiguredCloudUsername] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState('');

  useEffect(() => {
    const isLogin = sessionState === 'signed_out';
    document.documentElement.classList.toggle('is-login-canvas', isLogin);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', isLogin ? '#EFE4CC' : '#F5F5F4');
    return () => {
      document.documentElement.classList.remove('is-login-canvas');
    };
  }, [sessionState]);

  useEffect(() => {
    if (isDemoMode) return;
    const token = readSessionToken();
    if (!token) {
      setSessionState('signed_out');
      return;
    }
    let active = true;
    verifyAdminToken(token)
      .then((loaded) => {
        if (active) {
          setConfig(loaded);
          setSessionState('signed_in');
        }
      })
      .catch((failure) => {
        if (active) {
          clearSessionToken();
          setSessionNotice(failure instanceof Error ? failure.message : 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.');
          setSessionState('signed_out');
        }
      });
    return () => {
      active = false;
    };
  }, [isDemoMode]);

  const refreshAlerts = useCallback(async () => {
    if (sessionState !== 'signed_in') return;
    setAlertsLoading(true);
    try {
      const next = isDemoMode
        ? buildAdminAlerts(SYNTHETIC_SHIFTS, SYNTHETIC_INVENTORY_STOCK)
        : await fetchAdminAlertSnapshot().then((snap) => buildAdminAlerts(snap.shifts, snap.stock));
      setAlerts(next);
      syncAppBadge(next.totalCount);

      const currentKeys = new Set<string>([
        ...next.pendingShifts.map((shift) => `shift:${shift.shiftId}`),
        ...next.lowStockItems.map((item) => `stock:${item.itemId}`),
      ]);
      const freshShifts = next.pendingShifts.filter(
        (shift) => !notifiedIdsRef.current.has(`shift:${shift.shiftId}`),
      );
      const freshStock = next.lowStockItems.filter(
        (item) => !notifiedIdsRef.current.has(`stock:${item.itemId}`),
      );
      notifiedIdsRef.current = currentKeys;

      if (alertsEnabledRef.current && (freshShifts.length > 0 || freshStock.length > 0)) {
        let title = 'Cảnh báo cửa hàng';
        let body = '';
        let target: 'shifts' | 'inventory' | 'sheet' = 'sheet';
        if (freshShifts.length > 0 && freshStock.length > 0) {
          body = `${freshShifts.length} ca cần duyệt · ${freshStock.length} nguyên liệu sắp hết`;
          target = 'sheet';
        } else if (freshShifts.length > 0) {
          title = 'Có ca cần duyệt';
          body = `${freshShifts.length} ca chênh lệch tiền mặt cần duyệt`;
          target = 'shifts';
        } else {
          title = 'Nguyên liệu sắp hết';
          body =
            freshStock.length === 1 && freshStock[0]
              ? `${freshStock[0].name} còn ${freshStock[0].percent}%`
              : `${freshStock.length} nguyên liệu dưới 20% mức tối đa`;
          target = 'inventory';
        }
        setToastAlert({ title, body, target });
        dispatchDeviceAlert({
          id: [...currentKeys].sort().join('|').slice(0, 80) || 'alert',
          title,
          body,
          badge: next.totalCount,
        });
      }
    } finally {
      setAlertsLoading(false);
    }
  }, [isDemoMode, sessionState]);

  useEffect(() => subscribeNativeNotificationPermission(setDevicePerm), []);

  useEffect(() => {
    return subscribeNativePushEvents({
      onToken: (reg) => {
        setPushDevice(reg);
      },
      onError: (message) => {
        setPushSyncState('error');
        setPushDetail(message);
      },
      onOpen: (target) => {
        setNotificationsOpen(false);
        setMoreSheetOpen(false);
        setToastAlert(null);
        setFocusCustomerSearch(false);
        if (target === 'shifts') {
          setShiftsInitialTab('review');
          selectSection('shifts');
        } else {
          setInventoryOnlyLow(true);
          selectSection('inventory');
        }
      },
    });
  }, []);

  useEffect(() => {
    if (sessionState !== 'signed_in' || isDemoMode || !pushDevice) {
      if (sessionState !== 'signed_in') {
        setPushSyncState('idle');
        setPushDetail('');
        setTestPushMessage(null);
      }
      return;
    }
    let active = true;
    setPushSyncState('syncing');
    setPushDetail('');
    registerAdminPushDevice({
      device_token: pushDevice.token,
      apns_environment: pushDevice.environment,
      bundle_id: pushDevice.bundleId,
      alerts_enabled: alertsEnabled,
    })
      .then((res) => {
        if (!active) return;
        setPushSyncState(res.apns_configured ? 'registered' : 'unconfigured');
      })
      .catch((err) => {
        if (!active) return;
        setPushSyncState('error');
        setPushDetail(err instanceof Error ? err.message : 'Không đồng bộ được Apple Push.');
      });
    return () => {
      active = false;
    };
  }, [sessionState, isDemoMode, pushDevice, alertsEnabled]);

  useEffect(() => {
    if (!toastAlert) return;
    const timer = window.setTimeout(() => setToastAlert(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toastAlert]);

  useEffect(() => {
    if (sessionState !== 'signed_in') {
      notifiedIdsRef.current = new Set();
      setAlerts({ pendingShifts: [], lowStockItems: [], totalCount: 0 });
      setNotificationsOpen(false);
      setToastAlert(null);
      syncAppBadge(0);
      return;
    }
    void refreshAlerts();
    const interval = window.setInterval(() => void refreshAlerts(), 60_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshAlerts();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [sessionState, refreshAlerts]);

  useEffect(() => {
    if (isDemoMode) return undefined;
    return subscribeSessionExpired((message) => {
      setConfig(null);
      setMoreSheetOpen(false);
      setNotificationsOpen(false);
      setCloudSetupOpen(false);
      setPasswordChangeOpen(false);
      setSignedInWithAccessCode(false);
      setConfiguredCloudUsername(null);
      setToastAlert(null);
      notifiedIdsRef.current = new Set();
      syncAppBadge(0);
      setSessionNotice(message);
      setSessionState('signed_out');
    });
  }, [isDemoMode]);

  function logout() {
    if (!isDemoMode) void logoutAdmin(pushDevice?.token);
    setConfig(null);
    setSessionState('signed_out');
    setSection('overview');
    setMoreSheetOpen(false);
    setNotificationsOpen(false);
    setCloudSetupOpen(false);
    setPasswordChangeOpen(false);
    setSignedInWithAccessCode(false);
    setSetupBannerDismissed(false);
    setConfiguredCloudUsername(null);
    setToastAlert(null);
    setPushSyncState('idle');
    setPushDetail('');
    setTestPushMessage(null);
    notifiedIdsRef.current = new Set();
    syncAppBadge(0);
    setSessionNotice('');
  }

  if (sessionState === 'checking') {
    return (
      <main className="admin-loading" aria-busy="true">
        Đang kiểm tra phiên…
      </main>
    );
  }
  if (sessionState === 'signed_out') {
    return (
      <Login
        initialNotice={sessionNotice}
        onAuthorized={(_token, loaded, usedAccessCode) => {
          setConfig(loaded);
          setSignedInWithAccessCode(usedAccessCode);
          setSetupBannerDismissed(false);
          setConfiguredCloudUsername(null);
          setSessionNotice('');
          setSessionState('signed_in');
        }}
      />
    );
  }

  const activeNav = NAV.find((item) => item.id === section) ?? {
    id: 'overview' as const,
    label: 'Tổng quan',
    icon: BarChart3,
  };
  const showFirstTimeCloudSetup = !isDemoMode && signedInWithAccessCode && !configuredCloudUsername;
  const isMoreSectionActive =
    moreSheetOpen ||
    section === 'orders' ||
    section === 'loyalty' ||
    section === 'customers' ||
    section === 'menu' ||
    section === 'recipes' ||
    section === 'sync' ||
    section === 'guide';

  return (
    <div className="admin-shell">
      <a className="admin-skip" href="#admin-main">
        Bỏ qua điều hướng
      </a>
      <aside className="admin-sidebar" aria-label="Điều hướng quản trị">
        <div className="admin-sidebar-heading">
          <BrewPosLogo size={36} />
          <strong translate="no">BrewPOS</strong>
          <span>Quản trị</span>
        </div>
        <nav aria-label="Các mục quản trị">
          {NAV.map(({ id, label, icon: Icon }) => {
            const badgeCount =
              id === 'shifts'
                ? alerts.pendingShifts.length
                : id === 'inventory'
                  ? alerts.lowStockItems.length
                  : 0;
            return (
              <button
                key={id}
                type="button"
                aria-current={section === id ? 'page' : undefined}
                onClick={() => setSection(id)}
              >
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                <span>{label}</span>
                {badgeCount > 0 && (
                  <span className="admin-sidebar-badge tabular-nums" aria-hidden="true">
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="admin-sidebar-bottom">
          <div className="admin-sidebar-bottom__status">
            <ShieldCheck size={17} strokeWidth={1.75} aria-hidden="true" />
            <span>{isDemoMode ? 'Chế độ dữ liệu mẫu' : 'Phiên Cloud hợp lệ'}</span>
          </div>
          {showFirstTimeCloudSetup ? (
            <button
              type="button"
              className="admin-sidebar-setup-btn"
              onClick={() => setCloudSetupOpen(true)}
            >
              <KeyRound size={15} strokeWidth={1.75} aria-hidden="true" />
              <span>Thiết lập tài khoản Cloud</span>
            </button>
          ) : (
            <button
              type="button"
              className="admin-sidebar-setup-btn"
              onClick={() => setPasswordChangeOpen(true)}
            >
              <KeyRound size={15} strokeWidth={1.75} aria-hidden="true" />
              <span>Đổi mật khẩu Cloud</span>
            </button>
          )}
        </div>
      </aside>
      <div className="admin-workspace">
        <header className="admin-topbar">
          <div className="admin-topbar-brand">
            <BrewPosLogo size={28} className="admin-topbar-logo" />
            <span className="admin-topbar-title">{activeNav.label}</span>
          </div>
          <span className="admin-session-indicator">
            <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
            {isDemoMode ? 'Dữ liệu mẫu' : 'Đã xác thực'}
          </span>
          <button
            type="button"
            className="admin-topbar-bell"
            aria-label="Thông báo"
            onClick={() => setNotificationsOpen(true)}
          >
            <Bell size={20} strokeWidth={1.75} aria-hidden="true" />
            {alerts.totalCount > 0 && (
              <span className="admin-badge-pill tabular-nums" aria-hidden="true">
                {alerts.totalCount > 99 ? '99+' : alerts.totalCount}
              </span>
            )}
          </button>
          <button type="button" className="admin-logout" onClick={logout}>
            <LogOut size={17} strokeWidth={1.75} aria-hidden="true" />
            Đăng xuất
          </button>
        </header>
        <main id="admin-main" className="admin-content" tabIndex={-1}>
          <div className="admin-page-heading">
            <h1>{activeNav.label}</h1>
          </div>
          {!isDemoMode && signedInWithAccessCode && !setupBannerDismissed && !configuredCloudUsername && (
            <section className="admin-setup-banner" aria-label="Thiết lập tài khoản Cloud lần đầu">
              <div className="admin-setup-banner__body">
                <div className="admin-setup-banner__icon" aria-hidden="true">
                  <KeyRound size={18} strokeWidth={1.85} />
                </div>
                <div>
                  <h2>Thiết lập tài khoản Cloud</h2>
                  <p>Tạo tên đăng nhập &amp; mật khẩu riêng để mở app nhanh hơn.</p>
                </div>
              </div>
              <div className="admin-setup-banner__actions">
                <button
                  type="button"
                  className="admin-setup-banner__cta"
                  onClick={() => setCloudSetupOpen(true)}
                >
                  Thiết lập ngay
                </button>
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => setSetupBannerDismissed(true)}
                >
                  Để sau
                </button>
              </div>
            </section>
          )}
          {toastAlert && (
            <div className="admin-alert-toast" role="status" aria-live="polite">
              <button
                type="button"
                className="admin-alert-toast__body"
                onClick={() => {
                  const target = toastAlert.target;
                  setToastAlert(null);
                  if (target === 'shifts') {
                    setShiftsInitialTab('review');
                    selectSection('shifts');
                  } else if (target === 'inventory') {
                    setInventoryOnlyLow(true);
                    selectSection('inventory');
                  } else {
                    setNotificationsOpen(true);
                  }
                }}
              >
                <Bell size={18} strokeWidth={1.75} aria-hidden="true" />
                <span>
                  <strong>{toastAlert.title}</strong>
                  <small>{toastAlert.body}</small>
                </span>
              </button>
              <button
                type="button"
                className="admin-alert-toast__close"
                aria-label="Đóng thông báo"
                onClick={() => setToastAlert(null)}
              >
                <X size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          )}
          {section === 'overview' && (
            <OverviewPanel
              config={config}
              onNavigate={setSection}
              onOpenReview={() => {
                setShiftsInitialTab('review');
                selectSection('shifts');
              }}
              onQuickPurchase={() => setQuickPurchaseOpen(true)}
              onFindCustomer={() => {
                setSection('customers');
                setFocusCustomerSearch(true);
              }}
              demoMode={isDemoMode}
            />
          )}
          {section === 'orders' && <OrderHistory initialRange={orderRange} demoMode={isDemoMode} />}
          {section === 'shifts' && (
            <ShiftsAndStaffPanel initialTab={shiftsInitialTab} demoMode={isDemoMode} />
          )}
          {section === 'menu' && <MenuManager demoMode={isDemoMode} />}
          {section === 'loyalty' && <LoyaltyRulesPanel demoMode={isDemoMode} />}
          {section === 'customers' && (
            <CustomersPanel demoMode={isDemoMode} autoFocusSearch={focusCustomerSearch} />
          )}
          {section === 'costs' && <CostsAndProfitPanel key={costsRefreshNonce} demoMode={isDemoMode} />}
          {section === 'inventory' && (
            <IngredientsPanel demoMode={isDemoMode} initialOnlyLow={inventoryOnlyLow} />
          )}
          {section === 'recipes' && (
            <IngredientsPanel demoMode={isDemoMode} initialView="recipes" />
          )}
          {section === 'sync' && <RevenueDashboard mode="sync" demoMode={isDemoMode} />}
          {section === 'guide' && <GuidePanel />}
        </main>
      </div>

      <nav className="admin-mobile-tabbar" role="tablist" aria-label="Điều hướng nhanh">
        {([
          { id: 'overview', label: 'Tổng quan', icon: BarChart3 },
          { id: 'shifts', label: 'Ca làm', icon: Clock },
          { id: 'costs', label: 'Chi phí', icon: Wallet },
          { id: 'inventory', label: 'Kho', icon: Package },
        ] as const).map(({ id, label, icon: Icon }) => {
          const isSelected = !moreSheetOpen && section === id;
          const badgeCount =
            id === 'shifts'
              ? alerts.pendingShifts.length
              : id === 'inventory'
                ? alerts.lowStockItems.length
                : 0;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`admin-mobile-tabbar__item ${isSelected ? 'is-active' : ''}`}
              onClick={() => {
                setMoreSheetOpen(false);
                setSection(id);
              }}
            >
              <span className="admin-tab-icon-wrap" aria-hidden="true">
                <Icon size={20} strokeWidth={1.75} />
                {badgeCount > 0 && (
                  <span className="admin-tab-badge tabular-nums">
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </span>
              <span>{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          role="tab"
          aria-selected={isMoreSectionActive}
          className={`admin-mobile-tabbar__item ${isMoreSectionActive ? 'is-active' : ''}`}
          onClick={() => setMoreSheetOpen((prev) => !prev)}
        >
          <Ellipsis size={20} strokeWidth={1.75} aria-hidden="true" />
          <span>Thêm</span>
        </button>
      </nav>

      <BottomSheet
        open={moreSheetOpen}
        title="Thêm & Tài khoản"
        subtitle={isDemoMode ? 'Chế độ xem mẫu' : undefined}
        onClose={() => setMoreSheetOpen(false)}
      >
        <div className="admin-account-sheet">
          <div className="admin-account-sheet__grid">
            {([
              { id: 'orders', label: 'Đơn hàng', icon: ReceiptText },
              { id: 'loyalty', label: 'Tích điểm', icon: Gift },
              { id: 'customers', label: 'Khách tích điểm', icon: Star },
              { id: 'menu', label: 'Thực đơn', icon: BookOpen },
              { id: 'recipes', label: 'Công thức món', icon: ChefHat },
              { id: 'sync', label: 'Đồng bộ & Sao lưu', icon: RefreshCw },
              { id: 'guide', label: 'Hướng dẫn', icon: HelpCircle },
            ] as const).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`admin-account-sheet__tile ${section === id ? 'is-active' : ''}`}
                onClick={() => {
                  setSection(id);
                  setMoreSheetOpen(false);
                }}
              >
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>
          {showFirstTimeCloudSetup ? (
            <button
              type="button"
              className="admin-account-sheet__setup"
              onClick={() => {
                setMoreSheetOpen(false);
                setCloudSetupOpen(true);
              }}
            >
              <KeyRound size={17} strokeWidth={1.75} aria-hidden="true" />
              <span>Thiết lập tài khoản Cloud</span>
              <span className="admin-account-sheet__badge">Khuyên dùng</span>
            </button>
          ) : (
            <button
              type="button"
              className="admin-account-sheet__setup"
              onClick={() => {
                setMoreSheetOpen(false);
                setPasswordChangeOpen(true);
              }}
            >
              <KeyRound size={17} strokeWidth={1.75} aria-hidden="true" />
              <span>Đổi mật khẩu Cloud</span>
            </button>
          )}
          <button
            type="button"
            className="admin-account-sheet__logout"
            onClick={() => {
              setMoreSheetOpen(false);
              logout();
            }}
          >
            <LogOut size={17} strokeWidth={1.75} aria-hidden="true" />
            <span>Đăng xuất</span>
          </button>
        </div>
      </BottomSheet>

      <CloudAccountSetupSheet
        open={cloudSetupOpen}
        demoMode={isDemoMode}
        onClose={() => setCloudSetupOpen(false)}
        onConfigured={(saved) => {
          setConfiguredCloudUsername(saved);
          setSetupBannerDismissed(true);
        }}
        onRequireRelogin={logout}
      />

      <ChangeCloudPasswordSheet
        open={passwordChangeOpen}
        demoMode={isDemoMode}
        onClose={() => setPasswordChangeOpen(false)}
        onRequireRelogin={logout}
      />

      <QuickPurchaseSheet
        open={quickPurchaseOpen}
        demoMode={isDemoMode}
        onClose={() => setQuickPurchaseOpen(false)}
        onSaved={() => setCostsRefreshNonce((n) => n + 1)}
      />

      <NotificationSheet
        open={notificationsOpen}
        alerts={alerts}
        loading={alertsLoading}
        alertsEnabled={alertsEnabled}
        permission={devicePerm}
        nativeBridge={nativeBridge}
        pushSyncState={pushSyncState}
        pushDetail={pushDetail}
        testPushLoading={testPushLoading}
        testPushMessage={testPushMessage}
        onSendTestPush={() => {
          if (testPushLoading) return;
          setTestPushLoading(true);
          setTestPushMessage({
            tone: 'ok',
            text: 'Khóa màn hình ngay — thông báo sẽ đến sau 5 giây.',
          });
          void sendAdminTestPush(5)
            .then((res) => {
              setTestPushMessage({
                tone: 'ok',
                text: `Đã gửi tới ${res.sent} thiết bị qua Apple Push.`,
              });
            })
            .catch((err) => {
              setTestPushMessage({
                tone: 'error',
                text: err instanceof Error ? err.message : 'Không gửi được thông báo thử.',
              });
            })
            .finally(() => setTestPushLoading(false));
        }}
        onClose={() => setNotificationsOpen(false)}
        onRefresh={() => void refreshAlerts()}
        onToggleEnabled={(next) => {
          setAlertsEnabled(next);
          saveAlertsEnabled(next);
        }}
        onRequestPermission={() => {
          void requestDeviceNotificationPermission().then((status) => {
            if (!nativeBridge) setDevicePerm(status);
          });
        }}
        onOpenPendingShifts={() => {
          setShiftsInitialTab('review');
          setFocusCustomerSearch(false);
          selectSection('shifts');
        }}
        onOpenLowStock={() => {
          setInventoryOnlyLow(true);
          setFocusCustomerSearch(false);
          selectSection('inventory');
        }}
      />
    </div>
  );
}
