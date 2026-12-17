import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminApp } from './AdminApp';

const ADMIN = 'A'.repeat(43);
const STAFF = 'S'.repeat(43);

function mockApi() {
  const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('/auth/admin-login')) {
      const body = JSON.parse(String(options.body)) as { username: string; password: string };
      if (body.username === 'admin' && body.password === 'Secret1!')
        return new Response(JSON.stringify({ token: ADMIN, token_type: 'Bearer', expires_in_seconds: 43200 }), { status: 200 });
      return new Response(JSON.stringify({ error: { code: 'INVALID_CREDENTIALS' } }), { status: 401 });
    }
    const token = String((options.headers as Record<string, string>).Authorization ?? '');
    if (token === `Bearer ${ADMIN}`) {
      if (url.endsWith('/menu/catalog')) return new Response(JSON.stringify({ revision: 0, categories: [], products: [], variants: [] }), { status: 200 });
      if (url.endsWith('/inventory/stock')) {
        return new Response(JSON.stringify({ low_stock_threshold_percent: 20, items: [], movements: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ mode: 'development', cloud_sync_enabled: false }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: token === `Bearer ${STAFF}` ? 'FORBIDDEN' : 'UNAUTHORIZED' }), { status: token === `Bearer ${STAFF}` ? 403 : 401 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => { sessionStorage.clear(); mockApi(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('BP21 Admin API session', () => {
  it('rejects wrong and Staff tokens, signs in Admin, restores on reload, then logs out', async () => {
    const mounted = render(<AdminApp />);
    expect(await screen.findByLabelText('Tên đăng nhập Admin')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Thiết lập đăng nhập lần đầu bằng mã Admin' }));
    const code = await screen.findByLabelText('Mã truy cập Admin');
    fireEvent.change(code, { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Mã truy cập không hợp lệ hoặc đã hết hạn.')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Tổng quan' })).not.toBeInTheDocument();

    fireEvent.change(code, { target: { value: STAFF } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Tài khoản này không có quyền quản trị.')).toBeVisible();
    expect(sessionStorage.length).toBe(0);

    fireEvent.change(code, { target: { value: ADMIN } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeVisible();
    expect(sessionStorage.length).toBe(1);
    mounted.unmount();

    render(<AdminApp />);
    expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
    expect(await screen.findByLabelText('Tên đăng nhập Admin')).toBeVisible();
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  it('keeps remote-admin sections including Kho nguyên liệu and Hướng dẫn without duplicate Cloud buttons', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    render(<AdminApp />);
    expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Quản lý bàn' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ưu đãi' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tài khoản Cloud' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kho nguyên liệu' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Tích điểm' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Công thức món' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Hướng dẫn' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Kho nguyên liệu' }));
    expect(await screen.findByRole('heading', { name: /Danh sách tồn kho/ })).toBeVisible();
    expect(screen.queryByLabelText('Tên đăng nhập Admin')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hướng dẫn' }));
    expect(await screen.findByText(/Hướng dẫn nhanh BrewPOS/)).toBeVisible();
    expect(screen.queryByLabelText('Tên đăng nhập Admin')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tích điểm' }));
    expect(await screen.findByRole('heading', { name: 'Quy tắc tích điểm' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Công thức món' }));
    expect(await screen.findByRole('heading', { name: 'Công thức món' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Thực đơn' }));
    expect(await screen.findByRole('heading', { name: 'Danh sách món' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Nhóm' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm theo tên hoặc mã' }), { target: { value: 'không có' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Trạng thái' }), { target: { value: 'hidden' } });
    fireEvent.click(screen.getByRole('button', { name: /^Món$/ }));
    expect(screen.getByRole('searchbox', { name: 'Tìm theo tên hoặc mã' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Trạng thái' })).toHaveValue('all');
    expect(screen.getByRole('option', { name: 'Ngừng bán' })).toHaveValue('hidden');
  });

  it('redirects cleanly to login with expiry notice when an API returns 401 mid-session', async () => {
    let expireSession = false;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/admin/config')) {
        return new Response(JSON.stringify({ mode: 'development', cloud_sync_enabled: false }), { status: 200 });
      }
      if (expireSession && url.endsWith('/inventory/stock')) {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    render(<AdminApp />);
    expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeVisible();

    expireSession = true;
    fireEvent.click(screen.getByRole('button', { name: 'Kho nguyên liệu' }));
    expect(await screen.findByLabelText('Tên đăng nhập Admin')).toBeVisible();
    expect(await screen.findByRole('alert')).toHaveTextContent('Phiên quản trị đã hết hạn');
    expect(sessionStorage.length).toBe(0);
  });

  it('supports 5-tab iOS bottom navigation and Thêm & Tài khoản bottom sheet', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    render(<AdminApp />);
    expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeVisible();

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Tổng quan', 'Ca làm', 'Chi phí', 'Kho', 'Thêm']);

    const inventoryTab = screen.getByRole('tab', { name: 'Kho' });
    fireEvent.click(inventoryTab);
    expect(await screen.findByRole('heading', { name: /Danh sách tồn kho/ })).toBeVisible();
    expect(inventoryTab).toHaveAttribute('aria-selected', 'true');

    const moreTab = screen.getByRole('tab', { name: 'Thêm' });
    fireEvent.click(moreTab);
    const sheet = await screen.findByRole('dialog', { name: 'Thêm & Tài khoản' });
    expect(sheet).toBeVisible();
    expect(sheet).toHaveTextContent('Đơn hàng');
    expect(sheet).toHaveTextContent('Khách tích điểm');
    expect(sheet).toHaveTextContent('Tích điểm');
    expect(sheet).toHaveTextContent('Công thức món');
    expect(sheet).toHaveTextContent('Thực đơn');
    expect(sheet).toHaveTextContent('Đồng bộ');
    expect(sheet).toHaveTextContent('Hướng dẫn');
    expect(sheet).not.toHaveTextContent('Quản lý bàn');
    expect(sheet).not.toHaveTextContent('Chi phí');

    fireEvent.click(screen.getAllByRole('button', { name: 'Đăng xuất' }).at(-1)!);
    expect(await screen.findByLabelText('Tên đăng nhập Admin')).toBeVisible();
  });

  it('signs in with Admin username and password, and rejects a wrong password', async () => {
    const fetchMock = mockApi();
    render(<AdminApp />);
    const username = await screen.findByLabelText('Tên đăng nhập Admin');
    const password = screen.getByLabelText('Mật khẩu');
    fireEvent.change(username, { target: { value: 'Admin' } });
    fireEvent.change(password, { target: { value: 'wrong123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Tên đăng nhập hoặc mật khẩu không đúng.')).toBeVisible();
    expect(sessionStorage.length).toBe(0);

    fireEvent.change(password, { target: { value: 'Secret1!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeVisible();
    expect(sessionStorage.getItem('brewpos.admin.access')).toBe(ADMIN);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/auth/admin-login'), expect.objectContaining({ method: 'POST' }));
  });

  it('renders shared dark logo login, validates empty submit, toggles password visibility, and expands help', async () => {
    const { container } = render(<AdminApp />);
    expect(await screen.findByRole('heading', { name: 'Đăng nhập Quản trị' })).toBeVisible();
    expect(container.querySelector('svg[data-tone="dark"]')).toBeInTheDocument();

    const passwordInput = screen.getByLabelText('Mật khẩu') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');
    const toggleBtn = screen.getByRole('button', { name: 'Hiện mật khẩu' });
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggleBtn);
    expect(passwordInput.type).toBe('text');
    expect(screen.getByRole('button', { name: 'Ẩn mật khẩu' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Nhập tên đăng nhập Admin.')).toBeVisible();
    expect(screen.getByText('Nhập mật khẩu.')).toBeVisible();

    const helpBtn = screen.getByRole('button', { name: 'Trợ giúp đăng nhập' });
    expect(helpBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(helpBtn);
    expect(helpBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Tài khoản Cloud dùng riêng với tài khoản máy quầy Windows/)).toBeVisible();
    fireEvent.click(helpBtn);
    expect(helpBtn).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Cloud password change and server logout', () => {
  const NEXT = 'N'.repeat(43);

  function mockSession() {
    const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
      const token = String((options.headers as Record<string, string> | undefined)?.Authorization ?? '');
      if (url.endsWith('/auth/logout')) return new Response(JSON.stringify({ status: 'logged_out' }), { status: 200 });
      if (url.endsWith('/admin/password/change')) {
        const body = JSON.parse(String(options.body)) as { current_password: string; new_password: string };
        if (body.current_password !== 'Current1!')
          return new Response(JSON.stringify({ error: { code: 'CURRENT_PASSWORD_INVALID' } }), { status: 422 });
        return new Response(JSON.stringify({ status: 'password_changed', token: NEXT, token_type: 'Bearer', expires_in_seconds: 43200 }), { status: 200 });
      }
      if (token === `Bearer ${ADMIN}` || token === `Bearer ${NEXT}`)
        return new Response(JSON.stringify({ mode: 'development', cloud_sync_enabled: false }), { status: 200 });
      return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('keeps the session on a wrong current password and stores the new token after a change', async () => {
    mockSession();
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    render(<AdminApp />);
    expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: 'Đổi mật khẩu Cloud' })[0]!);
    const current = await screen.findByLabelText('Mật khẩu hiện tại');
    const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));

    fireEvent.change(screen.getByLabelText('Mật khẩu mới'), { target: { value: 'weak' } });
    submit();
    expect(await screen.findByText('Kiểm tra lại thông tin được đánh dấu bên dưới.')).toBeVisible();

    fireEvent.change(current, { target: { value: 'Wrong1!x' } });
    fireEvent.change(screen.getByLabelText('Mật khẩu mới'), { target: { value: 'Brand#New2' } });
    fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu mới'), { target: { value: 'Brand#New2' } });
    submit();
    expect(await screen.findByText('Mật khẩu hiện tại không đúng.')).toBeVisible();
    expect(sessionStorage.getItem('brewpos.admin.access')).toBe(ADMIN);

    fireEvent.change(current, { target: { value: 'Current1!' } });
    submit();
    expect(await screen.findByText('Đã đổi mật khẩu Cloud')).toBeVisible();
    expect(sessionStorage.getItem('brewpos.admin.access')).toBe(NEXT);
  });

  it('revokes the token on the server when signing out', async () => {
    const fetchMock = mockSession();
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    render(<AdminApp />);
    expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
    expect(await screen.findByLabelText('Tên đăng nhập Admin')).toBeVisible();
    expect(sessionStorage.length).toBe(0);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/auth/logout'),
      expect.objectContaining({ method: 'POST', headers: { Authorization: `Bearer ${ADMIN}` } })));
  });
});
