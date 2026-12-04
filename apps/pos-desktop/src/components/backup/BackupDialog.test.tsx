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
    fireEvent.change(screen.getByRole('textbox', { name: /Thư mục sao lưu/ }), { target: { value: '/other-drive' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thư mục' }));
    await waitFor(() => expect(service.configure).toHaveBeenCalledWith('/other-drive'));
    fireEvent.click(screen.getByRole('button', { name: 'Sao lưu ngay' }));
    expect(await screen.findByText('Đã tạo bản sao kiểm tra được')).toBeInTheDocument();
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
    expect(screen.getByRole('button', { name: 'Kiểm tra phục hồi' })).toBeDisabled();
  });

  it('exports an encrypted copy and tests recovery without retaining the passphrase in the form', async () => {
    const service: BackupServicePort = {
      getHealth: vi.fn(async () => ({ status: 'BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED',
        destination: 'D:\\Backups', last_backup_id: 'backup-1234', last_backup_at: '2026-12-03T00:00:00Z',
        last_backup_at_epoch: 1, last_error: null, same_volume: false, physical_drive_verified: false })),
      configure: vi.fn(), run: vi.fn(), restorePreview: vi.fn(),
      exportEncrypted: vi.fn(async () => ({ backup_id: 'backup-1234',
        file_name: 'brewpos-backup-1234.sqlite.enc', sha256: 'b'.repeat(64), bytes: 4096 })),
      restoreEncrypted: vi.fn(async () => ({ restored_path: 'D:\\Recovered\\trial.sqlite',
        ledger_count: 1, ledger_amount_vnd: 30000, outbox_count: 1, source_sha256: 'a'.repeat(64) })),
    };
    render(<BackupDialog open onClose={() => {}} service={service} />);
    await screen.findByText('Bản sao hợp lệ ở phân vùng khác');
    fireEvent.change(screen.getByRole('textbox', { name: 'Tệp thông tin bản sao (.json)' }), {
      target: { value: 'D:\\Backups\\brewpos-backup-1234.json' },
    });
    fireEvent.change(screen.getByLabelText(/Mật khẩu khôi phục để mã hóa/), {
      target: { value: 'a recovery phrase 123' },
    });
    fireEvent.change(screen.getByLabelText(/Nhập lại mật khẩu/), {
      target: { value: 'a recovery phrase 123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tệp mã hóa' }));
    await waitFor(() => expect(service.exportEncrypted).toHaveBeenCalledWith(
      'D:\\Backups\\brewpos-backup-1234.json', 'a recovery phrase 123'));
    expect(screen.getByLabelText(/Mật khẩu khôi phục để mã hóa/)).toHaveValue('');
    expect(screen.getByText('Đã tạo tệp mã hóa trên máy')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Đường dẫn tệp giải mã thử mới' }), {
      target: { value: 'D:\\Recovered\\trial.sqlite' },
    });
    fireEvent.change(screen.getByLabelText(/Mật khẩu khôi phục để giải mã/), {
      target: { value: 'a recovery phrase 123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra giải mã' }));
    await waitFor(() => expect(service.restoreEncrypted).toHaveBeenCalledWith(
      'D:\\Backups\\brewpos-backup-1234.sqlite.enc', 'D:\\Recovered\\trial.sqlite', 'a recovery phrase 123'));
    expect(screen.getByText('Giải mã và kiểm tra bản sao thành công')).toBeInTheDocument();
  });

  it('arms encryption for the current POS launch and clears the password fields', async () => {
    const status = { armed_for_this_launch: false, status: 'PASSPHRASE_REQUIRED',
      last_encrypted_backup_id: null, last_error: null,
      cloud_status: 'NOT_CONFIGURED', cloud_last_uploaded_id: null, cloud_last_error: null };
    const service: BackupServicePort = {
      getHealth: vi.fn(async () => ({ status: 'CONFIGURED_NO_BACKUP', destination: 'D:\\Backups',
        last_backup_id: null, last_backup_at: null, last_backup_at_epoch: null,
        last_error: null, same_volume: false, physical_drive_verified: false })),
      configure: vi.fn(), run: vi.fn(), restorePreview: vi.fn(),
      getEncryptionStatus: vi.fn(async () => status),
      armEncryption: vi.fn(async () => ({ ...status, armed_for_this_launch: true, status: 'ENCRYPTED_LOCAL' })),
    };
    render(<BackupDialog open onClose={() => {}} service={service} />);
    expect(await screen.findByText('Chưa nhập mật khẩu cho lần mở POS này')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Mật khẩu khôi phục cho lần mở này/), {
      target: { value: 'safe recovery phrase 123' },
    });
    fireEvent.change(screen.getByLabelText(/Nhập lại mật khẩu khôi phục/), {
      target: { value: 'safe recovery phrase 123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Bật mã hóa lần mở này' }));
    await waitFor(() => expect(service.armEncryption).toHaveBeenCalledWith('safe recovery phrase 123'));
    expect(screen.getByText('Đã sẵn sàng mã hóa trong phiên này')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('safe recovery phrase 123')).not.toBeInTheDocument();
  });
});
