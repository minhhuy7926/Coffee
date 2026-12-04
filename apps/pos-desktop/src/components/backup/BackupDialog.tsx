import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { DatabaseBackup, FolderOpen, RefreshCw } from 'lucide-react';
import { Alert, Button, Dialog, Input } from '../ui';
import { sqliteBackupService, type BackupHealthDto, type BackupManifestDto,
  type BackupServicePort, type EncryptedBackupArtifactDto, type EncryptedRestorePreviewDto,
  type BackupEncryptionStatusDto, type RestorePreviewDto } from '../../data/backup/backupService';
import { formatVnd } from '../../utils/formatMoney';
import './backupDialog.css';

const label = (status: string) => ({
  NOT_CONFIGURED: 'Chưa chọn nơi lưu', CONFIGURED_NO_BACKUP: 'Đã chọn nơi lưu, chưa có bản sao',
  BACKUP_FAILED: 'Lần sao lưu gần nhất thất bại',
  BACKUP_OK_SAME_OR_UNKNOWN_VOLUME: 'Bản sao hợp lệ (chưa tách ổ đĩa khác)',
  BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED: 'Bản sao hợp lệ ở phân vùng khác',
}[status] ?? 'Chưa có trạng thái sao lưu');

export interface BackupDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly service?: BackupServicePort;
  readonly previewMode?: boolean;
}

export function BackupDialog({ open, onClose, service = sqliteBackupService, previewMode = false }: BackupDialogProps) {
  const [health, setHealth] = useState<BackupHealthDto | null>(null);
  const [manifest, setManifest] = useState<BackupManifestDto | null>(null);
  const [restored, setRestored] = useState<RestorePreviewDto | null>(null);
  const [encryptedArtifact, setEncryptedArtifact] = useState<EncryptedBackupArtifactDto | null>(null);
  const [encryptedRestored, setEncryptedRestored] = useState<EncryptedRestorePreviewDto | null>(null);
  const [directory, setDirectory] = useState('');
  const [manifestPath, setManifestPath] = useState('');
  const [targetPath, setTargetPath] = useState('');
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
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
      if (service.getEncryptionStatus) setEncryptionStatus(await service.getEncryptionStatus());
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Không đọc được sao lưu.'); }
    finally { setLoading(false); }
  }, [service]);
  useEffect(() => { if (open) void refresh(); }, [open, refresh]);
  useEffect(() => {
    if (!open) {
      setExportPassphrase('');
      setConfirmPassphrase('');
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
    if (!directory.trim()) { setError('Nhập thư mục đã tồn tại trên ổ lưu dự phòng.'); return; }
    void run(async () => { setHealth(await service.configure(directory.trim())); setManifest(null); setRestored(null); });
  }
  function backup() {
    void run(async () => {
      const created = await service.run();
      setManifest(created);
      if (health?.destination) {
        setManifestPath(health.destination + '\\brewpos-' + created.backup_id + '.json');
      }
      setHealth(await service.getHealth());
    });
  }
  function restore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manifestPath.trim() || !targetPath.trim()) { setError('Nhập đường dẫn tệp thông tin bản sao và đường dẫn tệp kiểm tra mới.'); return; }
    void run(async () => { setRestored(await service.restorePreview(manifestPath.trim(), targetPath.trim())); });
  }
  function exportEncrypted(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manifestPath.trim() || exportPassphrase.length < 12 || exportPassphrase !== confirmPassphrase) {
      setError('Chọn tệp thông tin bản sao (.json) và nhập hai lần mật khẩu khôi phục giống nhau, tối thiểu 12 ký tự.');
      return;
    }
    if (!service.exportEncrypted) return;
    setEncryptedArtifact(null);
    const phrase = exportPassphrase;
    setExportPassphrase(''); setConfirmPassphrase('');
    void run(async () => {
      const artifact = await service.exportEncrypted!(manifestPath.trim(), phrase);
      setEncryptedArtifact(artifact);
      setEncryptedPath(manifestPath.trim().replace(/\.json$/i, '.sqlite.enc'));
    });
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
    description="Chỉ quản trị viên. Bản phục hồi luôn tạo thành file thử riêng; ứng dụng không chuyển sang file đó."
    busy={busy}>
    <div className="backup-dialog__content">
      {previewMode && <Alert variant="info" title="Bản xem trước giao diện" message="Chế độ xem trước không kết nối dữ liệu và không tạo tệp sao lưu." />}
      {loading && <p role="status">Đang đọc trạng thái sao lưu…</p>}
      {error && <Alert variant="error" title="Cần kiểm tra" message={error} />}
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
      <section aria-labelledby="backup-config-title" className="backup-dialog__section">
        <h3 id="backup-config-title">Tạo bản sao</h3>
        <p>Nhập thư mục đã tạo trên ổ dự phòng. Hệ thống giữ 7 bản gần nhất trên máy; bản mã hóa chờ Cloud xác nhận được giữ thêm và có thể tốn thêm dung lượng.</p>
        <form onSubmit={configure} className="backup-dialog__form">
          <Input label="Thư mục sao lưu" name="backupDirectory" value={directory} onChange={(event) => setDirectory(event.target.value)}
            autoComplete="off" spellCheck={false} placeholder="Ví dụ: E:\\BrewPOS-Backup" required disabled={busy || previewMode} />
          <Button type="submit" variant="outline" disabled={busy || previewMode} leadingIcon={<FolderOpen size={16} aria-hidden="true" />}>Lưu thư mục</Button>
        </form>
        <Button variant="primary" onClick={backup} disabled={busy || previewMode || !health?.destination}
          loading={busy} loadingText="Đang sao lưu…" leadingIcon={<DatabaseBackup size={16} aria-hidden="true" />}>Sao lưu ngay</Button>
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
      <section aria-labelledby="backup-encrypted-title" className="backup-dialog__section">
        <h3 id="backup-encrypted-title">Sao lưu mã hóa lên Cloud</h3>
        <p>Nhập mật khẩu khôi phục mỗi lần mở POS. Mật khẩu chỉ giữ tạm trong lần mở này để tự mã hóa bản sao khi đóng ca. Hãy cất mật khẩu ngoại tuyến ở nơi an toàn.</p>
        {encryptionStatus && <Alert variant={encryptionStatus.armed_for_this_launch ? 'info' : 'warning'}
          title={encryptionStatus.armed_for_this_launch ? 'Đã sẵn sàng mã hóa trong phiên này' : 'Chưa nhập mật khẩu cho lần mở POS này'}
          message={encryptionStatus.last_error ?? (encryptionStatus.last_encrypted_backup_id
            ? `Bản mã hóa gần nhất trên máy: ${encryptionStatus.last_encrypted_backup_id}.`
            : 'Bản sao sau đóng ca hiện chỉ lưu trên máy cho đến khi Quản trị viên nhập mật khẩu.')} />}
        {encryptionStatus && <Alert variant={encryptionStatus.cloud_status === 'BACKUP_OK' ? 'info' : 'warning'}
          title={encryptionStatus.cloud_status === 'BACKUP_OK' ? 'Cloud đã xác nhận bản sao' : 'Cloud chưa xác nhận bản sao'}
          message={encryptionStatus.cloud_last_error ?? (encryptionStatus.cloud_status === 'BACKUP_OK'
            ? `Mã bản sao đã nhận: ${encryptionStatus.cloud_last_uploaded_id ?? 'không rõ'}.`
            : 'Lưu trữ Cloud (R2) chưa được cấu hình hoặc bản sao đang chờ tải lên. POS sẽ thử lại định kỳ khi có cấu hình và mạng.')} />}
        {service.armEncryption && !encryptionStatus?.armed_for_this_launch && <form onSubmit={armEncryption} className="backup-dialog__form">
          <Input label="Mật khẩu khôi phục cho lần mở này" name="sessionBackupPassphrase" type="password" minLength={12}
            value={sessionPassphrase} onChange={(event) => setSessionPassphrase(event.target.value)}
            autoComplete="off" required disabled={busy || previewMode} />
          <Input label="Nhập lại mật khẩu khôi phục" name="sessionBackupConfirm" type="password" minLength={12}
            value={sessionConfirm} onChange={(event) => setSessionConfirm(event.target.value)}
            autoComplete="off" required disabled={busy || previewMode} />
          <Button type="submit" variant="primary" disabled={busy || previewMode}>Bật mã hóa lần mở này</Button>
        </form>}
        {encryptionStatus?.armed_for_this_launch && service.disarmEncryption && <Button variant="outline"
          onClick={disarmEncryption} disabled={busy || previewMode}>Xóa mật khẩu khỏi bộ nhớ</Button>}
        <p>Xuất thủ công tệp bản sao mã hóa từ một bản sao đã kiểm tra trên máy. Trạng thái ở trên cho biết bản sao đã lên Cloud hay chưa.</p>
        <form onSubmit={exportEncrypted} className="backup-dialog__form">
          <Input label="Tệp thông tin bản sao (.json)" name="encryptedManifestPath" value={manifestPath}
            onChange={(event) => setManifestPath(event.target.value)} autoComplete="off" spellCheck={false}
            required disabled={busy || previewMode} />
          <Input label="Mật khẩu khôi phục để mã hóa" name="backupExportPassphrase" type="password" minLength={12}
            value={exportPassphrase} onChange={(event) => setExportPassphrase(event.target.value)}
            autoComplete="off" required disabled={busy || previewMode} />
          <Input label="Nhập lại mật khẩu" name="backupConfirmPassphrase" type="password" minLength={12}
            value={confirmPassphrase} onChange={(event) => setConfirmPassphrase(event.target.value)}
            autoComplete="off" required disabled={busy || previewMode} />
          <Button type="submit" variant="outline" disabled={busy || previewMode || !service.exportEncrypted}>
            Tạo tệp mã hóa
          </Button>
        </form>
        {encryptedArtifact && <Alert variant="info" title="Đã tạo tệp mã hóa trên máy" message={<>
          <span>Đã đóng gói bản sao mã hóa ({encryptedArtifact.bytes.toLocaleString('vi-VN')} byte). Kiểm tra mục trạng thái Cloud ở trên để xem kết quả tải lên.</span>
          <details className="backup-dialog__tech">
            <summary>Chi tiết kỹ thuật</summary>
            <div className="backup-dialog__tech-body">
              <span>Tệp: <code>{encryptedArtifact.file_name}</code></span>
              <span>SHA-256: <code>{encryptedArtifact.sha256}</code></span>
            </div>
          </details>
        </>} />}
        <h3>Thử giải mã vào tệp mới</h3>
        <form onSubmit={restoreEncrypted} className="backup-dialog__form">
          <Input label="Tệp bản sao mã hóa (.sqlite.enc)" name="encryptedBackupPath" value={encryptedPath}
            onChange={(event) => setEncryptedPath(event.target.value)} autoComplete="off" spellCheck={false}
            required disabled={busy || previewMode} />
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
      <section aria-labelledby="backup-restore-title" className="backup-dialog__section">
        <h3 id="backup-restore-title">Thử phục hồi vào tệp mới</h3>
        <p>Chọn tệp thông tin bản sao, rồi nhập đường dẫn tệp kiểm tra <strong>chưa tồn tại</strong>. Không ghi đè dữ liệu đang bán.</p>
        <form onSubmit={restore} className="backup-dialog__form">
          <Input label="Đường dẫn tệp thông tin bản sao (.json)" name="manifestPath" value={manifestPath} onChange={(event) => setManifestPath(event.target.value)}
            autoComplete="off" spellCheck={false} required disabled={busy || previewMode} />
          <Input label="Đường dẫn tệp kiểm tra mới" name="restoreTargetPath" value={targetPath} onChange={(event) => setTargetPath(event.target.value)}
            autoComplete="off" spellCheck={false} required disabled={busy || previewMode} />
          <Button type="submit" variant="outline" disabled={busy || previewMode}>Kiểm tra phục hồi</Button>
        </form>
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
      </section>
    </div>
  </Dialog>;
}
