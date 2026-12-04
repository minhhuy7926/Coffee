import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminApp } from './AdminApp';

const ADMIN = 'A'.repeat(43);
const STAFF = 'S'.repeat(43);

function mockApi() {
  const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
    const token = String((options.headers as Record<string, string>).Authorization ?? '');
    if (token === `Bearer ${ADMIN}`) {
      if (url.endsWith('/menu/catalog')) return new Response(JSON.stringify({ revision: 0, categories: [], products: [], variants: [] }), { status: 200 });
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
    const code = await screen.findByLabelText('Mã truy cập Admin');
    fireEvent.change(code, { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Mã truy cập không hợp lệ hoặc đã hết hạn.')).toBeVisible();
    expect(screen.queryByText('Kết nối hệ thống')).not.toBeInTheDocument();

    fireEvent.change(code, { target: { value: STAFF } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Tài khoản này không có quyền quản trị.')).toBeVisible();
    expect(sessionStorage.length).toBe(0);

    fireEvent.change(code, { target: { value: ADMIN } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Kết nối hệ thống')).toBeVisible();
    expect(sessionStorage.length).toBe(1);
    mounted.unmount();

    render(<AdminApp />);
    expect(await screen.findByText('Kết nối hệ thống')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
    expect(await screen.findByLabelText('Mã truy cập Admin')).toBeVisible();
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  it('exposes mobile navigation and closes it after choosing a page', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    render(<AdminApp />);
    expect(await screen.findByText('Kết nối hệ thống')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Mở menu' }));
    expect(screen.getByRole('button', { name: 'Đóng menu' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Thực đơn' }));
    expect(await screen.findByRole('heading', { name: 'Danh sách món' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Mở menu' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Nhóm' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm theo tên hoặc mã' }), { target: { value: 'không có' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Hiển thị' }), { target: { value: 'hidden' } });
    fireEvent.click(screen.getByRole('button', { name: /^Món$/ }));
    expect(screen.getByRole('searchbox', { name: 'Tìm theo tên hoặc mã' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Hiển thị' })).toHaveValue('all');
    fireEvent.click(screen.getByRole('button', { name: 'Mở menu' }));
    fireEvent.keyDown(screen.getByRole('complementary', { name: 'Điều hướng quản trị' }), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Mở menu' })).toHaveFocus();
  });
});
