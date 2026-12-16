import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BackupDialog } from './BackupDialog';
import type { BackupHealthDto, BackupServicePort } from '../../data/backup/backupService';

describe('BP27/BP28 guided local backup UI', () => {
  it('shows failure honestly, creates a backup, and only previews restore into a new file', async () => {
    let health: BackupHealthDto = { status: 'BACKUP_FAILED', destination: '/backup',
      last_backup_id: null, last_backup_at: null, last_backup_at_epoch: null,
      last_error: 'Ổ đích không sẵn sàng', same_volume: true, physical_drive_verified: false };
    const service: BackupServicePort = {
      getHealth: vi.fn(async () => health),
      configure: vi.fn(async (directory) => { health = { ...health, status: 'CONFIGURED_NO_BACKUP', destination: directory, last_error: null }; return health; }),
      run: vi.fn(async () => { health = { ...health, status: 'BACKUP_OK_SAME_OR_UNKNOWN_VOLUME', last_backup_id: 'backup1' };
        return { backup_id: 'backup1', created_at: '2026-12-01T00:00:00Z', file_name: 'brewpos-backup1.sqlite',
          sha256: 'a'.repeat(64), bytes: 4096, ledger_count: 1, ledger_amount_vnd: 30000,
          outbox_count: 1, same_volume: true, physical_drive_verified: false }; }),
      restorePreview: vi.fn(async () => ({ backup_id: 'backup1', restored_path: '/tmp/restored.sqlite',
        ledger_count: 1, ledger_amount_vnd: 30000, outbox_count: 1, source_sha256: 'a'.repeat(64) })),
    };
    render(<BackupDialog open onClose={() => {}} service={service} />);
    expect(await screen.findByText('Lần sao lưu gần nhất thất bại')).toBeInTheDocument();
    expect(screen.getByText(/Bản sao cùng phân vùng không chống được lỗi hỏng ổ đĩa/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thiết lập thư mục sao lưu' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Thư mục sao lưu/ }), { target: { value: '/other-drive' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thư mục' }));
    await waitFor(() => expect(service.configure).toHaveBeenCalledWith('/other-drive'));
    fireEvent.click(screen.getByRole('button', { name: 'Sao lưu ngay' }));
    expect(await screen.findByText('Đã tạo bản sao kiểm tra được')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử phục hồi vào tệp mới' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Đường dẫn tệp thông tin bản sao/ }), { target: { value: '/other-drive/manifest.json' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Đường dẫn tệp kiểm tra mới/ }), { target: { value: '/tmp/restored.sqlite' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra phục hồi' }));
    await waitFor(() => expect(service.restorePreview).toHaveBeenCalledWith('/other-drive/manifest.json', '/tmp/restored.sqlite'));
    expect(await screen.findByText('Tệp thử đã mở và đối chiếu')).toBeInTheDocument();
    expect(screen.getByText(/Chưa thay thế dữ liệu đang chạy của quán/)).toBeInTheDocument();
  });

  it('never enables mutations in browser preview', async () => {
    const service: BackupServicePort = { getHealth: vi.fn(async () => ({ status: 'NOT_CONFIGURED', destination: null,
      last_backup_id: null, last_backup_at: null, last_backup_at_epoch: null, last_error: null,
      same_volume: null, physical_drive_verified: false })),
      configure: vi.fn(), run: vi.fn(), restorePreview: vi.fn() };
    render(<BackupDialog open onClose={() => {}} service={service} previewMode />);
    expect(await screen.findByText('Bản xem trước giao diện')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sao lưu ngay' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Thử phục hồi vào tệp mới' }));
    expect(screen.getByRole('button', { name: 'Kiểm tra phục hồi' })).toBeDisabled();
  });

  it('hides redundant manual export form and tests encrypted recovery without retaining passphrase', async () => {
    const service: BackupServicePort = {
      getHealth: vi.fn(async () => ({ status: 'BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED',
        destination: 'D:\\Backups', last_backup_id: 'backup-1234', last_backup_at: '2026-12-03T00:00:00Z',
        last_backup_at_epoch: 1, last_error: null, same_volume: false, physical_drive_verified: false })),
      configure: vi.fn(), run: vi.fn(), restorePreview: vi.fn(),
      restoreEncrypted: vi.fn(async () => ({ restored_path: 'D:\\Recovered\\trial.sqlite',
        ledger_count: 1, ledger_amount_vnd: 30000, outbox_count: 1, source_sha256: 'a'.repeat(64) })),
    };
    render(<BackupDialog open onClose={() => {}} service={service} />);
    await screen.findByText('Bản sao hợp lệ ở phân vùng khác');
    expect(screen.queryByRole('button', { name: 'Xuất bản sao mã hóa' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử giải mã vào tệp mới' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Tệp bản sao mã hóa/ }), {
      target: { value: 'D:\\Backups\\brewpos-backup-1234.sqlite.enc' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Đường dẫn tệp giải mã thử mới' }), {
      target: { value: 'D:\\Recovered\\trial.sqlite' },
    });
    fireEvent.change(screen.getByLabelText(/Mật khẩu khôi phục để giải mã/), {
      target: { value: 'a recovery phrase 123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra giải mã' }));
    await waitFor(() => expect(service.restoreEncrypted).toHaveBeenCalledWith(
      'D:\\Backups\\brewpos-backup-1234.sqlite.enc', 'D:\\Recovered\\trial.sqlite', 'a recovery phrase 123'));
    expect(screen.getByLabelText(/Mật khẩu khôi phục để giải mã/)).toHaveValue('');
    expect(screen.getByText('Giải mã và kiểm tra bản sao thành công')).toBeInTheDocument();
  });

  it('arms persistent encryption once, clears password fields, refreshes status on backup, and supports disarm', async () => {
    let status: import('../../data/backup/backupService').BackupEncryptionStatusDto = {
      armed_for_this_launch: false,
      persisted_on_device: false,
      status: 'PASSPHRASE_REQUIRED',
      last_encrypted_backup_id: null,
      last_error: null,
      cloud_status: 'NOT_CONFIGURED',
      cloud_last_uploaded_id: null,
      cloud_last_error: null,
    };
    const service: BackupServicePort = {
      getHealth: vi.fn(async () => ({ status: 'CONFIGURED_NO_BACKUP', destination: 'D:\\Backups',
        last_backup_id: null, last_backup_at: null, last_backup_at_epoch: null,
        last_error: null, same_volume: false, physical_drive_verified: false })),
      configure: vi.fn(),
      run: vi.fn(async () => {
        status = { ...status, last_encrypted_backup_id: 'bkp-auto-1', cloud_status: 'BACKUP_OK', cloud_last_uploaded_id: 'bkp-auto-1' };
        return {
          backup_id: 'bkp-auto-1', created_at: '2026-12-16T12:00:00Z', file_name: 'brewpos-bkp-auto-1.sqlite',
          sha256: 'a'.repeat(64), bytes: 4096, ledger_count: 1, ledger_amount_vnd: 30000,
          outbox_count: 0, same_volume: false, physical_drive_verified: false,
        };
      }),
      restorePreview: vi.fn(),
      getEncryptionStatus: vi.fn(async () => status),
      armEncryption: vi.fn(async () => {
        status = { ...status, armed_for_this_launch: true, persisted_on_device: true, status: 'ENCRYPTED_LOCAL' };
        return status;
      }),
      disarmEncryption: vi.fn(async () => {
        status = { ...status, armed_for_this_launch: false, persisted_on_device: false, status: 'PASSPHRASE_REQUIRED' };
        return status;
      }),
    };
    render(<BackupDialog open onClose={() => {}} service={service} />);
    expect(await screen.findByText('Chưa cài mật khẩu mã hóa tự động')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mật khẩu mã hóa tự động (cài 1 lần)' }));
    fireEvent.change(screen.getByLabelText(/Mật khẩu khôi phục \(cài 1 lần\)/), {
      target: { value: 'safe recovery phrase 123' },
    });
    fireEvent.change(screen.getByLabelText(/Nhập lại mật khẩu khôi phục/), {
      target: { value: 'safe recovery phrase 123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu mật khẩu & bật tự động' }));
    await waitFor(() => expect(service.armEncryption).toHaveBeenCalledWith('safe recovery phrase 123'));
    expect(screen.getByText('Đã bật sao lưu mã hóa tự động')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('safe recovery phrase 123')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sao lưu ngay' }));
    expect(await screen.findByText('Cloud đã xác nhận bản sao')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tắt tự động & xóa mật khẩu đã lưu' }));
    await waitFor(() => expect(service.disarmEncryption).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Chưa cài mật khẩu mã hóa tự động')).toBeInTheDocument();
  });

  it('picks a secondary drive folder via native picker and auto-fills restore paths from listed backups', async () => {
    let currentHealth: BackupHealthDto = {
      status: 'NOT_CONFIGURED',
      destination: null,
      last_backup_id: null,
      last_backup_at: null,
      last_backup_at_epoch: null,
      last_error: null,
      same_volume: null,
      physical_drive_verified: false,
    };
    const listBackups = vi.fn(async () => [
      {
        backup_id: 'bkp-e-01',
        manifest_path: 'E:\\BrewPOS-Backup\\brewpos-bkp-e-01.json',
        database_path: 'E:\\BrewPOS-Backup\\brewpos-bkp-e-01.sqlite',
        created_at: '2026-12-13T10:00:00Z',
        size_bytes: 204800,
      },
    ]);
    const service: BackupServicePort = {
      getHealth: vi.fn(async () => currentHealth),
      configure: vi.fn(async (directory) => {
        currentHealth = {
          ...currentHealth,
          status: 'CONFIGURED_NO_BACKUP',
          destination: directory,
          same_volume: false,
        };
        return currentHealth;
      }),
      run: vi.fn(),
      restorePreview: vi.fn(async (_manifest, target) => ({
        backup_id: 'bkp-e-01',
        restored_path: target,
        ledger_count: 3,
        ledger_amount_vnd: 95000,
        outbox_count: 1,
        source_sha256: 'c'.repeat(64),
      })),
      listBackups,
      pickDirectory: vi.fn(async () => ({
        cancelled: false,
        path: 'E:\\BrewPOS-Backup',
        error: null,
      })),
    };

    render(<BackupDialog open onClose={() => {}} service={service} />);
    await screen.findByText('Chưa chọn nơi lưu');

    fireEvent.click(screen.getByRole('button', { name: 'Thiết lập thư mục sao lưu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Chọn thư mục…' }));

    await waitFor(() => {
      expect(service.pickDirectory).toHaveBeenCalled();
      expect(service.configure).toHaveBeenCalledWith('E:\\BrewPOS-Backup');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Thử phục hồi vào tệp mới' }));
    const selectRestoreBtn = await screen.findByRole('button', { name: 'Chọn để phục hồi thử' });
    fireEvent.click(selectRestoreBtn);

    expect(screen.getByRole('textbox', { name: /Đường dẫn tệp thông tin bản sao/ })).toHaveValue(
      'E:\\BrewPOS-Backup\\brewpos-bkp-e-01.json',
    );
    const targetInput = screen.getByRole('textbox', {
      name: /Đường dẫn tệp kiểm tra mới/,
    }) as HTMLInputElement;
    expect(targetInput.value).toMatch(/^E:\\BrewPOS-Backup\\restore-check-bkp-e-01-\d+\.sqlite$/);

    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra phục hồi' }));
    await waitFor(() => {
      expect(service.restorePreview).toHaveBeenCalledWith(
        'E:\\BrewPOS-Backup\\brewpos-bkp-e-01.json',
        targetInput.value,
      );
    });
    expect(await screen.findByText('Tệp thử đã mở và đối chiếu')).toBeInTheDocument();
  });
});
