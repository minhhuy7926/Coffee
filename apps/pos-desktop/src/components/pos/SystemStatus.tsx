import { Award, Cloud, CloudAlert, RefreshCw } from 'lucide-react';
import { APP_METADATA } from '../../../../../packages/shared/src';
import type { LoyaltySyncStatusDto } from '../../data/loyalty';
import type { CloudSyncIndicatorDto } from '../../data/sync/cloudSyncService';
import { Badge } from '../ui';

export interface SystemStatusProps {
  readonly itemCount: number;
  readonly categoryCount: number;
  readonly cloudSync?: CloudSyncIndicatorDto | null;
  readonly loyaltySync?: LoyaltySyncStatusDto | null;
}

function formatPendingCloudSummary(indicator: CloudSyncIndicatorDto): string {
  if (indicator.pendingCount > 0 && indicator.pendingShiftCount > 0) {
    return `${indicator.pendingCount} đơn · ${indicator.pendingShiftCount} ca`;
  }
  if (indicator.pendingShiftCount > 0) {
    return `${indicator.pendingShiftCount} ca`;
  }
  if (indicator.pendingCount > 0) {
    return `${indicator.pendingCount} đơn`;
  }
  return '';
}

export function SystemStatus({
  itemCount,
  categoryCount,
  cloudSync,
  loyaltySync,
}: SystemStatusProps) {
  const pendingText = cloudSync ? formatPendingCloudSummary(cloudSync) : '';
  const cloudBadge = !cloudSync?.configured
    ? null
    : cloudSync.inFlight
      ? {
          variant: 'info' as const,
          icon: <RefreshCw size={13} strokeWidth={1.75} />,
          label: 'Đang đồng bộ…',
          title: 'Đang đẩy dữ liệu đơn hàng và ca tiền mặt lên máy chủ Cloud',
        }
      : cloudSync.conflictCount > 0
        ? {
            variant: 'error' as const,
            icon: <CloudAlert size={13} strokeWidth={1.75} />,
            label: `Cloud: ${cloudSync.conflictCount} xung đột`,
            title: cloudSync.lastError || 'Có giao dịch cần quản trị viên đối soát thủ công',
          }
        : cloudSync.lastError
          ? {
              variant: 'warning' as const,
              icon: <CloudAlert size={13} strokeWidth={1.75} />,
              label: pendingText ? `Cloud: Chờ ${pendingText}` : 'Cloud: Lỗi đồng bộ',
              title: cloudSync.lastError,
            }
          : pendingText
            ? {
                variant: 'warning' as const,
                icon: <Cloud size={13} strokeWidth={1.75} />,
                label: `Cloud: Chờ ${pendingText}`,
                title: `Còn ${pendingText} đang chờ đồng bộ nền lên máy chủ Cloud`,
              }
            : {
                variant: 'success' as const,
                icon: <Cloud size={13} strokeWidth={1.75} />,
                label: 'Cloud: Đã đồng bộ',
                title: cloudSync.lastSyncAt
                  ? `Đã đồng bộ đơn & ca lên máy chủ Cloud lúc ${cloudSync.lastSyncAt}`
                  : 'Hàng đợi đơn & ca đã đồng bộ hết lên Cloud',
              };

  const loyaltyBadge = !loyaltySync
    ? null
    : loyaltySync.needs_reconciliation > 0
      ? {
          variant: 'error' as const,
          label: `Điểm: ${loyaltySync.needs_reconciliation} cần đối soát`,
          title: 'Có bút toán điểm cần quản lý đối soát với Cloud',
        }
      : loyaltySync.rejected > 0
        ? {
            variant: 'error' as const,
            label: `Điểm: ${loyaltySync.rejected} bị từ chối`,
            title: 'Có bút toán điểm bị Cloud từ chối — cần quản lý kiểm tra',
          }
        : loyaltySync.pending > 0
          ? {
              variant: 'warning' as const,
              label: `Điểm: Chờ ${loyaltySync.pending} đồng bộ`,
              title: `Còn ${loyaltySync.pending} mục tích điểm trong hàng đợi chờ gửi lên Cloud`,
            }
          : null;

  return (
    <div className="pos-system-status" aria-label="Trạng thái hệ thống">
      <Badge variant="success">Sẵn sàng bán</Badge>
      {cloudBadge && (
        <span title={cloudBadge.title}>
          <Badge variant={cloudBadge.variant} icon={cloudBadge.icon}>
            {cloudBadge.label}
          </Badge>
        </span>
      )}
      {loyaltyBadge && (
        <span title={loyaltyBadge.title}>
          <Badge
            variant={loyaltyBadge.variant}
            icon={<Award size={13} strokeWidth={1.75} />}
          >
            {loyaltyBadge.label}
          </Badge>
        </span>
      )}
      <span
        className="pos-status-pill"
        title={`${APP_METADATA.productName} · Lưu dữ liệu trên máy khi mất mạng`}
      >
        <span className="pos-status-dot" aria-hidden="true" />
        <span>
          Lưu trên máy · {categoryCount} nhóm · {itemCount} món
        </span>
      </span>
    </div>
  );
}
