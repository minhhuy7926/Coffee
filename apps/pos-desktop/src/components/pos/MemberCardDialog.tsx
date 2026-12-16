import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  RefreshCw,
} from 'lucide-react';
import type {
  LoyaltyEntryViewDto,
  LoyaltyMemberCardDto,
} from '../../data/loyalty';
import { Alert, Badge, Button, Dialog, EmptyState, Skeleton, type BadgeVariant } from '../ui';

export interface MemberCardDialogProps {
  readonly open: boolean;
  readonly customerId: string | null;
  readonly onClose: () => void;
  readonly loadMemberCard: (customerId: string) => Promise<LoyaltyMemberCardDto>;
}

const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
});

function formatEpoch(epochSeconds: number): string {
  if (!Number.isFinite(epochSeconds) || epochSeconds <= 0) {
    return '—';
  }
  return dateFormatter.format(new Date(epochSeconds * 1000));
}

function getKindLabel(kind: string): string {
  switch (kind) {
    case 'EARN':
      return 'Tích điểm';
    case 'REDEEM':
      return 'Đổi điểm';
    case 'REVERSE':
      return 'Trừ điểm hoàn tiền';
    case 'REDEEM_REVERSE':
      return 'Hoàn điểm đã đổi';
    default:
      return kind;
  }
}

function getSyncMeta(status: string): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'ACKNOWLEDGED':
      return { label: 'Đã đồng bộ', variant: 'success' };
    case 'PENDING':
      return { label: 'Chờ đồng bộ', variant: 'warning' };
    case 'REJECTED':
      return { label: 'Bị từ chối', variant: 'error' };
    case 'NEEDS_RECONCILIATION':
      return { label: 'Cần đối soát', variant: 'error' };
    default:
      return { label: status, variant: 'neutral' };
  }
}

function formatSignedPoints(points: number): string {
  if (points > 0) {
    return `+${points.toLocaleString('vi-VN')}`;
  }
  if (points < 0) {
    return `−${Math.abs(points).toLocaleString('vi-VN')}`;
  }
  return '0';
}

export function MemberCardDialog({
  open,
  customerId,
  onClose,
  loadMemberCard,
}: MemberCardDialogProps) {
  const [card, setCard] = useState<LoyaltyMemberCardDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!customerId) return;
    setLoading(true);
    setError(null);
    try {
      const next = await loadMemberCard(customerId);
      setCard(next);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể tải thẻ thành viên từ SQLite.',
      );
    } finally {
      setLoading(false);
    }
  }, [customerId, loadMemberCard]);

  useEffect(() => {
    if (open && customerId) {
      setCard(null);
      void refresh();
    }
  }, [open, customerId, refresh]);

  if (!open) return null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Thẻ thành viên BrewPOS"
      description="Số dư điểm và lịch sử 20 giao dịch điểm gần nhất trên máy quầy."
      className="pos-member-dialog"
      primaryAction={{
        label: 'Đóng',
        onClick: onClose,
        variant: 'primary',
      }}
    >
      <div className="pos-dialog-stack">
        <div className="pos-dialog-toolbar pos-dialog-toolbar--end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={loading || !customerId}
            leadingIcon={<RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => void refresh()}
          >
            Làm mới
          </Button>
        </div>

        {loading && !card ? (
          <div className="pos-dialog-stack" role="status" aria-busy="true">
            <Skeleton height="128px" />
            <Skeleton height="56px" />
            <Skeleton height="56px" />
          </div>
        ) : error ? (
          <Alert
            variant="error"
            title="Không thể mở thẻ thành viên"
            message={error}
            action={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void refresh()}
              >
                Thử lại
              </Button>
            }
          />
        ) : card ? (
          <>
            <section className="pos-member-card" aria-label="Thông tin thẻ thành viên">
              <div className="pos-member-card__top">
                <div className="pos-member-card__brand">
                  <CreditCard size={18} strokeWidth={1.75} aria-hidden="true" />
                  <span translate="no">BrewPOS Member</span>
                </div>
                <span className="pos-member-card__sync-pill">
                  {card.customer.cloud_confirmed ? (
                    <>
                      <CheckCircle2 size={14} strokeWidth={1.75} aria-hidden="true" />
                      <span>Đã đồng bộ Cloud</span>
                    </>
                  ) : (
                    <>
                      <Clock size={14} strokeWidth={1.75} aria-hidden="true" />
                      <span>Chờ đồng bộ Cloud</span>
                    </>
                  )}
                </span>
              </div>

              <div className="pos-member-card__body">
                <div>
                  <div className="pos-member-card__name">
                    {card.customer.display_name || 'Khách thành viên'}
                  </div>
                  <div className="pos-member-card__phone">{card.customer.phone_masked}</div>
                </div>
                <div className="pos-member-card__points-block">
                  <span className="pos-member-card__points-label">Điểm hiện có</span>
                  <strong className="pos-member-card__points-value tabular-nums">
                    {card.customer.balance.toLocaleString('vi-VN')} điểm
                  </strong>
                </div>
              </div>
            </section>

            <div className="pos-member-history">
              <div className="pos-member-history__head">
                <History size={16} strokeWidth={1.75} aria-hidden="true" />
                <h3>20 giao dịch điểm gần nhất</h3>
              </div>

              {card.entries.length === 0 ? (
                <EmptyState
                  icon={<AlertTriangle size={22} strokeWidth={1.75} aria-hidden="true" />}
                  title="Chưa có giao dịch điểm"
                  description="Điểm tích lũy hoặc đổi điểm sẽ xuất hiện tại đây sau khi đơn thanh toán thành công."
                />
              ) : (
                <ul className="pos-member-history__list">
                  {card.entries.map((entry: LoyaltyEntryViewDto, idx: number) => {
                    const syncMeta = getSyncMeta(entry.sync_status);
                    const isPositive = entry.points > 0;
                    return (
                      <li
                        key={`${entry.order_id}-${entry.kind}-${entry.occurred_at_epoch}-${idx}`}
                        className="pos-member-history__item"
                      >
                        <div className="pos-member-history__main">
                          <div className="pos-member-history__title-row">
                            <strong>{getKindLabel(entry.kind)}</strong>
                            <Badge variant={syncMeta.variant}>{syncMeta.label}</Badge>
                          </div>
                          <div className="pos-member-history__meta">
                            <span>{formatEpoch(entry.occurred_at_epoch)}</span>
                            <span>·</span>
                            <span className="pos-member-history__order">{entry.order_id}</span>
                          </div>
                        </div>
                        <div
                          className={`pos-member-history__points tabular-nums ${
                            isPositive ? 'is-positive' : 'is-negative'
                          }`}
                        >
                          {formatSignedPoints(entry.points)} điểm
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
