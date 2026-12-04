import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  Coffee,
  Eye,
  EyeOff,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { Alert, Button, Input, Skeleton } from '../ui';
import {
  bootstrapAdmin,
  createStaffAccount,
  isStrongPassword,
  loginStaff,
  logoutStaff,
  needsAdminBootstrap,
  STRONG_PASSWORD_HINT,
  type StaffSessionDto,
} from '../../data/auth/authService';
import './staffAccess.css';

export interface StaffAccessProps {
  readonly onAuthenticated: (session: StaffSessionDto) => void;
  readonly sessionNotice?: string | null;
  readonly demoMode?: 'login' | 'bootstrap' | 'error' | 'locked';
}

type AccessMode = 'loading' | 'init_error' | 'bootstrap' | 'login';
type RoleTab = 'ADMIN' | 'STAFF';

interface FieldErrors {
  adminStaffId?: string;
  displayName?: string;
  staffId?: string;
  password?: string;
  initialStaffId?: string;
  initialStaffName?: string;
  initialStaffPassword?: string;
}

export function StaffAccess({
  onAuthenticated,
  sessionNotice = null,
  demoMode,
}: StaffAccessProps) {
  const [mode, setMode] = useState<AccessMode>(() => {
    if (demoMode === 'bootstrap') return 'bootstrap';
    if (demoMode === 'error') return 'init_error';
    if (demoMode === 'login' || demoMode === 'locked') return 'login';
    return 'loading';
  });
  const [roleTab, setRoleTab] = useState<RoleTab>('ADMIN');
  const [staffId, setStaffId] = useState('');
  const [adminStaffId, setAdminStaffId] = useState('admin123');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Optional first cashier account created alongside Admin during initial setup
  const [createInitialStaff, setCreateInitialStaff] = useState(false);
  const [initialStaffId, setInitialStaffId] = useState('nhanvien01');
  const [initialStaffName, setInitialStaffName] = useState('Thu ngân 1');
  const [initialStaffPassword, setInitialStaffPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    if (demoMode === 'error') {
      return 'Không thể kết nối cơ sở dữ liệu tài khoản trên máy. Hãy thử tải lại hoặc kiểm tra quyền truy cập thư mục dữ liệu.';
    }
    if (demoMode === 'locked') {
      return 'Tài khoản đã bị tạm khóa 15 phút do nhập sai mật khẩu 5 lần liên tiếp. Vui lòng chờ hết thời gian khóa hoặc nhờ Quản trị viên đặt lại mật khẩu.';
    }
    return null;
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [activeNotice, setActiveNotice] = useState<string | null>(sessionNotice);

  const adminTabRef = useRef<HTMLButtonElement | null>(null);
  const staffTabRef = useRef<HTMLButtonElement | null>(null);
  const adminStaffIdRef = useRef<HTMLInputElement | null>(null);
  const displayNameRef = useRef<HTMLInputElement | null>(null);
  const staffIdRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const initialStaffIdRef = useRef<HTMLInputElement | null>(null);
  const initialStaffNameRef = useRef<HTMLInputElement | null>(null);
  const initialStaffPasswordRef = useRef<HTMLInputElement | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setActiveNotice(sessionNotice);
  }, [sessionNotice]);

  const loadAccountState = useCallback(async () => {
    if (demoMode) return;
    setMode('loading');
    setError(null);
    setFieldErrors({});
    try {
      const needs = await needsAdminBootstrap();
      if (!isMountedRef.current) return;
      setMode(needs ? 'bootstrap' : 'login');
    } catch (err) {
      if (!isMountedRef.current) return;
      setMode('init_error');
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể đọc trạng thái tài khoản từ cơ sở dữ liệu. Hãy bấm Thử lại.',
      );
    }
  }, [demoMode]);

  useEffect(() => {
    void loadAccountState();
  }, [loadAccountState]);

  const handleSwitchRoleTab = (nextRole: RoleTab, focusTab = false) => {
    setRoleTab(nextRole);
    setError(null);
    setFieldErrors({});
    setActiveNotice(null);
    setStaffId('');
    setPassword('');
    setShowPassword(false);
    if (focusTab) {
      (nextRole === 'ADMIN' ? adminTabRef.current : staffTabRef.current)?.focus();
    }
  };

  const handlePasswordChange = (raw: string) => {
    setPassword(raw.slice(0, 64));
    if (fieldErrors.password) {
      setFieldErrors((prev) => ({ ...prev, password: undefined }));
    }
  };

  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) {
      event.preventDefault();
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || mode === 'loading' || mode === 'init_error') return;

    const nextFieldErrors: FieldErrors = {};
    const trimmedStaffId = staffId.trim().toLowerCase();
    const trimmedAdminStaffId = adminStaffId.trim().toLowerCase();
    const trimmedDisplayName = displayName.trim();
    const trimmedInitialStaffId = initialStaffId.trim().toLowerCase();
    const trimmedInitialStaffName = initialStaffName.trim();

    if (mode === 'bootstrap') {
      if (!/^[a-z0-9_-]{3,32}$/.test(trimmedAdminStaffId)) {
        nextFieldErrors.adminStaffId =
          'Tên đăng nhập Admin gồm 3–32 ký tự chữ thường, số, _ hoặc -.';
      }
      if (!trimmedDisplayName) {
        nextFieldErrors.displayName = 'Nhập tên hiển thị cho Quản trị viên (chủ quán).';
      }
      if (!isStrongPassword(password)) {
        nextFieldErrors.password = STRONG_PASSWORD_HINT;
      }
      if (createInitialStaff) {
        if (!/^[a-z0-9_-]{3,32}$/.test(trimmedInitialStaffId)) {
          nextFieldErrors.initialStaffId =
            'Tên đăng nhập nhân viên gồm 3–32 ký tự chữ thường, số, _ hoặc -.';
        } else if (trimmedInitialStaffId === trimmedAdminStaffId) {
          nextFieldErrors.initialStaffId =
            'Tên đăng nhập nhân viên không được trùng với tài khoản Admin.';
        }
        if (!trimmedInitialStaffName) {
          nextFieldErrors.initialStaffName = 'Nhập tên hiển thị cho nhân viên thu ngân.';
        }
        if (!isStrongPassword(initialStaffPassword)) {
          nextFieldErrors.initialStaffPassword = STRONG_PASSWORD_HINT;
        }
      }
    } else {
      if (!trimmedStaffId) {
        nextFieldErrors.staffId = 'Nhập tên đăng nhập.';
      } else if (!/^[a-z0-9_-]{3,32}$/.test(trimmedStaffId)) {
        nextFieldErrors.staffId = 'Tên đăng nhập gồm 3–32 ký tự chữ thường, số, _ hoặc -.';
      }
      if (!password) {
        nextFieldErrors.password = 'Nhập mật khẩu.';
      } else if (!isStrongPassword(password)) {
        nextFieldErrors.password = STRONG_PASSWORD_HINT;
      }
    }

    if (Object.values(nextFieldErrors).some(Boolean)) {
      setFieldErrors(nextFieldErrors);
      setError('Kiểm tra lại thông tin được đánh dấu bên dưới rồi thử lại.');
      if (nextFieldErrors.adminStaffId) adminStaffIdRef.current?.focus();
      else if (nextFieldErrors.displayName) displayNameRef.current?.focus();
      else if (nextFieldErrors.staffId) staffIdRef.current?.focus();
      else if (nextFieldErrors.password) passwordRef.current?.focus();
      else if (nextFieldErrors.initialStaffId) initialStaffIdRef.current?.focus();
      else if (nextFieldErrors.initialStaffName) initialStaffNameRef.current?.focus();
      else if (nextFieldErrors.initialStaffPassword) initialStaffPasswordRef.current?.focus();
      return;
    }

    if (demoMode) {
      setError('Đang ở chế độ xem trước giao diện. Hãy chạy ứng dụng BrewPOS để đăng nhập thật.');
      setPassword('');
      return;
    }

    setBusy(true);
    setError(null);
    setFieldErrors({});
    setActiveNotice(null);

    void (async () => {
      try {
        if (mode === 'bootstrap') {
          await bootstrapAdmin(trimmedDisplayName, password, trimmedAdminStaffId);
          const session = await loginStaff(trimmedAdminStaffId, password);
          if (createInitialStaff) {
            try {
              await createStaffAccount({
                staff_id: trimmedInitialStaffId,
                display_name: trimmedInitialStaffName,
                role: 'STAFF',
                pin: initialStaffPassword,
              });
            } catch (staffErr) {
              await logoutStaff().catch(() => {});
              setMode('login');
              setPassword('');
              setInitialStaffPassword('');
              setStaffId('');
              throw new Error(
                `Đã tạo tài khoản Quản trị viên "${trimmedAdminStaffId}", nhưng chưa tạo được tài khoản nhân viên: ${
                  staffErr instanceof Error ? staffErr.message : 'Lỗi không xác định.'
                } Hãy đăng nhập Quản trị viên để tạo tài khoản nhân viên.`,
              );
            }
          }
          setPassword('');
          setInitialStaffPassword('');
          setShowPassword(false);
          onAuthenticated(session);
          return;
        }

        const session = await loginStaff(trimmedStaffId, password);
        setPassword('');
        setShowPassword(false);
        if (session.role !== roleTab) {
          await logoutStaff().catch(() => {});
          throw new Error(
            `Tài khoản "${trimmedStaffId}" không thuộc nhóm ${
              roleTab === 'ADMIN' ? 'Quản trị viên' : 'Nhân viên'
            }. Hãy chọn đúng vai trò rồi đăng nhập lại.`,
          );
        }
        onAuthenticated(session);
      } catch (err) {
        if (!isMountedRef.current) return;
        setPassword('');
        setError(err instanceof Error ? err.message : 'Đăng nhập thất bại. Vui lòng thử lại.');
        requestAnimationFrame(() => {
          passwordRef.current?.focus();
        });
      } finally {
        if (isMountedRef.current) {
          setBusy(false);
        }
      }
    })();
  };

  const activeTabId = roleTab === 'ADMIN' ? 'staff-access-tab-admin' : 'staff-access-tab-staff';
  const activePanelId = 'staff-access-login-panel';

  return (
    <main className="staff-access">
      <div className="staff-access__center">
        <div className="staff-access__brand" translate="no">
          <span className="staff-access__brand-icon" aria-hidden="true">
            <Coffee size={24} strokeWidth={1.75} />
          </span>
          <span className="staff-access__brand-wordmark">
            Brew<span className="staff-access__brand-badge">POS</span>
          </span>
        </div>

        <section className="staff-access__card" aria-labelledby="staff-access-title">
          <div className="staff-access__header">
            <h1 id="staff-access-title">
              {mode === 'bootstrap' ? 'Thiết lập tài khoản BrewPOS' : 'Đăng nhập BrewPOS'}
            </h1>
            <p className="staff-access__subtitle">
              {mode === 'bootstrap'
                ? 'Tạo tài khoản Quản trị viên (chủ quán) với mật khẩu bảo mật cho lần sử dụng đầu tiên.'
                : 'Chọn vai trò, nhập tên đăng nhập và mật khẩu để bắt đầu ca.'}
            </p>
          </div>

          {activeNotice && !error && (
            <Alert variant="info" title="Phiên làm việc đã khóa" message={activeNotice} />
          )}

          {error && <Alert variant="error" title="Không thể tiếp tục" message={error} />}

          {mode === 'loading' ? (
            <div className="staff-access__loading" role="status" aria-live="polite" aria-busy="true">
              <div className="staff-access__skeleton-tabs">
                <Skeleton height="56px" />
                <Skeleton height="56px" />
              </div>
              <Skeleton height="44px" />
              <Skeleton height="44px" />
              <Skeleton height="52px" />
              <p className="staff-access__loading-text">Đang kiểm tra tài khoản…</p>
            </div>
          ) : mode === 'init_error' ? (
            <div className="staff-access__init-error">
              <Button
                type="button"
                variant="primary"
                leadingIcon={<RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => void loadAccountState()}
              >
                Thử lại
              </Button>
            </div>
          ) : (
            <>
              {mode === 'login' && (
                <div
                  className="staff-access__role-tabs"
                  role="tablist"
                  aria-label="Chọn vai trò đăng nhập"
                >
                  <button
                    ref={adminTabRef}
                    id="staff-access-tab-admin"
                    type="button"
                    role="tab"
                    aria-selected={roleTab === 'ADMIN'}
                    aria-controls={activePanelId}
                    tabIndex={roleTab === 'ADMIN' ? 0 : -1}
                    disabled={busy}
                    className={`staff-access__role-tab ${roleTab === 'ADMIN' ? 'is-active' : ''}`}
                    onClick={() => handleSwitchRoleTab('ADMIN')}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowRight' || event.key === 'End') {
                        event.preventDefault();
                        handleSwitchRoleTab('STAFF', true);
                      }
                    }}
                  >
                    <ShieldCheck size={20} strokeWidth={1.75} aria-hidden="true" />
                    <span>
                      <strong>Quản trị viên</strong>
                      <small>Quản lý cửa hàng</small>
                    </span>
                  </button>
                  <button
                    ref={staffTabRef}
                    id="staff-access-tab-staff"
                    type="button"
                    role="tab"
                    aria-selected={roleTab === 'STAFF'}
                    aria-controls={activePanelId}
                    tabIndex={roleTab === 'STAFF' ? 0 : -1}
                    disabled={busy}
                    className={`staff-access__role-tab ${roleTab === 'STAFF' ? 'is-active' : ''}`}
                    onClick={() => handleSwitchRoleTab('STAFF')}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowLeft' || event.key === 'Home') {
                        event.preventDefault();
                        handleSwitchRoleTab('ADMIN', true);
                      }
                    }}
                  >
                    <UsersRound size={20} strokeWidth={1.75} aria-hidden="true" />
                    <span>
                      <strong>Nhân viên</strong>
                      <small>Bán hàng tại quầy</small>
                    </span>
                  </button>
                </div>
              )}

              <div
                id={activePanelId}
                role={mode === 'login' ? 'tabpanel' : undefined}
                aria-labelledby={mode === 'login' ? activeTabId : undefined}
                className="staff-access__panel"
              >
                <form onSubmit={submit} onKeyDown={handleFormKeyDown} noValidate>
                  {mode === 'bootstrap' ? (
                    <>
                      <Input
                        inputRef={adminStaffIdRef}
                        label="Tên đăng nhập Quản trị viên"
                        name="adminStaffId"
                        leadingIcon={<UserRound size={16} strokeWidth={1.75} />}
                        placeholder="Ví dụ: admin123…"
                        value={adminStaffId}
                        error={fieldErrors.adminStaffId}
                        disabled={busy}
                        spellCheck={false}
                        autoComplete="username"
                        onChange={(event) => {
                          setAdminStaffId(
                            event.target.value.toLowerCase().replace(/\s+/g, ''),
                          );
                          if (fieldErrors.adminStaffId) {
                            setFieldErrors((prev) => ({ ...prev, adminStaffId: undefined }));
                          }
                        }}
                        maxLength={32}
                        required
                      />
                      <Input
                        inputRef={displayNameRef}
                        label="Tên hiển thị chủ quán"
                        name="displayName"
                        placeholder="Ví dụ: Quản trị viên…"
                        value={displayName}
                        error={fieldErrors.displayName}
                        disabled={busy}
                        onChange={(event) => {
                          setDisplayName(event.target.value);
                          if (fieldErrors.displayName) {
                            setFieldErrors((prev) => ({ ...prev, displayName: undefined }));
                          }
                        }}
                        maxLength={80}
                        autoComplete="name"
                        required
                      />
                    </>
                  ) : (
                    <Input
                      inputRef={staffIdRef}
                      label="Tên đăng nhập"
                      leadingIcon={<UserRound size={16} strokeWidth={1.75} />}
                      placeholder={
                        roleTab === 'ADMIN'
                          ? 'Nhập tên đăng nhập Admin…'
                          : 'Nhập tên đăng nhập nhân viên…'
                      }
                      value={staffId}
                      error={fieldErrors.staffId}
                      disabled={busy}
                      onChange={(event) => {
                        setStaffId(event.target.value.toLowerCase().replace(/\s+/g, ''));
                        if (fieldErrors.staffId) {
                          setFieldErrors((prev) => ({ ...prev, staffId: undefined }));
                        }
                      }}
                      autoComplete="username"
                      name="username"
                      spellCheck={false}
                      required
                    />
                  )}

                  <div className="staff-access__pin-row">
                    <Input
                      inputRef={passwordRef}
                      label={mode === 'bootstrap' ? 'Mật khẩu Quản trị viên' : 'Mật khẩu'}
                      leadingIcon={<LockKeyhole size={16} strokeWidth={1.75} />}
                      placeholder="Nhập mật khẩu…"
                      helperText={
                        fieldErrors.password
                          ? undefined
                          : 'Yêu cầu chữ hoa, chữ thường, số và ký tự đặc biệt.'
                      }
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      error={fieldErrors.password}
                      disabled={busy}
                      onChange={(event) => handlePasswordChange(event.target.value)}
                      autoComplete={
                        mode === 'bootstrap' ? 'new-password' : 'current-password'
                      }
                      name="password"
                      minLength={6}
                      maxLength={64}
                      required
                    />
                    <button
                      type="button"
                      className="staff-access__pin-toggle"
                      disabled={busy}
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      aria-pressed={showPassword}
                      title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      onClick={() => setShowPassword((v) => !v)}
                    >
                      {showPassword ? (
                        <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  {mode === 'bootstrap' && (
                    <div className="staff-access__bootstrap-extra">
                      <label className="staff-access__checkbox">
                        <input
                          type="checkbox"
                          checked={createInitialStaff}
                          disabled={busy}
                          onChange={(e) => setCreateInitialStaff(e.target.checked)}
                        />
                        <span>Tạo luôn tài khoản Nhân viên thu ngân riêng</span>
                      </label>
                      {createInitialStaff && (
                        <div className="staff-access__bootstrap-fields">
                          <Input
                            inputRef={initialStaffIdRef}
                            label="Tên đăng nhập nhân viên"
                            name="initialStaffId"
                            placeholder="Ví dụ: thungan01…"
                            value={initialStaffId}
                            error={fieldErrors.initialStaffId}
                            disabled={busy}
                            spellCheck={false}
                            autoComplete="off"
                            onChange={(e) => {
                              setInitialStaffId(
                                e.target.value.toLowerCase().replace(/\s+/g, ''),
                              );
                              if (fieldErrors.initialStaffId) {
                                setFieldErrors((prev) => ({
                                  ...prev,
                                  initialStaffId: undefined,
                                }));
                              }
                            }}
                            maxLength={32}
                            required
                          />
                          <Input
                            inputRef={initialStaffNameRef}
                            label="Tên hiển thị nhân viên"
                            name="initialStaffName"
                            placeholder="Ví dụ: Nguyễn Lan - Thu ngân…"
                            value={initialStaffName}
                            error={fieldErrors.initialStaffName}
                            disabled={busy}
                            onChange={(e) => {
                              setInitialStaffName(e.target.value);
                              if (fieldErrors.initialStaffName) {
                                setFieldErrors((prev) => ({
                                  ...prev,
                                  initialStaffName: undefined,
                                }));
                              }
                            }}
                            maxLength={80}
                            required
                          />
                          <Input
                            inputRef={initialStaffPasswordRef}
                            label="Mật khẩu nhân viên"
                            name="initialStaffPassword"
                            placeholder="Ví dụ: Staff@123…"
                            type={showPassword ? 'text' : 'password'}
                            value={initialStaffPassword}
                            error={fieldErrors.initialStaffPassword}
                            disabled={busy}
                            autoComplete="new-password"
                            onChange={(e) => {
                              setInitialStaffPassword(e.target.value.slice(0, 64));
                              if (fieldErrors.initialStaffPassword) {
                                setFieldErrors((prev) => ({
                                  ...prev,
                                  initialStaffPassword: undefined,
                                }));
                              }
                            }}
                            minLength={6}
                            maxLength={64}
                            required
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    className="staff-access__submit-btn"
                    disabled={busy}
                    loading={busy}
                    loadingText="Đang xác thực…"
                    leadingIcon={
                      mode === 'bootstrap' || roleTab === 'ADMIN' ? (
                        <ShieldCheck size={18} strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <UsersRound size={18} strokeWidth={1.75} aria-hidden="true" />
                      )
                    }
                  >
                    {mode === 'bootstrap' ? 'Tạo tài khoản và đăng nhập' : 'Đăng nhập'}
                  </Button>
                </form>
              </div>
            </>
          )}

          <div className="staff-access__help">
            <strong>Quên mật khẩu?</strong>
            <span>
              {roleTab === 'STAFF' && mode === 'login'
                ? 'Nhờ Quản trị viên đăng nhập và đặt lại mật khẩu trong mục Nhân viên.'
                : 'Quản trị viên khác có thể đặt lại mật khẩu trong mục Nhân viên, hoặc liên hệ người thiết lập hệ thống.'}
            </span>
          </div>
        </section>
      </div>

      <footer className="staff-access__footer">
        <span translate="no">BrewPOS</span> · Hệ thống bán hàng tại quầy
      </footer>
    </main>
  );
}
