import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Download,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  exportExpensesToCsv,
  saveDemoExpenses,
  type DemoExpenseCategory,
  type DemoExpenseRecord,
} from '../../data/demoWorkspaceStore';
import {
  detectDemoSheetTabKind,
  loadDemoSheetSnapshot,
  parseDemoSheetCsvTabs,
  persistDemoSheetSnapshot,
  syncDemoSheetDirectly,
  type DemoSheetSnapshot,
} from '../../data/sheets/demoSheetService';
import { formatVnd } from '../../utils/formatMoney';
import { tauriCloudAdminTablesService } from '../../data/tables/cloudAdminTablesService';
import { parseQuickPurchase } from '../../data/sheets/quickPurchase';
import { Alert, Badge, Button, Input } from '../ui';

export interface AdminExpensesPanelProps {
  readonly netSalesVnd: number;
  readonly todayNetSalesVnd?: number;
  readonly expenses: readonly DemoExpenseRecord[];
  readonly onChange: (nextExpenses: DemoExpenseRecord[]) => void;
}

const CATEGORY_LABELS: Record<DemoExpenseCategory, string> = {
  INGREDIENT: 'Mua nguyên liệu',
  CONSUMABLE: 'Đồ dùng tiêu hao',
  ASSET_MULTI_PERIOD: 'Tài sản nhiều kỳ (tách riêng)',
  SALARY_COL_J: 'Lương thực nhận (Cột J)',
  OPERATING_OTHER: 'Điện nước / Mặt bằng / Khác',
};

function formatSyncTime(iso: string | null | undefined): string {
  if (!iso) return 'Chưa đồng bộ';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
}

export function AdminExpensesPanel({
  netSalesVnd,
  todayNetSalesVnd = 0,
  expenses,
  onChange,
}: AdminExpensesPanelProps) {
  const [filterCat, setFilterCat] = useState<'ALL' | DemoExpenseCategory>('ALL');
  const [adding, setAdding] = useState(false);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<DemoExpenseCategory>('INGREDIENT');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  const [sheetSnapshot, setSheetSnapshot] = useState<DemoSheetSnapshot | null>(null);
  const [sheetSyncing, setSheetSyncing] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sheetNotice, setSheetNotice] = useState<string | null>(null);
  const [costSource, setCostSource] = useState<'CSV' | 'LOCAL'>('LOCAL');
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const [quickText, setQuickText] = useState('');
  const [quickTab, setQuickTab] = useState<'INGREDIENTS' | 'SUPPLIES'>('INGREDIENTS');
  const [quickNote, setQuickNote] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickSignedIn, setQuickSignedIn] = useState(false);
  const [quickError, setQuickError] = useState('');
  const [quickNotice, setQuickNotice] = useState('');
  const quickParsed = parseQuickPurchase(quickText);

  useEffect(() => {
    if (!tauriCloudAdminTablesService.available) return;
    void tauriCloudAdminTablesService.status().then(status => setQuickSignedIn(status.signed_in)).catch(() => {});
  }, []);

  async function quickLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    event.currentTarget.reset();
    setQuickBusy(true);
    setQuickError('');
    try {
      await tauriCloudAdminTablesService.login(String(data.get('username') || ''), String(data.get('password') || ''));
      setQuickSignedIn(true);
    } catch (error) { setQuickError(error instanceof Error ? error.message : 'Không đăng nhập được Cloud.'); }
    finally { setQuickBusy(false); }
  }

  async function quickSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quickParsed || quickBusy) return;
    setQuickBusy(true);
    setQuickError('');
    setQuickNotice('');
    try {
      await tauriCloudAdminTablesService.quickPurchase({ tab: quickTab, item_name: quickParsed.itemName,
        quantity: quickParsed.quantity, unit: quickParsed.unit, amount_vnd: quickParsed.amountVnd, note: quickNote.trim() });
      setQuickNotice(`Đã ghi ${quickParsed.itemName} vào ${quickTab === 'INGREDIENTS' ? 'Sổ mua hàng' : 'Mua đồ dùng'}.`);
      setQuickText('');
      setQuickNote('');
      try {
        const refreshed = await syncDemoSheetDirectly();
        setSheetSnapshot(refreshed);
        setCostSource('CSV');
      } catch { /* The Sheet write succeeded; local read can be retried separately. */ }
    } catch (error) { setQuickError(error instanceof Error ? error.message : 'Không ghi được vào Sheet.'); }
    finally { setQuickBusy(false); }
  }

  useEffect(() => {
    let cancelled = false;
    void loadDemoSheetSnapshot().then((loaded) => {
      if (cancelled || loaded?.sourceMode !== 'CSV_IMPORT') return;
      setSheetSnapshot(loaded);
      setCostSource('CSV');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const localTotals = useMemo(() => {
    let ingredient = 0;
    let consumable = 0;

    let salary = 0;
    let other = 0;
    for (const e of expenses) {
      if (e.category === 'INGREDIENT') ingredient += e.amountVnd;
      else if (e.category === 'CONSUMABLE') consumable += e.amountVnd;
      else if (e.category === 'ASSET_MULTI_PERIOD') continue;
      else if (e.category === 'SALARY_COL_J') salary += e.amountVnd;
      else other += e.amountVnd;
    }
    const periodCost = ingredient + consumable + salary + other;
    return { ingredient, consumable, salary, other, periodCost };
  }, [expenses]);

  const activeTotals = useMemo(() => {
    if (costSource === 'CSV' && sheetSnapshot) {
      const ingredient = sheetSnapshot.ingredientPurchasesVnd;
      const consumable = sheetSnapshot.consumableSuppliesVnd;
      const salary = sheetSnapshot.salaryNetPayableVnd;
      const other = localTotals.other;
      const periodCost = ingredient + consumable + salary + other;
      return {
        ingredient,
        consumable,
        salary,
        other,
        periodCost,
        provisionalProfit: netSalesVnd - periodCost,
      };
    }
    return {
      ...localTotals,
      provisionalProfit: netSalesVnd - localTotals.periodCost,
    };
  }, [costSource, localTotals, netSalesVnd, sheetSnapshot]);

  const visibleExpenses = useMemo(
    () => expenses.filter((e) => e.category !== 'ASSET_MULTI_PERIOD' && (filterCat === 'ALL' || e.category === filterCat)),
    [expenses, filterCat],
  );

  const sheetCosts = sheetSnapshot?.costItems.filter((item) => item.category !== 'ASSET_MULTI_PERIOD') ?? [];

  const handleImportCsvFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    setSheetSyncing(true);
    setSheetError(null);
    setSheetNotice(null);
    try {
      let ingredientsCsv = '';
      let suppliesCsv = '';
      let salaryCsv = '';
      let dailySalaryCsv = '';

      for (const file of Array.from(files)) {
        const text = await file.text();
        const kind = detectDemoSheetTabKind(file.name, text);
        if (kind === 'ingredients') ingredientsCsv = text;
        else if (kind === 'supplies') suppliesCsv = text;
        else if (kind === 'salary') salaryCsv = text;
        else dailySalaryCsv = text;
      }

      const parsed = parseDemoSheetCsvTabs({
        ingredientsCsv,
        suppliesCsv,
        salaryCsv,
        dailySalaryCsv,
        sourceMode: 'CSV_IMPORT',
      });
      const saved = await persistDemoSheetSnapshot(parsed);
      setSheetSnapshot(saved);
      setCostSource('CSV');
      setSheetNotice(
        `Đã nhập ${files.length} tệp CSV bảng chi phí (${saved.costItems.length} dòng chi mua, ${saved.salaryRows.length} dòng lương) và lưu vào máy.`,
      );
    } catch (err) {
      setSheetError(
        err instanceof Error ? err.message : 'Không thể đọc tệp CSV. Kiểm tra định dạng UTF-8 CSV.',
      );
    } finally {
      setSheetSyncing(false);
      if (csvInputRef.current) csvInputRef.current.value = '';
    }
  };

  const handleAdd = (ev: FormEvent) => {
    ev.preventDefault();
    const digits = amount.replace(/[^\d]/g, '');
    const amountVnd = digits ? Number(digits) : 0;
    if (!title.trim() || amountVnd <= 0) return;
    const created: DemoExpenseRecord = {
      id: `exp-${Date.now()}`,
      date,
      category,
      title: title.trim(),
      amountVnd,
      note: note.trim(),
    };
    const next = [created, ...expenses];
    saveDemoExpenses(next);
    onChange(next);
    setTitle('');
    setAmount('');
    setNote('');
    setAdding(false);
  };

  const handleDelete = (id: string) => {
    const next = expenses.filter((e) => e.id !== id);
    saveDemoExpenses(next);
    onChange(next);
  };

  return (
    <div className="dadmin-stack">
      <div className="dadmin-hero">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h1>Chi phí & Lợi nhuận</h1>
          <Badge variant="warning">Tạm tính</Badge>
        </div>
        <div className="dadmin-inline-actions">
          <Button
            variant="secondary"
            size="md"
            leadingIcon={<Download size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => exportExpensesToCsv(expenses)}
          >
            Xuất CSV
          </Button>
          <Button
            variant="primary"
            size="md"
            leadingIcon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => setAdding((v) => !v)}
          >
            {adding ? 'Đóng form' : 'Thêm khoản chi'}
          </Button>
        </div>
      </div>

      {/* Read-only Google Sheet connection card */}
      <section className="dadmin-card" aria-label="Nhập bảng chi phí">
        <div className="dadmin-card__head">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileSpreadsheet size={18} strokeWidth={1.75} aria-hidden="true" />
            <span>Nhập bảng chi phí</span>
          </h2>
          <Badge variant={sheetSnapshot ? 'info' : 'neutral'}>
            {sheetSnapshot
              ? `Nhập lúc ${formatSyncTime(sheetSnapshot.syncedAt)}`
              : 'Chưa nhập tệp'}
          </Badge>
        </div>

        <div className="dadmin-inline-actions" style={{ flexWrap: 'wrap', marginTop: 12 }}>

          <Button
            variant="secondary"
            size="sm"
            disabled={sheetSyncing}
            leadingIcon={<Upload size={15} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => csvInputRef.current?.click()}
          >
            Nhập tệp CSV
          </Button>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            multiple
            hidden
            aria-label="Chọn tệp CSV xuất từ Google Sheet chi phí"
            onChange={(e) => void handleImportCsvFiles(e)}
          />

          {sheetSnapshot && (
            <div className="dadmin-inline-actions dadmin-inline-actions--end">
              <Button
                variant={costSource === 'CSV' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setCostSource('CSV')}
              >
                Theo tệp CSV
              </Button>
              <Button
                variant={costSource === 'LOCAL' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setCostSource('LOCAL')}
              >
                Theo sổ trên máy
              </Button>
            </div>
          )}
        </div>

        {sheetNotice && (
          <div style={{ marginTop: 12 }}>
            <Alert variant="success" title="Đã nhập chi phí" message={sheetNotice} />
          </div>
        )}
        {sheetError && (
          <div style={{ marginTop: 12 }}>
            <Alert variant="warning" title="Chưa nhập được tệp" message={sheetError} />
          </div>
        )}
        {sheetSnapshot && sheetSnapshot.warnings.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <Alert
              variant="info"
              title="Lưu ý đối chiếu"
              message={sheetSnapshot.warnings.join(' · ')}
            />
          </div>
        )}
      </section>

      <section className="dadmin-card" aria-label="Ghi nhanh khoản mua vào Google Sheet">
        <div className="dadmin-card__head"><h2>Ghi nhanh khoản mua</h2></div>
        {quickNotice && <Alert variant="success" title="Đã lưu" message={quickNotice} />}
        {quickError && <Alert variant="error" title="Chưa lưu" message={quickError} />}
        {!tauriCloudAdminTablesService.available ? <p>Mở ứng dụng BrewPOS để ghi vào Sheet.</p>
          : !quickSignedIn ? <form className="dadmin-inline-actions" onSubmit={e => void quickLogin(e)}>
            <Input label="Tài khoản Cloud" name="username" autoComplete="username" required disabled={quickBusy} />
            <Input label="Mật khẩu Cloud" name="password" type="password" autoComplete="current-password" required disabled={quickBusy} />
            <Button type="submit" loading={quickBusy}>Đăng nhập để ghi</Button>
          </form> : <form onSubmit={e => void quickSave(e)}>
            <div className="dadmin-inline-actions">
              <select className="dadmin-select" aria-label="Loại khoản mua" value={quickTab}
                onChange={e => setQuickTab(e.target.value as 'INGREDIENTS' | 'SUPPLIES')} disabled={quickBusy}>
                <option value="INGREDIENTS">Nguyên liệu</option><option value="SUPPLIES">Đồ dùng</option>
              </select>
              <Input label="Khoản mua" placeholder="Mua sữa 3 hộp giá 200k" value={quickText}
                autoComplete="off" required disabled={quickBusy} onChange={e => setQuickText(e.target.value)} />
              <Input label="Ghi chú (tùy chọn)" value={quickNote} maxLength={240}
                disabled={quickBusy} onChange={e => setQuickNote(e.target.value)} />
              <Button type="submit" disabled={!quickParsed || quickBusy} loading={quickBusy}>Ghi vào Sheet</Button>
            </div>
            {quickParsed && <p role="status">{quickParsed.itemName} · {quickParsed.quantity} {quickParsed.unit} · {formatVnd(quickParsed.amountVnd)}</p>}
            {quickText && !quickParsed && <p role="status">Nhập theo mẫu: Mua sữa 3 hộp giá 200k.</p>}
          </form>}
      </section>

      <div className="dadmin-kpi-grid">
        <div className="dadmin-kpi-card">
          <strong className="tabular-nums">{formatVnd(netSalesVnd)}</strong>
          <span className="dadmin-kpi-card__title">Doanh thu thuần</span>
          <small>Hôm nay: {formatVnd(todayNetSalesVnd)}</small>
        </div>
        <div className="dadmin-kpi-card">
          <strong className="tabular-nums">{formatVnd(activeTotals.periodCost)}</strong>
          <span className="dadmin-kpi-card__title">Tổng chi phí kỳ</span>
          <small>
            NL {formatVnd(activeTotals.ingredient)} · Tiêu hao {formatVnd(activeTotals.consumable)}{' '}
            · Lương {formatVnd(activeTotals.salary)}
          </small>
        </div>
        <div className="dadmin-kpi-card">
          <div className="dadmin-kpi-card__top">
            <Badge variant={activeTotals.provisionalProfit >= 0 ? 'success' : 'warning'}>
              Tạm tính
            </Badge>
          </div>
          <strong className="tabular-nums">{formatVnd(activeTotals.provisionalProfit)}</strong>
          <span className="dadmin-kpi-card__title">Lợi nhuận tạm tính</span>
          <small>{costSource === 'CSV' && sheetSnapshot ? 'Tệp CSV' : 'Sổ trên máy'}</small>
        </div>
      </div>

      {sheetSnapshot && costSource === 'CSV' && (
        <section className="dadmin-card">
          <div className="dadmin-card__head">
            <h2>
              Chi tiết đã đọc từ bảng chi phí ({sheetCosts.length} khoản mua ·{' '}
              {sheetSnapshot.salaryRows.length} nhân sự)
            </h2>
            <Badge variant="neutral">
              Nhập từ tệp CSV
            </Badge>
          </div>
          <p className="dadmin-table-hint">Kéo ngang để xem đầy đủ các cột</p>
          <div
            className="dadmin-table-wrap"
            role="region"
            aria-label="Bảng chi tiết chi phí từ Google Sheet"
            tabIndex={0}
          >
            <table className="dadmin-table">
              <thead>
                <tr>
                  <th scope="col">Tab Sheet</th>
                  <th scope="col">Ngày</th>
                  <th scope="col">Hạng mục</th>
                  <th scope="col">Phân loại</th>
                  <th scope="col" className="is-num">
                    Số tiền
                  </th>
                </tr>
              </thead>
              <tbody>
                {sheetCosts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="dadmin-empty-text">
                      Chưa có dòng chi mua nào được đọc từ các tab mua hàng.
                    </td>
                  </tr>
                ) : (
                  sheetCosts.slice(0, 40).map((item) => (
                    <tr key={`${item.tab}-${item.rowNumber}`}>
                      <td>{item.tab === 'INGREDIENTS' ? 'Nguyên liệu' : 'Đồ dùng'}</td>
                      <td className="tabular-nums">{item.date || '—'}</td>
                      <td>
                        <strong>{item.itemName}</strong>
                        {item.note && <div className="dadmin-subtext">{item.note}</div>}
                      </td>
                      <td>
                        <Badge
                          variant={item.category === 'ASSET_MULTI_PERIOD' ? 'warning' : 'neutral'}
                        >
                          {CATEGORY_LABELS[item.category]}
                        </Badge>
                      </td>
                      <td className="is-num tabular-nums">{formatVnd(item.amountVnd)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {adding && (
        <form className="dadmin-card dadmin-inline-form" onSubmit={handleAdd}>
          <h2>Thêm khoản chi phí trên máy</h2>
          <div className="dadmin-form-grid-3">
            <Input
              label="Ngày chi"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
            <label className="dadmin-field-label">
              <span>Nhóm chi phí</span>
              <select
                className="dadmin-select"
                value={category}
                onChange={(e) => setCategory(e.target.value as DemoExpenseCategory)}
              >
                {(Object.keys(CATEGORY_LABELS) as DemoExpenseCategory[]).filter((key) => key !== 'ASSET_MULTI_PERIOD').map((key) => (
                  <option key={key} value={key}>
                    {CATEGORY_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            <Input
              label="Số tiền (VND)"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Ví dụ: 350000"
              required
            />
            <Input
              label="Nội dung chi"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ví dụ: Tiền điện nước tháng này…"
              required
            />
            <Input
              label="Ghi chú chứng từ"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Số hóa đơn / người chi…"
            />
          </div>
          <div className="dadmin-inline-actions">
            <Button type="submit" variant="primary" size="md">
              Lưu khoản chi
            </Button>
            <Button type="button" variant="secondary" size="md" onClick={() => setAdding(false)}>
              Hủy
            </Button>
          </div>
        </form>
      )}

      <section className="dadmin-card">
        <div className="dadmin-card__head">
          <h2>Sổ chi phí ghi trực tiếp trên máy ({visibleExpenses.length} khoản)</h2>
          <div className="dadmin-inline-actions">
            <select
              aria-label="Lọc nhóm chi phí"
              className="dadmin-select"
              value={filterCat}
              onChange={(e) => setFilterCat(e.target.value as 'ALL' | DemoExpenseCategory)}
            >
              <option value="ALL">Tất cả nhóm chi phí</option>
              {(Object.keys(CATEGORY_LABELS) as DemoExpenseCategory[]).filter((key) => key !== 'ASSET_MULTI_PERIOD').map((key) => (
                <option key={key} value={key}>
                  {CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="dadmin-table-hint">Kéo ngang để xem đầy đủ các cột</p>
        <div
          className="dadmin-table-wrap"
          role="region"
          aria-label="Bảng sổ chi phí trên máy"
          tabIndex={0}
        >
          <table className="dadmin-table">
            <thead>
              <tr>
                <th scope="col">Ngày</th>
                <th scope="col">Nhóm</th>
                <th scope="col">Nội dung</th>
                <th scope="col" className="is-num">
                  Số tiền
                </th>
                <th scope="col">Xóa</th>
              </tr>
            </thead>
            <tbody>
              {visibleExpenses.length === 0 && <tr><td colSpan={5}>Chưa có khoản chi.</td></tr>}
              {visibleExpenses.map((row) => (
                <tr key={row.id}>
                  <td className="tabular-nums">{row.date}</td>
                  <td>
                    <Badge variant={row.category === 'ASSET_MULTI_PERIOD' ? 'warning' : 'neutral'}>
                      {CATEGORY_LABELS[row.category]}
                    </Badge>
                  </td>
                  <td>
                    <strong>{row.title}</strong>
                    {row.note && <div className="dadmin-subtext">{row.note}</div>}
                  </td>
                  <td className="is-num tabular-nums">{formatVnd(row.amountVnd)}</td>
                  <td>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Xóa khoản chi ${row.title}`}
                      onClick={() => handleDelete(row.id)}
                    >
                      <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
