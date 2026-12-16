import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  Unlock,
  UsersRound,
} from 'lucide-react';
import {
  createStaffAccount,
  deleteStaffAccount,
  isStrongPassword,
  listStaffAccounts,
  resetStaffPin,
  setStaffActive,
  STRONG_PASSWORD_HINT,
  type StaffAccountSummaryDto,
} from '../../data/auth/authService';
import { Alert, Badge, Button, Dialog, EmptyState, Input, Skeleton } from '../ui';

export interface StaffManagerDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function StaffManagerDialog({ open, onClose }: StaffManagerDialogProps) {
  const [tab, setTab] = useState<'list' | 'create'>('list');
  const [accounts, setAccounts] = useState<StaffAccountSummaryDto[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  const [staffId, setStaffId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'STAFF' | 'ADMIN'>('STAFF');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshAccounts = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      setAccounts(await listStaffAccounts());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách tài khoản.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setMessage(null);
      setError(null);
      setResetTargetId(null);
      setResetPasswordValue('');
      setDeleteTargetId(null);
      void refreshAccounts();
    }
  }, [open, refreshAccounts]);

  const guardImeEnter = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) {
      event.preventDefault();
    }
  };

  const submitCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const trimmedId = staffId.trim().toLowerCase();
    const trimmedName = displayName.trim();
    if (!/^[a-z0-9_-]{3,32}$/.test(trimmedId)) {
      setError('Tên đăng nhập gồm 3–32 ký tự chữ thường, số, _ hoặc -.');
      return;
    }
    if (!trimmedName) {
      setError('Nhập tên hiển thị cho tài khoản.');
      return;
    }
    if (!isStrongPassword(password)) {
      setError(STRONG_PASSWORD_HINT);
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    void createStaffAccount({
      staff_id: trimmedId,
      display_name: trimmedName,
      role,
      pin: password,
    })
      .then(async () => {
        setMessage(`Đã tạo tài khoản "${trimmedId}" (${role === 'ADMIN' ? 'Quản trị viên' : 'Nhân viên'}).`);
        setStaffId('');
        setDisplayName('');
        setPassword('');
        setShowPassword(false);
        setRole('STAFF');
        setTab('list');
        await refreshAccounts();
      })
      .catch((err) => {
        setPassword('');
        setError(err instanceof Error ? err.message : 'Không thể tạo tài khoản.');
      })
      .finally(() => setBusy(false));
  };

  const submitResetPassword = (event: FormEvent<HTMLFormElement>, targetId: string) => {
    event.preventDefault();
    if (busy) return;
    if (!isStrongPassword(resetPasswordValue)) {
      setError(STRONG_PASSWORD_HINT);
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    void resetStaffPin(targetId, resetPasswordValue)
      .then(async () => {
        setMessage(`Đã đặt lại mật khẩu mới và mở khóa cho tài khoản "${targetId}".`);
        setResetTargetId(null);
        setResetPasswordValue('');
        await refreshAccounts();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể đặt lại mật khẩu.'))
      .finally(() => setBusy(false));
  };

  const handleToggleActive = (acc: StaffAccountSummaryDto) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const nextActive = !acc.is_active;
    void setStaffActive(acc.staff_id, nextActive)
      .then(async () => {
        setMessage(
          nextActive
            ? `Đã mở khóa tài khoản "${acc.staff_id}".`
            : `Đã khóa tài khoản "${acc.staff_id}".`,
        );
        await refreshAccounts();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể đổi trạng thái tài khoản.'))
      .finally(() => setBusy(false));
  };

  const handleConfirmDelete = (acc: StaffAccountSummaryDto) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    void deleteStaffAccount(acc.staff_id)
      .then(async () => {
        setMessage(`Đã xóa tài khoản "${acc.staff_id}" (${acc.display_name}).`);
        setDeleteTargetId(null);
        if (resetTargetId === acc.staff_id) {
          setResetTargetId(null);
          setResetPasswordValue('');
        }
        await refreshAccounts();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể xóa tài khoản.'))
      .finally(() => setBusy(false));
  };

  return (
    <Dialog
      className="staff-manager-dialog"
      open={open}
      onClose={onClose}
      title="Quản lý tài khoản Admin & Nhân viên"
      description="Tạo tài khoản riêng cho nhân viên thu ngân, đặt lại mật khẩu, khóa hoặc xóa tài khoản."
      busy={busy}
    >
      <div className="staff-manager-tabs" role="tablist" aria-label="Chế độ quản lý nhân viên">
        <Button
          role="tab"
          aria-selected={tab === 'list'}
          variant={tab === 'list' ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => setTab('list')}
        >
          {`Danh sách (${accounts.length})`}
        </Button>
        <Button
          role="tab"
          aria-selected={tab === 'create'}
          variant={tab === 'create' ? 'primary' : 'secondary'}
          size="sm"
          leadingIcon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}
          onClick={() => {
            setTab('create');
            setError(null);
            setMessage(null);
          }}
        >
          Tạo tài khoản mới
        </Button>
        {tab === 'list' && (
          <Button
            variant="ghost"
            size="sm"
            disabled={loadingList || busy}
            leadingIcon={<RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => void refreshAccounts()}
          >
            Làm mới
          </Button>
        )}
      </div>

      {message && <Alert variant="success" title="Hoàn tất" message={message} />}
      {error && <Alert variant="error" title="Không thể thực hiện" message={error} />}

      {tab === 'list' ? (
        <div className="staff-manager-list">
          {loadingList && accounts.length === 0 ? (
            <div className="staff-access__loading" role="status" aria-busy="true">
              <Skeleton height="64px" />
              <Skeleton height="64px" />
              <p className="staff-access__loading-text">Đang tải danh sách tài khoản…</p>
            </div>
          ) : accounts.length === 0 ? (
            <EmptyState
              icon={<UsersRound size={24} strokeWidth={1.75} aria-hidden="true" />}
              title="Chưa có tài khoản nào"
              description="Tạo tài khoản mới để cấp quyền bán hàng cho nhân viên thu ngân."
              action={
                <Button variant="primary" size="sm" onClick={() => setTab('create')}>
                  Tạo tài khoản mới
                </Button>
              }
            />
          ) : (
            accounts.map((acc) => (
              <div key={acc.staff_id} className="staff-manager-row">
                <div className="staff-manager-row__top">
                  <div>
                    <div className="staff-manager-row__identity">
                      <strong>{acc.display_name}</strong>
                      <Badge variant={acc.role === 'ADMIN' ? 'info' : 'neutral'}>
                        {acc.role === 'ADMIN' ? 'Quản trị viên' : 'Nhân viên'}
                      </Badge>
                      {!acc.is_active ? (
                        <Badge variant="warning">Đã khóa</Badge>
                      ) : acc.is_locked ? (
                        <Badge variant="warning">Tạm khóa sai mật khẩu</Badge>
                      ) : (
                        <Badge variant="success">Đang hoạt động</Badge>
                      )}
                    </div>
                    <div className="staff-manager-row__meta">
                      Tên đăng nhập: <code>{acc.staff_id}</code>
                    </div>
                  </div>
                  <div className="staff-manager-row__actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      leadingIcon={<KeyRound size={16} strokeWidth={1.75} aria-hidden="true" />}
                      onClick={() => {
                        setResetTargetId(acc.staff_id);
                        setResetPasswordValue('');
                        setDeleteTargetId(null);
                        setError(null);
                      }}
                    >
                      Đổi mật khẩu
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      leadingIcon={
                        acc.is_active ? (
                          <Lock size={16} strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <Unlock size={16} strokeWidth={1.75} aria-hidden="true" />
                        )
                      }
                      onClick={() => handleToggleActive(acc)}
                    >
                      {acc.is_active ? 'Khóa' : 'Mở khóa'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      leadingIcon={<Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />}
                      onClick={() => {
                        setDeleteTargetId(acc.staff_id);
                        setResetTargetId(null);
                        setError(null);
                      }}
                    >
                      Xóa
                    </Button>
                  </div>
                </div>

                {deleteTargetId === acc.staff_id && (
                  <div className="staff-manager-delete-confirm" role="alertdialog" aria-label={`Xác nhận xóa ${acc.staff_id}`}>
                    <p>
                      Xác nhận xóa tài khoản <strong>{acc.display_name}</strong> (<code>{acc.staff_id}</code>)? Tài khoản sẽ ngừng đăng nhập ngay, lịch sử ca &amp; hóa đơn cũ vẫn được giữ nguyên.
                    </p>
                    <div className="staff-manager-delete-confirm__actions">
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={busy}
                        loading={busy}
                        loadingText="Đang xóa…"
                        onClick={() => handleConfirmDelete(acc)}
                      >
                        Xác nhận xóa
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => setDeleteTargetId(null)}
                      >
                        Hủy
                      </Button>
                    </div>
                  </div>
                )}

                {resetTargetId === acc.staff_id && (
                  <form
                    className="staff-manager-reset"
                    onSubmit={(event) => submitResetPassword(event, acc.staff_id)}
                    onKeyDown={guardImeEnter}
                  >
                    <div className="staff-manager-reset__field">
                      <Input
                        label={`Mật khẩu mới cho ${acc.staff_id}`}
                        name="resetPassword"
                        type="text"
                        autoComplete="new-password"
                        value={resetPasswordValue}
                        disabled={busy}
                        onChange={(e) => setResetPasswordValue(e.target.value.slice(0, 64))}
                        placeholder="Ví dụ: Staff@123…"
                        helperText={STRONG_PASSWORD_HINT}
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={busy}
                      loading={busy}
                      loadingText="Đang lưu…"
                    >
                      Lưu mật khẩu mới
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => setResetTargetId(null)}
                    >
                      Hủy
                    </Button>
                  </form>
                )}
              </div>
            ))
          )}
        </div>
      ) : (
        <form className="staff-manager-form" onSubmit={submitCreate} onKeyDown={guardImeEnter}>
          <Input
            label="Tên đăng nhập"
            name="newStaffId"
            placeholder="Ví dụ: thungan01…"
            value={staffId}
            disabled={busy}
            spellCheck={false}
            onChange={(event) =>
              setStaffId(event.target.value.toLowerCase().replace(/\s+/g, ''))
            }
            maxLength={32}
            autoComplete="off"
            required
          />
          <Input
            label="Tên hiển thị"
            name="newDisplayName"
            placeholder="Ví dụ: Nguyễn Lan - Thu ngân…"
            value={displayName}
            disabled={busy}
            onChange={(event) => setDisplayName(event.target.value)}
            maxLength={80}
            autoComplete="name"
            required
          />
          <div className="staff-manager-form__select-group">
            <label htmlFor="staff-role">Vai trò</label>
            <select
              id="staff-role"
              name="role"
              value={role}
              disabled={busy}
              onChange={(event) => setRole(event.target.value as 'STAFF' | 'ADMIN')}
            >
              <option value="STAFF">Nhân viên (bán hàng, thanh toán tiền mặt, in bill)</option>
              <option value="ADMIN">Quản trị viên (toàn quyền quản lý)</option>
            </select>
          </div>
          <div className="staff-access__pin-row">
            <Input
              label="Mật khẩu"
              name="newStaffPassword"
              placeholder="Ví dụ: Staff@123…"
              helperText={STRONG_PASSWORD_HINT}
              type={showPassword ? 'text' : 'password'}
              value={password}
              disabled={busy}
              onChange={(event) => setPassword(event.target.value.slice(0, 64))}
              minLength={6}
              maxLength={64}
              autoComplete="new-password"
              required
            />
            <button
              type="button"
              className="staff-access__pin-toggle"
              disabled={busy}
              aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? (
                <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          </div>
          <Button type="submit" variant="primary" disabled={busy} loading={busy} loadingText="Đang tạo…">
            Tạo tài khoản
          </Button>
        </form>
      )}
    </Dialog>
  );
}
