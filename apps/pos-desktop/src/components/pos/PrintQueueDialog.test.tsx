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
    { name: 'XP-80C Thermal', is_default: false },
  ]),
  PDF_PRINTER_OPTION: '__brewpos_pdf__',
  exportReceiptPdf: vi.fn(async () => ({
    ok: true,
    pdf_path: 'C:\\Users\\demo\\Documents\\BrewPOS\\HoaDon\\HoaDon-ORD-0022.pdf',
    job: null,
    error: null,
  })),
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
    // A real receipt printer is preferred over Windows' virtual printers.
    expect(within(dialog).getByLabelText('In ra:')).toHaveValue('XP-80C Thermal');

    fireEvent.click(within(dialog).getByRole('button', { name: 'In hóa đơn' }));
    await waitFor(() => expect(mock.dispatchPrintJob).toHaveBeenCalledWith('auto-one', 'XP-80C Thermal'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Xem bill' }));
    expect(await within(dialog).findByText(/TỔNG CỘNG: 30\.000 đ/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Khổ giấy bản sao'), { target: { value: '58' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Tạo bản sao/ }));
    await waitFor(() => expect(mock.requestReceiptReprint).toHaveBeenCalledWith('order-one', 58, expect.any(String)));
  });

  it('saves the bill as a PDF when no receipt printer is installed', async () => {
    window.localStorage.clear();
    mock.listWindowsPrinters.mockImplementation(async () => [
      { name: 'OneNote (Desktop) - Protected', is_default: true },
      { name: 'Microsoft Print to PDF', is_default: false },
    ]);
    render(<PrintQueueDialog open onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'In hóa đơn & Hàng đợi in' });
    expect(await within(dialog).findByText('Bill gốc')).toBeInTheDocument();
    const select = within(dialog).getByLabelText('In ra:');
    await waitFor(() => expect(select).toHaveValue('__brewpos_pdf__'));
    expect(within(select).queryByRole('option', { name: /OneNote/ })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'In hóa đơn' }));
    await waitFor(() => expect(mock.exportReceiptPdf).toHaveBeenCalledWith('auto-one'));
    expect(await within(dialog).findByText(/HoaDon-ORD-0022\.pdf/)).toBeInTheDocument();
  });
});
