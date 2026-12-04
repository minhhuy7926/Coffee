import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Cloud, CloudOff, Eye, EyeOff, RefreshCw, Save, Trash2 } from 'lucide-react';
import { isTauriRuntime } from '../../data/menu';
import {
  configureCloudSync,
  EMPTY_CLOUD_SYNC_STATUS,
  getCloudSyncStatus,
  runCloudSyncNow,
  type CloudSyncStatusDto,
} from '../../data/sync/cloudSyncService';
import { Alert, Badge, Button, Input } from '../ui';

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Chưa có lần đồng bộ nào';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
}

export function CloudSyncPanel() {
  const inTauri = isTauriRuntime();
  const [status, setStatus] = useState<CloudSyncStatusDto>(EMPTY_CLOUD_SYNC_STATUS);
  const [baseUrl, setBaseUrl] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [loading, setLoading] = useState(inTauri);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async (silent = false) => {
    if (!inTauri) return;
    if (!silent) setLoading(true);
    try {
      const next = await getCloudSyncStatus();
      setStatus(next);
      setBaseUrl((prev) => (prev.trim() ? prev : next.baseUrl));
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'Không thể đọc hàng đợi đồng bộ.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [inTauri]);

  useEffect(() => {
    void loadStatus();
    if (!inTauri) return;
    const timer = window.setInterval(() => {
      void loadStatus(true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [inTauri, loadStatus]);

  const handleSave = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!inTauri || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await configureCloudSync({
        baseUrl: baseUrl.trim(),
        bearerToken: tokenInput.trim() || null,
        clearToken: false,
        autoSyncEnabled: status.autoSyncEnabled,
      });
      setStatus(saved);
      setBaseUrl(saved.baseUrl);
      setTokenInput('');
      setNotice('Đã lưu cấu hình đồng bộ Cloud.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu cấu hình Cloud.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAutoSync = async (nextEnabled: boolean) => {
    if (!inTauri || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await configureCloudSync({
        baseUrl: baseUrl.trim() || status.baseUrl,
        bearerToken: null,
        clearToken: false,
        autoSyncEnabled: nextEnabled,
      });
      setStatus(saved);
      setNotice(
        nextEnabled
          ? 'Đã bật tự động đồng bộ nền (60 giây và ngay sau mỗi giao dịch / ca).'
          : 'Đã tạm tắt tự động đồng bộ nền; vẫn có thể bấm đồng bộ thủ công.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật chế độ tự động đồng bộ.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearToken = async () => {
    if (!inTauri || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await configureCloudSync({
        baseUrl: baseUrl.trim(),
        bearerToken: null,
        clearToken: true,
        autoSyncEnabled: status.autoSyncEnabled,
      });
      setStatus(saved);
      setTokenInput('');
      setNotice('Đã gỡ mã kết nối thiết bị.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể gỡ mã kết nối đồng bộ.');
    } finally {
      setSaving(false);
    }
  };

  const handleSyncNow = async () => {
    if (!inTauri || syncing) return;
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const outcome = await runCloudSyncNow();
      setStatus(outcome.status);
      const { run, shifts } = outcome;
      const shiftSuffix =
        shifts.synced > 0 ? ` Đã đẩy ${shifts.synced} bản ghi ca tiền mặt.` : '';

      if (run.conflicts > 0) {
        setError(
          `Đã đồng bộ ${run.acknowledged} mục, nhưng có ${run.conflicts} mục xung đột cần kiểm tra thủ công.`,
        );
      } else if (run.retry_scheduled > 0 || shifts.failed > 0) {
        setError(
          outcome.status.lastError ||
            `Có ${run.retry_scheduled} đơn và ${shifts.failed} ca chưa gửi được, vẫn an toàn trên máy để thử lại.`,
        );
      } else if (run.attempted === 0 && shifts.synced === 0) {
        setNotice('Không còn đơn hàng hoặc ca mới chờ gửi — hàng đợi đồng bộ đã sạch (0 mục chờ).');
      } else if (run.attempted === 0 && shifts.synced > 0) {
        setNotice(`Hàng đợi đơn đã sạch.${shiftSuffix}`);
      } else {
        setNotice(
          `Đã đồng bộ thành công ${run.acknowledged}/${run.attempted} đơn hàng lên Cloud.${shiftSuffix}`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đồng bộ lên Cloud.');
    } finally {
      setSyncing(false);
    }
  };

  const isBusy = syncing || status.inFlight;
  const pendingSummary =
    status.pendingCount > 0 && status.pendingShiftCount > 0
      ? `${status.pendingCount} đơn · ${status.pendingShiftCount} ca chờ`
      : status.pendingShiftCount > 0
        ? `${status.pendingShiftCount} ca chờ`
        : status.pendingCount > 0
          ? `${status.pendingCount} đơn chờ`
          : '';

  const badge = !status.configured
    ? { variant: 'neutral' as const, label: 'Chưa kết nối Cloud' }
    : isBusy
      ? { variant: 'info' as const, label: 'Đang đồng bộ…' }
      : status.conflictCount > 0
        ? { variant: 'error' as const, label: `${status.conflictCount} xung đột` }
        : status.lastError
          ? {
              variant: 'warning' as const,
              label: pendingSummary ? `Lỗi đồng bộ (${pendingSummary})` : 'Lỗi đồng bộ gần nhất',
            }
          : pendingSummary
            ? { variant: 'warning' as const, label: `Còn ${pendingSummary}` }
            : { variant: 'success' as const, label: 'Đã đồng bộ đơn & ca' };

  return (
    <section className="dadmin-card" aria-label="Lưu trữ & Đồng bộ dữ liệu Cloud">
      <div className="dadmin-card__head">
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {status.configured ? (
            <Cloud size={18} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <CloudOff size={18} strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>Đồng bộ dữ liệu Cloud</span>
        </h2>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      <div className="dadmin-kpi-grid" style={{ marginTop: 12 }}>
        <div className="dadmin-kpi-card">
          <strong className="tabular-nums">{status.pendingCount}</strong>
          <span className="dadmin-kpi-card__title">Đơn chờ đồng bộ</span>
          <small className="tabular-nums">Ca chờ đồng bộ: {status.pendingShiftCount}</small>
        </div>
        <div className="dadmin-kpi-card">
          <strong className="tabular-nums">{status.syncedCount}</strong>
          <span className="dadmin-kpi-card__title">Đơn đã đồng bộ</span>
        </div>
        <div className="dadmin-kpi-card">
          <strong className="tabular-nums">{status.failedCount}</strong>
          <span className="dadmin-kpi-card__title">Chờ thử lại</span>
          {status.lastShiftSyncAt && (
            <small>Ca gần nhất: {formatSyncTimestamp(status.lastShiftSyncAt)}</small>
          )}
        </div>
        <div className="dadmin-kpi-card">
          <strong className="tabular-nums">{status.conflictCount}</strong>
          <span className="dadmin-kpi-card__title">Cần đối soát</span>
          <small>{formatSyncTimestamp(status.lastSyncAt)}</small>
        </div>
      </div>

      <form onSubmit={(e) => void handleSave(e)} style={{ marginTop: 14, display: 'grid', gap: 12 }}>
        <Input
          label="Địa chỉ máy chủ Cloud (URL)"
          placeholder="https://brewpos-api.tenban.workers.dev"
          value={baseUrl}
          disabled={!inTauri || saving || syncing}
          onChange={(e) => setBaseUrl(e.target.value)}
        />

        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
          <div style={{ flex: 1 }}>
            <Input
              label="Mã kết nối thiết bị"
              type={showToken ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={tokenInput}
              disabled={!inTauri || saving || syncing}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder={
                status.tokenHint
                  ? `Đã lưu (${status.tokenHint})`
                  : 'Dán mã kết nối thiết bị…'
              }
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={!inTauri || saving || syncing}
            aria-label={showToken ? 'Ẩn mã kết nối' : 'Hiện mã kết nối'}
            onClick={() => setShowToken((v) => !v)}
          >
            {showToken ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}
          </Button>
        </div>

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 10,
            minHeight: 44,
            cursor: !inTauri || saving ? 'not-allowed' : 'pointer',
            fontSize: 14,
            lineHeight: 1.45,
          }}
        >
          <input
            type="checkbox"
            checked={status.autoSyncEnabled}
            disabled={!inTauri || saving}
            onChange={(e) => void handleToggleAutoSync(e.target.checked)}
          />
          <span>Tự động đồng bộ nền (mỗi 60 giây và ngay sau thanh toán / mở, bàn giao, đóng ca)</span>
        </label>

        <div className="dadmin-inline-actions" style={{ flexWrap: 'wrap' }}>
          <Button
            type="submit"
            variant="secondary"
            size="md"
            loading={saving}
            disabled={!inTauri || saving || syncing}
            leadingIcon={<Save size={15} strokeWidth={1.75} aria-hidden="true" />}
          >
            Lưu cấu hình Cloud
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            loading={isBusy}
            disabled={!inTauri || isBusy || saving || !status.configured}
            leadingIcon={<RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => void handleSyncNow()}
          >
            {isBusy ? 'Đang đồng bộ Cloud…' : 'Đồng bộ Cloud ngay'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!inTauri || loading || syncing}
            onClick={() => void loadStatus()}
          >
            Làm mới hàng đợi
          </Button>
          {status.tokenHint && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!inTauri || saving || syncing}
              leadingIcon={<Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => void handleClearToken()}
            >
              Gỡ mã kết nối
            </Button>
          )}
        </div>
      </form>

      {notice && (
        <div style={{ marginTop: 12 }}>
          <Alert variant="success" title="Cập nhật đồng bộ Cloud" message={notice} />
        </div>
      )}
      {(error || status.lastError) && (
        <div style={{ marginTop: 12 }}>
          <Alert
            variant="warning"
            title="Trạng thái đồng bộ cần chú ý"
            message={error || status.lastError}
          />
        </div>
      )}
    </section>
  );
}
