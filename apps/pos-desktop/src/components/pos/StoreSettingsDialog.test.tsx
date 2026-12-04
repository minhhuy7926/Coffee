import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPayosActivationCode } from '../../data/payments/quickActivation';
import { StoreSettingsDialog } from './StoreSettingsDialog';

const invokeMock = vi.fn(async (cmd: string, _args?: unknown) => {
  void _args;
  if (cmd === 'get_payos_status') {
    return {
      available: true,
      status: {
        configured: false,
        enabled: false,
        client_id_hint: '',
        api_key_hint: '',
        checksum_key_hint: '',
      },
      error: null,
    };
  }
  if (cmd === 'get_sepay_status') {
    return {
      available: true,
      status: {
        configured: false,
        enabled: false,
        account_number: '',
        token_hint: '',
      },
      error: null,
    };
  }
  if (cmd === 'configure_payos') {
    return {
      available: true,
      status: {
        configured: true,
        enabled: true,
        client_id_hint: '••••90ab',
        api_key_hint: '••••7890',
        checksum_key_hint: '••••cdef',
      },
      error: null,
    };
  }
  if (cmd === 'test_payos_connection') {
    return {
      available: true,
      result: {
        ok: true,
        message: 'Kết nối payOS thành công!',
      },
      error: null,
    };
  }
  throw new Error(`Unexpected IPC ${cmd}`);
});

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string, args?: unknown) => invokeMock(cmd, args),
}));

describe('StoreSettingsDialog Mức 2 Quick 1-Step Activation', () => {
  beforeEach(() => {
    invokeMock.mockClear();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('parses 1-line BREWPOS-PAYOS-V1 code, previews masked hints, saves and tests payOS in 1 click', async () => {
    const onPayosUpdated = vi.fn();
    render(
      <StoreSettingsDialog
        open
        onClose={() => {}}
        onPayosUpdated={onPayosUpdated}
      />,
    );

    const textarea = await screen.findByLabelText(/Mã kích hoạt nhanh/);
    const code = buildPayosActivationCode({
      clientId: '12345678-aaaa-bbbb-cccc-1234567890ab',
      apiKey: 'abcdef12-3456-7890-abcd-ef1234567890',
      checksumKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    });

    fireEvent.change(textarea, { target: { value: code } });
    expect(await screen.findByText(/Đã nhận diện đủ 3 khóa payOS/)).toBeInTheDocument();
    expect(screen.getByText(/••••90ab/)).toBeInTheDocument();

    const activateBtn = screen.getByRole('button', { name: 'Kích hoạt & Kiểm tra ngay' });
    expect(activateBtn).toBeEnabled();

    await act(async () => {
      fireEvent.click(activateBtn);
    });

    expect(invokeMock).toHaveBeenCalledWith(
      'configure_payos',
      expect.objectContaining({
        input: expect.objectContaining({
          enabled: true,
          client_id: '12345678-aaaa-bbbb-cccc-1234567890ab',
        }),
      }),
    );
    expect(invokeMock).toHaveBeenCalledWith('test_payos_connection', expect.anything());
    expect(onPayosUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ configured: true, enabled: true }),
    );
    expect(await screen.findByText('Đã kích hoạt payOS thành công!')).toBeInTheDocument();
  });
});
