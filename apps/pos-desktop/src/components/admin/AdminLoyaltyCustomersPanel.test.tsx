import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminLoyaltyCustomersPanel } from './AdminLoyaltyCustomersPanel';
import {
  CloudAdminTablesError, type CloudCustomerService, type LoyaltyCustomerDetail,
} from '../../data/tables/cloudAdminTablesService';

const session = { signed_in: true, username: 'owner-test', expires_in_seconds: 3600 };
const customer = { customer_id: 'member-001', display_name: 'Khách mẫu', phone_masked: '09•• ••• 000' };
const detail: LoyaltyCustomerDetail = {
  customer, balance: 30, ledger: [
    { entry_id: 'manual', points: 10, kind: 'ADJUST', reason: 'Bù điểm thử', occurred_at_epoch: 1750000000, order_id: null },
    { entry_id: 'order', points: 20, kind: 'EARN', reason: null, occurred_at_epoch: 1700000000, order_id: 'order-test' },
  ],
};
const phone = '0'.repeat(10);
function setup(overrides: Partial<CloudCustomerService> = {}) {
  const service: CloudCustomerService = {
    available: true,
    status: vi.fn(async () => session),
    login: vi.fn(async () => session),
    logout: vi.fn(async () => ({ ...session, signed_in: false })),
    listCustomers: vi.fn(async () => [{ ...customer, balance: 30, entry_count: 2 }]),
    getCustomer: vi.fn(async () => detail),
    revealPhone: vi.fn(async () => phone),
    updateCustomer: vi.fn(async (_id, displayName, rawPhone) => ({ ...customer, display_name: displayName, phone_masked: rawPhone.slice(0, 2) + '•• ••• ' + rawPhone.slice(-3) })),
    adjustPoints: vi.fn(async () => ({ status: 'adjusted' as const, balance: 35 })),
    ...overrides,
  };
  render(<AdminLoyaltyCustomersPanel service={service} />);
  return service;
}
function click(name: string) { fireEvent.click(screen.getByRole('button', { name })); }
function type(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
async function open() {
  fireEvent.click(await screen.findByRole('button', { name: 'Xem Khách mẫu' }));
  await screen.findByText('Bù điểm thử');
}

describe('Khách tích điểm', () => {
  it('reuses Admin Web login, displays masked results and uses the order date, not manual activity', async () => {
    const service = setup();
    expect(screen.getByRole('status')).toHaveTextContent('Đang kiểm tra');
    expect(await screen.findByText(customer.phone_masked)).toBeVisible();
    expect(service.login).not.toHaveBeenCalled();
    expect(service.revealPhone).not.toHaveBeenCalled();
    const fmt = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
    expect(await screen.findByText(fmt.format(1700000000000))).toBeVisible();
    type(/Số điện thoại/, '  Mẫu ');
    click('Tìm');
    await waitFor(() => expect(service.listCustomers).toHaveBeenCalledWith('Mẫu'));
    await screen.findByText(customer.phone_masked);
    type(/Số điện thoại/, '000');
    click('Tìm');
    await waitFor(() => expect(service.listCustomers).toHaveBeenCalledWith('000'));
    await screen.findByText(customer.phone_masked);
  });

  it('asks for Cloud login only when needed and shows empty state', async () => {
    const service = setup({ status: async () => ({ ...session, signed_in: false }), listCustomers: async () => [] });
    await screen.findByText('Đăng nhập Admin Web');
    type(/Tên đăng nhập/, 'owner-test');
    type(/Mật khẩu/, crypto.randomUUID());
    click('Đăng nhập');
    expect(await screen.findByText('Chưa có khách tích điểm.')).toBeVisible();
    expect(service.login).toHaveBeenCalledTimes(1);
  });

  it('reveals only on request and masks again on blur and back', async () => {
    const service = setup();
    await open();
    expect(screen.queryByText(phone)).toBeNull();
    click('Hiện SĐT');
    await screen.findByText(phone);
    expect(service.revealPhone).toHaveBeenCalledWith(customer.customer_id);
    fireEvent.blur(window);
    expect(screen.queryByText(phone)).toBeNull();
    click('Hiện SĐT');
    await screen.findByText(phone);
    click('Danh sách');
    await screen.findByText(customer.phone_masked);
    expect(screen.queryByText(phone)).toBeNull();
  });

  it('requires a valid amount, trimmed reason and explicit confirmation to debit', async () => {
    const service = setup({ adjustPoints: vi.fn(async () => ({ status: 'adjusted' as const, balance: 25 })) });
    await open();
    click('Trừ');
    const submit = screen.getByRole('button', { name: 'Điều chỉnh' });
    type(/Số điểm/, '5');
    type(/Lý do/, ' 1234 ');
    expect(submit).toBeDisabled();
    type(/Lý do/, ' Nhập nhầm ');
    for (const n of ['0', '-2', '1.2', '100001', '1e3']) {
      type(/Số điểm/, n);
      expect(submit).toBeDisabled();
    }
    type(/Số điểm/, '5');
    click('Điều chỉnh');
    expect(within(screen.getByRole('dialog')).getByText('Nhập nhầm')).toBeVisible();
    click('Hủy');
    expect(service.adjustPoints).not.toHaveBeenCalled();
    click('Điều chỉnh');
    click('Xác nhận');
    await screen.findByText(/Số dư 25 điểm/);
    expect(service.adjustPoints).toHaveBeenCalledExactlyOnceWith({
      customer_id: customer.customer_id, points: -5, reason: 'Nhập nhầm',
      idempotency_key: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/),
    });
  });

  it('keeps the same key after ambiguous failure and generates a new one after success', async () => {
    const adjust = vi.fn<CloudCustomerService['adjustPoints']>()
      .mockRejectedValueOnce(new CloudAdminTablesError('NETWORK', 'offline'))
      .mockResolvedValueOnce({ status: 'duplicate', balance: 35 })
      .mockResolvedValue({ status: 'adjusted', balance: 40 });
    setup({ adjustPoints: adjust });
    await open();
    const prepare = () => { type(/Số điểm/, '5'); type(/Lý do/, 'Bổ sung'); };
    const send = () => { click('Điều chỉnh'); click('Xác nhận'); };
    prepare();
    send();
    await screen.findByText(/Chưa rõ kết quả/);
    send();
    await screen.findByText(/Đã ghi trước đó/);
    await screen.findByText('Bù điểm thử');
    prepare();
    send();
    await screen.findByText(/Số dư 40 điểm/);
    expect(adjust.mock.calls[0][0].points).toBe(5);
    expect(adjust.mock.calls[0]).toEqual(adjust.mock.calls[1]);
    expect(adjust.mock.calls[2][0].idempotency_key).not.toBe(adjust.mock.calls[0][0].idempotency_key);
  });

  it('loads purchase times only on the visible page and excludes manual credits', async () => {
    const service = setup({
      listCustomers: async () => Array.from({ length: 7 }, (_, i) => ({
        ...customer, customer_id: 'member-00' + i, display_name: 'Mẫu ' + i, balance: 30, entry_count: 1,
      })),
      getCustomer: vi.fn(async () => ({ ...detail, ledger: detail.ledger.slice(0, 1) })),
    });
    await screen.findByText('Mẫu 0');
    await waitFor(() => expect(screen.getAllByText('—')).toHaveLength(6));
    expect(service.getCustomer).toHaveBeenCalledTimes(6);
    click('Trang sau');
    await screen.findByText('Mẫu 6');
    expect(await screen.findByText('—')).toBeVisible();
    expect(service.getCustomer).toHaveBeenCalledTimes(7);
  });

  it('ignores a late search response when a new search has finished', async () => {
    let finish!: (value: []) => void;
    const first = new Promise<[]>(resolve => { finish = resolve; });
    setup({ listCustomers: vi.fn().mockReturnValueOnce(first).mockResolvedValue([{ ...customer, balance: 1, entry_count: 0 }]) });
    await screen.findByText('Đang tải khách…');
    type(/Số điện thoại/, 'Khách');
    click('Tìm');
    await screen.findByText('Khách mẫu');
    finish([]);
    await first;
    expect(screen.getByText('Khách mẫu')).toBeVisible();
  });

  it('drops customer data on expired Cloud session', async () => {
    setup({ revealPhone: async () => { throw new CloudAdminTablesError('LOGIN_REQUIRED', 'expired'); } });
    await open();
    click('Hiện SĐT');
    await screen.findByText('Đăng nhập Admin Web');
    expect(screen.queryByText(customer.phone_masked)).toBeNull();
    expect(screen.queryByText('Bù điểm thử')).toBeNull();
  });

  it('distinguishes failed search and empty results', async () => {
    setup({ listCustomers: vi.fn().mockRejectedValueOnce(new CloudAdminTablesError('NETWORK', 'offline')).mockResolvedValue([]) });
    await screen.findByText(/Chưa kết nối được Cloud/);
    type(/Số điện thoại/, 'mẫu');
    click('Tìm');
    expect(await screen.findByText('Không tìm thấy khách.')).toBeVisible();
  });
});
