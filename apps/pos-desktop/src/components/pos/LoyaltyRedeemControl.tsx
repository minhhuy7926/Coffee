import { useEffect, useState } from 'react';
import { Award, CreditCard, RefreshCw, Sparkles, UserX } from 'lucide-react';
import type {
  LoyaltyCustomerDto,
  LoyaltyOrderSelectionDto,
  LoyaltyRuleDto,
} from '../../data/loyalty';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Input } from '../ui';

export interface LoyaltyRedeemControlProps {
  readonly variant: 'rail' | 'dialog';
  readonly rules: LoyaltyRuleDto | null;
  readonly customer: LoyaltyCustomerDto | null;
  readonly selection: LoyaltyOrderSelectionDto | null;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onOpenLookup?: () => void;
  readonly onApplyRedeem: (points: number) => Promise<void>;
  readonly onClearRedeem: () => Promise<void>;
  readonly onOpenMemberCard?: (customerId: string) => void;
  readonly onRemoveCustomer?: () => Promise<void>;
}

export function LoyaltyRedeemControl({
  variant,
  rules,
  customer,
  selection,
  busy = false,
  error = null,
  onOpenLookup,
  onApplyRedeem,
  onClearRedeem,
  onOpenMemberCard,
  onRemoveCustomer,
}: LoyaltyRedeemControlProps) {
  const [pointsInput, setPointsInput] = useState<string>(() =>
    selection && selection.redeem_points > 0 ? String(selection.redeem_points) : '',
  );
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (selection && selection.redeem_points > 0) {
      setPointsInput(String(selection.redeem_points));
    } else if (!selection || selection.redeem_points === 0) {
      setPointsInput((prev) => (prev === '' ? '' : prev));
    }
  }, [selection]);

  const isRail = variant === 'rail';
  const rootClass = isRail
    ? 'pos-loyalty-box pos-loyalty-box--rail'
    : 'pos-loyalty-box pos-loyalty-box--dialog';

  if (!customer) {
    if (!rules) {
      return (
        <div className={rootClass}>
          <div className="pos-loyalty-box__muted-row">
            <Award size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>Hiện chưa thể đổi điểm.</span>
          </div>
        </div>
      );
    }

    return (
      <div className={rootClass}>
        <div className="pos-loyalty-box__empty-row">
          <div className="pos-loyalty-box__empty-copy">
            <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>Khách thành viên (tùy chọn)</span>
          </div>
          {onOpenLookup && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={onOpenLookup}
            >
              Gắn SĐT tích điểm
            </Button>
          )}
        </div>
      </div>
    );
  }

  const activeRedeemPoints = selection?.redeem_points ?? 0;
  const activeRedeemValueVnd = selection?.redeem_value_vnd ?? 0;
  const minRedeemPoints = rules?.min_redeem_points ?? 0;
  const canRedeemByBalance = Boolean(rules && customer.balance >= minRedeemPoints && rules.max_redeem_percent > 0);
  const combinedError = error ?? localError;

  const handleSubmitPoints = () => {
    if (busy || !rules) return;
    const trimmed = pointsInput.trim();
    if (!trimmed) {
      setLocalError('Nhập số điểm muốn đổi.');
      return;
    }
    if (!/^\d+$/.test(trimmed)) {
      setLocalError('Số điểm đổi phải là số nguyên dương.');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      setLocalError('Số điểm đổi phải lớn hơn 0.');
      return;
    }
    setLocalError(null);
    void onApplyRedeem(parsed);
  };

  return (
    <div className={rootClass} aria-label="Tích điểm và đổi điểm khách hàng">
      <div className="pos-loyalty-box__header">
        <div className="pos-loyalty-box__customer">
          <div className="pos-loyalty-box__customer-top">
            <strong>{customer.display_name || 'Khách thành viên'}</strong>
            <span className="pos-loyalty-box__masked">{customer.phone_masked}</span>
          </div>
          <div className="pos-loyalty-box__balance-row">
            <span>Điểm hiện có:</span>
            <strong className="tabular-nums">
              {customer.balance.toLocaleString('vi-VN')} điểm
            </strong>
            {!customer.cloud_confirmed && (
              <Badge variant="warning">Chờ đồng bộ</Badge>
            )}
          </div>
        </div>

        <div className="pos-loyalty-box__header-actions">
          {onOpenMemberCard && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              leadingIcon={<CreditCard size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => onOpenMemberCard(customer.customer_id)}
            >
              Thẻ
            </Button>
          )}
          {onOpenLookup && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || activeRedeemPoints > 0}
              title={
                activeRedeemPoints > 0
                  ? 'Hãy bỏ điểm đã đổi trước khi đổi khách'
                  : 'Chọn khách hàng khác'
              }
              leadingIcon={<RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={onOpenLookup}
            >
              Đổi khách
            </Button>
          )}
          {onRemoveCustomer && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || activeRedeemPoints > 0}
              title={
                activeRedeemPoints > 0
                  ? 'Hãy bỏ điểm đã đổi trước khi bỏ gắn khách'
                  : 'Bỏ gắn khách khỏi đơn'
              }
              leadingIcon={<UserX size={14} strokeWidth={1.75} aria-hidden="true" />}
              aria-label="Bỏ gắn khách tích điểm"
              onClick={() => void onRemoveCustomer()}
            >
              Bỏ
            </Button>
          )}
        </div>
      </div>

      {!rules ? (
        <div className="pos-loyalty-box__notice">
          {activeRedeemPoints > 0 ? (
            <>
              <span>Đơn đang dùng {activeRedeemPoints} điểm. Bỏ đổi điểm để thanh toán theo giá trước khi đổi.</span>
              <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void onClearRedeem()}>
                Bỏ đổi điểm
              </Button>
            </>
          ) : 'Hiện chưa thể đổi điểm.'}
        </div>
      ) : !canRedeemByBalance && activeRedeemPoints === 0 ? (
        <div className="pos-loyalty-box__notice">
          {customer.balance <= 0
            ? 'Khách hiện chưa có điểm để đổi. Đơn vẫn được ghi nhận tích điểm nếu có tiền thực thu.'
            : `Khách có ${customer.balance.toLocaleString('vi-VN')} điểm (cần tối thiểu ${minRedeemPoints.toLocaleString('vi-VN')} điểm để đổi).`}
        </div>
      ) : (
        <div className="pos-loyalty-box__redeem">
          <div className="pos-loyalty-box__rule-hint">
            1 điểm = {formatVnd(rules.point_value_vnd)} · Tối thiểu {rules.min_redeem_points} điểm ·
            Tối đa {rules.max_redeem_percent}% hóa đơn
          </div>

          <div className="pos-loyalty-box__redeem-form">
            <div className="pos-loyalty-box__redeem-input">
              <Input
                id={isRail ? 'pos-rail-redeem-points' : 'pos-dialog-redeem-points'}
                label="Số điểm muốn dùng"
                name="redeemPoints"
                inputMode="numeric"
                autoComplete="off"
                placeholder={`Tối thiểu ${rules.min_redeem_points}…`}
                value={pointsInput}
                disabled={busy}
                error={combinedError ?? undefined}
                onChange={(event) => {
                  setPointsInput(event.target.value);
                  setLocalError(null);
                }}
                onEnterSafe={handleSubmitPoints}
              />
            </div>

            <div className="pos-loyalty-box__redeem-buttons">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy}
                loading={busy}
                loadingText="Đang áp dụng…"
                onClick={handleSubmitPoints}
              >
                Áp dụng điểm
              </Button>
              {activeRedeemPoints > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setPointsInput('');
                    setLocalError(null);
                    void onClearRedeem();
                  }}
                >
                  Bỏ đổi điểm
                </Button>
              )}
            </div>
          </div>

          {activeRedeemPoints > 0 && (
            <div className="pos-loyalty-box__applied-row" aria-live="polite">
              <span>Đổi điểm ({activeRedeemPoints.toLocaleString('vi-VN')} điểm)</span>
              <strong className="tabular-nums">−{formatVnd(activeRedeemValueVnd)}</strong>
            </div>
          )}
        </div>
      )}

      {combinedError && (!rules || (!canRedeemByBalance && activeRedeemPoints === 0)) && (
        <Alert variant="error" title="Không thể đổi điểm" message={combinedError} />
      )}
    </div>
  );
}
