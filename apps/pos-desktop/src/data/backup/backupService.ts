import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import type { StorageErrorDto } from '../menu';

export interface BackupHealthDto {
  readonly status: string;
  readonly destination: string | null;
  readonly last_backup_id: string | null;
  readonly last_backup_at: string | null;
  readonly last_backup_at_epoch: number | null;
  readonly last_error: string | null;
  readonly same_volume: boolean | null;
  readonly physical_drive_verified: boolean;
}

export interface BackupManifestDto {
  readonly backup_id: string;
  readonly created_at: string;
  readonly file_name: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly ledger_count: number;
  readonly ledger_amount_vnd: number;
  readonly outbox_count: number;
  readonly same_volume: boolean | null;
  readonly physical_drive_verified: boolean;
}

export interface RestorePreviewDto {
  readonly backup_id: string;
  readonly restored_path: string;
  readonly ledger_count: number;
  readonly ledger_amount_vnd: number;
  readonly outbox_count: number;
  readonly source_sha256: string;
}

export interface EncryptedBackupArtifactDto {
  readonly backup_id: string;
  readonly file_name: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface EncryptedRestorePreviewDto {
  readonly restored_path: string;
  readonly ledger_count: number;
  readonly ledger_amount_vnd: number;
  readonly outbox_count: number;
  readonly source_sha256: string;
}

export interface BackupEncryptionStatusDto {
  readonly armed_for_this_launch: boolean;
  readonly persisted_on_device?: boolean;
  readonly status: string;
  readonly last_encrypted_backup_id: string | null;
  readonly last_error: string | null;
  readonly cloud_status: string;
  readonly cloud_last_uploaded_id: string | null;
  readonly cloud_last_error: string | null;
}

export interface BackupEntrySummaryDto {
  readonly backup_id: string;
  readonly manifest_path: string;
  readonly database_path: string;
  readonly created_at: string;
  readonly size_bytes: number;
}

export interface PickPathResultDto {
  readonly cancelled: boolean;
  readonly path: string | null;
  readonly error: string | null;
}

export type BackupFilePickerMode = 'manifest' | 'save_sqlite' | 'encrypted';

export interface BackupServicePort {
  getHealth(): Promise<BackupHealthDto>;
  configure(directory: string): Promise<BackupHealthDto>;
  run(): Promise<BackupManifestDto>;
  restorePreview(manifestPath: string, targetPath: string): Promise<RestorePreviewDto>;
  listBackups?(): Promise<BackupEntrySummaryDto[]>;
  pickDirectory?(initialDir?: string): Promise<PickPathResultDto>;
  pickFile?(filterMode?: BackupFilePickerMode, initialDir?: string): Promise<PickPathResultDto>;
  exportEncrypted?(manifestPath: string, passphrase: string): Promise<EncryptedBackupArtifactDto>;
  restoreEncrypted?(encryptedPath: string, targetPath: string, passphrase: string): Promise<EncryptedRestorePreviewDto>;
  getEncryptionStatus?(): Promise<BackupEncryptionStatusDto>;
  armEncryption?(passphrase: string): Promise<BackupEncryptionStatusDto>;
  disarmEncryption?(): Promise<BackupEncryptionStatusDto>;
}

function unwrap<T>(result: { error: StorageErrorDto | null }, value: T | null, fallback: string): T {
  if (result.error || !value) {
    handleAuthError(result.error);
    throw new Error(typeof result.error?.detail === 'string' ? result.error.detail : fallback);
  }
  return value;
}

export const sqliteBackupService: BackupServicePort = {
  async getHealth() {
    const result = await invoke<{ health: BackupHealthDto | null; error: StorageErrorDto | null }>('get_backup_health',
      { sessionToken: getActiveSessionToken() });
    return unwrap(result, result.health, 'Không đọc được trạng thái sao lưu.');
  },
  async configure(directory) {
    const result = await invoke<{ health: BackupHealthDto | null; error: StorageErrorDto | null }>('configure_backup_destination',
      { sessionToken: getActiveSessionToken(), directory });
    return unwrap(result, result.health, 'Không chọn được thư mục sao lưu.');
  },
  async run() {
    const result = await invoke<{ manifest: BackupManifestDto | null; error: StorageErrorDto | null }>('run_backup_now',
      { sessionToken: getActiveSessionToken() });
    return unwrap(result, result.manifest, 'Không tạo được bản sao lưu.');
  },
  async restorePreview(manifestPath, targetPath) {
    const result = await invoke<{ preview: RestorePreviewDto | null; error: StorageErrorDto | null }>('restore_backup_preview',
      { sessionToken: getActiveSessionToken(), manifestPath, targetPath });
    return unwrap(result, result.preview, 'Không kiểm tra được bản phục hồi.');
  },
  async listBackups() {
    const result = await invoke<{ backups: BackupEntrySummaryDto[]; error: StorageErrorDto | null }>('list_local_backups',
      { sessionToken: getActiveSessionToken() });
    if (result.error) {
      handleAuthError(result.error);
      throw new Error(typeof result.error.detail === 'string' ? result.error.detail : 'Không đọc được danh sách bản sao.');
    }
    return result.backups ?? [];
  },
  async pickDirectory(initialDir) {
    const result = await invoke<PickPathResultDto>('pick_backup_directory', {
      sessionToken: getActiveSessionToken(),
      initialDir: initialDir?.trim() || null,
    });
    if (result.error) {
      throw new Error(result.error);
    }
    return result;
  },
  async pickFile(filterMode = 'manifest', initialDir) {
    const result = await invoke<PickPathResultDto>('pick_backup_file', {
      sessionToken: getActiveSessionToken(),
      filterMode,
      initialDir: initialDir?.trim() || null,
    });
    if (result.error) {
      throw new Error(result.error);
    }
    return result;
  },
  async exportEncrypted(manifestPath, passphrase) {
    const result = await invoke<{ artifact: EncryptedBackupArtifactDto | null; error: StorageErrorDto | null }>('export_encrypted_backup',
      { sessionToken: getActiveSessionToken(), manifestPath, passphrase });
    return unwrap(result, result.artifact, 'Không mã hóa được bản sao.');
  },
  async restoreEncrypted(encryptedPath, targetPath, passphrase) {
    const result = await invoke<{ preview: EncryptedRestorePreviewDto | null; error: StorageErrorDto | null }>('preview_encrypted_backup_restore',
      { sessionToken: getActiveSessionToken(), encryptedPath, targetPath, passphrase });
    return unwrap(result, result.preview, 'Không giải mã được bản sao.');
  },
  async getEncryptionStatus() {
    const result = await invoke<{ status: BackupEncryptionStatusDto | null; error: StorageErrorDto | null }>('get_backup_encryption_status',
      { sessionToken: getActiveSessionToken() });
    return unwrap(result, result.status, 'Không đọc được trạng thái mã hóa.');
  },
  async armEncryption(passphrase) {
    const result = await invoke<{ status: BackupEncryptionStatusDto | null; error: StorageErrorDto | null }>('arm_backup_encryption',
      { sessionToken: getActiveSessionToken(), passphrase });
    return unwrap(result, result.status, 'Không bật được mã hóa cho lần mở POS này.');
  },
  async disarmEncryption() {
    const result = await invoke<{ status: BackupEncryptionStatusDto | null; error: StorageErrorDto | null }>('disarm_backup_encryption',
      { sessionToken: getActiveSessionToken() });
    return unwrap(result, result.status, 'Không tắt được mã hóa trong bộ nhớ.');
  },
};
