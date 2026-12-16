// Phone-number loyalty entry in the order panel (Claude, 16/12/2026; owner: "ở phần order sẽ có tích điểm bằng cách
// nhập số điện thoại"). The rail only holds the phone field; once the search answers, a centred dialog handles the
// rest (owner: "đẩy ra giữa màn… khi tôi tìm số thành công") — known customer: confirm; new number: optional name +
// "Tạo & tích điểm". Points are only earned once the order is paid (backend rules).
import { useState } from 'react';
import { Phone } from 'lucide-react';
import { validateVietnamPhoneInput, type LoyaltyCustomerDto } from '../../data/loyalty';
import { Alert, Button, Dialog, Input } from '../ui';

export interface OrderLoyaltyPhoneProps {
  /** False while the Cloud has no loyalty rule: the box explains instead of accepting a number. */
  readonly enabled: boolean;
  readonly disabledReason?: string | null;
  readonly busy?: boolean;
  readonly onLookupCustomer: (phone: string) => Promise<LoyaltyCustomerDto | null>;
  readonly onCreateCustomer: (phone: string, displayName?: string | null) => Promise<LoyaltyCustomerDto>;
  readonly onAttachCustomer: (customer: LoyaltyCustomerDto) => Promise<void>;
}

type Found =
  | { readonly kind: 'existing'; readonly customer: LoyaltyCustomerDto }
  | { readonly kind: 'new'; readonly phone: string };

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function OrderLoyaltyPhone({
  enabled,
  disabledReason,
  busy = false,
  onLookupCustomer,
  onCreateCustomer,
  onAttachCustomer,
}: OrderLoyaltyPhoneProps) {
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  if (!enabled) {
    return disabledReason ? (
      <p role="status" className="pos-order-panel__cta-hint">
        {`Tích điểm chưa bật: ${disabledReason}`}
      </p>
    ) : null;
  }

  const lookup = async () => {
    if (busy || searching) return;
    const check = validateVietnamPhoneInput(phone);
    if (!check.valid) {
      setPhoneError(check.error);
      return;
    }
    setPhoneError(null);
    setSearching(true);
    try {
      const customer = await onLookupCustomer(check.normalizedLocal);
      setDialogError(null);
      setName('');
      setFound(customer ? { kind: 'existing', customer } : { kind: 'new', phone: check.normalizedLocal });
    } catch (err) {
      setPhoneError(errorText(err, 'Chưa tìm được khách. Vui lòng thử lại.'));
    } finally {
      setSearching(false);
    }
  };

  const closeDialog = () => {
    if (saving) return;
    setFound(null);
    setDialogError(null);
  };

  const confirm = async () => {
    if (!found || saving) return;
    const trimmed = name.trim();
    if (found.kind === 'new' && trimmed.length > 60) {
      setDialogError('Tên khách tối đa 60 ký tự.');
      return;
    }
    setSaving(true);
    setDialogError(null);
    try {
      const customer =
        found.kind === 'existing' ? found.customer : await onCreateCustomer(found.phone, trimmed || null);
      await onAttachCustomer(customer);
      setFound(null);
      setPhone('');
      setName('');
    } catch (err) {
      setDialogError(errorText(err, 'Chưa gắn được khách vào đơn. Vui lòng thử lại.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="pos-loyalty-box pos-loyalty-box--rail pos-loyalty-phone" aria-label="Tích điểm bằng số điện thoại">
        <label htmlFor="pos-order-loyalty-phone" className="pos-sr-only">
          SĐT khách tích điểm
        </label>
        <div className="pos-loyalty-phone__row">
          <div className="pos-loyalty-phone__input-wrap">
            <Phone size={15} strokeWidth={1.75} className="pos-loyalty-phone__icon" aria-hidden="true" />
            <input
              id="pos-order-loyalty-phone"
              className="pos-loyalty-phone__input"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              placeholder="SĐT tích điểm (09xx…)"
              value={phone}
              disabled={busy || searching}
              aria-invalid={phoneError ? true : undefined}
              onChange={(e) => {
                setPhone(e.target.value);
                setPhoneError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  void lookup();
                }
              }}
            />
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-label="Tìm khách"
            loading={searching}
            loadingText="Đang tìm…"
            disabled={busy || searching || phone.trim() === ''}
            onClick={() => void lookup()}
          >
            Tìm
          </Button>
        </div>
        {phoneError && (
          <p className="pos-loyalty-phone__error" role="alert">
            {phoneError}
          </p>
        )}
      </div>

      <Dialog
        open={found !== null}
        onClose={closeDialog}
        busy={saving}
        title={found?.kind === 'new' ? 'Khách mới' : 'Khách tích điểm'}
        description={
          found?.kind === 'new'
            ? `Số ${found.phone} chưa có. Tạo khách để tích điểm cho đơn này.`
            : undefined
        }
        secondaryAction={{ label: 'Hủy', onClick: closeDialog, variant: 'secondary', disabled: saving }}
        primaryAction={{
          label: found?.kind === 'new' ? 'Tạo & tích điểm' : 'Tích điểm cho đơn này',
          onClick: () => void confirm(),
          loading: saving,
          loadingText: 'Đang lưu…',
        }}
      >
        {found?.kind === 'existing' && (
          <dl className="pos-loyalty-found">
            <div>
              <dt>Khách</dt>
              <dd>{found.customer.display_name || 'Chưa có tên'}</dd>
            </div>
            <div>
              <dt>SĐT</dt>
              <dd className="tabular-nums">{found.customer.phone_masked}</dd>
            </div>
            <div>
              <dt>Điểm hiện có</dt>
              <dd className="tabular-nums">{`${found.customer.balance.toLocaleString('vi-VN')} điểm`}</dd>
            </div>
          </dl>
        )}
        {found?.kind === 'new' && (
          <Input
            id="pos-order-loyalty-name"
            label="Tên khách (không bắt buộc)"
            autoComplete="off"
            maxLength={60}
            value={name}
            disabled={saving}
            onChange={(e) => setName(e.target.value)}
            onEnterSafe={() => void confirm()}
          />
        )}
        {dialogError && <Alert variant="error" title="Chưa xong" message={dialogError} />}
      </Dialog>
    </>
  );
}
