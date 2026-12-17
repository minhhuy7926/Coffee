import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2 } from 'lucide-react';
import { QuickPurchaseError, submitQuickPurchase } from '../api';
import { DEMO_SPREADSHEET_ID, parseQuickPurchase } from '../quickPurchase';
import { BottomSheet } from './BottomSheet';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const DUPLICATE_WINDOW_MS = 60_000;

export interface QuickPurchaseSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSaved?: () => void | Promise<void>;
  readonly demoMode?: boolean;
  readonly initialTab?: 'INGREDIENTS' | 'SUPPLIES';
  readonly initialText?: string;
}

function buildPayloadSignature(
  tab: 'INGREDIENTS' | 'SUPPLIES',
  itemName: string,
  quantity: number,
  unit: string,
  amountVnd: number,
  note: string,
) {
  return `${tab}|${itemName.toLowerCase()}|${quantity}|${unit.toLowerCase()}|${amountVnd}|${note.trim().toLowerCase()}`;
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `qp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function QuickPurchaseSheet({
  open,
  onClose,
  onSaved,
  demoMode = false,
  initialTab = 'INGREDIENTS',
  initialText = '',
}: QuickPurchaseSheetProps) {
  const [tab, setTab] = useState<'INGREDIENTS' | 'SUPPLIES'>(initialTab);
  const [text, setText] = useState(initialText);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [uncertainSig, setUncertainSig] = useState<string | null>(null);
  const [uncertainChecked, setUncertainChecked] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ sig: string; at: number } | null>(null);
  const [duplicateChecked, setDuplicateChecked] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef(false);
  const draftKeyRef = useRef<{ sig: string; key: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setText(initialText);
    setNote('');
    setError('');
    setNotice('');
    setUncertainSig(null);
    setUncertainChecked(false);
    setDuplicateChecked(false);
    draftKeyRef.current = null;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [initialTab, initialText, open]);

  const parsed = parseQuickPurchase(text);
  const sig = parsed
    ? buildPayloadSignature(tab, parsed.itemName, parsed.quantity, parsed.unit, parsed.amountVnd, note)
    : null;
  const needsUncertainConfirm = Boolean(sig && uncertainSig === sig);
  const needsDuplicateConfirm = Boolean(
    sig && lastSaved && lastSaved.sig === sig && Date.now() - lastSaved.at < DUPLICATE_WINDOW_MS,
  );

  function resolveDraftKey(currentSig: string): string {
    if (draftKeyRef.current?.sig === currentSig) {
      return draftKeyRef.current.key;
    }
    const key = newIdempotencyKey();
    draftKeyRef.current = { sig: currentSig, key };
    return key;
  }

  function resetDraftGuards() {
    setUncertainChecked(false);
    setDuplicateChecked(false);
    draftKeyRef.current = null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parsed || !sig || busy || demoMode || submitLockRef.current) return;
    if (needsUncertainConfirm && !uncertainChecked) return;
    if (needsDuplicateConfirm && !duplicateChecked) return;

    const idempotencyKey = resolveDraftKey(sig);
    submitLockRef.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await submitQuickPurchase({
        tab,
        item_name: parsed.itemName,
        quantity: parsed.quantity,
        unit: parsed.unit,
        amount_vnd: parsed.amountVnd,
        note: note.trim(),
        idempotency_key: idempotencyKey,
      });
      setLastSaved({ sig, at: Date.now() });
      setUncertainSig(null);
      setUncertainChecked(false);
      setDuplicateChecked(false);
      draftKeyRef.current = null;
      setText('');
      setNote('');
      const targetLabel = result.tab === 'INGREDIENTS' ? 'Sổ mua hàng (Nguyên liệu)' : 'Mua đồ dùng';
      const rangeSuffix = result.range ? ` (${result.range})` : '';
      setNotice(
        result.status === 'duplicate'
          ? `Khoản mua "${parsed.itemName}" đã được ghi trước đó tại ${targetLabel}${rangeSuffix}.`
          : `Đã ghi "${parsed.itemName}" (${money(parsed.amountVnd)}) vào ${targetLabel}${rangeSuffix}.`,
      );
      await onSaved?.();
    } catch (failure) {
      if (failure instanceof QuickPurchaseError && failure.uncertain) {
        setUncertainSig(sig);
        setUncertainChecked(false);
      }
      setError(
        failure instanceof Error
          ? failure.message
          : 'Chưa rõ Sheet đã nhận hay chưa. Hãy kiểm tra Sheet trước khi thử lại.',
      );
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      dismissible={!busy}
      title="Ghi nhanh vào Sheet"
      subtitle={`Bảng thử nghiệm demochitieu · ${DEMO_SPREADSHEET_ID.slice(0, 6)}…${DEMO_SPREADSHEET_ID.slice(-4)}`}
      onClose={onClose}
    >
      <form className="admin-quick-sheet-form" onSubmit={(event) => void submit(event)}>
        <div className="admin-menu-tabs" role="group" aria-label="Tab đích trong Sheet">
          <button
            type="button"
            aria-pressed={tab === 'INGREDIENTS'}
            onClick={() => {
              setTab('INGREDIENTS');
              resetDraftGuards();
            }}
          >
            Nguyên liệu
          </button>
          <button
            type="button"
            aria-pressed={tab === 'SUPPLIES'}
            onClick={() => {
              setTab('SUPPLIES');
              resetDraftGuards();
            }}
          >
            Đồ dùng
          </button>
        </div>

        <label htmlFor="quick-purchase-text">
          Nội dung mua
          <input
            ref={inputRef}
            id="quick-purchase-text"
            name="quickPurchaseText"
            type="text"
            autoComplete="off"
            placeholder="vd: Mua sữa 3 hộp giá 200k"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setError('');
              setNotice('');
              resetDraftGuards();
            }}
            disabled={busy}
          />
        </label>

        {text.trim() !== '' && !parsed && (
          <p className="admin-revenue-caption">
            Nhập theo mẫu: <strong>Mua sữa 3 hộp giá 200k</strong> hoặc <strong>Ly 500 cái 380k</strong>.
          </p>
        )}

        {parsed && (
          <div className="admin-quick-preview" aria-label="Xem trước dòng sẽ ghi vào Sheet">
            <div>
              <span>Mặt hàng</span>
              <strong>{parsed.itemName}</strong>
            </div>
            <div>
              <span>Số lượng</span>
              <strong className="tabular-nums">
                {parsed.quantity} {parsed.unit}
              </strong>
            </div>
            <div>
              <span>Thành tiền</span>
              <strong className="tabular-nums">{money(parsed.amountVnd)}</strong>
            </div>
            <div>
              <span>Đích ghi</span>
              <strong>
                {tab === 'INGREDIENTS' ? 'Sổ mua hàng (Nguyên liệu)' : 'Mua đồ dùng'} ({DEMO_SPREADSHEET_ID.slice(0, 6)}…{DEMO_SPREADSHEET_ID.slice(-4)})
              </strong>
            </div>
          </div>
        )}

        <label htmlFor="quick-purchase-note">
          Ghi chú (tùy chọn)
          <input
            id="quick-purchase-note"
            name="quickPurchaseNote"
            type="text"
            autoComplete="off"
            maxLength={240}
            placeholder="Nhà cung cấp hoặc ghi chú thêm…"
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              resetDraftGuards();
            }}
            disabled={busy}
          />
        </label>

        {error && (
          <div className="admin-inline-error" role="alert">
            <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {needsUncertainConfirm && (
          <label className="admin-quick-confirm-check">
            <input
              type="checkbox"
              checked={uncertainChecked}
              onChange={(event) => setUncertainChecked(event.target.checked)}
              disabled={busy}
            />
            <span>Tôi đã kiểm tra Sheet và xác nhận chưa có dòng này</span>
          </label>
        )}

        {!needsUncertainConfirm && needsDuplicateConfirm && (
          <label className="admin-quick-confirm-check">
            <input
              type="checkbox"
              checked={duplicateChecked}
              onChange={(event) => setDuplicateChecked(event.target.checked)}
              disabled={busy}
            />
            <span>Xác nhận ghi thêm một dòng giống hệt lần vừa lưu</span>
          </label>
        )}

        {notice && (
          <p className="admin-inline-success" role="status" aria-live="polite">
            <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" /> <span>{notice}</span>
          </p>
        )}

        <div className="admin-form-actions">
          <button type="button" className="admin-secondary-button" onClick={onClose} disabled={busy}>
            Đóng
          </button>
          <button
            type="submit"
            className="admin-primary-button"
            disabled={
              busy ||
              demoMode ||
              !parsed ||
              (needsUncertainConfirm && !uncertainChecked) ||
              (needsDuplicateConfirm && !duplicateChecked)
            }
            aria-busy={busy}
          >
            {busy ? (
              <Loader2 size={16} strokeWidth={1.75} className="admin-spin" aria-hidden="true" />
            ) : (
              <FileSpreadsheet size={16} strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>
              {busy
                ? 'Đang gửi vào Sheet…'
                : demoMode
                  ? 'Ghi vào Sheet (chế độ mẫu)'
                  : 'Ghi vào Sheet'}
            </span>
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
