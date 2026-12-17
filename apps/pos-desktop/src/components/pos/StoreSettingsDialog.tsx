import { useEffect, useState, type FormEvent } from 'react';
import {
  ExternalLink,
  Eye,
  EyeOff,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { isTauriRuntime } from '../../data/menu';
import { openBankPortalInBrowser } from '../../data/payments/bankConnectService';
import { buildVietQrImageDataUrl } from '../../data/payments/vietQrOffline';
import {
  configureSepay,
  EMPTY_SEPAY_STATUS,
  getSepayStatus,
  testSepayConnection,
  type SepayConfigStatusDto,
} from '../../data/payments/sepayService';
import {
  loadStoreSettings,
  loadStoreSettingsFromSqlite,
  saveStoreSettings,
  saveStoreSettingsToSqlite,
  SUPPORTED_VIETQR_BANKS,
  type StoreSettings,
} from '../../data/settings/storeSettings';
import { LaunchAtStartupCard } from './LaunchAtStartupCard';
import { Alert, Badge, Button, Dialog, Input } from '../ui';

export interface StoreSettingsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSaved?: (settings: StoreSettings) => void;
  readonly onSepayUpdated?: (status: SepayConfigStatusDto) => void;
}

interface ProviderFeedback {
  readonly variant: 'success' | 'error' | 'info' | 'warning';
  readonly title: string;
  readonly message: string;
}

export function StoreSettingsDialog({
  open,
  onClose,
  onSaved,
  onSepayUpdated,
}: StoreSettingsDialogProps) {
  const [form, setForm] = useState<StoreSettings>(() => loadStoreSettings());
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [sepayStatus, setSepayStatus] = useState<SepayConfigStatusDto>(EMPTY_SEPAY_STATUS);
  const [sepayEnabled, setSepayEnabled] = useState(false);
  const [sepayTokenInput, setSepayTokenInput] = useState('');
  const [showSepayToken, setShowSepayToken] = useState(false);
  const [sepayLoading, setSepayLoading] = useState(false);
  const [isTestingSepay, setIsTestingSepay] = useState(false);
  const [sepayFeedback, setSepayFeedback] = useState<ProviderFeedback | null>(null);

  const inTauri = isTauriRuntime();

  useEffect(() => {
    if (!open) return;
    setForm(loadStoreSettings());
    setSavedNotice(null);
    setSaveError(null);
    setPreviewFailed(false);
    setSepayTokenInput('');
    setShowSepayToken(false);
    setSepayFeedback(null);

    if (!inTauri) {
      setSepayStatus(EMPTY_SEPAY_STATUS);
      setSepayEnabled(false);
      return;
    }

    let cancelled = false;
    setSepayLoading(true);

    void Promise.allSettled([getSepayStatus(), loadStoreSettingsFromSqlite()]).then(
      ([sepayRes, storeRes]) => {
        if (cancelled) return;
        if (storeRes.status === 'fulfilled') {
          setForm(storeRes.value);
        }
        const nextSepay = sepayRes.status === 'fulfilled' ? sepayRes.value : EMPTY_SEPAY_STATUS;
        setSepayStatus(nextSepay);
        setSepayEnabled(nextSepay.enabled);
        setSepayLoading(false);
      },
    );

    return () => {
      cancelled = true;
    };
  }, [open, inTauri]);

  if (!open) return null;

  const previewUrl = buildVietQrImageDataUrl(form, 35000, 'ORD-0001');

  const buildCleanedSettings = (): StoreSettings => ({
    storeName: form.storeName.trim() || 'BrewPOS Coffee',
    storeAddress: form.storeAddress.trim(),
    storePhone: form.storePhone.trim(),
    wifiPassword: form.wifiPassword.trim(),
    bankCode: form.bankCode.trim() || 'MB',
    bankAccountNumber: form.bankAccountNumber.replace(/\s+/g, ''),
    bankAccountName: form.bankAccountName.trim().toUpperCase(),
  });

  const handleOpenSepayPortal = async () => {
    try {
      await openBankPortalInBrowser('https://my.sepay.vn');
    } catch (err) {
      setSepayFeedback({
        variant: 'error',
        title: 'Không mở được trình duyệt',
        message:
          err instanceof Error
            ? err.message
            : 'Hãy tự mở https://my.sepay.vn trên trình duyệt Chrome/Edge.',
      });
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;

    const cleaned = buildCleanedSettings();
    saveStoreSettings(cleaned);
    setForm(cleaned);
    setPreviewFailed(false);
    setSaveError(null);
    setSavedNotice(null);
    setSepayFeedback(null);
    onSaved?.(cleaned);

    const shouldSyncSepay =
      inTauri &&
      (sepayEnabled ||
        sepayTokenInput.trim().length > 0 ||
        sepayStatus.configured ||
        sepayStatus.enabled);

    if (!inTauri) {
      setSavedNotice('Đã lưu thông tin quán & cấu hình VietQR.');
      return;
    }

    setIsSaving(true);
    try {
      const persistedSettings = await saveStoreSettingsToSqlite(cleaned);
      setForm(persistedSettings);
      onSaved?.(persistedSettings);

      if (!shouldSyncSepay) {
        setSavedNotice('Đã lưu thông tin quán & cấu hình VietQR.');
        return;
      }

      const nextSepay = await configureSepay({
        enabled: sepayEnabled,
        account_number: cleaned.bankAccountNumber,
        api_token: sepayTokenInput.trim() || null,
        clear_token: false,
      });
      setSepayStatus(nextSepay);
      setSepayEnabled(nextSepay.enabled);
      setSepayTokenInput('');
      onSepayUpdated?.(nextSepay);

      if (nextSepay.enabled) {
        setSavedNotice('Đã lưu cài đặt quán, VietQR và bật xác nhận chuyển khoản tự động SePay.');
      } else {
        setSavedNotice('Đã lưu thông tin quán & cấu hình VietQR.');
      }
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Đã lưu thông tin quán, nhưng chưa lưu được cấu hình SePay.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestSepay = async () => {
    if (!inTauri || isTestingSepay || isSaving) return;
    setIsTestingSepay(true);
    setSaveError(null);
    setSepayFeedback(null);

    try {
      const cleaned = buildCleanedSettings();
      saveStoreSettings(cleaned);
      void saveStoreSettingsToSqlite(cleaned).catch(() => {});
      setForm(cleaned);
      onSaved?.(cleaned);

      const hasPendingChanges =
        sepayTokenInput.trim().length > 0 ||
        cleaned.bankAccountNumber.replace(/\D+/g, '') !== sepayStatus.account_number ||
        sepayEnabled !== sepayStatus.enabled;

      if (hasPendingChanges || !sepayStatus.configured) {
        const savedStatus = await configureSepay({
          enabled: sepayEnabled || sepayTokenInput.trim().length > 0 || sepayStatus.configured,
          account_number: cleaned.bankAccountNumber,
          api_token: sepayTokenInput.trim() || null,
          clear_token: false,
        });
        setSepayStatus(savedStatus);
        setSepayEnabled(savedStatus.enabled);
        setSepayTokenInput('');
        onSepayUpdated?.(savedStatus);
      }

      const result = await testSepayConnection();
      setSepayFeedback({
        variant: 'success',
        title: 'Kết nối SePay thành công',
        message: result.latest_transaction_date
          ? `${result.message} Giao dịch mới nhất: ${result.latest_transaction_date}.`
          : result.message,
      });
    } catch (err) {
      setSepayFeedback({
        variant: 'error',
        title: 'Không thể kết nối SePay',
        message:
          err instanceof Error ? err.message : 'Kiểm tra lại API Token SePay và kết nối mạng.',
      });
    } finally {
      setIsTestingSepay(false);
    }
  };

  const handleClearSepayToken = async () => {
    if (!inTauri || isSaving || isTestingSepay) return;
    setIsSaving(true);
    setSaveError(null);
    setSepayFeedback(null);
    try {
      const nextStatus = await configureSepay({
        enabled: false,
        account_number: form.bankAccountNumber.replace(/\s+/g, ''),
        api_token: null,
        clear_token: true,
      });
      setSepayStatus(nextStatus);
      setSepayEnabled(false);
      setSepayTokenInput('');
      onSepayUpdated?.(nextStatus);
      setSepayFeedback({
        variant: 'info',
        title: 'Đã gỡ token SePay',
        message: 'Đã xóa API Token SePay khỏi máy và tắt xác nhận chuyển khoản tự động.',
      });
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Không thể xóa API Token SePay.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const sepayBadge = sepayLoading
    ? { variant: 'neutral' as const, label: 'Đang tải…' }
    : sepayStatus.enabled
      ? { variant: 'success' as const, label: 'Đang bật SePay' }
      : sepayStatus.configured
        ? { variant: 'neutral' as const, label: 'Đã lưu token (đang tắt)' }
        : { variant: 'neutral' as const, label: 'Chưa bật tự động' };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Cài đặt quán & VietQR"
      description="Thiết lập thông tin cửa hàng, tài khoản ngân hàng VietQR và xác nhận chuyển khoản tự động qua SePay."
      className="pos-store-settings-dialog"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="pos-dialog-form">
        {savedNotice && <Alert variant="success" title="Đã lưu" message={savedNotice} />}
        {saveError && <Alert variant="error" title="Chưa thể lưu cấu hình" message={saveError} />}

        <Input
          label="Tên quán"
          name="storeName"
          autoComplete="organization"
          value={form.storeName}
          onChange={(e) => setForm((p) => ({ ...p, storeName: e.target.value }))}
          maxLength={80}
          required
        />
        <Input
          label="Địa chỉ quán"
          name="storeAddress"
          autoComplete="street-address"
          value={form.storeAddress}
          onChange={(e) => setForm((p) => ({ ...p, storeAddress: e.target.value }))}
          placeholder="Ví dụ: 123 Nguyễn Huệ, Q.1…"
          maxLength={120}
        />
        <div className="pos-dialog-grid-2">
          <Input
            label="Số điện thoại"
            name="storePhone"
            type="tel"
            autoComplete="tel"
            value={form.storePhone}
            onChange={(e) => setForm((p) => ({ ...p, storePhone: e.target.value }))}
            placeholder="Ví dụ: 0901234567…"
            maxLength={20}
          />
          <Input
            label="Mật khẩu Wi-Fi quán"
            name="wifiPassword"
            autoComplete="off"
            value={form.wifiPassword}
            onChange={(e) => setForm((p) => ({ ...p, wifiPassword: e.target.value }))}
            placeholder="Ví dụ: 12345678…"
            maxLength={40}
          />
        </div>

        <hr className="pos-dialog-divider" />
        <LaunchAtStartupCard active={open} variant="dialog" idPrefix="dialog" />

        <hr className="pos-dialog-divider" />
        <h3 className="pos-dialog-subheading">Tài khoản ngân hàng nhận VietQR</h3>

        <div className="pos-dialog-select-group">
          <label htmlFor="vietqr-bank-code" className="pos-dialog-select-label">
            Ngân hàng
          </label>
          <select
            id="vietqr-bank-code"
            name="bankCode"
            value={form.bankCode}
            onChange={(e) => {
              setForm((p) => ({ ...p, bankCode: e.target.value }));
              setPreviewFailed(false);
            }}
            className="pos-dialog-select"
          >
            {SUPPORTED_VIETQR_BANKS.map((bank) => (
              <option key={bank.code} value={bank.code}>
                {bank.name}
              </option>
            ))}
          </select>
        </div>

        <div className="pos-dialog-grid-2">
          <Input
            label="Số tài khoản"
            name="bankAccountNumber"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            value={form.bankAccountNumber}
            onChange={(e) => {
              setForm((p) => ({ ...p, bankAccountNumber: e.target.value }));
              setPreviewFailed(false);
            }}
            placeholder="Nhập số tài khoản nhận tiền…"
            maxLength={32}
          />
          <Input
            label="Tên chủ tài khoản (không dấu)"
            name="bankAccountName"
            autoComplete="off"
            spellCheck={false}
            value={form.bankAccountName}
            onChange={(e) => setForm((p) => ({ ...p, bankAccountName: e.target.value }))}
            placeholder="Ví dụ: NGUYEN VAN A…"
            maxLength={64}
          />
        </div>

        {previewUrl && (
          <div className="pos-qr-preview-card">
            {!previewFailed ? (
              <img
                src={previewUrl}
                alt="Xem trước mã VietQR"
                width={96}
                height={96}
                className="pos-qr-preview-card__img"
                onError={() => setPreviewFailed(true)}
              />
            ) : null}
            <div className="pos-dialog-card__meta">
              <strong>Xem trước VietQR</strong>
              <div>
                {previewFailed
                  ? 'Không thể hiển thị ảnh xem trước. Hãy kiểm tra ngân hàng và số tài khoản.'
                  : 'Mã QR được tạo trên máy, dùng được khi mất mạng. SePay chỉ xác nhận khi có kết nối và tiền đã về.'}
              </div>
            </div>
          </div>
        )}

        <hr className="pos-dialog-divider" />
        <div className="pos-sepay-card">
          <div className="pos-sepay-card__head">
            <h3 className="pos-dialog-subheading">Xác nhận chuyển khoản tự động (SePay)</h3>
            <Badge variant={sepayBadge.variant}>{sepayBadge.label}</Badge>
          </div>

          <div className="pos-dialog-card__meta">
            Kết nối tài khoản <strong>SePay</strong> để BrewPOS tự kiểm tra biến động số dư và
            xác nhận thanh toán ngay khi tiền về đúng số tài khoản ngân hàng của quán.
          </div>

          <label className="pos-sepay-toggle">
            <input
              type="checkbox"
              checked={sepayEnabled}
              disabled={!inTauri || isSaving}
              onChange={(e) => {
                setSepayEnabled(e.target.checked);
                setSaveError(null);
              }}
            />
            <span>
              Bật <strong>SePay</strong>: tự đối chiếu giao dịch ngân hàng qua SePay (khớp đúng
              STK, số tiền VND và mã đơn).
            </span>
          </label>

          <div className="pos-sepay-token-row">
            <div className="pos-sepay-token-row__field">
              <Input
                label="SePay API Token"
                name="sepayApiToken"
                type={showSepayToken ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                disabled={!inTauri || isSaving}
                value={sepayTokenInput}
                onChange={(e) => {
                  setSepayTokenInput(e.target.value);
                  setSaveError(null);
                }}
                placeholder={
                  sepayStatus.token_hint
                    ? `Đã lưu (${sepayStatus.token_hint}) — dán token mới để thay thế…`
                    : 'Dán API Token lấy từ my.sepay.vn…'
                }
                helperText={
                  sepayStatus.token_hint
                    ? `Token được lưu bảo mật trên máy (${sepayStatus.token_hint}), không hiển thị lại dạng rõ.`
                    : 'Chỉ Quản trị viên có quyền cấu hình API Token SePay.'
                }
                maxLength={512}
              />
            </div>
            <button
              type="button"
              className="pos-sepay-token-row__eye"
              onClick={() => setShowSepayToken((prev) => !prev)}
              aria-label={showSepayToken ? 'Ẩn API Token SePay' : 'Hiện API Token SePay'}
              disabled={!inTauri || isSaving}
            >
              {showSepayToken ? (
                <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="pos-sepay-actions">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={isTestingSepay}
              disabled={
                !inTauri ||
                isSaving ||
                isTestingSepay ||
                (!sepayStatus.configured && !sepayTokenInput.trim())
              }
              leadingIcon={
                isTestingSepay ? (
                  <RefreshCw size={15} strokeWidth={1.75} className="pos-sepay-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" />
                )
              }
              onClick={() => void handleTestSepay()}
            >
              {isTestingSepay ? 'Đang kiểm tra…' : 'Kiểm tra kết nối SePay'}
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              leadingIcon={<ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => void handleOpenSepayPortal()}
            >
              Mở my.sepay.vn
            </Button>

            {sepayStatus.configured && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!inTauri || isSaving || isTestingSepay}
                leadingIcon={<Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => void handleClearSepayToken()}
              >
                Xóa token
              </Button>
            )}
          </div>

          {sepayFeedback && (
            <Alert
              variant={sepayFeedback.variant}
              title={sepayFeedback.title}
              message={sepayFeedback.message}
            />
          )}
        </div>

        <div className="pos-dialog-footer-actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSaving}>
            Đóng
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={isSaving}
            disabled={isSaving}
            leadingIcon={<Save size={16} strokeWidth={1.75} aria-hidden="true" />}
          >
            {isSaving ? 'Đang lưu…' : 'Lưu cài đặt'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
