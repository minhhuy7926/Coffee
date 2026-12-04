import { invoke } from '@tauri-apps/api/core';
import { getActiveSessionToken, handleAuthError } from '../auth/authService';
import { isTauriRuntime, type StorageErrorDto } from '../menu';

export interface LabelSnapshotPayloadDto {
  readonly orderCode: string;
  readonly paidAt: string;
  readonly serviceMode: string;
  readonly tableNameSnapshot: string;
  readonly serviceLabel: string;
  readonly productNameSnapshot: string;
  readonly sizeLabelSnapshot: string | null;
  readonly sugarLabel: string | null;
  readonly iceLabel: string | null;
  readonly toppings: readonly string[];
  readonly note: string;
  readonly unitIndex: number;
  readonly unitTotal: number;
  readonly orderUnitIndex: number;
  readonly orderUnitTotal: number;
}

export interface LabelPrintJobDto {
  readonly labelJobId: string;
  readonly paymentId: string;
  readonly orderId: string;
  readonly orderLineId: string;
  readonly unitIndex: number;
  readonly unitTotal: number;
  readonly idempotencyKey: string;
  readonly status: 'LABEL_PENDING_PREVIEW' | 'LABEL_PREVIEWED' | 'LABEL_ERROR' | string;
  readonly labelWidthMm: number;
  readonly labelHeightMm: number;
  readonly payload: LabelSnapshotPayloadDto;
  readonly lastError: string;
  readonly previewedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface LabelPrintJobsResponseDto {
  readonly available: boolean;
  readonly jobs: readonly LabelPrintJobDto[];
  readonly error: StorageErrorDto | null;
}

interface LabelPrintJobResponseDto {
  readonly available: boolean;
  readonly job: LabelPrintJobDto | null;
  readonly error: StorageErrorDto | null;
}

function extractLabelError(error: StorageErrorDto | null, fallback: string): string {
  if (!error) return fallback;
  if (typeof error.detail === 'string' && error.detail.trim().length > 0) {
    return error.detail;
  }
  return error.code || fallback;
}

export async function listLabelPrintJobs(limit = 100): Promise<readonly LabelPrintJobDto[]> {
  if (!isTauriRuntime()) {
    throw new Error('Hàng đợi tem ly chỉ khả dụng trong BrewPOS Desktop Runtime.');
  }
  const res = await invoke<LabelPrintJobsResponseDto>('list_label_print_jobs', {
    sessionToken: getActiveSessionToken(),
    limit,
  });
  if (!res.available) {
    handleAuthError(res.error);
    throw new Error(extractLabelError(res.error, 'Không đọc được hàng đợi tem ly.'));
  }
  return res.jobs;
}

export async function markLabelJobPreviewed(labelJobId: string): Promise<LabelPrintJobDto> {
  if (!isTauriRuntime()) {
    throw new Error('Hàng đợi tem ly chỉ khả dụng trong BrewPOS Desktop Runtime.');
  }
  const res = await invoke<LabelPrintJobResponseDto>('mark_label_job_previewed', {
    sessionToken: getActiveSessionToken(),
    labelJobId,
  });
  if (!res.available || !res.job) {
    handleAuthError(res.error);
    throw new Error(extractLabelError(res.error, 'Không thể cập nhật trạng thái xem trước tem.'));
  }
  return res.job;
}
