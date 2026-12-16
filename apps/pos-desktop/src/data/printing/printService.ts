import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export interface PrintJobDto {
  readonly print_job_id: string;
  readonly order_id: string;
  readonly payment_id: string;
  readonly job_type: 'AUTO_RECEIPT' | 'REPRINT';
  readonly copy_number: number;
  readonly paper_width_mm: 58 | 80;
  readonly status: 'PRINT_PENDING' | 'PRINTING' | 'PRINTED' | 'PRINT_FAILED' | 'PRINT_UNKNOWN';
  readonly attempt_count: number;
  readonly last_error: string;
  readonly requested_by: string;
}

export interface SystemPrinterDto {
  readonly name: string;
  readonly is_default: boolean;
}

interface JobsResponse { readonly available: boolean; readonly jobs: PrintJobDto[]; readonly error: StorageErrorDto | null; }
interface PreviewResponse { readonly available: boolean; readonly preview: string | null; readonly error: StorageErrorDto | null; }
interface JobResponse { readonly available: boolean; readonly job: PrintJobDto | null; readonly error: StorageErrorDto | null; }
interface PrintersResponse { readonly available: boolean; readonly printers: SystemPrinterDto[]; readonly error: StorageErrorDto | null; }

function assertResponse<T extends { available: boolean; error: StorageErrorDto | null }>(response: T): T {
  if (!response.available) {
    handleAuthError(response.error);
    throw new Error(typeof response.error?.detail === 'string' ? response.error.detail : 'Không thể đọc hàng đợi in.');
  }
  return response;
}

export async function listPrintJobs(): Promise<PrintJobDto[]> {
  if (!isTauriRuntime()) throw new Error('Hàng đợi in chỉ khả dụng trong BrewPOS Terminal.');
  return assertResponse(await invoke<JobsResponse>('list_print_jobs', { sessionToken: getActiveSessionToken() })).jobs;
}

export async function listWindowsPrinters(): Promise<SystemPrinterDto[]> {
  if (!isTauriRuntime()) return [];
  return assertResponse(await invoke<PrintersResponse>('list_windows_printers', { sessionToken: getActiveSessionToken() })).printers;
}

export async function getReceiptPreview(jobId: string): Promise<string> {
  if (!isTauriRuntime()) throw new Error('Xem trước bill chỉ khả dụng trong BrewPOS Terminal.');
  const response = assertResponse(await invoke<PreviewResponse>('get_receipt_preview', { sessionToken: getActiveSessionToken(), jobId }));
  if (!response.preview) throw new Error('Bill chưa có nội dung xem trước.');
  return response.preview;
}

export async function dispatchPrintJob(jobId: string, printerName: string): Promise<PrintJobDto> {
  if (!isTauriRuntime()) throw new Error('In hóa đơn chỉ khả dụng trong BrewPOS Terminal.');
  const response = assertResponse(await invoke<JobResponse>('dispatch_print_job_to_printer', {
    sessionToken: getActiveSessionToken(),
    jobId,
    printerName,
  }));
  if (!response.job) throw new Error('Không nhận được kết quả in.');
  return response.job;
}

export async function requestReceiptReprint(orderId: string, paperWidthMm: 58 | 80, idempotencyKey: string): Promise<PrintJobDto> {
  if (!isTauriRuntime()) throw new Error('In lại bill chỉ khả dụng trong BrewPOS Terminal.');
  const response = assertResponse(await invoke<JobResponse>('request_receipt_reprint', {
    sessionToken: getActiveSessionToken(), input: { order_id: orderId, paper_width_mm: paperWidthMm, idempotency_key: idempotencyKey },
  }));
  if (!response.job) throw new Error('Không nhận được yêu cầu in lại.');
  return response.job;
}

/** Printer choice that saves the bill as a PDF file instead of printing. */
export const PDF_PRINTER_OPTION = '__brewpos_pdf__';

export interface PdfExportResultDto {
  readonly ok: boolean;
  readonly pdf_path: string | null;
  readonly job: PrintJobDto | null;
  readonly error: string | null;
}

/** Save a bill as PDF (Documents\\BrewPOS\\HoaDon) and open it. A pending bill leaves the queue. */
export async function exportReceiptPdf(jobId: string): Promise<PdfExportResultDto> {
  if (!isTauriRuntime()) throw new Error('Lưu PDF chỉ khả dụng trong BrewPOS Terminal.');
  const result = await invoke<PdfExportResultDto>('export_receipt_pdf', {
    sessionToken: getActiveSessionToken(),
    jobId,
  });
  if (!result.ok) throw new Error(result.error || 'Không tạo được file PDF.');
  return result;
}

/** Save a document built on screen (A4 shift report) as PDF and open it. */
export async function exportDocumentPdf(kind: 'shift-report', fileStem: string, html: string): Promise<string> {
  if (!isTauriRuntime()) throw new Error('Lưu PDF chỉ khả dụng trong BrewPOS Terminal.');
  const result = await invoke<PdfExportResultDto>('export_document_pdf', {
    sessionToken: getActiveSessionToken(),
    kind,
    fileStem,
    html,
  });
  if (!result.ok || !result.pdf_path) throw new Error(result.error || 'Không tạo được file PDF.');
  return result.pdf_path;
}
