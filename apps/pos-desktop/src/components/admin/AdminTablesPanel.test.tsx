import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminTablesPanel } from './AdminTablesPanel';
import {
  CloudAdminTablesError,
  type CloudAdminTablesService,
  type CloudTableDto,
} from '../../data/tables/cloudAdminTablesService';

const SIGNED_OUT = { signed_in: false, username: null, expires_in_seconds: null };
const SIGNED_IN = { signed_in: true, username: 'chuquan', expires_in_seconds: 3600 };

function fakeService(overrides: Partial<CloudAdminTablesService> = {}, initial: CloudTableDto[] = []) {
  let tables = [...initial];
  let seq = 0;
  const service: CloudAdminTablesService = {
    available: true,
    status: vi.fn(async () => SIGNED_OUT),
    login: vi.fn(async () => SIGNED_IN),
    logout: vi.fn(async () => SIGNED_OUT),
    listTables: vi.fn(async () => tables),
    saveTable: vi.fn(async (tableId, input) => {
      const saved: CloudTableDto = { table_id: tableId ?? `t-${(seq += 1)}`, updated_at_epoch: 1, ...input,
        table_code: input.table_code.trim().toUpperCase(), name: input.name.trim() };
      tables = [...tables.filter((t) => t.table_id !== saved.table_id), saved];
      return saved;
    }),
    ...overrides,
  };
  return service;
}

async function signIn(service: CloudAdminTablesService) {
  render(<AdminTablesPanel service={service} />);
  fireEvent.change(await screen.findByLabelText(/Tên đăng nhập Admin Web/), { target: { value: 'chuquan' } });
  fireEvent.change(screen.getByLabelText(/Mật khẩu Admin Web/), { target: { value: 'mat-khau-thu' } });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập Cloud' }));
}

describe('AdminTablesPanel', () => {
  it('asks for the Admin Web account, not the POS admin, and clears the password after a wrong attempt', async () => {
    const service = fakeService({
      login: vi.fn(async () => {
        throw new CloudAdminTablesError('INVALID_CREDENTIALS', 'Tên đăng nhập hoặc mật khẩu Admin Web không đúng.');
      }),
    });
    await signIn(service);
    expect(await screen.findByText('Tên đăng nhập hoặc mật khẩu Admin Web không đúng.')).toBeInTheDocument();
    expect(screen.getByText(/không phải tài khoản Quản trị viên của máy POS/)).toBeInTheDocument();
    expect((screen.getByLabelText(/Mật khẩu Admin Web/) as HTMLInputElement).value).toBe('');
  });

  it('creates the first table, shows it as active and tells the cashier side will update', async () => {
    const service = fakeService();
    await signIn(service);
    expect(await screen.findByText('Chưa có bàn nào')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /Thêm bàn/ })[0]);
    fireEvent.change(screen.getByLabelText(/Mã bàn/), { target: { value: 'b01' } });
    fireEvent.change(screen.getByLabelText(/Tên bàn/), { target: { value: 'Bàn 01' } });
    fireEvent.click(within(screen.getByRole('form', { name: 'Thêm bàn mới' })).getByRole('button', { name: 'Thêm bàn' }));
    await waitFor(() => expect(service.saveTable).toHaveBeenCalledWith(null,
      { table_code: 'B01', name: 'Bàn 01', sort_order: 1, is_active: true }));
    expect(await screen.findByText(/Đã lưu Bàn 01/)).toBeInTheDocument();
    const row = screen.getByRole('cell', { name: 'Bàn 01' }).closest('tr')!;
    expect(within(row).getByText('Đang bật')).toBeInTheDocument();
    expect(screen.getByText('Danh sách bàn (1)')).toBeInTheDocument();
  });

  it('switches a table off and shows the Cloud message for a duplicate code', async () => {
    const existing: CloudTableDto = { table_id: 't-1', table_code: 'B01', name: 'Bàn 01', sort_order: 1, is_active: true, updated_at_epoch: 1 };
    const base = fakeService({}, [existing]);
    const service = fakeService({
      saveTable: vi.fn(async (tableId, input) => {
        if (tableId === null) throw new CloudAdminTablesError('DUPLICATE_CODE', 'Mã bàn "B01" đã tồn tại.');
        return base.saveTable(tableId, input);
      }),
    }, [existing]);
    await signIn(service);
    fireEvent.click(await screen.findByRole('button', { name: 'Tắt Bàn 01' }));
    expect(await screen.findByText(/Đã tắt Bàn 01/)).toBeInTheDocument();
    expect(screen.getByText('Đã tắt')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Thêm bàn' }));
    fireEvent.change(screen.getByLabelText(/Mã bàn/), { target: { value: 'B01' } });
    fireEvent.change(screen.getByLabelText(/Tên bàn/), { target: { value: 'Bàn trùng' } });
    fireEvent.click(within(screen.getByRole('form', { name: 'Thêm bàn mới' })).getByRole('button', { name: 'Thêm bàn' }));
    expect(await screen.findByText('Mã bàn "B01" đã tồn tại.')).toBeInTheDocument();
  });

  it('returns to the sign-in form when the Cloud session expires', async () => {
    const service = fakeService({
      status: vi.fn(async () => SIGNED_IN),
      listTables: vi.fn(async () => {
        throw new CloudAdminTablesError('LOGIN_REQUIRED', 'Phiên đăng nhập Admin Web đã hết hạn. Vui lòng đăng nhập lại.');
      }),
    });
    render(<AdminTablesPanel service={service} />);
    expect(await screen.findByText('Phiên đăng nhập Admin Web đã hết hạn. Vui lòng đăng nhập lại.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đăng nhập Cloud' })).toBeInTheDocument();
  });

  it('shows a retryable error when the Cloud cannot be reached', async () => {
    const listTables = vi.fn()
      .mockRejectedValueOnce(new CloudAdminTablesError('NETWORK', 'Không kết nối được tới Cloud.'))
      .mockResolvedValueOnce([]);
    const service = fakeService({ status: vi.fn(async () => SIGNED_IN), listTables });
    render(<AdminTablesPanel service={service} />);
    expect(await screen.findByText('Không kết nối được tới Cloud.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Chưa có bàn nào')).toBeInTheDocument();
  });

  it('explains that the browser preview cannot change tables', () => {
    render(<AdminTablesPanel service={{ ...fakeService(), available: false }} />);
    expect(screen.getByText('Chỉ dùng trong ứng dụng POS')).toBeInTheDocument();
  });
});
