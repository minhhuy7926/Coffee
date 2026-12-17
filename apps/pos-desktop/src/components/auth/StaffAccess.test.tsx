import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaffAccess } from './StaffAccess';

const authMock = vi.hoisted(() => ({
  STRONG_PASSWORD_HINT:
    'Mật khẩu 6–64 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt (ví dụ: @, #, !).',
  isStrongPassword: (value: string) =>
    value.length >= 6 &&
    value.length <= 64 &&
    !/\s/.test(value) &&
    /[A-Z]/.test(value) &&
    /[a-z]/.test(value) &&
    /\d/.test(value) &&
    /[^A-Za-z0-9\s]/.test(value),
  needsAdminBootstrap: vi.fn(async () => false),
  bootstrapAdmin: vi.fn(async () => {}),
  createStaffAccount: vi.fn(async () => {}),
  loginStaff: vi.fn(async () => ({
    session_token: 'test-token',
    staff_id: 'staff01',
    display_name: 'Nhân viên',
    role: 'STAFF' as 'STAFF' | 'ADMIN',
  })),
  loginCloudAdmin: vi.fn(async () => ({
    session_token: 'cloud-token',
    staff_id: 'admin123',
    display_name: 'Quản trị viên',
    role: 'ADMIN' as 'STAFF' | 'ADMIN',
  })),
  logoutStaff: vi.fn(async () => {}),
}));

vi.mock('../../data/auth/authService', () => authMock);

describe('BP-13 staff access UI (Admin + Staff strong password login)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMock.needsAdminBootstrap.mockResolvedValue(false);
    authMock.loginStaff.mockResolvedValue({
      session_token: 'test-token',
      staff_id: 'staff01',
      display_name: 'Nhân viên',
      role: 'STAFF',
    });
    authMock.loginCloudAdmin.mockResolvedValue({
      session_token: 'cloud-token', staff_id: 'admin123', display_name: 'Quản trị viên', role: 'ADMIN',
    });
  });

  it('shows only username & password without account chips, enforces strong password, resets on tab switch, and signs in', async () => {
    const onAuthenticated = vi.fn();
    render(<StaffAccess onAuthenticated={onAuthenticated} />);

    expect(await screen.findByRole('tab', { name: /Nhân viên/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: /Quản trị viên/ }));
    const username = await screen.findByLabelText(/Tài khoản Admin Cloud/);
    const password = screen.getByLabelText(/Mật khẩu Admin Cloud/);
    expect(username).toHaveValue('');
    expect(password).toHaveAttribute('type', 'password');
    expect(screen.queryByRole('group', { name: 'Chọn nhanh tài khoản' })).not.toBeInTheDocument();

    // Cloud validates its own password policy; one sign-in opens the Admin workspace.
    fireEvent.change(username, { target: { value: 'admin123' } });
    fireEvent.change(password, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hiện mật khẩu' }));
    expect(password).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    await waitFor(() => expect(authMock.loginCloudAdmin).toHaveBeenCalledWith('admin123', '123456'));
    expect(authMock.loginStaff).not.toHaveBeenCalled();

    // Switch to Nhân viên tab via ArrowRight — must clear username, password, visibility, and error
    const adminTab = screen.getByRole('tab', { name: /Quản trị viên/ });
    fireEvent.keyDown(adminTab, { key: 'ArrowRight' });
    const staffTab = screen.getByRole('tab', { name: /Nhân viên/ });
    expect(staffTab).toHaveAttribute('aria-selected', 'true');
    expect(username).toHaveValue('');
    expect(password).toHaveValue('');
    expect(password).toHaveAttribute('type', 'password');

    // Valid strong password signs in cleanly
    fireEvent.change(username, { target: { value: 'staff01' } });
    fireEvent.change(password, { target: { value: 'Staff@123' } });
    expect(password).toHaveValue('Staff@123');

    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    await waitFor(() =>
      expect(onAuthenticated).toHaveBeenCalledWith(expect.objectContaining({ role: 'STAFF' })),
    );
    expect(authMock.loginStaff).toHaveBeenCalledWith('staff01', 'Staff@123');
  });

  it('rejects a Staff session on Admin tab AND an Admin session on Staff tab, logging out mismatched sessions', async () => {
    const onAuthenticated = vi.fn();
    render(<StaffAccess onAuthenticated={onAuthenticated} />);

    fireEvent.click(await screen.findByRole('tab', { name: /Quản trị viên/ }));
    authMock.loginCloudAdmin.mockResolvedValueOnce({
      session_token: 'staff-token', staff_id: 'staff01', display_name: 'Nhân viên', role: 'STAFF',
    });
    fireEvent.change(await screen.findByLabelText(/Tài khoản Admin Cloud/), {
      target: { value: 'staff01' },
    });
    fireEvent.change(screen.getByLabelText(/Mật khẩu Admin Cloud/), { target: { value: 'Staff@123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(
      await screen.findByText(/không thuộc nhóm Quản trị viên/),
    ).toBeInTheDocument();
    expect(authMock.logoutStaff).toHaveBeenCalledTimes(1);
    expect(onAuthenticated).not.toHaveBeenCalled();

    authMock.loginStaff.mockResolvedValueOnce({
      session_token: 'admin-token',
      staff_id: 'admin123',
      display_name: 'Quản trị viên',
      role: 'ADMIN',
    });
    fireEvent.click(screen.getByRole('tab', { name: /Nhân viên/ }));
    fireEvent.change(screen.getByLabelText(/Tên đăng nhập/), {
      target: { value: 'admin123' },
    });
    fireEvent.change(screen.getByLabelText(/^Mật khẩu/), { target: { value: 'Admin@123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByText(/không thuộc nhóm Nhân viên/)).toBeInTheDocument();
    expect(authMock.logoutStaff).toHaveBeenCalledTimes(2);
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it('shows lockout message and clears password after 5 failed attempts', async () => {
    authMock.loginStaff.mockRejectedValueOnce(
      new Error(
        'Tài khoản đã bị tạm khóa 15 phút do nhập sai mật khẩu 5 lần liên tiếp. Vui lòng chờ hết thời gian khóa hoặc nhờ Quản trị viên đặt lại mật khẩu.',
      ),
    );

    render(<StaffAccess onAuthenticated={vi.fn()} />);

    fireEvent.change(await screen.findByLabelText(/Tên đăng nhập/), {
      target: { value: 'admin123' },
    });
    const password = screen.getByLabelText(/^Mật khẩu/);
    fireEvent.change(password, { target: { value: 'Wrong@999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(
      await screen.findByText(/nhập sai mật khẩu 5 lần liên tiếp/),
    ).toBeInTheDocument();
    expect(password).toHaveValue('');
  });

  it('recovers from backend init error via Retry', async () => {
    authMock.needsAdminBootstrap.mockRejectedValueOnce(new Error('SQLite bị khóa tạm thời'));

    render(<StaffAccess onAuthenticated={vi.fn()} />);

    expect(await screen.findByText('SQLite bị khóa tạm thời')).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: 'Thử lại' });

    authMock.needsAdminBootstrap.mockResolvedValueOnce(false);
    fireEvent.click(retryBtn);

    expect(await screen.findByLabelText(/Tên đăng nhập/)).toBeEnabled();
  });

  it('supports first-run Admin bootstrap with custom admin123 & strong password and optional Staff account', async () => {
    authMock.needsAdminBootstrap.mockResolvedValue(true);
    authMock.loginStaff.mockResolvedValue({
      session_token: 'admin-boot-token',
      staff_id: 'admin123',
      display_name: 'Quản trị viên',
      role: 'ADMIN',
    });
    const onAuthenticated = vi.fn();

    render(<StaffAccess onAuthenticated={onAuthenticated} />);

    fireEvent.change(await screen.findByLabelText(/Tên hiển thị chủ quán/), {
      target: { value: 'Quản trị viên' },
    });
    fireEvent.change(screen.getByLabelText(/Mật khẩu Quản trị viên/), {
      target: { value: 'Admin@123' },
    });

    fireEvent.click(screen.getByLabelText(/Tạo luôn tài khoản Nhân viên/));
    fireEvent.change(screen.getByLabelText(/Tên đăng nhập nhân viên/), {
      target: { value: 'admin123' },
    });
    fireEvent.change(screen.getByLabelText(/Mật khẩu nhân viên/), {
      target: { value: 'Staff@123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản chủ quán' }));

    expect(
      await screen.findByText(/Tên đăng nhập nhân viên không được trùng với tài khoản Admin/),
    ).toBeInTheDocument();
    expect(authMock.bootstrapAdmin).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Tên đăng nhập nhân viên/), {
      target: { value: 'thungan01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản chủ quán' }));

    await waitFor(() =>
      expect(onAuthenticated).toHaveBeenCalledWith(expect.objectContaining({ role: 'ADMIN' })),
    );
    expect(authMock.bootstrapAdmin).toHaveBeenCalledWith('Quản trị viên', 'Admin@123', 'admin123');
    expect(authMock.createStaffAccount).toHaveBeenCalledWith({
      staff_id: 'thungan01',
      display_name: 'Thu ngân 1',
      role: 'STAFF',
      pin: 'Staff@123',
    });
  });

  it('displays session expiration notice when provided', async () => {
    render(
      <StaffAccess
        onAuthenticated={vi.fn()}
        sessionNotice="Phiên làm việc đã tự khóa sau 15 phút không thao tác."
      />,
    );

    expect(
      await screen.findByText('Phiên làm việc đã tự khóa sau 15 phút không thao tác.'),
    ).toBeInTheDocument();
  });
});
