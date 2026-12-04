import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PrintQueueDialog } from './PrintQueueDialog';

const mock = vi.hoisted(() => ({
  listPrintJobs: vi.fn(async () => [{
    print_job_id: 'auto-one', order_id: 'order-one', payment_id: 'pay-one',
    job_type: 'AUTO_RECEIPT', copy_number: 0, paper_width_mm: 80, status: 'PRINT_PENDING',
    attempt_count: 0, last_error: '', requested_by: '',
  }]),
  listWindowsPrinters: vi.fn(async () => [
    { name: 'Microsoft Print to PDF', is_default: true },
  ]),
  getReceiptPreview: vi.fn(async () => 'BREWPOS COFFEE\nTỔNG CỘNG: 30.000 đ'),
  dispatchPrintJob: vi.fn(async () => ({
    print_job_id: 'auto-one', order_id: 'order-one', payment_id: 'pay-one',
    job_type: 'AUTO_RECEIPT', copy_number: 0, paper_width_mm: 80, status: 'PRINTED',
    attempt_count: 1, last_error: '', requested_by: '',
  })),
  requestReceiptReprint: vi.fn(async () => ({
    print_job_id: 'copy-one', order_id: 'order-one', payment_id: 'pay-one',
    job_type: 'REPRINT', copy_number: 1, paper_width_mm: 58, status: 'PRINT_PENDING',
    attempt_count: 0, last_error: '', requested_by: 'admin',
  })),
}));
vi.mock('../../data/printing/printService', () => mock);

describe('BP-14 print queue preview & Windows printer dispatch', () => {
  it('lists Windows printers, dispatches pending receipt, and queues an explicit reprint', async () => {
    render(<PrintQueueDialog open onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'In hóa đơn & Hàng đợi in' });
    expect(await within(dialog).findByText('Bill gốc')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Máy in Windows/)).toHaveValue('Microsoft Print to PDF');

    fireEvent.click(within(dialog).getByRole('button', { name: 'In hóa đơn' }));
    await waitFor(() => expect(mock.dispatchPrintJob).toHaveBeenCalledWith('auto-one', 'Microsoft Print to PDF'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Xem bill' }));
    expect(await within(dialog).findByText(/TỔNG CỘNG: 30\.000 đ/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Khổ giấy bản sao'), { target: { value: '58' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Tạo bản sao/ }));
    await waitFor(() => expect(mock.requestReceiptReprint).toHaveBeenCalledWith('order-one', 58, expect.any(String)));
  });
});
