import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eye, RefreshCw, Tag } from 'lucide-react';
import {
  getLabelOutput, setLabelOutput, reprintCupLabel, exportCupLabelPdf,
  listLabelPrintJobs,
  markLabelJobPreviewed,
  type LabelPrintJobDto,
} from '../../data/printing/labelService';
import { isTauriRuntime } from '../../data/menu';
import { listWindowsPrinters, PDF_PRINTER_OPTION } from '../../data/printing/printService';
import { Alert, Badge, Button, Dialog, EmptyState, type BadgeVariant } from '../ui';

export interface LabelQueueDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly listJobsFn?: (limit?: number) => Promise<readonly LabelPrintJobDto[]>;
  readonly markPreviewedFn?: (labelJobId: string) => Promise<LabelPrintJobDto>;
}

function getLabelStatusMeta(status: string): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'PENDING': return { label: 'Chờ in tem', variant: 'info' };
    case 'ARCHIVED': return { label: 'Tem đã lưu', variant: 'neutral' };
    case 'SENDING': return { label: 'Đang gửi', variant: 'info' };
    case 'SPOOLED': return { label: 'Đã gửi máy in', variant: 'success' };
    case 'UNKNOWN': return { label: 'Cần kiểm tra máy in', variant: 'warning' };
    case 'PDF': return { label: 'Đã lưu PDF', variant: 'success' };
    case 'FAILED': return { label: 'Lỗi lưu PDF', variant: 'error' };
    case 'LABEL_PREVIEWED':
      return { label: 'Đã xem trước', variant: 'success' };
    case 'LABEL_PENDING_PREVIEW':
      return { label: 'Chờ in tem', variant: 'info' };
    case 'LABEL_ERROR':
      return { label: 'Lỗi tem', variant: 'error' };
    default:
      // Older records may only have a preview status.
      return { label: 'Chờ in tem', variant: 'info' };
  }
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  }).format(date);
}

export function LabelQueueDialog({
  open,
  onClose,
  listJobsFn = listLabelPrintJobs,
  markPreviewedFn = markLabelJobPreviewed,
}: LabelQueueDialogProps) {
  const [jobs, setJobs] = useState<readonly LabelPrintJobDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [output, setOutput] = useState<string | null>(null);
  const [admin, setAdmin] = useState(false);
  const [printers, setPrinters] = useState<string[]>([]);

  useEffect(() => {
    if (!open || !isTauriRuntime()) return;
    let active = true;
    void (async () => {
      const [name, canConfigure] = await getLabelOutput();
      if (!active) return;
      setOutput(name);
      setAdmin(canConfigure);
      if (canConfigure) {
        const devices = await listWindowsPrinters();
        if (active) setPrinters(devices.map(p => p.name).filter(n => !/pdf|onenote|xps|fax/i.test(n)));
      }
    })().catch(e => { if (active) setError(String(e)); });
    return () => { active = false; };
  }, [open]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await listJobsFn(100);
      setJobs(next);
      setSelectedId((prev) => {
        if (prev && next.some((j) => j.labelJobId === prev)) {
          return prev;
        }
        return next[0]?.labelJobId ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải hàng đợi tem ly.');
    } finally {
      setLoading(false);
    }
  }, [listJobsFn]);

  useEffect(() => {
    if (open) {
      void refresh();
    }
  }, [open, refresh]);

  const selected = jobs.find((j) => j.labelJobId === selectedId) ?? jobs[0] ?? null;

  const handleMarkPreviewed = async (job: LabelPrintJobDto) => {
    if (busyId || job.status === 'LABEL_PREVIEWED') {
      return;
    }
    setBusyId(job.labelJobId);
    setError(null);
    try {
      const updated = await markPreviewedFn(job.labelJobId);
      setJobs((prev) => prev.map((item) => (item.labelJobId === updated.labelJobId ? updated : item)));
      setSelectedId(updated.labelJobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái xem trước.');
    } finally {
      setBusyId(null);
    }
  };

  const runAction = async (id: string, action: () => Promise<unknown>) => {
    setBusyId(id);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const pendingCount = jobs.filter((j) => j.dispatchStatus ? j.dispatchStatus === 'PENDING' : j.status === 'LABEL_PENDING_PREVIEW').length;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Hàng đợi tem dán ly (50×30 mm)"
      description="Mỗi ly có một tem theo tùy chọn và ghi chú lúc thanh toán."
      busy={Boolean(busyId)}
      className="pos-label-dialog"
      secondaryAction={{
        label: 'Đóng',
        onClick: onClose,
        variant: 'secondary',
      }}
    >
      <div className="pos-label-queue">
        {admin && output ? (
          <label>
            Máy in tem tự động
            <select value={output} disabled={Boolean(busyId)} onChange={event => {
              const name = event.target.value;
              void runAction('settings', async () => { await setLabelOutput(name); setOutput(name); });
            }}>
              <option value={PDF_PRINTER_OPTION}>Lưu PDF trong Documents/BrewPOS/TemLy</option>
              {Array.from(new Set([...printers, output])).filter(name => name !== PDF_PRINTER_OPTION)
                .map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        ) : output && <span>In tem tự động · {output === PDF_PRINTER_OPTION ? 'PDF (Documents/BrewPOS/TemLy)' : output}</span>}

        {error && <Alert variant="error" title="Không thể tải tem ly" message={error} />}

        <div className="pos-label-queue__toolbar">
          <span className="pos-label-queue__summary tabular-nums">
            {jobs.length} tem đã lưu · {pendingCount} tem chờ xử lý
          </span>
          <Button
            variant="ghost"
            size="sm"
            loading={loading}
            loadingText="Đang tải…"
            leadingIcon={<RefreshCw size={14} strokeWidth={1.75} />}
            onClick={() => void refresh()}
          >
            Làm mới
          </Button>
        </div>

        {jobs.length === 0 ? (
          <EmptyState
            icon={<Tag size={26} strokeWidth={1.75} />}
            title="Chưa có tem ly nào"
            description="Sau khi đơn hàng thanh toán thành công, hệ thống tự động tạo 1 tem 50×30 mm cho mỗi ly theo đúng tùy chọn đã bán."
          />
        ) : (
          <div className="pos-label-queue__grid">
            <div className="pos-label-queue__list" role="list" aria-label="Danh sách tem ly">
              {jobs.map((job) => {
                const statusMeta = getLabelStatusMeta(job.dispatchStatus ?? job.status);
                const isSelected = selected?.labelJobId === job.labelJobId;
                return (
                  <button
                    key={job.labelJobId}
                    type="button"
                    role="listitem"
                    className={`pos-label-queue__item ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedId(job.labelJobId)}
                  >
                    <div className="pos-label-queue__item-head">
                      <strong className="tabular-nums">{job.payload.orderCode}</strong>
                      <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                    </div>
                    <div className="pos-label-queue__item-product">
                      {job.payload.productNameSnapshot}
                      {job.payload.sizeLabelSnapshot ? ` (${job.payload.sizeLabelSnapshot})` : ''}
                    </div>
                    <div className="pos-label-queue__item-meta tabular-nums">
                      <span>{job.payload.serviceLabel}</span>
                      <span>·</span>
                      <span>
                        Ly {job.payload.orderUnitIndex}/{job.payload.orderUnitTotal}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {selected && (
              <div className="pos-label-preview-pane">
                <div className="pos-label-preview-pane__head">
                  <span className="pos-label-preview-pane__dims tabular-nums">
                    Khổ tem {selected.labelWidthMm}×{selected.labelHeightMm} mm
                  </span>
                  <Badge variant={getLabelStatusMeta(selected.dispatchStatus ?? selected.status).variant}>
                    {getLabelStatusMeta(selected.dispatchStatus ?? selected.status).label}
                  </Badge>
                </div>

                <article
                  className="pos-sticker-50x30"
                  aria-label={`Xem trước tem 50×30 mm cho ${selected.payload.productNameSnapshot}`}
                >
                  <header className="pos-sticker-50x30__top">
                    <span className="pos-sticker-50x30__order tabular-nums">
                      {selected.payload.orderCode}
                    </span>
                    <span className="pos-sticker-50x30__service">
                      {selected.payload.serviceLabel}
                    </span>
                    <span className="pos-sticker-50x30__cup tabular-nums">
                      Ly {selected.payload.orderUnitIndex}/{selected.payload.orderUnitTotal}
                    </span>
                  </header>

                  <div className="pos-sticker-50x30__body">
                    <div className="pos-sticker-50x30__product">
                      {selected.payload.productNameSnapshot}
                      {selected.payload.sizeLabelSnapshot ? (
                        <span className="pos-sticker-50x30__size">
                          {' '}
                          ({selected.payload.sizeLabelSnapshot})
                        </span>
                      ) : null}
                    </div>

                    {(selected.payload.sugarLabel || selected.payload.iceLabel) && (
                      <div className="pos-sticker-50x30__levels">
                        {[selected.payload.sugarLabel, selected.payload.iceLabel]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}

                    {selected.payload.toppings.length > 0 && (
                      <div className="pos-sticker-50x30__toppings">
                        + {selected.payload.toppings.join(', ')}
                      </div>
                    )}

                    {selected.payload.note && (
                      <div className="pos-sticker-50x30__note">
                        Ghi chú: {selected.payload.note}
                      </div>
                    )}
                  </div>

                  <footer className="pos-sticker-50x30__foot tabular-nums">
                    <span>{formatShortTime(selected.payload.paidAt)}</span>
                    {selected.unitTotal > 1 && (
                      <span>
                        Cốc {selected.unitIndex}/{selected.unitTotal}
                      </span>
                    )}
                  </footer>
                </article>

                {selected.dispatchStatus === 'UNKNOWN' && (
                  <Alert variant="warning" title="Chưa rõ kết quả in" message="Kiểm tra tem đã ra giấy trước khi in lại." />
                )}
                {selected.lastError && (
                  <Alert variant="error" title="Lỗi hàng đợi tem" message={selected.lastError} />
                )}

                <div className="pos-label-preview-pane__actions">
                  <Button disabled={Boolean(busyId)} onClick={() => void runAction(selected.labelJobId, () => exportCupLabelPdf(selected.labelJobId))}>
                    Lưu PDF tem
                  </Button>
                  <Button disabled={Boolean(busyId) || !selected.dispatchStatus || ['PENDING', 'SENDING'].includes(selected.dispatchStatus)}
                    onClick={() => void runAction(selected.labelJobId, () => reprintCupLabel(selected.labelJobId, selected.dispatchAttempt ?? 0))}>
                    In lại tem
                  </Button>
                  {selected.status === 'LABEL_PREVIEWED' ? (
                    <div className="pos-label-preview-pane__done">
                      <CheckCircle2 size={16} strokeWidth={2} aria-hidden="true" />
                      <span>
                        Đã xem trước{' '}
                        {selected.previewedAt ? `lúc ${formatShortTime(selected.previewedAt)}` : ''}
                      </span>
                    </div>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      loading={busyId === selected.labelJobId}
                      loadingText="Đang cập nhật…"
                      leadingIcon={<Eye size={15} strokeWidth={1.75} />}
                      onClick={() => void handleMarkPreviewed(selected)}
                    >
                      Đánh dấu đã xem trước
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
