import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { PromotionDraftsPanel } from './PromotionDraftsPanel';
import { PayrollDraftsPanel } from './PayrollDraftsPanel';

const loadPromotions = vi.fn();
const savePromotion = vi.fn();
const loadPayroll = vi.fn();
const savePayroll = vi.fn();
vi.mock('./api', () => ({
  loadPromotionDrafts: (...args: unknown[]) => loadPromotions(...args),
  savePromotionDraft: (...args: unknown[]) => savePromotion(...args),
  loadPayrollDrafts: (...args: unknown[]) => loadPayroll(...args),
  savePayrollDraft: (...args: unknown[]) => savePayroll(...args),
}));

beforeEach(() => {
  vi.clearAllMocks();
  loadPromotions.mockResolvedValue({ promotions: [], application_status: 'NOT_ENABLED',
    loyalty_status: 'NOT_CONFIGURED', message: 'Chưa bật' });
  loadPayroll.mockResolvedValue({ rates: [], payroll_status: 'NOT_ENABLED', message: 'Chưa bật' });
  savePromotion.mockResolvedValue(undefined); savePayroll.mockResolvedValue(undefined);
});

it('saves percentage offer as draft basis points, without enabling POS discounts', async () => {
  render(<PromotionDraftsPanel />);
  expect(await screen.findByText('Chưa có mã nháp. Tạo mã đầu tiên ở biểu mẫu bên dưới.')).toBeVisible();
  expect(screen.getByText('Ưu đãi chưa được áp dụng khi bán')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Mã ưu đãi'), { target: { value: 'giam10' } });
  fireEvent.change(screen.getByLabelText('Tên ưu đãi'), { target: { value: 'Giảm sáng' } });
  fireEvent.change(screen.getByLabelText('Mức giảm (%)'), { target: { value: '10,5' } });
  fireEvent.change(screen.getByLabelText('Giảm tối đa (₫, để trống nếu chưa chốt)'), { target: { value: '20000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu mã nháp' }));
  await waitFor(() => expect(savePromotion).toHaveBeenCalledWith({
    code: 'GIAM10', title: 'Giảm sáng', discount_kind: 'PERCENT',
    discount_value: 1050, max_discount_vnd: 20000,
  }, undefined));
  expect(await screen.findByText('Đã lưu ưu đãi nháp. POS chưa áp mã này khi thanh toán.')).toBeVisible();
});

it('saves staff hourly rate as draft without calculating pay', async () => {
  render(<PayrollDraftsPanel staff={[{ id: 'staff_01', name: 'Lan' }]} month="2026-12" />);
  expect(await screen.findByText('Chưa có đơn giá nháp. Chọn một nhân viên trong tháng để bắt đầu.')).toBeVisible();
  expect(screen.getByText('Chưa tính bảng lương')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Nhân viên trong bảng công'), { target: { value: 'staff_01' } });
  fireEvent.change(screen.getByLabelText('Đơn giá một giờ (₫)'), { target: { value: '25000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu đơn giá nháp' }));
  await waitFor(() => expect(savePayroll).toHaveBeenCalledWith('staff_01', {
    hourly_rate_vnd: 25000, effective_month: '2026-12', note: '',
  }));
  expect(await screen.findByText('Đã lưu đơn giá nháp; chưa tính hoặc ghi nhận lương.')).toBeVisible();
});
