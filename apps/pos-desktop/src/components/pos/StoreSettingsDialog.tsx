import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Link2,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { isTauriRuntime } from '../../data/menu';
import {
  checkCloudBankConnectStatus,
  loadSavedCloudApiUrl,
  openBankPortalInBrowser,
  saveCloudApiUrl,
  startCloudBankConnect,
  type BankPartnerProvider,
  type CloudBankConnectStatusDto,
} from '../../data/payments/bankConnectService';
import {
  configurePayos,
  EMPTY_PAYOS_STATUS,
  getPayosStatus,
  testPayosConnection,
  type PayosConfigStatusDto,
} from '../../data/payments/payosService';
import {
  buildPayosActivationCode,
  parseQuickActivationInput,
} from '../../data/payments/quickActivation';
import {
  configureSepay,
  EMPTY_SEPAY_STATUS,
  getSepayStatus,
  testSepayConnection,
  type SepayConfigStatusDto,
} from '../../data/payments/sepayService';
import {
  buildVietQrImageUrl,
  loadStoreSettings,
  loadStoreSettingsFromSqlite,
  saveStoreSettings,
  saveStoreSettingsToSqlite,
  SUPPORTED_VIETQR_BANKS,
  type StoreSettings,
} from '../../data/settings/storeSettings';
import { Alert, Badge, Button, Dialog, Input } from '../ui';

export interface StoreSettingsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSaved?: (settings: StoreSettings) => void;
  readonly onSepayUpdated?: (status: SepayConfigStatusDto) => void;
  readonly onPayosUpdated?: (status: PayosConfigStatusDto) => void;
}

type SetupModeTab = 'QUICK' | 'OAUTH' | 'MANUAL';
type ManualProviderTab = 'PAYOS' | 'SEPAY';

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
  onPayosUpdated,
}: StoreSettingsDialogProps) {
  const [form, setForm] = useState<StoreSettings>(() => loadStoreSettings());
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [setupModeTab, setSetupModeTab] = useState<SetupModeTab>('QUICK');
  const [manualProviderTab, setManualProviderTab] = useState<ManualProviderTab>('PAYOS');

  // Mức 2 — Quick 1-step activation state
  const [quickPasteText, setQuickPasteText] = useState('');
  const [isActivatingQuick, setIsActivatingQuick] = useState(false);
  const [quickFeedback, setQuickFeedback] = useState<ProviderFeedback | null>(null);

  // Technician code generator (fresh input only; never exports saved SQLite secrets)
  const [genClientId, setGenClientId] = useState('');
  const [genApiKey, setGenApiKey] = useState('');
  const [genChecksumKey, setGenChecksumKey] = useState('');
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Mức 1 — OAuth2 Partner Connect state
  const [cloudApiUrl, setCloudApiUrl] = useState(() => loadSavedCloudApiUrl());
  const [cloudAdminToken, setCloudAdminToken] = useState('');
  const [cloudStatus, setCloudStatus] = useState<CloudBankConnectStatusDto | null>(null);
  const [isCheckingCloud, setIsCheckingCloud] = useState(false);
  const [isStartingOAuth, setIsStartingOAuth] = useState<BankPartnerProvider | null>(null);
  const [oauthFeedback, setOauthFeedback] = useState<ProviderFeedback | null>(null);

  // payOS state
  const [payosStatus, setPayosStatus] = useState<PayosConfigStatusDto>(EMPTY_PAYOS_STATUS);
  const [payosEnabled, setPayosEnabled] = useState(false);
  const [payosClientId, setPayosClientId] = useState('');
  const [payosApiKey, setPayosApiKey] = useState('');
  const [payosChecksumKey, setPayosChecksumKey] = useState('');
  const [showPayosSecrets, setShowPayosSecrets] = useState(false);
  const [payosLoading, setPayosLoading] = useState(false);
  const [isTestingPayos, setIsTestingPayos] = useState(false);
  const [payosFeedback, setPayosFeedback] = useState<ProviderFeedback | null>(null);

  // SePay state
  const [sepayStatus, setSepayStatus] = useState<SepayConfigStatusDto>(EMPTY_SEPAY_STATUS);
  const [sepayEnabled, setSepayEnabled] = useState(false);
  const [sepayTokenInput, setSepayTokenInput] = useState('');
  const [showSepayToken, setShowSepayToken] = useState(false);
  const [sepayLoading, setSepayLoading] = useState(false);
  const [isTestingSepay, setIsTestingSepay] = useState(false);
  const [sepayFeedback, setSepayFeedback] = useState<ProviderFeedback | null>(null);

  const inTauri = isTauriRuntime();

  const parsedQuick = useMemo(
    () => (quickPasteText.trim() ? parseQuickActivationInput(quickPasteText) : null),
    [quickPasteText],
  );

  useEffect(() => {
    if (!open) return;
    setForm(loadStoreSettings());
    setSavedNotice(null);
    setSaveError(null);
    setPreviewFailed(false);
    setSetupModeTab('QUICK');
    setQuickPasteText('');
    setQuickFeedback(null);
    setGenClientId('');
    setGenApiKey('');
    setGenChecksumKey('');
    setGeneratedCode(null);
    setGenError(null);
    setCopiedCode(false);
    setCloudApiUrl(loadSavedCloudApiUrl());
    setCloudAdminToken('');
    setCloudStatus(null);
    setOauthFeedback(null);

    setPayosClientId('');
    setPayosApiKey('');
    setPayosChecksumKey('');
    setShowPayosSecrets(false);
    setPayosFeedback(null);
    setSepayTokenInput('');
    setShowSepayToken(false);
    setSepayFeedback(null);

    if (!inTauri) {
      setPayosStatus(EMPTY_PAYOS_STATUS);
      setPayosEnabled(false);
      setSepayStatus(EMPTY_SEPAY_STATUS);
      setSepayEnabled(false);
      return;
    }

    let cancelled = false;
    setPayosLoading(true);
    setSepayLoading(true);

    void Promise.allSettled([
      getPayosStatus(),
      getSepayStatus(),
      loadStoreSettingsFromSqlite(),
    ]).then(([payosRes, sepayRes, storeRes]) => {
      if (cancelled) return;
      if (storeRes.status === 'fulfilled') {
        setForm(storeRes.value);
      }
      const nextPayos = payosRes.status === 'fulfilled' ? payosRes.value : EMPTY_PAYOS_STATUS;
      const nextSepay = sepayRes.status === 'fulfilled' ? sepayRes.value : EMPTY_SEPAY_STATUS;
      setPayosStatus(nextPayos);
      setPayosEnabled(nextPayos.enabled);
      setSepayStatus(nextSepay);
      setSepayEnabled(nextSepay.enabled);
      setManualProviderTab(!nextPayos.enabled && nextSepay.enabled ? 'SEPAY' : 'PAYOS');
      setPayosLoading(false);
      setSepayLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [open, inTauri]);

  if (!open) return null;

  const previewUrl = buildVietQrImageUrl(form, 35000, 'ORD-0001');

  const buildCleanedSettings = (): StoreSettings => ({
    storeName: form.storeName.trim() || 'BrewPOS Coffee',
    storeAddress: form.storeAddress.trim(),
    storePhone: form.storePhone.trim(),
    wifiPassword: form.wifiPassword.trim(),
    bankCode: form.bankCode.trim() || 'MB',
    bankAccountNumber: form.bankAccountNumber.replace(/\s+/g, ''),
    bankAccountName: form.bankAccountName.trim().toUpperCase(),
  });

  const handleQuickActivate = async () => {
    if (!inTauri || isActivatingQuick || isSaving) return;
    const parsed = parseQuickActivationInput(quickPasteText);
    if (!parsed.ok) {
      setQuickFeedback({
        variant: 'error',
        title: 'Chưa thể kích hoạt',
        message: parsed.error,
      });
      return;
    }

    setIsActivatingQuick(true);
    setQuickFeedback(null);
    setSaveError(null);

    try {
      const cleaned = buildCleanedSettings();
      if (parsed.provider === 'PAYOS') {
        const saved = await configurePayos({
          enabled: true,
          client_id: parsed.clientId,
          api_key: parsed.apiKey,
          checksum_key: parsed.checksumKey,
          clear_credentials: false,
        });
        setPayosStatus(saved);
        setPayosEnabled(saved.enabled);
        onPayosUpdated?.(saved);

        const tested = await testPayosConnection();
        setQuickPasteText('');
        setQuickFeedback({
          variant: 'success',
          title: 'Đã kích hoạt payOS thành công!',
          message: tested.message,
        });
      } else {
        const accountToSave = parsed.accountNumber || cleaned.bankAccountNumber;
        if (parsed.accountNumber && parsed.accountNumber !== cleaned.bankAccountNumber) {
          const updatedSettings: StoreSettings = {
            ...cleaned,
            bankAccountNumber: parsed.accountNumber,
          };
          saveStoreSettings(updatedSettings);
          void saveStoreSettingsToSqlite(updatedSettings).catch(() => {});
          setForm(updatedSettings);
          onSaved?.(updatedSettings);
        }
        const saved = await configureSepay({
          enabled: true,
          account_number: accountToSave,
          api_token: parsed.apiToken,
          clear_token: false,
        });
        setSepayStatus(saved);
        setSepayEnabled(saved.enabled);
        onSepayUpdated?.(saved);

        const tested = await testSepayConnection();
        setQuickPasteText('');
        setQuickFeedback({
          variant: 'success',
          title: 'Đã kích hoạt SePay thành công!',
          message: tested.message,
        });
      }
    } catch (err) {
      setQuickFeedback({
        variant: 'error',
        title: 'Kích hoạt chưa thành công',
        message:
          err instanceof Error
            ? err.message
            : 'Kiểm tra lại mã kích hoạt và kết nối mạng rồi thử lại.',
      });
    } finally {
      setIsActivatingQuick(false);
    }
  };

  const handleGenerateCode = () => {
    setGenError(null);
    setCopiedCode(false);
    try {
      const code = buildPayosActivationCode({
        clientId: genClientId,
        apiKey: genApiKey,
        checksumKey: genChecksumKey,
      });
      setGeneratedCode(code);
    } catch (err) {
      setGeneratedCode(null);
      setGenError(err instanceof Error ? err.message : 'Không thể tạo mã kích hoạt.');
    }
  };

  const handleCopyGeneratedCode = async () => {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopiedCode(true);
    } catch {
      setGenError('Không tự sao chép được. Hãy bôi đen chuỗi mã bên trên và nhấn Ctrl+C.');
    }
  };

  const handleOpenExternalPortal = async (url: string) => {
    try {
      await openBankPortalInBrowser(url);
    } catch (err) {
      setQuickFeedback({
        variant: 'error',
        title: 'Không mở được trình duyệt',
        message:
          err instanceof Error ? err.message : `Hãy tự mở ${url} trên trình duyệt Chrome/Edge.`,
      });
    }
  };

  const handleCheckCloudPartner = async () => {
    if (isCheckingCloud) return;
    setIsCheckingCloud(true);
    setOauthFeedback(null);
    try {
      saveCloudApiUrl(cloudApiUrl);
      const status = await checkCloudBankConnectStatus(cloudApiUrl, cloudAdminToken);
      setCloudStatus(status);
      if (!status.payos.partner_ready && !status.sepay.partner_ready) {
        setOauthFeedback({
          variant: 'warning',
          title: 'Đang chờ duyệt App Partner (payOS / SePay)',
          message:
            'Máy chủ BrewPOS Cloud đã phản hồi, nhưng chưa cấu hình khóa Partner OAuth2. Trong lúc chờ duyệt, hãy dùng tab Kích hoạt nhanh (1 bước).',
        });
      } else {
        setOauthFeedback({
          variant: 'success',
          title: 'Cổng OAuth2 Partner đã sẵn sàng',
          message: 'Bạn có thể bấm nút Kết nối 1 chạm bên dưới để mở trang cấp quyền ngân hàng.',
        });
      }
    } catch (err) {
      setCloudStatus(null);
      setOauthFeedback({
        variant: 'error',
        title: 'Chưa kết nối được máy chủ Cloud',
        message:
          err instanceof Error ? err.message : 'Kiểm tra lại URL BrewPOS Cloud và Admin Token.',
      });
    } finally {
      setIsCheckingCloud(false);
    }
  };

  const handleStartOAuth = async (provider: BankPartnerProvider) => {
    if (isStartingOAuth) return;
    setIsStartingOAuth(provider);
    setOauthFeedback(null);
    try {
      saveCloudApiUrl(cloudApiUrl);
      const started = await startCloudBankConnect(cloudApiUrl, cloudAdminToken, provider);
      await openBankPortalInBrowser(started.authorize_url);
      setOauthFeedback({
        variant: 'info',
        title: `Đã mở trang cấp quyền ${provider === 'payos' ? 'payOS' : 'SePay'}`,
        message:
          'Hoàn tất đăng nhập và bấm Đồng ý trên trình duyệt. Sau đó bấm Sao chép mã kích hoạt trên trang xác nhận và dán vào tab Kích hoạt nhanh (1 bước).',
      });
    } catch (err) {
      setOauthFeedback({
        variant: 'error',
        title: 'Không thể khởi tạo kết nối 1 chạm',
        message:
          err instanceof Error
            ? err.message
            : 'Cổng đối tác OAuth2 chưa sẵn sàng. Hãy dùng tab Kích hoạt nhanh (1 bước).',
      });
    } finally {
      setIsStartingOAuth(null);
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
    setPayosFeedback(null);
    setSepayFeedback(null);
    onSaved?.(cleaned);

    const hasPayosInput =
      payosClientId.trim().length > 0 ||
      payosApiKey.trim().length > 0 ||
      payosChecksumKey.trim().length > 0;
    const shouldSyncPayos =
      inTauri && (payosEnabled || hasPayosInput || payosStatus.configured || payosStatus.enabled);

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

      if (!shouldSyncPayos && !shouldSyncSepay) {
        setSavedNotice('Đã lưu thông tin quán & cấu hình VietQR.');
        return;
      }

      let nextPayos = payosStatus;
      let nextSepay = sepayStatus;

      if (shouldSyncPayos) {
        nextPayos = await configurePayos({
          enabled: payosEnabled,
          client_id: payosClientId.trim() || null,
          api_key: payosApiKey.trim() || null,
          checksum_key: payosChecksumKey.trim() || null,
          clear_credentials: false,
        });
        setPayosStatus(nextPayos);
        setPayosEnabled(nextPayos.enabled);
        setPayosClientId('');
        setPayosApiKey('');
        setPayosChecksumKey('');
        onPayosUpdated?.(nextPayos);
      }

      if (shouldSyncSepay) {
        nextSepay = await configureSepay({
          enabled: sepayEnabled,
          account_number: cleaned.bankAccountNumber,
          api_token: sepayTokenInput.trim() || null,
          clear_token: false,
        });
        setSepayStatus(nextSepay);
        setSepayEnabled(nextSepay.enabled);
        setSepayTokenInput('');
        onSepayUpdated?.(nextSepay);
      }

      if (nextPayos.enabled) {
        setSavedNotice('Đã lưu cài đặt quán và bật xác nhận chuyển khoản tự động qua payOS.');
      } else if (nextSepay.enabled) {
        setSavedNotice('Đã lưu cài đặt quán, VietQR và bật xác nhận chuyển khoản tự động SePay.');
      } else {
        setSavedNotice('Đã lưu thông tin quán & cấu hình VietQR.');
      }
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Đã lưu thông tin quán, nhưng chưa lưu được cấu hình xác nhận chuyển khoản tự động.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestPayos = async () => {
    if (!inTauri || isTestingPayos || isSaving) return;
    setIsTestingPayos(true);
    setSaveError(null);
    setPayosFeedback(null);

    try {
      const hasInput =
        payosClientId.trim().length > 0 ||
        payosApiKey.trim().length > 0 ||
        payosChecksumKey.trim().length > 0;
      if (hasInput || !payosStatus.configured || payosEnabled !== payosStatus.enabled) {
        const saved = await configurePayos({
          enabled: payosEnabled || hasInput || payosStatus.configured,
          client_id: payosClientId.trim() || null,
          api_key: payosApiKey.trim() || null,
          checksum_key: payosChecksumKey.trim() || null,
          clear_credentials: false,
        });
        setPayosStatus(saved);
        setPayosEnabled(saved.enabled);
        setPayosClientId('');
        setPayosApiKey('');
        setPayosChecksumKey('');
        onPayosUpdated?.(saved);
      }

      const result = await testPayosConnection();
      setPayosFeedback({
        variant: 'success',
        title: 'Kết nối payOS thành công',
        message: result.message,
      });
    } catch (err) {
      setPayosFeedback({
        variant: 'error',
        title: 'Không thể kết nối payOS',
        message:
          err instanceof Error
            ? err.message
            : 'Kiểm tra lại Client ID, API Key, Checksum Key và kết nối mạng.',
      });
    } finally {
      setIsTestingPayos(false);
    }
  };

  const handleClearPayos = async () => {
    if (!inTauri || isSaving || isTestingPayos) return;
    setIsSaving(true);
    setSaveError(null);
    setPayosFeedback(null);
    try {
      const next = await configurePayos({
        enabled: false,
        client_id: null,
        api_key: null,
        checksum_key: null,
        clear_credentials: true,
      });
      setPayosStatus(next);
      setPayosEnabled(false);
      setPayosClientId('');
      setPayosApiKey('');
      setPayosChecksumKey('');
      onPayosUpdated?.(next);
      setPayosFeedback({
        variant: 'info',
        title: 'Đã gỡ khóa payOS',
        message: 'Đã xóa Client ID, API Key và Checksum Key payOS khỏi máy.',
      });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Không thể xóa khóa payOS.');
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

  const activeProviderBadge =
    payosLoading || sepayLoading
      ? { variant: 'neutral' as const, label: 'Đang tải…' }
      : payosStatus.enabled
        ? { variant: 'success' as const, label: 'Đang dùng payOS' }
        : sepayStatus.enabled
          ? { variant: 'success' as const, label: 'Đang dùng SePay' }
          : { variant: 'neutral' as const, label: 'Chưa bật tự động' };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Cài đặt quán & VietQR"
      description="Thiết lập thông tin cửa hàng, tài khoản ngân hàng VietQR và kích hoạt xác nhận chuyển khoản tự động."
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
                  ? 'Không tải được ảnh xem trước khi offline. Thông tin STK vẫn sẽ hiển thị khi thanh toán.'
                  : 'Khi bật payOS, ứng dụng tạo mã VietQR động riêng cho từng đơn và tự xác nhận khi tiền về tài khoản.'}
              </div>
            </div>
          </div>
        )}

        <hr className="pos-dialog-divider" />
        <div className="pos-sepay-card">
          <div className="pos-sepay-card__head">
            <h3 className="pos-dialog-subheading">Xác nhận chuyển khoản tự động</h3>
            <Badge variant={activeProviderBadge.variant}>{activeProviderBadge.label}</Badge>
          </div>

          <div className="pos-dialog-tabs" role="tablist" aria-label="Cách kết nối ngân hàng">
            <Button
              type="button"
              role="tab"
              aria-selected={setupModeTab === 'QUICK'}
              variant={setupModeTab === 'QUICK' ? 'primary' : 'secondary'}
              size="sm"
              leadingIcon={<Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => setSetupModeTab('QUICK')}
            >
              Kích hoạt nhanh (1 bước)
            </Button>
            <Button
              type="button"
              role="tab"
              aria-selected={setupModeTab === 'OAUTH'}
              variant={setupModeTab === 'OAUTH' ? 'primary' : 'secondary'}
              size="sm"
              leadingIcon={<Link2 size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => setSetupModeTab('OAUTH')}
            >
              Kết nối 1 chạm (OAuth2)
            </Button>
            <Button
              type="button"
              role="tab"
              aria-selected={setupModeTab === 'MANUAL'}
              variant={setupModeTab === 'MANUAL' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setSetupModeTab('MANUAL')}
            >
              Thủ công / Nâng cao
            </Button>
          </div>

          {setupModeTab === 'QUICK' ? (
            <>
              <div className="pos-dialog-card__meta">
                Dán <strong>mã kích hoạt BrewPOS</strong> (1 dòng do kỹ thuật viên gửi) hoặc copy cả
                3 dòng khóa từ <strong>my.payos.vn</strong> dán vào 1 ô duy nhất bên dưới — BrewPOS
                tự nhận diện, lưu bảo mật trên máy và kiểm tra kết nối ngay.
              </div>

              <div className="pos-dialog-select-group">
                <label htmlFor="quick-activation-input" className="pos-dialog-select-label">
                  Mã kích hoạt nhanh hoặc khối khóa payOS / SePay
                </label>
                <textarea
                  id="quick-activation-input"
                  className="pos-quick-activate__textarea"
                  disabled={!inTauri || isActivatingQuick || isSaving}
                  spellCheck={false}
                  autoComplete="off"
                  value={quickPasteText}
                  onChange={(e) => {
                    setQuickPasteText(e.target.value);
                    setQuickFeedback(null);
                  }}
                  placeholder={
                    'Dán mã BREWPOS-PAYOS-V1....\nhoặc dán cả 3 dòng:\nClient ID: ...\nAPI Key: ...\nChecksum Key: ...'
                  }
                />
              </div>

              {parsedQuick?.ok && (
                <div className="pos-quick-activate__preview" aria-live="polite">
                  <CheckCircle2 size={16} strokeWidth={2} aria-hidden="true" />
                  <span>
                    {parsedQuick.provider === 'PAYOS'
                      ? `Đã nhận diện đủ 3 khóa payOS · Client ${parsedQuick.hints.clientIdHint} · API ${parsedQuick.hints.apiKeyHint} · Checksum ${parsedQuick.hints.checksumKeyHint}`
                      : `Đã nhận diện khóa SePay (${parsedQuick.hints.tokenHint})${
                          parsedQuick.accountNumber ? ` · STK ${parsedQuick.accountNumber}` : ''
                        }`}
                  </span>
                </div>
              )}

              {parsedQuick && !parsedQuick.ok && (
                <Alert variant="warning" title="Kiểm tra lại nội dung vừa dán" message={parsedQuick.error} />
              )}

              <div className="pos-sepay-actions">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={isActivatingQuick}
                  disabled={!inTauri || isActivatingQuick || isSaving || !parsedQuick?.ok}
                  leadingIcon={<ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={() => void handleQuickActivate()}
                >
                  {isActivatingQuick ? 'Đang kích hoạt…' : 'Kích hoạt & Kiểm tra ngay'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leadingIcon={<ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={() => void handleOpenExternalPortal('https://my.payos.vn')}
                >
                  Mở my.payos.vn
                </Button>
              </div>

              {quickFeedback && (
                <Alert
                  variant={quickFeedback.variant}
                  title={quickFeedback.title}
                  message={quickFeedback.message}
                />
              )}

              <details className="pos-sepay-manual-details">
                <summary className="pos-sepay-manual-details__summary">
                  Dành cho kỹ thuật viên: Tạo mã kích hoạt 1 dòng gửi cho chủ quán
                </summary>
                <div className="pos-sepay-manual-details__body pos-dialog-stack">
                  <div className="pos-dialog-card__meta">
                    Nhập 3 khóa từ kênh payOS của quán để đóng gói thành 1 chuỗi duy nhất gửi qua
                    Zalo cho chủ quán dán 1 bước.
                  </div>
                  <Input
                    label="Client ID"
                    autoComplete="off"
                    spellCheck={false}
                    value={genClientId}
                    onChange={(e) => {
                      setGenClientId(e.target.value);
                      setGeneratedCode(null);
                      setGenError(null);
                    }}
                    placeholder="Dán Client ID…"
                  />
                  <Input
                    label="API Key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={genApiKey}
                    onChange={(e) => {
                      setGenApiKey(e.target.value);
                      setGeneratedCode(null);
                      setGenError(null);
                    }}
                    placeholder="Dán API Key…"
                  />
                  <Input
                    label="Checksum Key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={genChecksumKey}
                    onChange={(e) => {
                      setGenChecksumKey(e.target.value);
                      setGeneratedCode(null);
                      setGenError(null);
                    }}
                    placeholder="Dán Checksum Key…"
                  />
                  <div className="pos-sepay-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={handleGenerateCode}
                      disabled={!genClientId.trim() || !genApiKey.trim() || !genChecksumKey.trim()}
                    >
                      Tạo mã kích hoạt 1 dòng
                    </Button>
                    {generatedCode && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        leadingIcon={<Copy size={14} strokeWidth={1.75} aria-hidden="true" />}
                        onClick={() => void handleCopyGeneratedCode()}
                      >
                        {copiedCode ? 'Đã sao chép!' : 'Sao chép mã gửi khách'}
                      </Button>
                    )}
                  </div>
                  {genError && <Alert variant="error" title="Chưa tạo được mã" message={genError} />}
                  {generatedCode && (
                    <div className="pos-quick-activate__code-out">{generatedCode}</div>
                  )}
                </div>
              </details>
            </>
          ) : setupModeTab === 'OAUTH' ? (
            <>
              <div className="pos-dialog-card__meta">
                Luồng <strong>OAuth2 App Partner (Mức 1)</strong> cho phép chủ quán đăng nhập payOS /
                SePay bằng 1 nút bấm mà không cần nhìn khóa kỹ thuật. Cần máy chủ{' '}
                <strong>BrewPOS Cloud</strong> đã được payOS/SePay duyệt App Partner.
              </div>

              <Input
                label="Địa chỉ máy chủ BrewPOS Cloud"
                name="cloudApiUrl"
                autoComplete="off"
                spellCheck={false}
                value={cloudApiUrl}
                onChange={(e) => setCloudApiUrl(e.target.value)}
                placeholder="Ví dụ: https://brewpos-api.yourshop.workers.dev…"
              />

              <Input
                label="Admin Bearer Token (BrewPOS Cloud)"
                name="cloudAdminToken"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={cloudAdminToken}
                onChange={(e) => setCloudAdminToken(e.target.value)}
                placeholder="Dán Admin Token của máy chủ Cloud…"
                helperText="Token chỉ dùng cho phiên kiểm tra hiện tại, không lưu xuống localStorage."
              />

              <div className="pos-sepay-actions">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={isCheckingCloud}
                  disabled={isCheckingCloud || !cloudApiUrl.trim() || !cloudAdminToken.trim()}
                  leadingIcon={<RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={() => void handleCheckCloudPartner()}
                >
                  {isCheckingCloud ? 'Đang kiểm tra…' : 'Kiểm tra cổng Partner'}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={isStartingOAuth === 'payos'}
                  disabled={
                    isStartingOAuth !== null ||
                    !cloudStatus?.payos.partner_ready
                  }
                  leadingIcon={<ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={() => void handleStartOAuth('payos')}
                >
                  Kết nối payOS 1 chạm
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={isStartingOAuth === 'sepay'}
                  disabled={
                    isStartingOAuth !== null ||
                    !cloudStatus?.sepay.partner_ready
                  }
                  leadingIcon={<ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />}
                  onClick={() => void handleStartOAuth('sepay')}
                >
                  Kết nối SePay 1 chạm
                </Button>
              </div>

              {oauthFeedback && (
                <Alert
                  variant={oauthFeedback.variant}
                  title={oauthFeedback.title}
                  message={oauthFeedback.message}
                />
              )}
            </>
          ) : (
            <>
              <div className="pos-dialog-tabs" role="tablist" aria-label="Cổng cài đặt thủ công">
                <Button
                  type="button"
                  role="tab"
                  aria-selected={manualProviderTab === 'PAYOS'}
                  variant={manualProviderTab === 'PAYOS' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setManualProviderTab('PAYOS')}
                >
                  payOS (Khuyên dùng)
                </Button>
                <Button
                  type="button"
                  role="tab"
                  aria-selected={manualProviderTab === 'SEPAY'}
                  variant={manualProviderTab === 'SEPAY' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setManualProviderTab('SEPAY')}
                >
                  SePay
                </Button>
              </div>

              {manualProviderTab === 'PAYOS' ? (
                <>
                  <label className="pos-sepay-toggle">
                    <input
                      type="checkbox"
                      checked={payosEnabled}
                      disabled={!inTauri || isSaving}
                      onChange={(e) => {
                        setPayosEnabled(e.target.checked);
                        setSaveError(null);
                      }}
                    />
                    <span>
                      Bật <strong>payOS</strong>: tự tạo mã VietQR động chuẩn ngân hàng cho từng đơn
                      và tự xác nhận thanh toán thật ngay khi tiền về tài khoản liên kết.
                    </span>
                  </label>

                  <Input
                    label="Client ID (payOS)"
                    name="payosClientId"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={!inTauri || isSaving}
                    value={payosClientId}
                    onChange={(e) => {
                      setPayosClientId(e.target.value);
                      setSaveError(null);
                    }}
                    placeholder={
                      payosStatus.client_id_hint
                        ? `Đã lưu (${payosStatus.client_id_hint}) — dán mới để thay…`
                        : 'Dán Client ID từ Kênh thanh toán my.payos.vn…'
                    }
                    maxLength={128}
                  />

                  <div className="pos-sepay-token-row">
                    <div className="pos-sepay-token-row__field">
                      <Input
                        label="API Key (payOS)"
                        name="payosApiKey"
                        type={showPayosSecrets ? 'text' : 'password'}
                        autoComplete="off"
                        spellCheck={false}
                        disabled={!inTauri || isSaving}
                        value={payosApiKey}
                        onChange={(e) => {
                          setPayosApiKey(e.target.value);
                          setSaveError(null);
                        }}
                        placeholder={
                          payosStatus.api_key_hint
                            ? `Đã lưu (${payosStatus.api_key_hint}) — để trống nếu giữ nguyên…`
                            : 'Dán API Key từ my.payos.vn…'
                        }
                        maxLength={256}
                      />
                    </div>
                    <button
                      type="button"
                      className="pos-sepay-token-row__eye"
                      onClick={() => setShowPayosSecrets((prev) => !prev)}
                      aria-label={showPayosSecrets ? 'Ẩn khóa payOS' : 'Hiện khóa payOS'}
                      disabled={!inTauri || isSaving}
                    >
                      {showPayosSecrets ? (
                        <EyeOff size={18} strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <Input
                    label="Checksum Key (payOS)"
                    name="payosChecksumKey"
                    type={showPayosSecrets ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={!inTauri || isSaving}
                    value={payosChecksumKey}
                    onChange={(e) => {
                      setPayosChecksumKey(e.target.value);
                      setSaveError(null);
                    }}
                    placeholder={
                      payosStatus.checksum_key_hint
                        ? `Đã lưu (${payosStatus.checksum_key_hint}) — để trống nếu giữ nguyên…`
                        : 'Dán Checksum Key (64 ký tự hex) từ my.payos.vn…'
                    }
                    helperText="Cả 3 khóa được lưu bảo mật trên máy quầy, không hiển thị lại dạng rõ."
                    maxLength={256}
                  />

                  <div className="pos-sepay-actions">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={isTestingPayos}
                      disabled={
                        !inTauri ||
                        isSaving ||
                        isTestingPayos ||
                        (!payosStatus.configured &&
                          (!payosClientId.trim() || !payosApiKey.trim() || !payosChecksumKey.trim()))
                      }
                      leadingIcon={
                        isTestingPayos ? (
                          <RefreshCw size={15} strokeWidth={1.75} className="pos-sepay-spin" aria-hidden="true" />
                        ) : (
                          <ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" />
                        )
                      }
                      onClick={() => void handleTestPayos()}
                    >
                      {isTestingPayos ? 'Đang kiểm tra…' : 'Kiểm tra kết nối payOS'}
                    </Button>

                    {payosStatus.configured && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!inTauri || isSaving || isTestingPayos}
                        leadingIcon={<Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />}
                        onClick={() => void handleClearPayos()}
                      >
                        Xóa khóa payOS
                      </Button>
                    )}
                  </div>

                  {payosFeedback && (
                    <Alert
                      variant={payosFeedback.variant}
                      title={payosFeedback.title}
                      message={payosFeedback.message}
                    />
                  )}
                </>
              ) : (
                <>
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
                      Bật <strong>SePay</strong>: tự đối chiếu giao dịch ngân hàng qua SePay
                      (khớp đúng STK, số tiền VND và mã đơn).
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
                </>
              )}
            </>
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
