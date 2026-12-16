import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OrderLoyaltyPhone } from './OrderLoyaltyPhone';
import { AdminLoyaltyRulesPanel } from '../admin/AdminLoyaltyRulesPanel';
import type { LoyaltyCustomerDto } from '../../data/loyalty';
import type { CloudAdminLoyaltyService } from '../../data/tables/cloudAdminTablesService';

const CUSTOMER = { customer_id: 'cus_1', display_name: 'Lan', phone_masked: '090****123', balance: 40 } as unknown as LoyaltyCustomerDto;

function renderPhone(overrides: Partial<Parameters<typeof OrderLoyaltyPhone>[0]> = {}) {
  const props = {
    enabled: true,
    onLookupCustomer: vi.fn(async () => CUSTOMER),
    onCreateCustomer: vi.fn(async () => CUSTOMER),
    onAttachCustomer: vi.fn(async () => undefined),
    ...overrides,
  };
  render(<OrderLoyaltyPhone {...props} />);
  return props;
}

describe('OrderLoyaltyPhone (order panel)', () => {
  it('shows a known customer in a centred dialog and attaches on confirm', async () => {
    const props = renderPhone();
    fireEvent.change(screen.getByLabelText('SĐT khách tích điểm'), { target: { value: '0900 000 123' } });
    fireEvent.click(screen.getByRole('button', { name: /Tìm khách/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Khách tích điểm' });
    expect(dialog).toHaveTextContent('40 điểm');
    expect(props.onAttachCustomer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Tích điểm cho đơn này' }));
    await waitFor(() => expect(props.onAttachCustomer).toHaveBeenCalledWith(CUSTOMER));
    expect(props.onLookupCustomer).toHaveBeenCalledWith('0900000123');
  });

  it('offers to create a new customer when the number is unknown', async () => {
    const props = renderPhone({ onLookupCustomer: vi.fn(async () => null) });
    fireEvent.change(screen.getByLabelText('SĐT khách tích điểm'), { target: { value: '0912345678' } });
    fireEvent.click(screen.getByRole('button', { name: /Tìm khách/ }));
    await screen.findByRole('dialog', { name: 'Khách mới' });
    const name = screen.getByLabelText('Tên khách (không bắt buộc)');
    fireEvent.change(name, { target: { value: 'Minh' } });
    fireEvent.click(screen.getByRole('button', { name: /Tạo & tích điểm/ }));
    await waitFor(() => expect(props.onAttachCustomer).toHaveBeenCalled());
    expect(props.onCreateCustomer).toHaveBeenCalledWith('0912345678', 'Minh');
  });

  it('refuses an invalid number without calling the backend', () => {
    const props = renderPhone();
    fireEvent.change(screen.getByLabelText('SĐT khách tích điểm'), { target: { value: '0123' } });
    fireEvent.click(screen.getByRole('button', { name: /Tìm khách/ }));
    expect(props.onLookupCustomer).not.toHaveBeenCalled();
  });

  it('explains why points are off while the Cloud has no rule', () => {
    renderPhone({ enabled: false, disabledReason: 'Chưa cài quy tắc tích điểm.' });
    expect(screen.getByText(/Tích điểm chưa bật: Chưa cài quy tắc tích điểm\./)).toBeInTheDocument();
    expect(screen.queryByLabelText('SĐT khách tích điểm')).not.toBeInTheDocument();
  });
});

describe('AdminLoyaltyRulesPanel (Quản trị → Tích điểm)', () => {
  it('warns that no rule exists and saves the rule to the Cloud', async () => {
    const service: CloudAdminLoyaltyService = {
      available: true,
      status: vi.fn(async () => ({ signed_in: true, username: 'chuquan', expires_in_seconds: 3600 })),
      login: vi.fn(),
      logout: vi.fn(),
      getLoyaltyRule: vi.fn(async () => null),
      saveLoyaltyRule: vi.fn(async (input) => ({ ...input, rule_version: 1 })),
    };
    render(<AdminLoyaltyRulesPanel service={service} />);
    expect(await screen.findByText('Chưa bật tích điểm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu quy tắc' }));
    await waitFor(() => expect(service.saveLoyaltyRule).toHaveBeenCalledWith({
      earn_unit_vnd: 10000, point_value_vnd: 500, min_redeem_points: 20, max_redeem_percent: 100, expiry_months: 12,
    }));
    expect(await screen.findByText('Đã lưu quy tắc tích điểm')).toBeInTheDocument();
    expect(screen.getByText('Phiên bản 1')).toBeInTheDocument();
  });

  it('refuses an out-of-range value before calling the Cloud', async () => {
    const service: CloudAdminLoyaltyService = {
      available: true,
      status: vi.fn(async () => ({ signed_in: true, username: 'chuquan', expires_in_seconds: 3600 })),
      login: vi.fn(), logout: vi.fn(),
      getLoyaltyRule: vi.fn(async () => null),
      saveLoyaltyRule: vi.fn(),
    };
    render(<AdminLoyaltyRulesPanel service={service} />);
    fireEvent.change(await screen.findByLabelText('Đổi tối đa (% hóa đơn)'), { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu quy tắc' }));
    expect(await screen.findByText('Đổi tối đa phải từ 0% đến 100% hóa đơn.')).toBeInTheDocument();
    expect(service.saveLoyaltyRule).not.toHaveBeenCalled();
  });
});
