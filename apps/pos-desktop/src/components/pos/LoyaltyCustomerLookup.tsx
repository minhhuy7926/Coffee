import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Phone,
  Search,
  Sparkles,
  UserCheck,
  UserPlus,
  UserRound,
} from 'lucide-react';
import {
  validateVietnamPhoneInput,
  type LoyaltyCustomerDto,
  type LoyaltyRuleDto,
} from '../../data/loyalty';
import { Alert, Badge, Button, Input } from '../ui';

export interface LoyaltyCustomerLookupProps {
  readonly mode: 'prompt' | 'lookup';
  readonly rules: LoyaltyRuleDto | null;
  readonly initialCustomer?: LoyaltyCustomerDto | null;
  readonly busy?: boolean;
  readonly onModeChange: (nextMode: 'prompt' | 'lookup') => void;
  readonly onDecline: () => void;
  readonly onLookupCustomer: (phone: string) => Promise<LoyaltyCustomerDto | null>;
  readonly onCreateCustomer: (
    phone: string,
    displayName?: string | null,
  ) => Promise<LoyaltyCustomerDto>;
  readonly onConfirmCustomer: (customer: LoyaltyCustomerDto) => Promise<void>;
  readonly onOpenMemberCard?: (customerId: string) => void;
}

export function LoyaltyCustomerLookup({
  mode,
  rules,
  initialCustomer = null,
  busy = false,
  onModeChange,
  onDecline,
  onLookupCustomer,
  onCreateCustomer,
  onConfirmCustomer,
  onOpenMemberCard,
}: LoyaltyCustomerLookupProps) {
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [foundCustomer, setFoundCustomer] = useState<LoyaltyCustomerDto | null>(initialCustomer);
  const [notFoundPhone, setNotFoundPhone] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<'lookup' | 'create' | 'attach' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const phoneInputRef = useRef<HTMLInputElement>(null);
  const promptContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFoundCustomer(initialCustomer);
  }, [initialCustomer]);

  useEffect(() => {
    if (mode === 'lookup') {
      const id = window.requestAnimationFrame(() => {
        phoneInputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(id);
    }
    const id = window.requestAnimationFrame(() => {
      const yesBtn = promptContainerRef.current?.querySelector<HTMLButtonElement>(
        '[data-loyalty-yes="true"]',
      );
      yesBtn?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [mode]);

  const isWorking = busy || actionBusy !== null;

  const handlePhoneChange = (nextRaw: string) => {
    setPhoneInput(nextRaw);
    setActionError(null);
    setFoundCustomer(null);
    setNotFoundPhone(null);

    const trimmed = nextRaw.trim();
    if (!trimmed) {
      setPhoneError(null);
      return;
    }
    if (trimmed.length > 20) {
      setPhoneError('Số điện thoại không hợp lệ (tối đa 20 ký tự).');
      return;
    }
    if (/[^0-9+\s.()-]/.test(trimmed)) {
      setPhoneError('Số điện thoại chỉ được chứa chữ số và dấu phân cách hợp lệ.');
      return;
    }
    const compact = trimmed.replace(/[ .()-]/g, '');
    if (compact.length >= 2 && compact.startsWith('0') && !/^0[35789]/.test(compact)) {
      setPhoneError('Số di động Việt Nam phải bắt đầu bằng 03, 05, 07, 08 hoặc 09.');
      return;
    }
    if (compact.length >= 10) {
      const check = validateVietnamPhoneInput(trimmed);
      setPhoneError(check.valid ? null : check.error);
      return;
    }
    setPhoneError(null);
  };

  const handleLookup = async () => {
    if (isWorking) return;
    const check = validateVietnamPhoneInput(phoneInput);
    if (!check.valid) {
      setPhoneError(check.error);
      phoneInputRef.current?.focus();
      return;
    }

    setPhoneError(null);
    setActionError(null);
    setFoundCustomer(null);
    setNotFoundPhone(null);
    setActionBusy('lookup');
    try {
      const customer = await onLookupCustomer(check.normalizedLocal);
      if (customer) {
        setFoundCustomer(customer);
      } else {
        setNotFoundPhone(check.normalizedLocal);
      }
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Không thể tra cứu khách hàng trong SQLite cục bộ. Vui lòng thử lại.',
      );
    } finally {
      setActionBusy(null);
    }
  };

  const handleCreateAndAttach = async () => {
    if (isWorking) return;
    const targetPhone = notFoundPhone ?? phoneInput;
    const check = validateVietnamPhoneInput(targetPhone);
    if (!check.valid) {
      setPhoneError(check.error);
      phoneInputRef.current?.focus();
      return;
    }

    const trimmedName = displayNameInput.trim();
    if (trimmedName.length > 60) {
      setActionError('Tên khách hàng tối đa 60 ký tự.');
      return;
    }

    setActionError(null);
    setActionBusy('create');
    try {
      const created = await onCreateCustomer(check.normalizedLocal, trimmedName || null);
      setFoundCustomer(created);
      setNotFoundPhone(null);
      await onConfirmCustomer(created);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Không thể tạo hồ sơ khách hàng mới. Vui lòng thử lại.',
      );
    } finally {
      setActionBusy(null);
    }
  };

  const handleConfirmExisting = async () => {
    if (!foundCustomer || isWorking) return;
    setActionError(null);
    setActionBusy('attach');
    try {
      await onConfirmCustomer(foundCustomer);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Không thể gắn khách tích điểm vào đơn hàng.',
      );
    } finally {
      setActionBusy(null);
    }
  };

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && event.target === event.currentTarget && !isWorking) {
      event.preventDefault();
      onModeChange('lookup');
    }
  };

  if (mode === 'prompt') {
    return (
      <div
        ref={promptContainerRef}
        className="pos-loyalty-step"
        onKeyDown={handlePromptKeyDown}
      >
        <div className="pos-loyalty-prompt__card">
          <div className="pos-loyalty-prompt__icon" aria-hidden="true">
            <Sparkles size={20} strokeWidth={1.75} />
          </div>
          <div className="pos-loyalty-prompt__content">
            <h3 className="pos-loyalty-prompt__title">Khách có muốn tích điểm không?</h3>
            <p className="pos-loyalty-prompt__desc">
              Nhập số điện thoại để tích hoặc đổi điểm thưởng cho đơn này.
            </p>
          </div>
        </div>

        {rules && (
          <div className="pos-loyalty-rule-summary">
            <span>
              1 điểm / {rules.earn_unit_vnd.toLocaleString('vi-VN')} ₫ · Đổi{' '}
              {rules.point_value_vnd.toLocaleString('vi-VN')} ₫/điểm (tối thiểu{' '}
              {rules.min_redeem_points} điểm)
            </span>
          </div>
        )}

        <div className="pos-loyalty-prompt__actions">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={isWorking}
            onClick={onDecline}
          >
            Không, thanh toán luôn
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            data-loyalty-yes="true"
            disabled={isWorking}
            leadingIcon={<Phone size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => onModeChange('lookup')}
          >
            Có, nhập số điện thoại
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="pos-loyalty-step">
      <Alert
        variant="info"
        title="Tra cứu trên dữ liệu cục bộ của máy quầy"
        message="Tìm khách theo số điện thoại trong SQLite cục bộ. Hồ sơ mới tạo trên máy sẽ đồng bộ lên Cloud khi có mạng."
      />


      <div className="pos-loyalty-lookup__row">
        <div className="pos-loyalty-lookup__input-col">
          <Input
            id="pos-loyalty-phone-input"
            inputRef={phoneInputRef}
            label="Số điện thoại khách hàng"
            name="loyaltyPhone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            spellCheck={false}
            maxLength={20}
            placeholder="Ví dụ: 0900 000 123…"
            leadingIcon={<Phone size={16} strokeWidth={1.75} />}
            value={phoneInput}
            disabled={isWorking}
            error={phoneError ?? undefined}
            helperText={
              phoneError
                ? undefined
                : 'Nhập số di động Việt Nam 10 chữ số (03, 05, 07, 08, 09) hoặc +84…'
            }
            onChange={(event) => handlePhoneChange(event.target.value)}
            onBlur={() => {
              if (phoneInput.trim()) {
                const check = validateVietnamPhoneInput(phoneInput);
                if (!check.valid) setPhoneError(check.error);
              }
            }}
            onEnterSafe={() => {
              void handleLookup();
            }}
          />
        </div>
        <Button
          type="button"
          variant="primary"
          size="md"
          className="pos-loyalty-lookup__submit"
          disabled={isWorking}
          loading={actionBusy === 'lookup'}
          loadingText="Đang tra cứu…"
          leadingIcon={<Search size={16} strokeWidth={1.75} aria-hidden="true" />}
          onClick={() => void handleLookup()}
        >
          Tra cứu
        </Button>
      </div>

      {actionError && (
        <Alert
          variant="error"
          title="Không thể xử lý hồ sơ khách hàng"
          message={actionError}
        />
      )}

      {foundCustomer && (
        <div className="pos-loyalty-customer-card" role="region" aria-label="Xác nhận khách hàng">
          <div className="pos-loyalty-customer-card__head">
            <div className="pos-loyalty-customer-card__identity">
              <UserCheck size={18} strokeWidth={1.75} aria-hidden="true" />
              <div>
                <div className="pos-loyalty-customer-card__name">
                  {foundCustomer.display_name || 'Khách tích điểm (chưa đặt tên)'}
                </div>
                <div className="pos-loyalty-customer-card__phone">
                  {foundCustomer.phone_masked}
                </div>
              </div>
            </div>
            <Badge variant={foundCustomer.cloud_confirmed ? 'success' : 'warning'}>
              {foundCustomer.cloud_confirmed ? 'Đã xác nhận Cloud' : 'Lưu cục bộ · Chờ đồng bộ'}
            </Badge>
          </div>

          <div className="pos-loyalty-customer-card__balance">
            <span>Điểm hiện có</span>
            <strong className="tabular-nums">
              {foundCustomer.balance.toLocaleString('vi-VN')} điểm
            </strong>
          </div>

          <p className="pos-loyalty-customer-card__confirm-note">
            Đọc lại số đã che ({foundCustomer.phone_masked}) để xác nhận đúng khách trước khi tiếp
            tục thanh toán.
          </p>

          <div className="pos-loyalty-customer-card__actions">
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={isWorking}
              loading={actionBusy === 'attach'}
              loadingText="Đang gắn khách…"
              leadingIcon={<CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => void handleConfirmExisting()}
            >
              Đúng khách · Tiếp tục
            </Button>
            {onOpenMemberCard && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                disabled={isWorking}
                leadingIcon={<CreditCard size={16} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => onOpenMemberCard(foundCustomer.customer_id)}
              >
                Thẻ thành viên
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="md"
              disabled={isWorking}
              onClick={() => {
                setFoundCustomer(null);
                setNotFoundPhone(null);
                setPhoneInput('');
                setPhoneError(null);
                phoneInputRef.current?.focus();
              }}
            >
              Tra số khác
            </Button>
          </div>
        </div>
      )}

      {notFoundPhone && !foundCustomer && (
        <div className="pos-loyalty-create-card" role="region" aria-label="Tạo hồ sơ khách mới">
          <Alert
            variant="info"
            title="Chưa có hồ sơ trên máy quầy"
            message={`Chưa tìm thấy số ${notFoundPhone} trong SQLite cục bộ. Xác nhận lại số với khách rồi tạo hồ sơ mới để gắn vào đơn.`}
          />
          <Input
            id="pos-loyalty-display-name"
            label="Tên khách hàng (không bắt buộc)"
            name="loyaltyDisplayName"
            type="text"
            autoComplete="off"
            maxLength={60}
            placeholder="Ví dụ: Chị Lan…"
            leadingIcon={<UserRound size={16} strokeWidth={1.75} />}
            value={displayNameInput}
            disabled={isWorking}
            helperText="Có thể để trống nếu khách không muốn lưu tên."
            onChange={(event) => {
              setDisplayNameInput(event.target.value);
              setActionError(null);
            }}
            onEnterSafe={() => {
              void handleCreateAndAttach();
            }}
          />
          <div className="pos-loyalty-customer-card__actions">
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={isWorking}
              loading={actionBusy === 'create'}
              loadingText="Đang tạo hồ sơ…"
              leadingIcon={<UserPlus size={16} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => void handleCreateAndAttach()}
            >
              Tạo hồ sơ &amp; gắn vào đơn
            </Button>
          </div>
        </div>
      )}

      <div className="pos-loyalty-lookup__footer">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isWorking}
          onClick={onDecline}
        >
          Không, thanh toán luôn
        </Button>
      </div>
    </div>
  );
}
