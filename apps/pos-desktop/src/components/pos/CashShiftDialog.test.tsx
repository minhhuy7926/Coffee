import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CashShiftDto, CashShiftServicePort, ShiftSummaryDto } from '../../data/shifts';
import { CashShiftDialog } from './CashShiftDialog';

const openShift: CashShiftDto = {
  shift_id: 'shift-test', status: 'SHIFT_OPEN', opening_float_vnd: 200000,
  expected_cash_vnd: null, counted_cash_vnd: null, variance_vnd: null,
  close_note: '', opened_at: '2026-11-30T08:00:00Z', closed_at: null,
};

const summary: ShiftSummaryDto = {
  shift: openShift, cash_sales_vnd: 90000, cash_in_vnd: 20000,
  cash_out_vnd: 30000, cash_refunds_vnd: 10000,
  confirmed_qr_vnd: 80000, expected_cash_vnd: 270000,
};

describe('BP-12 cash shift reconciliation UI', () => {
  it('shows cash and QR separately and discloses a -10,000 VND variance after close', async () => {
    const closeShift = vi.fn(async (input: Parameters<CashShiftServicePort['closeShift']>[0]): Promise<CashShiftDto> => ({
      ...openShift, status: 'SHIFT_CLOSED', expected_cash_vnd: 270000,
      counted_cash_vnd: input.counted_cash_vnd, variance_vnd: -10000,
      close_note: input.note, closed_at: '2026-11-30T09:00:00Z',
    }));
    const service: CashShiftServicePort = {
      getOpenShift: vi.fn(async () => summary),
      openShift: vi.fn(async () => openShift),
      recordMovement: vi.fn(async () => 'event-test'),
      closeShift,
    };
    render(<CashShiftDialog open onClose={() => {}} service={service} />);
    const dialog = screen.getByRole('dialog', { name: 'Ca tiền mặt' });
    expect(await within(dialog).findByText('Tiền mặt kỳ vọng')).toBeInTheDocument();
    expect(within(dialog).getByText('Tiền mặt kỳ vọng').closest('div')).toHaveTextContent(/270\.000/);
    expect(within(dialog).getByText('Chuyển khoản đã xác nhận (ngoài két)')).toBeInTheDocument();
    // Owner 16/12/2026: counted cash comes only from the note count (1×200.000 + 1×50.000 + 1×10.000 = 260.000).
    expect(within(dialog).getByLabelText('Tiền thực đếm (VND)')).toHaveAttribute('readonly');
    fireEvent.change(within(dialog).getByLabelText('Số tờ mệnh giá 200.000 đồng'), { target: { value: '1' } });
    fireEvent.change(within(dialog).getByLabelText('Số tờ mệnh giá 50.000 đồng'), { target: { value: '1' } });
    fireEvent.change(within(dialog).getByLabelText('Số tờ mệnh giá 10.000 đồng'), { target: { value: '1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kiểm tra kết ca' }));
    expect(within(dialog).getByText(/Vui lòng nhập người nhận bàn giao/)).toBeInTheDocument();
    expect(closeShift).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/Người nhận bàn giao/), { target: { value: 'Chủ quán' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kiểm tra kết ca' }));
    expect(within(dialog).getByText(/Hãy ghi chú trước khi chốt ca/)).toBeInTheDocument();
    expect(closeShift).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Ghi chú bàn giao / chênh lệch'), { target: { value: 'Thiếu 10.000đ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kiểm tra kết ca' }));
    expect(closeShift).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận kết ca' }));
    expect(await within(dialog).findByText('Đã chốt ca')).toBeInTheDocument();
    expect(within(dialog).getByText(/Chênh lệch: -10\.000/)).toBeInTheDocument();
    expect(closeShift).toHaveBeenCalledWith(expect.objectContaining({
      shift_id: 'shift-test',
      counted_cash_vnd: 260000,
      reviewed_expected_vnd: 270000,
      note: 'Thiếu 10.000đ · Người nhận bàn giao: Chủ quán (thực tế trong két)',
    }));
  });

  it('allows STAFF (canManageCash=false) to close shift with VND denomination counter', async () => {
    const closeShift = vi.fn(async (input: Parameters<CashShiftServicePort['closeShift']>[0]): Promise<CashShiftDto> => ({
      ...openShift, status: 'SHIFT_CLOSED', expected_cash_vnd: 270000,
      counted_cash_vnd: input.counted_cash_vnd, variance_vnd: 0,
      close_note: input.note, closed_at: '2026-11-30T09:00:00Z',
    }));
    const service: CashShiftServicePort = {
      getOpenShift: vi.fn(async () => summary),
      openShift: vi.fn(async () => openShift),
      recordMovement: vi.fn(async () => 'event-test'),
      closeShift,
    };
    const onLogout = vi.fn();
    render(<CashShiftDialog open onClose={() => {}} service={service} canManageCash={false} onLogoutAfterClose={onLogout} />);
    const dialog = screen.getByRole('dialog', { name: 'Ca tiền mặt' });
    await within(dialog).findByText('Tiền mặt kỳ vọng');

    // Count 1x 200.000 + 1x 50.000 + 1x 20.000 = 270.000 VND (exact match!)
    fireEvent.change(within(dialog).getByLabelText('Số tờ mệnh giá 200.000 đồng'), { target: { value: '1' } });
    fireEvent.change(within(dialog).getByLabelText('Số tờ mệnh giá 50.000 đồng'), { target: { value: '1' } });
    fireEvent.change(within(dialog).getByLabelText('Số tờ mệnh giá 20.000 đồng'), { target: { value: '1' } });

    expect((within(dialog).getByLabelText('Tiền thực đếm (VND)') as HTMLInputElement).value).toMatch(/^270\.000/);
    fireEvent.change(within(dialog).getByLabelText(/Người nhận bàn giao/), { target: { value: 'Thu ngân ca tối' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Kiểm tra kết ca' }));
    expect(closeShift).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận kết ca' }));
    expect(await within(dialog).findByText('Đã chốt ca')).toBeInTheDocument();
    expect(closeShift).toHaveBeenCalledWith(expect.objectContaining({
      shift_id: 'shift-test', counted_cash_vnd: 270000,
    }));
    // Staff cannot reopen from here: the only way on is to sign out for the next cashier.
    expect(within(dialog).queryByRole('button', { name: 'Mở ca mới' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đăng xuất' }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});
