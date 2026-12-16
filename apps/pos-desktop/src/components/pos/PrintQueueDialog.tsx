import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleAlert, FileText, Printer, RefreshCw } from 'lucide-react';
import { createClientSaveKey } from '../../data/orders';
import {
  dispatchPrintJob,
  exportReceiptPdf,
  getReceiptPreview,
  listPrintJobs,
  listWindowsPrinters,
  PDF_PRINTER_OPTION,
  requestReceiptReprint,
  type PrintJobDto,
  type SystemPrinterDto,
} from '../../data/printing/printService';
import { Alert, Badge, Button, Dialog, EmptyState, type BadgeVariant } from '../ui';

const SAVED_PRINTER_KEY = 'brewpos_selected_printer';

/** OneNote, Print to PDF, XPS and Fax are Windows' built-in virtual printers, not receipt printers. */
function isVirtualPrinter(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.includes('onenote') ||
    lower.includes('pdf') ||
    lower.includes('xps') ||
    lower === 'fax'
  );
}

export interface PrintQueueDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

function getPrintStatusMeta(status: string): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'PRINTED':
      return { label: 'Đã in', variant: 'success' };
    case 'PRINT_PENDING':
      return { label: 'Chờ in', variant: 'info' };
    case 'PRINTING':
      return { label: 'Đang in…', variant: 'info' };
    case 'PRINT_FAILED':
      return { label: 'Lỗi in', variant: 'error' };
    case 'PRINT_UNKNOWN':
      return { label: 'Chưa rõ trạng thái', variant: 'warning' };
    default:
      return { label: status, variant: 'neutral' };
  }
}

export function PrintQueueDialog({ open, onClose }: PrintQueueDialogProps) {
  const [jobs, setJobs] = useState<PrintJobDto[]>([]);
  const [printers, setPrinters] = useState<SystemPrinterDto[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState<string>(() => {
    try {
      return window.localStorage.getItem(SAVED_PRINTER_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [selected, setSelected] = useState<PrintJobDto | null>(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paperWidth, setPaperWidth] = useState<58 | 80>(80);
  const reprintKeyRef = useRef(createClientSaveKey());

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [nextJobs, nextPrinters] = await Promise.all([
        listPrintJobs(),
        listWindowsPrinters().catch(() => [] as SystemPrinterDto[]),
      ]);
      setJobs(nextJobs);
      setPrinters(nextPrinters);
      setSelectedPrinter((prev) => {
        if (prev === PDF_PRINTER_OPTION) return prev;
        if (prev && nextPrinters.some((p) => p.name === prev && !isVirtualPrinter(p.name))) return prev;
        // Use a real receipt printer if one is installed, otherwise save bills as PDF files.
        const realPrinters = nextPrinters.filter((p) => !isVirtualPrinter(p.name));
        return (
          realPrinters.find((p) => p.is_default)?.name ??
          realPrinters[0]?.name ??
          PDF_PRINTER_OPTION
        );
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải hàng đợi in.');
    }
  }, []);

  useEffect(() => {
    if (open) {
      setNotice(null);
      void refresh();
    }
  }, [open, refresh]);

  const handleSelectPrinter = (name: string) => {
    setSelectedPrinter(name);
    try {
      window.localStorage.setItem(SAVED_PRINTER_KEY, name);
    } catch {
      // ignore storage errors
    }
  };

  const showPreview = (job: PrintJobDto) => {
    setSelected(job);
    setPreview('');
    setError(null);
    setNotice(null);
    void getReceiptPreview(job.print_job_id)
      .then(setPreview)
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể xem bill.'));
  };

  const handlePrintNow = (job: PrintJobDto) => {
    if (busy) return;
    if (selectedPrinter === PDF_PRINTER_OPTION) {
      setBusy(true);
      setError(null);
      setNotice(null);
      void exportReceiptPdf(job.print_job_id)
        .then(async (result) => {
          if (result.job) setSelected(result.job);
          setNotice(`Đã lưu hóa đơn PDF và mở file: ${result.pdf_path ?? ''}`);
          await refresh();
        })
        .catch((err) => setError(err instanceof Error ? err.message : 'Không tạo được file PDF.'))
        .finally(() => setBusy(false));
      return;
    }
    if (!selectedPrinter.trim()) {
      setError('Vui lòng chọn máy in Windows trước khi in (có thể chọn Microsoft Print to PDF để in thử).');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    void dispatchPrintJob(job.print_job_id, selectedPrinter)
      .then(async (updated) => {
        setSelected(updated);
        if (updated.status === 'PRINTED') {
          setNotice(`Đã gửi lệnh in thành công tới "${selectedPrinter}".`);
        } else {
          setError(updated.last_error || 'Không thể gửi lệnh in.');
        }
        await refresh();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể gửi lệnh in.'))
      .finally(() => setBusy(false));
  };

  const requestReprint = () => {
    if (!selected || busy) return;
    const key = reprintKeyRef.current;
    setBusy(true);
    setError(null);
    setNotice(null);
    void requestReceiptReprint(selected.order_id, paperWidth, key)
      .then(async (job) => {
        reprintKeyRef.current = createClientSaveKey();
        setSelected(job);
        setPreview(await getReceiptPreview(job.print_job_id));
        setNotice(`Đã tạo bản sao ${job.copy_number} (${job.paper_width_mm} mm). Bấm "In hóa đơn" để gửi máy in.`);
        await refresh();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể tạo yêu cầu in lại.'))
      .finally(() => setBusy(false));
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="In hóa đơn & Hàng đợi in"
      description="Chưa có máy in thì chọn “Lưu file PDF”: bấm In hóa đơn sẽ tạo file PDF và mở ra."
      busy={busy}
      className="pos-print-dialog"
    >
      <div className="pos-print">
        {notice && <Alert variant="success" title="In hóa đơn" message={notice} />}
        {error && <Alert variant="error" title="Không thể hoàn tất" message={error} />}

        <div className="pos-print__toolbar">
          <label htmlFor="windows-printer-select">In ra:</label>
          <select
            id="windows-printer-select"
            value={selectedPrinter}
            onChange={(event) => handleSelectPrinter(event.target.value)}
          >
            <option value={PDF_PRINTER_OPTION}>Lưu file PDF (chưa có máy in)</option>
            {printers
              .filter((p) => !isVirtualPrinter(p.name))
              .map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}{p.is_default ? ' (Mặc định)' : ''}
                </option>
              ))}
          </select>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void refresh()}
            leadingIcon={<RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />}
          >
            Cập nhật
          </Button>
        </div>

        {jobs.length === 0 ? (
          <EmptyState
            icon={<Printer size={24} strokeWidth={1.75} aria-hidden="true" />}
            title="Chưa có bill trong hàng đợi"
            description="Bill gốc sẽ tự động được tạo sau khi thanh toán hoàn tất."
          />
        ) : (
          <ul className="pos-print__jobs">
            {jobs.map((job) => {
              const statusMeta = getPrintStatusMeta(job.status);
              return (
                <li key={job.print_job_id}>
                  <div>
                    <strong>{job.job_type === 'REPRINT' ? `Bản sao ${job.copy_number}` : 'Bill gốc'}</strong>
                    <div className="pos-print__job-meta">
                      <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                      <small className="tabular-nums">{job.paper_width_mm} mm</small>
                    </div>
                  </div>
                  <div className="pos-print__job-actions">
                    {job.status === 'PRINT_PENDING' && (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={busy || !selectedPrinter}
                        onClick={() => handlePrintNow(job)}
                        leadingIcon={<Printer size={16} strokeWidth={1.75} aria-hidden="true" />}
                      >
                        In hóa đơn
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => showPreview(job)}
                      leadingIcon={<FileText size={16} strokeWidth={1.75} aria-hidden="true" />}
                    >
                      Xem bill
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {selected && (
          <section className="pos-print__preview" aria-label="Xem trước bill">
            <h3>Xem trước · {selected.paper_width_mm} mm</h3>
            {selected.status === 'PRINT_UNKNOWN' && (
              <p className="pos-print__warning">
                <CircleAlert size={16} strokeWidth={1.75} aria-hidden="true" /> Chưa rõ bill đã ra giấy. Kiểm tra máy in trước khi yêu cầu in lại.
              </p>
            )}
            {selected.status === 'PRINT_FAILED' && (
              <p className="pos-print__warning">Lỗi in: {selected.last_error}</p>
            )}
            <pre>{preview || 'Đang tải nội dung bill…'}</pre>
            <div className="pos-print__preview-actions">
              {selected.status === 'PRINT_PENDING' && (
                <Button
                  variant="primary"
                  disabled={busy || !selectedPrinter}
                  onClick={() => handlePrintNow(selected)}
                  leadingIcon={<Printer size={16} strokeWidth={1.75} aria-hidden="true" />}
                >
                  In hóa đơn ngay
                </Button>
              )}
              <label htmlFor="reprint-paper-width">Khổ giấy bản sao</label>
              <select
                id="reprint-paper-width"
                value={paperWidth}
                onChange={(event) => {
                  setPaperWidth(Number(event.target.value) as 58 | 80);
                  reprintKeyRef.current = createClientSaveKey();
                }}
              >
                <option value="58">58 mm</option>
                <option value="80">80 mm</option>
              </select>
              <Button variant="secondary" disabled={busy} onClick={requestReprint}>
                Tạo bản sao (in lại)
              </Button>
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}
