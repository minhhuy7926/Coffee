import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CustomersPanel } from './CustomersPanel';

const loadRules = vi.fn();
const saveRules = vi.fn();
const search = vi.fn();
const loadCustomer = vi.fn();
const reveal = vi.fn();
const adjust = vi.fn();
const updateCustomer = vi.fn();
vi.mock('./api', () => ({
  loadLoyaltyRules: (...args: unknown[]) => loadRules(...args),
  saveLoyaltyRules: (...args: unknown[]) => saveRules(...args),
  searchLoyaltyCustomers: (...args: unknown[]) => search(...args),
  loadLoyaltyCustomer: (...args: unknown[]) => loadCustomer(...args),
  revealLoyaltyPhone: (...args: unknown[]) => reveal(...args),
  adjustLoyaltyPoints: (...args: unknown[]) => adjust(...args),
  updateLoyaltyCustomer: (...args: unknown[]) => updateCustomer(...args),
}));

const rule = { rule_version: 1, earn_unit_vnd: 10000, point_value_vnd: 500, min_redeem_points: 20,
  max_redeem_percent: 100, expiry_months: 12, created_at_epoch: 1797400000 };
const customer = { customer_id: 'cust-lan-0001', phone_masked: '09•• ••• 123', display_name: 'Lan', balance: 24,
  entry_count: 3, last_activity_epoch: 1797400000 };
const detail = {
  customer: { customer_id: 'cust-lan-0001', phone_masked: '09•• ••• 123', display_name: 'Lan', marketing_consent: false, created_at_epoch: 1797000000 },
  balance: 24, earned: 24, redeemed: 0, balance_value_vnd: 12000,
  ledger: [{ entry_id: 'e1', kind: 'EARN', points: 8, order_id: 'ORD-0412', reason: null, occurred_at_epoch: 1797400000 }],
};

beforeEach(() => {
  vi.clearAllMocks();
  loadRules.mockResolvedValue({ active: rule, history: [rule] });
  search.mockResolvedValue({ rules_configured: true, customers: [customer] });
  loadCustomer.mockResolvedValue(detail);
  reveal.mockResolvedValue('0912345123');
  adjust.mockResolvedValue(29);
  updateCustomer.mockResolvedValue({
    customer_id: 'cust-lan-0001',
    display_name: 'Lan Anh',
    phone_masked: '09•• ••• 888',
  });
});

it('shows a clear "not enabled" state and saves the approved rule only on demand', async () => {
  loadRules.mockResolvedValue({ active: null, history: [] });
  search.mockResolvedValue({ rules_configured: false, customers: [] });
  saveRules.mockResolvedValue(rule);
  render(<CustomersPanel />);
  expect(await screen.findByText('Chưa bật tích điểm')).toBeVisible();
  expect(screen.getByText(/Chưa có khách tích điểm/)).toBeVisible();
  expect(saveRules).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Thiết lập quy tắc' }));
  expect(screen.getByLabelText('Trả tối đa bằng điểm (% hóa đơn)')).toHaveValue('100');
  fireEvent.click(screen.getByRole('button', { name: 'Lưu quy tắc' }));
  await waitFor(() => expect(saveRules).toHaveBeenCalledWith({ earn_unit_vnd: 10000, point_value_vnd: 500,
    min_redeem_points: 20, max_redeem_percent: 100, expiry_months: 12 }));
  expect(await screen.findByText(/1 điểm cho mỗi 10\.000/)).toBeVisible();
});

it('masks phone numbers, reveals only on request and requires a reason to adjust', async () => {
  render(<CustomersPanel />);
  const row = (await screen.findByText('Lan')).closest('tr') as HTMLElement;
  expect(within(row).getByText('09•• ••• 123')).toBeVisible();
  expect(document.body.textContent).not.toContain('0912345123');
  fireEvent.click(within(row).getByRole('button', { name: 'Xem lịch sử' }));
  expect(await screen.findByText('Tích điểm')).toBeVisible();
  expect(screen.getByText('+8')).toBeVisible();
  expect(reveal).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Xem số đầy đủ/ }));
  expect(await screen.findByText('0912345123')).toBeVisible();

  fireEvent.change(screen.getByLabelText('Số điểm'), { target: { value: '5' } });
  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'abc' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cộng điểm' }));
  expect(await screen.findByText('Nhập lý do điều chỉnh (từ 5 đến 200 ký tự).')).toBeVisible();
  expect(adjust).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'Bù điểm đơn mất mạng' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cộng điểm' }));
  expect(adjust).not.toHaveBeenCalled();

  const confirmDialog = await screen.findByRole('alertdialog');
  expect(within(confirmDialog).getByText('Xác nhận cộng 5 điểm?')).toBeVisible();
  expect(within(confirmDialog).getByText('Bù điểm đơn mất mạng')).toBeVisible();
  expect(within(confirmDialog).getByText('24 → 29 điểm')).toBeVisible();

  fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Hủy' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(adjust).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Số điểm')).toHaveValue('5');

  fireEvent.click(screen.getByRole('button', { name: 'Cộng điểm' }));
  const confirmAgain = await screen.findByRole('alertdialog');
  fireEvent.click(within(confirmAgain).getByRole('button', { name: 'Xác nhận cộng điểm' }));

  await waitFor(() => expect(adjust).toHaveBeenCalledWith(expect.objectContaining({
    customer_id: 'cust-lan-0001', points: 5, reason: 'Bù điểm đơn mất mạng' })));
  expect(await screen.findByText('Đã ghi điều chỉnh. Điểm hiện có: 29.')).toBeVisible();
});

it('keeps typed input and explains the failure when the server refuses', async () => {
  adjust.mockRejectedValue(new Error('Không thể trừ nhiều hơn số điểm khách đang có.'));
  render(<CustomersPanel />);
  fireEvent.click(within((await screen.findByText('Lan')).closest('tr') as HTMLElement).getByRole('button', { name: 'Xem lịch sử' }));
  await screen.findByText('Lịch sử điểm');
  fireEvent.change(screen.getByLabelText('Loại điều chỉnh'), { target: { value: 'subtract' } });
  fireEvent.change(screen.getByLabelText('Số điểm'), { target: { value: '500' } });
  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'Trừ điểm nhập nhầm' } });
  fireEvent.click(screen.getByRole('button', { name: 'Trừ điểm' }));
  expect(adjust).not.toHaveBeenCalled();

  const confirmDialog = await screen.findByRole('alertdialog');
  expect(within(confirmDialog).getByText('Xác nhận trừ 500 điểm?')).toBeVisible();
  fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Xác nhận trừ điểm' }));

  expect(await screen.findByText('Không thể trừ nhiều hơn số điểm khách đang có.')).toBeVisible();
  expect(screen.getByLabelText('Số điểm')).toHaveValue('500');
  expect(adjust).toHaveBeenCalledWith(expect.objectContaining({ points: -500 }));
});

it('shows the network error instead of an empty list', async () => {
  search.mockRejectedValue(new Error('Không tìm được khách hàng. Kiểm tra mạng rồi thử lại.'));
  render(<CustomersPanel />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm được khách hàng');
  expect(screen.queryByText(/Chưa có khách tích điểm/)).not.toBeInTheDocument();
});

it('edits customer name and phone, handles duplicate phone conflict while keeping input', async () => {
  updateCustomer.mockRejectedValueOnce(new Error('Số điện thoại này đã thuộc về một khách hàng khác.'));
  render(<CustomersPanel />);
  const row = (await screen.findByText('Lan')).closest('tr') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: 'Xem lịch sử' }));
  await screen.findByText('Lịch sử điểm');

  fireEvent.click(screen.getByRole('button', { name: /Sửa thông tin/ }));
  const nameInput = await screen.findByLabelText('Tên khách hàng');
  const phoneInput = screen.getByLabelText('Số điện thoại');
  await waitFor(() => expect(phoneInput).toHaveValue('0912345123'));

  fireEvent.change(nameInput, { target: { value: 'Lan Anh' } });
  fireEvent.change(phoneInput, { target: { value: '0987654888' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

  expect(await screen.findByText('Số điện thoại này đã thuộc về một khách hàng khác.')).toBeVisible();
  expect(phoneInput).toHaveValue('0987654888');

  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  await waitFor(() =>
    expect(updateCustomer).toHaveBeenLastCalledWith('cust-lan-0001', 'Lan Anh', '0987654888'),
  );
  expect(await screen.findByText('Đã cập nhật thông tin khách hàng.')).toBeVisible();
  expect(screen.getByRole('dialog')).toHaveTextContent('Lan Anh');
});
