import { useCallback, useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { ChevronDown, DatabaseBackup, FileSearch, FolderOpen, RefreshCw } from 'lucide-react';
import { Alert, Button, Dialog, Input } from '../ui';
import {
  sqliteBackupService,
  type BackupEncryptionStatusDto,
  type BackupEntrySummaryDto,
  type BackupHealthDto,
  type BackupManifestDto,
  type BackupServicePort,
  type EncryptedRestorePreviewDto,
  type RestorePreviewDto,
} from '../../data/backup/backupService';
import { formatVnd } from '../../utils/formatMoney';
import './backupDialog.css';

function joinPath(baseDir: string, fileName: string): string {
  const sep = baseDir.includes('/') && !baseDir.includes('\\') ? '/' : '\\';
  const trimmed = baseDir.replace(/[\\/]+$/, '');
  return trimmed ? `${trimmed}${sep}${fileName}` : fileName;
}

function buildRestoreTargetPath(baseDir: string, backupId: string): string {
  const stamp = Date.now();
  const safeId = backupId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'backup';
  return joinPath(baseDir, `restore-check-${safeId}-${stamp}.sqlite`);
}

function formatBackupSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('vi-VN')} KB`;
}

const label = (status: string) => ({
  NOT_CONFIGURED: 'Chưa chọn nơi lưu', CONFIGURED_NO_BACKUP: 'Đã chọn nơi lưu, chưa có bản sao',
  BACKUP_FAILED: 'Lần sao lưu gần nhất thất bại',
  BACKUP_OK_SAME_OR_UNKNOWN_VOLUME: 'Bản sao hợp lệ (chưa tách ổ đĩa khác)',
  BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED: 'Bản sao hợp lệ ở phân vùng khác',
}[status] ?? 'Chưa có trạng thái sao lưu');

function BackupDisclosure({ title, children }: { title: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="backup-dialog__disclosure">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {title}<ChevronDown size={16} aria-hidden="true" />
      </button>
      {expanded && <div className="backup-dialog__fields">{children}</div>}
    </div>
  );
}

export interface BackupDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly service?: BackupServicePort;
  readonly previewMode?: boolean;
}

export function BackupDialog({ open, onClose, service = sqliteBackupService, previewMode = false }: BackupDialogProps) {
  const [health, setHealth] = useState<BackupHealthDto | null>(null);
  const [backups, setBackups] = useState<BackupEntrySummaryDto[]>([]);
  const [manifest, setManifest] = useState<BackupManifestDto | null>(null);
  const [restored, setRestored] = useState<RestorePreviewDto | null>(null);
  const [encryptedRestored, setEncryptedRestored] = useState<EncryptedRestorePreviewDto | null>(null);
  const [directory, setDirectory] = useState('');
  const [manifestPath, setManifestPath] = useState('');
  const [targetPath, setTargetPath] = useState('');
  const [encryptedPath, setEncryptedPath] = useState('');
  const [encryptedTargetPath, setEncryptedTargetPath] = useState('');
  const [recoveryPassphrase, setRecoveryPassphrase] = useState('');
  const [sessionPassphrase, setSessionPassphrase] = useState('');
  const [sessionConfirm, setSessionConfirm] = useState('');
  const [encryptionStatus, setEncryptionStatus] = useState<BackupEncryptionStatusDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const loaded = await service.getHealth();
      setHealth(loaded); setDirectory(loaded.destination ?? '');
      if (service.listBackups) {
        setBackups(await service.listBackups());
      }
      if (service.getEncryptionStatus) setEncryptionStatus(await service.getEncryptionStatus());
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Không đọc được sao lưu.'); }
    finally { setLoading(false); }
  }, [service]);
  useEffect(() => { if (open) void refresh(); }, [open, refresh]);
  useEffect(() => {
    if (!open) {
      setRecoveryPassphrase('');
      setSessionPassphrase('');
      setSessionConfirm('');
    }
  }, [open]);

  async function run(action: () => Promise<void>) {
    if (lock.current || previewMode) return;
    lock.current = true; setBusy(true); setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Thao tác sao lưu thất bại.'); }
    finally { lock.current = false; setBusy(false); }
  }
  function configure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!directory.trim()) { setError('Nhập hoặc chọn thư mục trên ổ lưu dự phòng (ví dụ E:\\BrewPOS-Backup).'); return; }
    void run(async () => {
      const nextHealth = await service.configure(directory.trim());
      setHealth(nextHealth);
      setDirectory(nextHealth.destination ?? directory.trim());
      setManifest(null);
      setRestored(null);
      if (service.listBackups) {
        setBackups(await service.listBackups());
      }
      if (service.getEncryptionStatus) {
        setEncryptionStatus(await service.getEncryptionStatus());
      }
    });
  }
  function pickBackupFolder() {
    if (!service.pickDirectory) return;
    void run(async () => {
      const picked = await service.pickDirectory!(directory.trim() || health?.destination || undefined);
      if (picked.cancelled || !picked.path) return;
      setDirectory(picked.path);
      const nextHealth = await service.configure(picked.path);
      setHealth(nextHealth);
      setDirectory(nextHealth.destination ?? picked.path);
      setManifest(null);
      setRestored(null);
      if (service.listBackups) {
        setBackups(await service.listBackups());
      }
      if (service.getEncryptionStatus) {
        setEncryptionStatus(await service.getEncryptionStatus());
      }
    });
  }
  function pickRestoreManifestFile() {
    if (!service.pickFile) return;
    void run(async () => {
      const picked = await service.pickFile!('manifest', health?.destination ?? (directory.trim() || undefined));
      if (!picked.cancelled && picked.path) {
        setManifestPath(picked.path);
      }
    });
  }
  function pickRestoreTargetFile() {
    if (!service.pickFile) return;
    void run(async () => {
      const picked = await service.pickFile!('save_sqlite', health?.destination ?? (directory.trim() || undefined));
      if (!picked.cancelled && picked.path) {
        setTargetPath(picked.path);
      }
    });
  }
  function pickEncryptedBackupFile() {
    if (!service.pickFile) return;
    void run(async () => {
      const picked = await service.pickFile!('encrypted', health?.destination ?? (directory.trim() || undefined));
      if (!picked.cancelled && picked.path) {
        setEncryptedPath(picked.path);
      }
    });
  }
  function selectBackupForRestore(entry: BackupEntrySummaryDto) {
    setManifestPath(entry.manifest_path);
    const parentDir = entry.manifest_path.replace(/[\\/][^\\/]+$/, '') || health?.destination || directory.trim();
    if (parentDir) {
      setTargetPath(buildRestoreTargetPath(parentDir, entry.backup_id));
    }
    setRestored(null);
    setError('');
  }
  function backup() {
    void run(async () => {
      const created = await service.run();
      setManifest(created);
      const nextHealth = await service.getHealth();
      setHealth(nextHealth);
      const activeDestination = nextHealth.destination ?? health?.destination;
      if (activeDestination) {
        setManifestPath(joinPath(activeDestination, `brewpos-${created.backup_id}.json`));
        setTargetPath((prev) =>
          prev.trim() ? prev : buildRestoreTargetPath(activeDestination, created.backup_id),
        );
      }
      if (service.listBackups) {
        setBackups(await service.listBackups());
      }
      if (service.getEncryptionStatus) {
        setEncryptionStatus(await service.getEncryptionStatus());
      }
    });
  }
  function restore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manifestPath.trim() || !targetPath.trim()) { setError('Nhập đường dẫn tệp thông tin bản sao và đường dẫn tệp kiểm tra mới.'); return; }
    void run(async () => { setRestored(await service.restorePreview(manifestPath.trim(), targetPath.trim())); });
  }
  function restoreEncrypted(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!encryptedPath.trim() || !encryptedTargetPath.trim() || !recoveryPassphrase) {
      setError('Nhập tệp mã hóa, đường dẫn tệp kiểm tra mới và mật khẩu khôi phục.');
      return;
    }
    if (!service.restoreEncrypted) return;
    setEncryptedRestored(null);
    const phrase = recoveryPassphrase;
    setRecoveryPassphrase('');
    void run(async () => {
      setEncryptedRestored(await service.restoreEncrypted!(
        encryptedPath.trim(), encryptedTargetPath.trim(), phrase));
    });
  }
  function armEncryption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!service.armEncryption || sessionPassphrase.length < 12 || sessionPassphrase !== sessionConfirm) {
      setError('Nhập hai lần cùng mật khẩu khôi phục, tối thiểu 12 ký tự.');
      return;
    }
    const phrase = sessionPassphrase;
    setSessionPassphrase(''); setSessionConfirm('');
    void run(async () => { setEncryptionStatus(await service.armEncryption!(phrase)); });
  }
  function disarmEncryption() {
    if (!service.disarmEncryption) return;
    void run(async () => { setEncryptionStatus(await service.disarmEncryption!()); });
  }

  const warning = health?.status === 'BACKUP_FAILED' || health?.status === 'NOT_CONFIGURED'
    || health?.status === 'CONFIGURED_NO_BACKUP' || health?.same_volume !== false;
  return <Dialog className="backup-dialog" open={open} onClose={onClose} title="Sao lưu và phục hồi"
    description="Dành cho quản trị viên. Phục hồi thử vào tệp mới, dữ liệu đang bán vẫn được giữ nguyên."
    busy={busy}>
    <div className="backup-dialog__content">
      {previewMode && <Alert variant="info" title="Bản xem trước giao diện" message="Chế độ xem trước không kết nối dữ liệu và không tạo tệp sao lưu." />}
      {busy && <p role="status">Đang xử lý…</p>}
      {loading && <p role="status">Đang đọc trạng thái sao lưu…</p>}
      {error && <Alert variant="error" title="Cần kiểm tra" message={error} />}
      <div className="backup-dialog__local">
      {health && <section aria-label="Tình trạng sao lưu" className="backup-dialog__section">
        <div className="backup-dialog__heading"><h3>Tình trạng</h3><Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={busy || loading}
          leadingIcon={<RefreshCw size={16} aria-hidden="true" />}>Làm mới</Button></div>
        <Alert variant={warning ? 'warning' : 'info'} title={label(health.status)} message={<>
          {health.last_error && <span>Lỗi: {health.last_error}. </span>}
          {health.same_volume === true ? 'Bản sao cùng phân vùng không chống được lỗi hỏng ổ đĩa. ' : ''}
          {health.same_volume === false ? 'Khác phân vùng nhưng vẫn cần kiểm tra có phải ổ đĩa rời thứ hai. ' : ''}
          {!health.physical_drive_verified && 'Chưa xác minh ổ đĩa rời.'}
        </>} />
        <dl className="backup-dialog__facts">
          <div><dt>Thư mục</dt><dd>{health.destination ?? 'Chưa cấu hình'}</dd></div>
          <div><dt>Bản gần nhất</dt><dd>{health.last_backup_at ?? 'Chưa có'}</dd></div>
          <div><dt>Mã bản sao</dt><dd>{health.last_backup_id ?? 'Chưa có'}</dd></div>
        </dl>
      </section>}
      <section aria-label="Tạo bản sao" className="backup-dialog__section">
        <Button variant="primary" onClick={backup} disabled={busy || previewMode || !health?.destination}
          leadingIcon={<DatabaseBackup size={16} aria-hidden="true" />}>Sao lưu ngay</Button>
        <BackupDisclosure title="Thiết lập thư mục sao lưu">
          <p>Nhập hoặc chọn thư mục trên ổ dự phòng (ví dụ <code>E:\BrewPOS-Backup</code>). Nếu chưa tồn tại trên ổ đĩa khác, hệ thống sẽ tự tạo thư mục và giữ 7 bản gần nhất trên máy.</p>
          <form onSubmit={configure} className="backup-dialog__form">
            <Input label="Thư mục sao lưu" name="backupDirectory" value={directory} onChange={(event) => setDirectory(event.target.value)}
              autoComplete="off" spellCheck={false} placeholder="Ví dụ: E:\\BrewPOS-Backup" required disabled={busy || previewMode} />
            <div className="backup-dialog__action-row">
              <Button type="submit" variant="outline" disabled={busy || previewMode} leadingIcon={<FolderOpen size={16} strokeWidth={1.75} aria-hidden="true" />}>Lưu thư mục</Button>
              {service.pickDirectory && (
                <Button type="button" variant="secondary" disabled={busy || previewMode}
                  leadingIcon={<FolderOpen size={16} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={pickBackupFolder}>
                  Chọn thư mục…
                </Button>
              )}
            </div>
          </form>
        </BackupDisclosure>
        {manifest && <Alert variant="info" title="Đã tạo bản sao kiểm tra được" message={<>
          <span>Đã tạo bản sao. Hãy thử khôi phục vào tệp riêng để kiểm tra.</span>
          <details className="backup-dialog__tech">
            <summary>Chi tiết kỹ thuật</summary>
            <div className="backup-dialog__tech-body">
              <span>Tệp: <code>{manifest.file_name}</code></span>
              <span>{manifest.ledger_count} bút toán sổ cái · {manifest.outbox_count} mục chờ đồng bộ</span>
              <span>SHA-256: <code>{manifest.sha256}</code></span>
            </div>
          </details>
        </>} />}
      </section>
      </div>
      <section aria-labelledby="backup-encrypted-title" className="backup-dialog__section backup-dialog__cloud">
        <h3 id="backup-encrypted-title">Sao lưu mã hóa lên Cloud</h3>
        {encryptionStatus && <Alert variant={encryptionStatus.armed_for_this_launch ? 'info' : 'warning'}
          title={encryptionStatus.armed_for_this_launch
            ? (encryptionStatus.persisted_on_device === false
              ? 'Đã sẵn sàng mã hóa trong phiên này'
              : 'Đã bật sao lưu mã hóa tự động')
            : 'Chưa cài mật khẩu mã hóa tự động'}
          message={encryptionStatus.last_error ?? (encryptionStatus.last_encrypted_backup_id
            ? `Bản mã hóa gần nhất trên máy: ${encryptionStatus.last_encrypted_backup_id}.`
            : 'Cài mật khẩu khôi phục 1 lần để POS tự động mã hóa và đẩy bản sao lên Cloud sau mỗi lần sao lưu/đóng ca.')} />}
        {encryptionStatus && <Alert variant={encryptionStatus.cloud_status === 'BACKUP_OK' ? 'info' : 'warning'}
          title={encryptionStatus.cloud_status === 'BACKUP_OK' ? 'Cloud đã xác nhận bản sao' : 'Cloud chưa xác nhận bản sao'}
          message={encryptionStatus.cloud_last_error ?? (encryptionStatus.cloud_status === 'BACKUP_OK'
            ? `Mã bản sao đã nhận: ${encryptionStatus.cloud_last_uploaded_id ?? 'không rõ'}.`
            : 'Lưu trữ Cloud (R2) chưa được cấu hình hoặc bản sao đang chờ tải lên. POS sẽ thử lại định kỳ khi có cấu hình và mạng.')} />}
        <BackupDisclosure title="Mật khẩu mã hóa tự động (cài 1 lần)">
          <p>Nhập mật khẩu khôi phục 1 lần (tối thiểu 12 ký tự). Trên Windows, mật khẩu được bảo vệ bằng Windows DPAPI theo tài khoản máy này (không lưu chữ thường trong SQLite) để POS tự động mã hóa và tải lên Cloud sau mỗi lần sao lưu/đóng ca. Hãy cất mật khẩu ngoại tuyến để khôi phục khi thay máy.</p>
          {service.armEncryption && !encryptionStatus?.armed_for_this_launch && <form onSubmit={armEncryption} className="backup-dialog__form">
            <Input label="Mật khẩu khôi phục (cài 1 lần)" name="sessionBackupPassphrase" type="password" minLength={12}
              value={sessionPassphrase} onChange={(event) => setSessionPassphrase(event.target.value)}
              autoComplete="off" required disabled={busy || previewMode} />
            <Input label="Nhập lại mật khẩu khôi phục" name="sessionBackupConfirm" type="password" minLength={12}
              value={sessionConfirm} onChange={(event) => setSessionConfirm(event.target.value)}
              autoComplete="off" required disabled={busy || previewMode} />
            <Button type="submit" variant="primary" disabled={busy || previewMode}>Lưu mật khẩu & bật tự động</Button>
          </form>}
          {encryptionStatus?.armed_for_this_launch && service.disarmEncryption && <Button variant="outline"
            onClick={disarmEncryption} disabled={busy || previewMode}>Tắt tự động & xóa mật khẩu đã lưu</Button>}
        </BackupDisclosure>
      </section>
      <section aria-label="Phục hồi thử" className="backup-dialog__section">
        <BackupDisclosure title="Thử phục hồi vào tệp mới">
          <p>Chọn tệp thông tin bản sao, rồi nhập hoặc chọn đường dẫn tệp kiểm tra <strong>chưa tồn tại</strong>. Không ghi đè dữ liệu đang bán.</p>
          {backups.length > 0 && (
            <div className="backup-dialog__list-wrap">
              <span className="backup-dialog__list-label">Bản sao hiện có trong thư mục ({backups.length})</span>
              <ul className="backup-dialog__list">
                {backups.map((entry) => (
                  <li key={entry.backup_id} className="backup-dialog__list-item">
                    <div className="backup-dialog__list-meta">
                      <strong>{entry.backup_id}</strong>
                      <span>{entry.created_at} · {formatBackupSize(entry.size_bytes)}</span>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busy || previewMode}
                      onClick={() => selectBackupForRestore(entry)}
                    >
                      Chọn để phục hồi thử
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <form onSubmit={restore} className="backup-dialog__form">
            <div className="backup-dialog__field-row">
              <Input label="Đường dẫn tệp thông tin bản sao (.json)" name="manifestPath" value={manifestPath} onChange={(event) => setManifestPath(event.target.value)}
                autoComplete="off" spellCheck={false} required disabled={busy || previewMode} />
              {service.pickFile && (
                <Button type="button" variant="secondary" size="sm" disabled={busy || previewMode}
                  leadingIcon={<FileSearch size={16} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={pickRestoreManifestFile}>
                  Chọn tệp .json…
                </Button>
              )}
            </div>
            <div className="backup-dialog__field-row">
              <Input label="Đường dẫn tệp kiểm tra mới" name="restoreTargetPath" value={targetPath} onChange={(event) => setTargetPath(event.target.value)}
                autoComplete="off" spellCheck={false} required disabled={busy || previewMode} />
              {service.pickFile && (
                <Button type="button" variant="secondary" size="sm" disabled={busy || previewMode}
                  leadingIcon={<FolderOpen size={16} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={pickRestoreTargetFile}>
                  Chọn nơi lưu…
                </Button>
              )}
            </div>
            <Button type="submit" variant="outline" disabled={busy || previewMode}>Kiểm tra phục hồi</Button>
          </form>
        </BackupDisclosure>
        {restored && <Alert variant="info" title="Tệp thử đã mở và đối chiếu" message={<>
          <span>Bản sao mở và đối chiếu khớp ({formatVnd(restored.ledger_amount_vnd)}). Chưa thay thế dữ liệu đang chạy của quán.</span>
          <details className="backup-dialog__tech">
            <summary>Chi tiết kỹ thuật</summary>
            <div className="backup-dialog__tech-body">
              <span>Tệp thử: <code>{restored.restored_path}</code></span>
              <span>{restored.ledger_count} bút toán sổ cái · {restored.outbox_count} mục đồng bộ</span>
            </div>
          </details>
        </>} />}
        <BackupDisclosure title="Thử giải mã vào tệp mới">
          <form onSubmit={restoreEncrypted} className="backup-dialog__form">
            <div className="backup-dialog__field-row">
              <Input label="Tệp bản sao mã hóa (.sqlite.enc)" name="encryptedBackupPath" value={encryptedPath}
                onChange={(event) => setEncryptedPath(event.target.value)} autoComplete="off" spellCheck={false}
                required disabled={busy || previewMode} />
              {service.pickFile && (
                <Button type="button" variant="secondary" size="sm" disabled={busy || previewMode}
                  leadingIcon={<FileSearch size={16} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={pickEncryptedBackupFile}>
                  Chọn tệp mã hóa…
                </Button>
              )}
            </div>
            <Input label="Đường dẫn tệp giải mã thử mới" name="encryptedRestoreTargetPath" value={encryptedTargetPath}
              onChange={(event) => setEncryptedTargetPath(event.target.value)} autoComplete="off" spellCheck={false}
              required disabled={busy || previewMode} />
            <Input label="Mật khẩu khôi phục để giải mã" name="backupRecoveryPassphrase" type="password"
              value={recoveryPassphrase} onChange={(event) => setRecoveryPassphrase(event.target.value)}
              autoComplete="off" required disabled={busy || previewMode} />
            <Button type="submit" variant="outline" disabled={busy || previewMode || !service.restoreEncrypted}>
              Kiểm tra giải mã
            </Button>
          </form>
        </BackupDisclosure>
        {encryptedRestored && <Alert variant="info" title="Giải mã và kiểm tra bản sao thành công" message={<>
          <span>Dữ liệu giải mã khớp bộ đếm tài chính ({formatVnd(encryptedRestored.ledger_amount_vnd)}). Chưa thay thế dữ liệu đang chạy của quán.</span>
          <details className="backup-dialog__tech">
            <summary>Chi tiết kỹ thuật</summary>
            <div className="backup-dialog__tech-body">
              <span>Tệp thử: <code>{encryptedRestored.restored_path}</code></span>
              <span>{encryptedRestored.ledger_count} bút toán sổ cái · {encryptedRestored.outbox_count} mục đồng bộ</span>
            </div>
          </details>
        </>} />}
      </section>
    </div>
  </Dialog>;
}
