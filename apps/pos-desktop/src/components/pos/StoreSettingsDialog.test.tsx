import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreSettingsDialog } from './StoreSettingsDialog';

let launchAtStartupEnabled = false;
let launchAtStartupError: string | null = null;
let sepayConfigured = false;
let sepayEnabledState = false;
let sepayAccountNumber = '';

const invokeMock = vi.fn(async (cmd: string, args?: unknown) => {
  if (cmd === 'get_sepay_status') {
    return {
      available: true,
      status: {
        configured: sepayConfigured,
        enabled: sepayEnabledState,
        account_number: sepayAccountNumber,
        token_hint: sepayConfigured ? '••••7890' : '',
      },
      error: null,
    };
  }
  if (cmd === 'configure_sepay') {
    const payload = ((args ?? {}) as {
      input?: {
        enabled?: boolean;
        account_number?: string;
        api_token?: string | null;
        clear_token?: boolean;
      };
    }).input;
    if (payload?.clear_token) {
      sepayConfigured = false;
      sepayEnabledState = false;
      sepayAccountNumber = payload.account_number ?? '';
    } else {
      sepayConfigured = sepayConfigured || Boolean(payload?.api_token);
      sepayEnabledState = Boolean(payload?.enabled);
      sepayAccountNumber = payload?.account_number ?? sepayAccountNumber;
    }
    return {
      available: true,
      status: {
        configured: sepayConfigured,
        enabled: sepayEnabledState,
        account_number: sepayAccountNumber,
        token_hint: sepayConfigured ? '••••7890' : '',
      },
      error: null,
    };
  }
  if (cmd === 'test_sepay_connection') {
    return {
      available: true,
      result: {
        ok: true,
        message: 'Kết nối SePay thành công!',
        latest_transaction_date: '2026-12-13 13:20:00',
      },
      error: null,
    };
  }
  if (cmd === 'get_store_settings') {
    return {
      available: true,
      settings: null,
      error: null,
    };
  }
  if (cmd === 'save_store_settings') {
    return {
      available: true,
      settings: (args as { input?: unknown })?.input ?? null,
      error: null,
    };
  }
  if (cmd === 'get_launch_at_startup_status') {
    return {
      available: true,
      status: {
        supported: true,
        enabled: launchAtStartupEnabled,
        mechanism: 'windows_registry',
        target_path: 'C:\\Program Files\\BrewPOS\\brewpos.exe',
      },
      error: null,
    };
  }
  if (cmd === 'set_launch_at_startup') {
    if (launchAtStartupError) {
      return {
        available: false,
        status: null,
        error: {
          code: 'QUERY_FAILED',
          detail: launchAtStartupError,
        },
      };
    }
    const payload = (args ?? {}) as { enabled?: boolean };
    launchAtStartupEnabled = Boolean(payload.enabled);
    return {
      available: true,
      status: {
        supported: true,
        enabled: launchAtStartupEnabled,
        mechanism: 'windows_registry',
        target_path: 'C:\\Program Files\\BrewPOS\\brewpos.exe',
      },
      error: null,
    };
  }
  throw new Error(`Unexpected IPC ${cmd}`);
});

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string, args?: unknown) => invokeMock(cmd, args),
}));

describe('StoreSettingsDialog SePay & Launch at Startup', () => {
  beforeEach(() => {
    invokeMock.mockClear();
    launchAtStartupEnabled = false;
    launchAtStartupError = null;
    sepayConfigured = false;
    sepayEnabledState = false;
    sepayAccountNumber = '';
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('configures STK + SePay API Token, tests connection, and updates SePay status', async () => {
    const onSepayUpdated = vi.fn();
    render(
      <StoreSettingsDialog
        open
        onClose={() => {}}
        onSepayUpdated={onSepayUpdated}
      />,
    );

    const accountInput = await screen.findByLabelText(/Số tài khoản/);
    const tokenInput = screen.getByLabelText('SePay API Token');

    fireEvent.change(accountInput, { target: { value: '668885555' } });
    fireEvent.change(tokenInput, { target: { value: 'sepay-live-token-1234567890' } });

    const testBtn = screen.getByRole('button', { name: 'Kiểm tra kết nối SePay' });
    expect(testBtn).toBeEnabled();

    await act(async () => {
      fireEvent.click(testBtn);
    });

    expect(invokeMock).toHaveBeenCalledWith(
      'configure_sepay',
      expect.objectContaining({
        input: expect.objectContaining({
          enabled: true,
          account_number: '668885555',
          api_token: 'sepay-live-token-1234567890',
          clear_token: false,
        }),
      }),
    );
    expect(invokeMock).toHaveBeenCalledWith('test_sepay_connection', expect.anything());
    expect(onSepayUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        configured: true,
        enabled: true,
        account_number: '668885555',
      }),
    );
    expect(await screen.findByText('Kết nối SePay thành công')).toBeInTheDocument();
    expect(screen.getByText(/2026-12-13 13:20:00/)).toBeInTheDocument();
  });

  it('clears saved SePay API Token when Xóa token is clicked', async () => {
    sepayConfigured = true;
    sepayEnabledState = true;
    sepayAccountNumber = '668885555';
    const onSepayUpdated = vi.fn();

    render(
      <StoreSettingsDialog
        open
        onClose={() => {}}
        onSepayUpdated={onSepayUpdated}
      />,
    );

    const clearBtn = await screen.findByRole('button', { name: 'Xóa token' });
    await act(async () => {
      fireEvent.click(clearBtn);
    });

    expect(invokeMock).toHaveBeenCalledWith(
      'configure_sepay',
      expect.objectContaining({
        input: expect.objectContaining({
          enabled: false,
          clear_token: true,
        }),
      }),
    );
    expect(onSepayUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        configured: false,
        enabled: false,
      }),
    );
    expect(await screen.findByText('Đã gỡ token SePay')).toBeInTheDocument();
  });

  it('toggles Launch at Startup ON and OFF via Tauri commands and shows honest status', async () => {
    render(<StoreSettingsDialog open onClose={() => {}} />);

    const startupSwitch = await screen.findByRole('switch', {
      name: 'Khởi động BrewPOS cùng máy tính',
    });
    expect(startupSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Đang tắt')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(startupSwitch);
    });

    expect(invokeMock).toHaveBeenCalledWith(
      'set_launch_at_startup',
      expect.objectContaining({ enabled: true }),
    );
    expect(startupSwitch).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Đang bật')).toBeInTheDocument();
    expect(await screen.findByText('Đã bật khởi động cùng máy tính')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(startupSwitch);
    });

    expect(invokeMock).toHaveBeenCalledWith(
      'set_launch_at_startup',
      expect.objectContaining({ enabled: false }),
    );
    expect(startupSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Đang tắt')).toBeInTheDocument();
    expect(await screen.findByText('Đã tắt khởi động cùng máy tính')).toBeInTheDocument();
  });

  it('keeps previous state and displays error alert when set_launch_at_startup fails', async () => {
    launchAtStartupError = 'Không có quyền ghi Windows Registry.';
    render(<StoreSettingsDialog open onClose={() => {}} />);

    const startupSwitch = await screen.findByRole('switch', {
      name: 'Khởi động BrewPOS cùng máy tính',
    });
    expect(startupSwitch).toHaveAttribute('aria-checked', 'false');

    await act(async () => {
      fireEvent.click(startupSwitch);
    });

    expect(startupSwitch).toHaveAttribute('aria-checked', 'false');
    expect(await screen.findByText('Chưa thể thay đổi cài đặt khởi động')).toBeInTheDocument();
    expect(screen.getByText('Không có quyền ghi Windows Registry.')).toBeInTheDocument();
  });

  it('disables Launch at Startup switch cleanly outside Tauri desktop runtime', async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    render(<StoreSettingsDialog open onClose={() => {}} />);

    const startupSwitch = await screen.findByRole('switch', {
      name: 'Khởi động BrewPOS cùng máy tính',
    });
    expect(startupSwitch).toBeDisabled();
    expect(screen.getByText('Chỉ trên app máy tính')).toBeInTheDocument();
  });
});
