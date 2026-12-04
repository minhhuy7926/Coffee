import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudSyncPanel } from './CloudSyncPanel';
import { SystemStatus } from '../pos/SystemStatus';
import type { CloudSyncStatusDto } from '../../data/sync/cloudSyncService';

const mocks = vi.hoisted(() => ({
  isTauriRuntime: vi.fn(() => true),
  getCloudSyncStatus: vi.fn(),
  configureCloudSync: vi.fn(),
  runCloudSyncNow: vi.fn(),
}));

vi.mock('../../data/menu', () => ({
  isTauriRuntime: mocks.isTauriRuntime,
}));

vi.mock('../../data/sync/cloudSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/sync/cloudSyncService')>();
  return {
    ...actual,
    getCloudSyncStatus: mocks.getCloudSyncStatus,
    configureCloudSync: mocks.configureCloudSync,
    runCloudSyncNow: mocks.runCloudSyncNow,
  };
});

const BASE_STATUS: CloudSyncStatusDto = {
  configured: true,
  autoSyncEnabled: true,
  inFlight: false,
  baseUrl: 'https://brewpos-api.example.workers.dev',
  tokenHint: '••••test',
  pendingCount: 2,
  pendingShiftCount: 1,
  syncedCount: 14,
  failedCount: 1,
  conflictCount: 0,
  lastSyncAt: '2026-12-02T10:00:00.000Z',
  lastShiftSyncAt: '2026-12-02T09:55:00.000Z',
  lastError: 'Không kết nối được tới Cloudflare; 1 sự kiện vẫn an toàn trên máy để thử lại.',
};

describe('CloudSyncPanel (Slice 1A/1B)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isTauriRuntime.mockReturnValue(true);
    mocks.getCloudSyncStatus.mockResolvedValue(BASE_STATUS);
  });

  it('displays honest pending orders + shifts and toggles auto-sync without clearing token', async () => {
    mocks.configureCloudSync.mockResolvedValue({
      ...BASE_STATUS,
      autoSyncEnabled: false,
      lastError: '',
    });

    render(<CloudSyncPanel />);

    expect(await screen.findByText('Lỗi đồng bộ (2 đơn · 1 ca chờ)')).toBeInTheDocument();
    expect(screen.getByText('Ca chờ đồng bộ: 1')).toBeInTheDocument();
    expect(screen.getByText(BASE_STATUS.lastError)).toBeInTheDocument();

    const checkbox = screen.getByRole('checkbox', { name: /Tự động đồng bộ nền/i });
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(mocks.configureCloudSync).toHaveBeenCalledWith({
        baseUrl: BASE_STATUS.baseUrl,
        bearerToken: null,
        clearToken: false,
        autoSyncEnabled: false,
      });
    });
    expect(await screen.findByText(/Đã tạm tắt tự động đồng bộ nền/i)).toBeInTheDocument();
  });

  it('never claims fully synced when pendingShiftCount > 0 even if pendingCount is 0', async () => {
    mocks.getCloudSyncStatus.mockResolvedValueOnce({
      ...BASE_STATUS,
      pendingCount: 0,
      pendingShiftCount: 2,
      failedCount: 0,
      lastError: '',
    });

    render(<CloudSyncPanel />);

    expect(await screen.findByText('Còn 2 ca chờ')).toBeInTheDocument();
    expect(screen.queryByText(/Đã đồng bộ đơn & ca/i)).not.toBeInTheDocument();
  });

  it('reports verified ACK and shift push count on manual sync and never fakes on retry', async () => {
    mocks.runCloudSyncNow.mockResolvedValueOnce({
      run: {
        attempted: 2,
        acknowledged: 2,
        conflicts: 0,
        retry_scheduled: 0,
        http_status: 200,
      },
      shifts: {
        attempted: 1,
        synced: 1,
        failed: 0,
        httpStatus: 200,
      },
      status: {
        ...BASE_STATUS,
        pendingCount: 0,
        pendingShiftCount: 0,
        syncedCount: 16,
        failedCount: 0,
        lastError: '',
      },
    });

    render(<CloudSyncPanel />);
    const syncBtn = await screen.findByRole('button', { name: /Đồng bộ Cloud ngay/i });
    fireEvent.click(syncBtn);

    expect(
      await screen.findByText(/Đã đồng bộ thành công 2\/2 đơn hàng lên Cloud.*Đã đẩy 1 bản ghi ca tiền mặt/i),
    ).toBeInTheDocument();
    expect(screen.getByText('Đã đồng bộ đơn & ca')).toBeInTheDocument();
  });

  it('shows honest warning when shift sync fails even if outbox has 0 retries', async () => {
    mocks.runCloudSyncNow.mockResolvedValueOnce({
      run: {
        attempted: 0,
        acknowledged: 0,
        conflicts: 0,
        retry_scheduled: 0,
        http_status: null,
      },
      shifts: {
        attempted: 1,
        synced: 0,
        failed: 1,
        httpStatus: 500,
      },
      status: {
        ...BASE_STATUS,
        pendingCount: 0,
        pendingShiftCount: 1,
        failedCount: 0,
        lastError: 'Cloudflare trả mã HTTP 500 khi đồng bộ ca tiền mặt.',
      },
    });

    render(<CloudSyncPanel />);
    const syncBtn = await screen.findByRole('button', { name: /Đồng bộ Cloud ngay/i });
    fireEvent.click(syncBtn);

    expect(
      await screen.findByText('Cloudflare trả mã HTTP 500 khi đồng bộ ca tiền mặt.'),
    ).toBeInTheDocument();
  });
});

describe('SystemStatus cloud sync indicator (Slice 1A/1B)', () => {
  it('renders honest cloud badges including pendingShiftCount without false synced state', () => {
    const { rerender } = render(<SystemStatus itemCount={55} categoryCount={10} />);
    expect(screen.getByText('Sẵn sàng bán')).toBeInTheDocument();
    expect(screen.queryByText(/Cloud:/)).not.toBeInTheDocument();

    rerender(
      <SystemStatus
        itemCount={55}
        categoryCount={10}
        cloudSync={{
          configured: true,
          autoSyncEnabled: true,
          inFlight: false,
          pendingCount: 0,
          pendingShiftCount: 2,
          syncedCount: 10,
          failedCount: 0,
          conflictCount: 0,
          lastSyncAt: null,
          lastShiftSyncAt: null,
          lastError: '',
        }}
      />,
    );
    expect(screen.getByText('Cloud: Chờ 2 ca')).toBeInTheDocument();
    expect(screen.queryByText('Cloud: Đã đồng bộ')).not.toBeInTheDocument();

    rerender(
      <SystemStatus
        itemCount={55}
        categoryCount={10}
        cloudSync={{
          configured: true,
          autoSyncEnabled: true,
          inFlight: true,
          pendingCount: 2,
          pendingShiftCount: 1,
          syncedCount: 10,
          failedCount: 0,
          conflictCount: 0,
          lastSyncAt: null,
          lastShiftSyncAt: null,
          lastError: '',
        }}
      />,
    );
    expect(screen.getByText('Đang đồng bộ…')).toBeInTheDocument();

    rerender(
      <SystemStatus
        itemCount={55}
        categoryCount={10}
        cloudSync={{
          configured: true,
          autoSyncEnabled: true,
          inFlight: false,
          pendingCount: 0,
          pendingShiftCount: 0,
          syncedCount: 12,
          failedCount: 0,
          conflictCount: 1,
          lastSyncAt: null,
          lastShiftSyncAt: null,
          lastError: 'Xung đột dữ liệu',
        }}
      />,
    );
    expect(screen.getByText('Cloud: 1 xung đột')).toBeInTheDocument();
  });
});
