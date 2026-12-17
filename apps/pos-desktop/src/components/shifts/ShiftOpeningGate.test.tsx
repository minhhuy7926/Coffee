import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CashShiftServicePort, ShiftOpeningContextDto } from '../../data/shifts';
import { ShiftOpeningGate } from './ShiftOpeningGate';

function makeService(overrides: Partial<CashShiftServicePort>): CashShiftServicePort {
  return {
    getOpeningContext: vi.fn(async () => {
      throw new Error('not configured');
    }),
    getOpenShift: vi.fn(async () => null),
    openShift: vi.fn(async () => {
      throw new Error('not configured');
    }),
    handoverShift: vi.fn(async () => {
      throw new Error('not configured');
    }),
    recordMovement: vi.fn(async () => 'ev-1'),
    closeShift: vi.fn(async () => {
      throw new Error('not configured');
    }),
    ...overrides,
  };
}

describe('P0 ShiftOpeningGate (Mở ca & Bàn giao sau Staff login)', () => {
  it('requires reason when counted opening cash differs from prior closed shift and preserves input on failure', async () => {
    const context: ShiftOpeningContextDto = {
      current_staff: { staff_id: 'cashier01', display_name: 'Thu ngân A', role: 'STAFF' },
      active_shift: null,
      last_closed_shift: {
        shift_id: 'shift-prev',
        shift_code: 'CA-0003',
        shift_type: 'TOI',
        closed_at: '2026-12-01T19:00:00.000Z',
        closed_by_name_snapshot: 'Chủ quán',
        counted_cash_vnd: 500000,
        close_note: 'Đổi thêm tiền lẻ',
      },
      recent_shifts: [],
    };
    const openShift = vi
      .fn()
      .mockRejectedValueOnce(new Error('SQLite đang bận, thử lại'))
      .mockResolvedValueOnce({
        shift_id: 'shift-new',
        shift_code: 'CA-0004',
        status: 'SHIFT_OPEN',
        opening_float_vnd: 400000,
        expected_cash_vnd: null,
        counted_cash_vnd: null,
        variance_vnd: null,
        close_note: '',
        opened_at: '2026-12-02T01:00:00.000Z',
        closed_at: null,
      });
    const onReady = vi.fn();

    render(
      <ShiftOpeningGate
        service={makeService({
          getOpeningContext: vi.fn(async () => context),
          openShift,
        })}
        onReadyForPos={onReady}
        onLogout={() => {}}
      />,
    );

    expect(await screen.findByText('500.000\u00A0₫', { normalizer: (s) => s })).toBeInTheDocument();

    expect(screen.getByText(/Ghi chú bàn giao: Đổi thêm tiền lẻ/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Tiền đã rút giữa hai ca/), { target: { value: '80000' } });
    // Select cross-midnight TOI shift
    fireEvent.click(screen.getByRole('radio', { name: /Ca Tối/ }));
    fireEvent.change(screen.getByLabelText(/Tiền mặt thực có trong két/), {
      target: { value: '400000' },
    });

    expect(screen.getByText(/Chênh lệch so với mốc ca trước/)).toBeInTheDocument();
    const submitBtn = screen.getByRole('button', { name: 'Xác nhận mở ca & Vào bán' });
    expect(submitBtn).toBeDisabled();
    expect(screen.getByText(/Chênh lệch so với mốc ca trước/)).toHaveTextContent('-20.000');

    fireEvent.change(screen.getByLabelText(/Lý do chênh lệch đầu ca/), {
      target: { value: 'Chủ quán rút 100.000 ₫' },
    });
    expect(submitBtn).toBeEnabled();

    // First click fails — input values remain preserved for retry
    await act(async () => {
      fireEvent.click(submitBtn);
    });
    expect(await screen.findByText('SQLite đang bận, thử lại')).toBeInTheDocument();
    expect(screen.getByLabelText(/Tiền mặt thực có trong két/)).toHaveValue('400000');
    expect(onReady).not.toHaveBeenCalled();

    // Retry succeeds with same idempotency key and enters POS
    await act(async () => {
      fireEvent.click(submitBtn);
    });
    expect(openShift).toHaveBeenCalledTimes(2);
    expect(openShift.mock.calls[0][0].idempotency_key).toBe(
      openShift.mock.calls[1][0].idempotency_key,
    );
    expect(openShift.mock.calls[0][0].handover).toEqual({ previous_shift_id: 'shift-prev', withdrawn_vnd: 80000 });
    expect(openShift.mock.calls[0][0].shift_type).toBe('TOI');
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('shows handover flow without allowing a second shift when open shift belongs to another staff', async () => {
    const context: ShiftOpeningContextDto = {
      current_staff: { staff_id: 'cashier02', display_name: 'Thu ngân B', role: 'STAFF' },
      active_shift: {
        shift: {
          shift_id: 'shift-open-1',
          shift_code: 'CA-0005',
          status: 'SHIFT_OPEN',
          shift_type: 'SANG',
          planned_start_hm: '06:30',
          planned_end_hm: '14:00',
          crosses_midnight: false,
          opened_by_staff_id: 'cashier01',
          opened_by_name_snapshot: 'Thu ngân A',
          current_staff_id: 'cashier01',
          current_staff_name_snapshot: 'Thu ngân A',
          opening_float_vnd: 500000,
          expected_cash_vnd: null,
          counted_cash_vnd: null,
          variance_vnd: null,
          close_note: '',
          opened_at: '2026-12-02T00:05:00.000Z',
          closed_at: null,
        },
        cash_sales_vnd: 120000,
        cash_in_vnd: 0,
        cash_out_vnd: 0,
        cash_refunds_vnd: 0,
        confirmed_qr_vnd: 80000,
        expected_cash_vnd: 620000,
        handovers: [],
      },
      last_closed_shift: null,
      recent_shifts: [],
    };
    const handoverShift = vi.fn(async () => ({
      handover_id: 'h-1',
      shift_id: 'shift-open-1',
      from_staff_id: 'cashier01',
      from_staff_name_snapshot: 'Thu ngân A',
      to_staff_id: 'cashier02',
      to_staff_name_snapshot: 'Thu ngân B',
      expected_cash_vnd: 620000,
      counted_cash_vnd: 620000,
      variance_vnd: 0,
      note: 'Đủ tiền',
      needs_admin_review: false,
      created_at: '2026-12-02T05:00:00.000Z',
    }));
    const onReady = vi.fn();

    render(
      <ShiftOpeningGate
        service={makeService({
          getOpeningContext: vi.fn(async () => context),
          handoverShift,
        })}
        onReadyForPos={onReady}
        onLogout={() => {}}
      />,
    );

    expect(
      await screen.findByRole('heading', { name: 'Ca đang mở thuộc người trực khác' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Xác nhận mở ca/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Tiền mặt thực đếm khi nhận bàn giao/), {
      target: { value: '620000' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Xác nhận nhận bàn giao & Vào bán' }));
    });
    expect(handoverShift).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});
