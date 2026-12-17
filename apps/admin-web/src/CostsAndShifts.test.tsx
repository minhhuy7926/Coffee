import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AdminApp } from './AdminApp';
import { ShiftsAndStaffPanel } from './ShiftsAndStaffPanel';
import { approveAdminShift } from './api';
import { SYNTHETIC_COSTS, SYNTHETIC_REVENUE, SYNTHETIC_SHIFTS } from './demoFixtures';

const ADMIN = 'A'.repeat(43);

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function stubAdminApi({ notConnected = false, reviewError = false }: { notConnected?: boolean; reviewError?: boolean } = {}) {
  const costs = notConnected
    ? {
        ...SYNTHETIC_COSTS,
        source: {
          ...SYNTHETIC_COSTS.source,
          connection_status: 'NOT_CONNECTED',
          connection_label: 'Chưa kết nối Google Sheets',
          last_synced_at_epoch: null,
        },
        totals: {
          ingredient_purchases_vnd: 0,
          consumable_supplies_vnd: 0,
          asset_multi_period_vnd: 0,
          salary_net_payable_vnd: 0,
          other_operating_vnd: 0,
          included_operating_cost_vnd: 0,
        },
        items: [],
        salaries: [],
        row_errors: [],
        import_history: [],
      }
    : SYNTHETIC_COSTS;

  let shiftsState = structuredClone(SYNTHETIC_SHIFTS);

  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.includes('/api/v1/admin/config')) {
      return new Response(JSON.stringify({ mode: 'development', cloud_sync_enabled: false }), { status: 200 });
    }
    if (url.includes('/api/v1/admin/revenue')) {
      return new Response(JSON.stringify(SYNTHETIC_REVENUE), { status: 200 });
    }
    const reviewMatch = url.match(/\/api\/v1\/admin\/shifts\/([^/]+)\/review$/);
    if (reviewMatch && options?.method === 'POST') {
      if (reviewError) {
        return new Response(
          JSON.stringify({ error: { code: 'DB_ERROR', message: 'Không thể lưu duyệt ca trên máy chủ.' } }),
          { status: 500 },
        );
      }
      const shiftId = decodeURIComponent(reviewMatch[1]!);
      const body = JSON.parse(String(options.body ?? '{}')) as { decision?: string; note?: string; idempotency_key?: string };
      shiftsState = {
        ...shiftsState,
        review_pending_count: 0,
        open_shift:
          shiftsState.open_shift && shiftsState.open_shift.shift_id === shiftId
            ? {
                ...shiftsState.open_shift,
                needs_admin_review: false,
                review_status: 'APPROVED',
                review_note: body.note ?? '',
                reviewed_by: 'admin',
                reviewed_at_epoch: 1797400000,
              }
            : shiftsState.open_shift,
        shifts: shiftsState.shifts.map((shift) =>
          shift.shift_id === shiftId
            ? {
                ...shift,
                needs_admin_review: false,
                review_status: 'APPROVED',
                review_note: body.note ?? '',
                reviewed_by: 'admin',
                reviewed_at_epoch: 1797400000,
              }
            : shift,
        ),
      };
      return new Response(
        JSON.stringify({
          shift_id: shiftId,
          review_status: 'APPROVED',
          review_note: body.note ?? '',
          reviewed_by: 'admin',
          reviewed_at_epoch: 1797400000,
        }),
        { status: 200 },
      );
    }
    if (url.includes('/api/v1/admin/shifts')) {
      return new Response(JSON.stringify(shiftsState), { status: 200 });
    }
    if (url.includes('/api/v1/admin/costs/sync') && options?.method === 'POST') {
      return new Response(
        JSON.stringify({
          error: {
            code: 'GOOGLE_SHEETS_NOT_CONNECTED',
            message: 'Chưa kết nối Google Sheets. Vui lòng cấu hình Service Account (chỉ đọc).',
          },
        }),
        { status: 503 },
      );
    }
    if (url.includes('/api/v1/admin/costs/summary')) {
      return new Response(JSON.stringify(costs), { status: 200 });
    }
    return new Response(JSON.stringify({ revision: 0, categories: [], products: [], variants: [] }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('Streamlined Admin Web Overview, Shifts, and Costs', () => {
  it('renders streamlined Overview, approves pending Shift remotely, switches to Timekeeping, and views Costs & Salary', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    const fetchMock = stubAdminApi();

    render(<AdminApp />);
    expect(await screen.findByText('Doanh thu thuần')).toBeVisible();
    expect(await screen.findByText('Lợi nhuận tạm tính')).toBeVisible();
    expect(screen.queryByText('Kết nối hệ thống')).not.toBeInTheDocument();

    // Navigate to Ca làm -> open Cần duyệt tab, open Shift detail sheet, approve shift with note
    fireEvent.click(screen.getByRole('button', { name: 'Ca & nhân viên' }));
    expect(await screen.findByText(/Có 1 ca cần Admin duyệt/i)).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: /Cần duyệt/ })[0]!);
    expect(await screen.findByRole('heading', { name: 'Ca chờ duyệt' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /CA-0013/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /CA-0014/ }));
    const shiftSheet = await screen.findByRole('dialog');
    expect(shiftSheet).toHaveTextContent(/Đối chiếu duyệt ca/i);
    expect(shiftSheet).toHaveTextContent(/Bàn giao đủ tiền mặt và chìa khóa két/i);

    fireEvent.change(screen.getByLabelText('Ghi chú duyệt (tùy chọn)'), {
      target: { value: 'Đã đối chiếu sổ két' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận duyệt ca' }));
    expect(await screen.findByText('Đã duyệt ca CA-0014.')).toBeVisible();
    expect(await screen.findByText('Không có ca nào cần duyệt')).toBeVisible();

    const reviewCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/shifts/shift-demo-open/review'));
    expect(reviewCall).toBeTruthy();
    const sentBody = JSON.parse(String((reviewCall?.[1] as RequestInit | undefined)?.body ?? '{}')) as {
      decision?: string;
      note?: string;
      idempotency_key?: string;
    };
    expect(sentBody.decision).toBe('APPROVED');
    expect(sentBody.note).toBe('Đã đối chiếu sổ két');
    expect(sentBody.idempotency_key).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tất cả ca' }));
    expect(await screen.findByRole('heading', { name: 'Lịch sử ca' })).toBeVisible();
    expect(screen.getByText('Đã duyệt')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Chấm công' }));
    expect(await screen.findByRole('button', { name: 'Xem giờ trực' })).toBeVisible();
    expect(screen.queryByText('Đơn giá lương nháp')).not.toBeInTheDocument();

    // Navigate to Chi phí & Báo cáo -> assets separated, Col J salary
    fireEvent.click(screen.getByRole('button', { name: 'Chi phí & Lợi nhuận' }));
    expect(await screen.findByText('Lợi nhuận tạm tính')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Tài sản/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Lương/i }));
    expect(await screen.findByText('Bảng lương kỳ')).toBeVisible();
    expect(screen.getByText('Nhân viên mẫu A')).toBeVisible();
  });

  it('shows honest NOT_CONNECTED state and surfaces sync failure without faking success', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    stubAdminApi({ notConnected: true });

    render(<AdminApp />);
    await screen.findByText('Doanh thu thuần');
    fireEvent.click(screen.getByRole('button', { name: 'Chi phí & Lợi nhuận' }));
    expect(await screen.findByText('Chưa kết nối Google Sheets')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Đồng bộ chi phí' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Chưa kết nối Google Sheets/i);
  });

  it('keeps ShiftDetailSheet open and preserves typed note if remote review fails', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    stubAdminApi({ reviewError: true });

    render(<AdminApp />);
    await screen.findByText('Doanh thu thuần');
    fireEvent.click(screen.getByRole('button', { name: 'Ca & nhân viên' }));
    fireEvent.click(await screen.findByRole('button', { name: /CA-0014/ }));
    await screen.findByRole('dialog');

    const noteInput = screen.getByLabelText('Ghi chú duyệt (tùy chọn)') as HTMLInputElement;
    fireEvent.change(noteInput, { target: { value: 'Giữ nguyên ghi chú khi lỗi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận duyệt ca' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Không thể lưu duyệt ca trên máy chủ/i);
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(noteInput).toHaveValue('Giữ nguyên ghi chú khi lỗi');
  });
});
describe('Cloud approval confirmation', () => {
  const pending = SYNTHETIC_SHIFTS.open_shift!;
  const success = {
    shift_id: pending.shift_id, review_status: 'APPROVED', review_note: 'Đã kiểm tra',
    reviewed_by: 'Quản trị mẫu', reviewed_at_epoch: Date.parse('2026-03-15T10:40:00Z') / 1000,
  };
  const approved = { ...pending, ...success, needs_admin_review: false };
  const response = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const noteLabel = 'Ghi chú duyệt (tùy chọn)';
  const getButton = (name: string | RegExp) => screen.getByRole('button', { name });
  const begin = () => fireEvent.click(getButton('Duyệt'));
  const send = () => fireEvent.click(getButton('Xác nhận duyệt'));
  const enterNote = (value = 'Đã kiểm tra') => fireEvent.change(screen.getByLabelText(noteLabel), {
    target: { value },
  });

  function mockService(post: () => Response | Promise<Response>, initial = SYNTHETIC_SHIFTS) {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    const sent: { url: string; init: RequestInit; body: { decision: string; note: string; idempotency_key: string } }[] = [];
    let gets = 0;
    let reviewed = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (init?.method === 'POST') {
        sent.push({ url, init, body: JSON.parse(String(init.body)) });
        const result = await post();
        reviewed = result.status === 200;
        return result;
      }
      if (!url.endsWith('/shifts')) return response(404, {});
      gets++;
      return response(200, reviewed
        ? { ...initial, review_pending_count: 0, open_shift: approved, shifts: [approved] }
        : initial);
    }));
    return { sent, gets: () => gets };
  }

  async function openShift() {
    render(<ShiftsAndStaffPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /CA-0014/ }));
  }

  it('opens a distinct confirmation with both staff reasons and signed differences, and cancels without posting', async () => {
    const shift = { ...pending, closing_variance_vnd: 20000, closing_note: 'Tiền lẻ bổ sung' };
    const api = mockService(() => response(200, success), { ...SYNTHETIC_SHIFTS, open_shift: shift, shifts: [shift] });
    await openShift();
    expect(getButton('Duyệt')).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Xác nhận duyệt/ })).toBeNull();
    begin();
    const sheet = screen.getByRole('dialog', { name: 'Duyệt ca CA-0014' });
    expect(sheet).toHaveTextContent('−50.000 ₫');
    expect(sheet).toHaveTextContent('+20.000 ₫');
    expect(sheet).toHaveTextContent(shift.opening_note);
    expect(sheet).toHaveTextContent(shift.closing_note);
    expect(screen.getByLabelText(noteLabel)).toHaveAttribute('maxlength', '300');
    enterNote('a'.repeat(301));
    expect(screen.getByText('300/300')).toBeVisible();
    fireEvent.click(getButton('Hủy'));
    expect(getButton('Duyệt')).toBeEnabled();
    expect(api.sent).toHaveLength(0);
  });

  it('submits exactly once while pending, blocks dismissal and reloads approved state and Vietnam time', async () => {
    let finish!: (response: Response) => void;
    const waiting = new Promise<Response>(resolve => { finish = resolve; });
    const api = mockService(() => waiting);
    await openShift();
    begin();
    enterNote();
    const confirm = getButton('Xác nhận duyệt');
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    fireEvent.submit(confirm.closest('form')!);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(getButton('Đang gửi duyệt…')).toBeDisabled();
    expect(getButton('Hủy')).toBeDisabled();
    expect(api.sent).toHaveLength(1);
    const request = api.sent[0]!;
    expect(request.url).toBe('/api/v1/admin/shifts/shift-demo-open/review');
    expect(request.init.credentials).toBe('omit');
    expect(request.init.cache).toBe('no-store');
    const headers = new Headers(request.init.headers);
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('authorization') === 'Bearer ' + ADMIN).toBe(true);
    expect(request.body).toEqual({
      decision: 'APPROVED', note: 'Đã kiểm tra', idempotency_key: expect.stringMatching(/^[\w-]{36}$/),
    });
    finish(response(200, success));
    expect(await screen.findByText('Đã duyệt')).toBeVisible();
    expect(api.gets()).toBe(2);
    expect(screen.queryByText(/ca cần Admin duyệt/)).toBeNull();
    fireEvent.click(getButton(/CA-0014/));
    expect(screen.queryByRole('button', { name: 'Duyệt' })).toBeNull();
    expect(screen.getByRole('dialog')).toHaveTextContent(/Đã duyệt bởi Quản trị mẫu lúc .*17:40/);
    expect(screen.getByRole('dialog')).toHaveTextContent('Đã kiểm tra');
  });

  it('respects already_reviewed and the original reviewer when another admin approved first', async () => {
    mockService(() => response(200, { ...success, already_reviewed: true }));
    await openShift();
    begin();
    send();
    expect(await screen.findByText(/đã được duyệt trước đó/)).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: /CA-0014/ }));
    expect(screen.queryByRole('button', { name: 'Duyệt' })).toBeNull();
    expect(screen.getByRole('dialog')).toHaveTextContent('Quản trị mẫu');
  });

  it.each([
    [400, 'NOTE_TOO_LONG', 'Nội dung chưa hợp lệ'],
    [401, 'UNAUTHORIZED', 'Phiên quản trị đã hết'],
    [403, 'FORBIDDEN', 'Chỉ Admin được duyệt ca'],
    [404, 'SHIFT_NOT_FOUND', 'Ca chưa đồng bộ lên Cloud'],
    [409, 'SHIFT_REVIEW_NOT_REQUIRED', 'Ca này không cần duyệt'],
    [409, 'IDEMPOTENCY_KEY_REUSED', 'Mã yêu cầu đã được dùng'],
  ] as const)('keeps the draft and handles %i %s', async (status, code, expected) => {
    const api = mockService(() => response(status, { error: code, message: 'Nội dung chưa hợp lệ' }));
    await openShift();
    begin();
    enterNote();
    send();
    expect(await screen.findByRole('alert')).toHaveTextContent(expected);
    expect(screen.getByLabelText(noteLabel)).toHaveValue('Đã kiểm tra');
    expect(screen.queryByText('Đã duyệt')).toBeNull();
    if (code === 'SHIFT_REVIEW_NOT_REQUIRED') {
      expect(api.gets()).toBe(2);
      expect(screen.queryByRole('button', { name: 'Thử lại' })).toBeNull();
    } else {
      expect(getButton('Thử lại')).toBeEnabled();
    }
    if (status === 401) expect(sessionStorage.getItem('brewpos.admin.access') === null).toBe(true);
  });

  it.each(['network', 'reused'] as const)('retries with the correct key after %s', async kind => {
    let attempt = 0;
    const api = mockService(() => {
      if (attempt++ > 0) return response(200, success);
      if (kind === 'network') throw new TypeError('offline');
      return response(409, { error: { code: 'IDEMPOTENCY_KEY_REUSED' } });
    });
    await openShift();
    begin();
    enterNote();
    send();
    const alert = await screen.findByRole('alert');
    if (kind === 'network') expect(alert).toHaveTextContent('Kiểm tra mạng');
    expect(screen.queryByText('Đã duyệt')).toBeNull();
    fireEvent.click(getButton('Thử lại'));
    expect(await screen.findByText('Đã duyệt')).toBeVisible();
    expect(api.sent).toHaveLength(2);
    const [first, next] = api.sent.map(call => call.body);
    expect(first!.idempotency_key === next!.idempotency_key).toBe(kind === 'network');
    expect(next!.note).toBe(first!.note);
  });

  it('encodes shift IDs, permits an empty note, and rejects a success for another shift', async () => {
    const api = mockService(() => response(200, success));
    await expect(approveAdminShift('x /y', '', 'valid-key')).rejects.toMatchObject({ error: 'INVALID_RESPONSE' });
    expect(api.sent[0]?.url).toBe('/api/v1/admin/shifts/x%20%2Fy/review');
    expect(api.sent[0]?.body.note).toBe('');
  });

  it('rejects oversized notes or invalid keys without sending them', async () => {
    const api = mockService(() => response(200, success));
    await expect(approveAdminShift('one', 'ữ'.repeat(301), 'valid-key')).rejects.toMatchObject({ error: 'NOTE_TOO_LONG' });
    await expect(approveAdminShift('one', '', 'bad')).rejects.toMatchObject({ error: 'INVALID_IDEMPOTENCY_KEY' });
    expect(api.sent).toHaveLength(0);
  });
});

describe('Compact shift fields & quick purchase to demochitieu Sheet', () => {
  it('displays shift code, staff, opening cash, closing cash, variance, handover, note and status', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    const closedShift = {
      ...SYNTHETIC_SHIFTS.shifts[1]!,
      shift_code: 'CA-0013',
      opened_by_name_snapshot: 'Minh',
      closed_by_name_snapshot: 'Minh',
      opening_float_vnd: 500_000,
      counted_cash_vnd: 1_200_000,
      closing_variance_vnd: 0,
      closing_note: 'Bàn giao tiền lẻ đầy đủ',
      next_cashier: 'Lan',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/shifts')) {
          return new Response(
            JSON.stringify({
              open_shift: null,
              review_pending_count: 0,
              shifts: [closedShift],
              sync: SYNTHETIC_SHIFTS.sync,
              role_boundary_note: '',
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }),
    );

    const { CostsAndProfitPanel: _unused } = await import('./CostsAndProfitPanel');
    render(<ShiftsAndStaffPanel />);
    const row = await screen.findByRole('button', { name: /CA-0013/ });
    expect(row).toHaveTextContent('Trực: Minh');
    expect(row).toHaveTextContent('Đầu ca 500.000 ₫');
    expect(row).toHaveTextContent('Cuối ca 1.200.000 ₫');
    expect(row).toHaveTextContent('Bàn giao: Minh → Lan');
    expect(row).toHaveTextContent('Ghi chú: Bàn giao tiền lẻ đầy đủ');
    expect(row).toHaveTextContent('Khớp');
    expect(row).toHaveTextContent('Đã chốt');
  });

  it('submits quick purchase with stable idempotency_key on retry and only confirms success after Sheet 200', async () => {
    sessionStorage.setItem('brewpos.admin.access', ADMIN);
    let quickAttempt = 0;
    const sentKeys: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('/costs/summary')) {
          return new Response(JSON.stringify(SYNTHETIC_COSTS), { status: 200 });
        }
        if (url.endsWith('/costs/quick-purchase')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            item_name: string;
            quantity: number;
            unit: string;
            amount_vnd: number;
            idempotency_key: string;
          };
          sentKeys.push(body.idempotency_key);
          quickAttempt += 1;
          if (quickAttempt === 1) {
            return new Response(
              JSON.stringify({ error: { code: 'SHEET_WRITE_FAILED', message: 'Không ghi được vào Google Sheet.' } }),
              { status: 502 },
            );
          }
          expect(body.item_name).toBe('sữa');
          expect(body.quantity).toBe(3);
          expect(body.unit).toBe('hộp');
          expect(body.amount_vnd).toBe(200_000);
          return new Response(
            JSON.stringify({
              status: 'saved',
              tab: 'INGREDIENTS',
              range: "'Sổ mua hàng (Nguyên liệu)'!A9:F9",
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/costs/sync')) {
          return new Response(JSON.stringify({ status: 'SYNCED', row_count: 1, error_count: 0 }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }),
    );

    const { CostsAndProfitPanel } = await import('./CostsAndProfitPanel');
    render(<CostsAndProfitPanel />);
    const input = await screen.findByLabelText('Nội dung mua');
    fireEvent.change(input, { target: { value: 'Mua sữa 3 hộp giá 200k' } });
    expect(screen.getByText(/Xem trước: sữa · 3 hộp · 200\.000/)).toBeVisible();

    const submitBtn = screen.getByRole('button', { name: 'Ghi vào Sheet' });
    fireEvent.click(submitBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent('Không ghi được vào Google Sheet.');
    expect(input).toHaveValue('Mua sữa 3 hộp giá 200k');

    fireEvent.click(submitBtn);
    expect(await screen.findByText(/Đã ghi sữa \(3 hộp · 200\.000/)).toBeVisible();
    expect(sentKeys).toHaveLength(2);
    expect(sentKeys[0]).toBe(sentKeys[1]);
  });
});
