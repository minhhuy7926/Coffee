import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Download,
  ExternalLink,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  exportExpensesToCsv,
  resetDemoExpensesToDefault,
  saveDemoExpenses,
  type DemoExpenseCategory,
  type DemoExpenseRecord,
} from '../../data/demoWorkspaceStore';
import {
  detectDemoSheetTabKind,
  loadDemoSheetSnapshot,
  openDemoSheetInBrowser,
  parseDemoSheetCsvTabs,
  persistDemoSheetSnapshot,
  syncDemoSheetDirectly,
  type DemoSheetSnapshot,
} from '../../data/sheets/demoSheetService';
import { formatVnd } from '../../utils/formatMoney';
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

  // Read-only demochitieu Google Sheet state
  const [sheetSnapshot, setSheetSnapshot] = useState<DemoSheetSnapshot | null>(null);
  const [sheetSyncing, setSheetSyncing] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sheetNotice, setSheetNotice] = useState<string | null>(null);
  const [costSource, setCostSource] = useState<'SHEET' | 'LOCAL'>('LOCAL');
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadDemoSheetSnapshot().then((loaded) => {
      if (cancelled || !loaded) return;
      setSheetSnapshot(loaded);
      setCostSource('SHEET');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const localTotals = useMemo(() => {
    let ingredient = 0;
    let consumable = 0;
    let asset = 0;
    let salary = 0;
    let other = 0;
    for (const e of expenses) {
      if (e.category === 'INGREDIENT') ingredient += e.amountVnd;
      else if (e.category === 'CONSUMABLE') consumable += e.amountVnd;
      else if (e.category === 'ASSET_MULTI_PERIOD') asset += e.amountVnd;
      else if (e.category === 'SALARY_COL_J') salary += e.amountVnd;
      else other += e.amountVnd;
    }
    const periodCost = ingredient + consumable + salary + other;
    return { ingredient, consumable, asset, salary, other, periodCost };
  }, [expenses]);

  const activeTotals = useMemo(() => {
    if (costSource === 'SHEET' && sheetSnapshot) {
      const ingredient = sheetSnapshot.ingredientPurchasesVnd;
      const consumable = sheetSnapshot.consumableSuppliesVnd;
      const salary = sheetSnapshot.salaryNetPayableVnd;
      const asset = sheetSnapshot.assetMultiPeriodVnd;
      const other = localTotals.other;
      const periodCost = ingredient + consumable + salary + other;
      return {
        ingredient,
        consumable,
        asset,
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
    () => (filterCat === 'ALL' ? expenses : expenses.filter((e) => e.category === filterCat)),
    [expenses, filterCat],
  );

  const handleSyncDemoSheet = async () => {
    setSheetSyncing(true);
    setSheetError(null);
    setSheetNotice(null);
    try {
      const synced = await syncDemoSheetDirectly();
      setSheetSnapshot(synced);
      setCostSource('SHEET');
      setSheetNotice(
        `Đã đồng bộ ${synced.costItems.length} dòng chi mua và ${synced.salaryRows.length} dòng lương từ Google Sheet mẫu.`,
      );
    } catch (err) {
      setSheetError(
        err instanceof Error
          ? err.message
          : 'Chưa thể đồng bộ trực tiếp Google Sheet. Hãy kiểm tra quyền Người xem hoặc nhập tệp CSV.',
      );
    } finally {
      setSheetSyncing(false);
    }
  };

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
      setCostSource('SHEET');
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

  const handleReset = () => {
    const restored = resetDemoExpensesToDefault();
    onChange(restored);
  };

  return (
    <div className="dadmin-stack">
      <div className="dadmin-hero">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h1>Chi phí & Lợi nhuận</h1>
          <Badge variant="warning">Tạm tính · Dữ liệu mẫu</Badge>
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
      <section className="dadmin-card" aria-label="Liên kết Google Sheet chi phí mẫu">
        <div className="dadmin-card__head">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileSpreadsheet size={18} strokeWidth={1.75} aria-hidden="true" />
            <span>Bảng chi phí Google Sheet (Dữ liệu mẫu)</span>
          </h2>
          <Badge variant={sheetSnapshot ? 'info' : 'neutral'}>
            {sheetSnapshot
              ? `Đồng bộ lúc ${formatSyncTime(sheetSnapshot.syncedAt)}`
              : 'Chỉ đọc · Chưa đồng bộ'}
          </Badge>
        </div>

        <div className="dadmin-inline-actions" style={{ flexWrap: 'wrap', marginTop: 12 }}>
          <Button
            variant="primary"
            size="sm"
            loading={sheetSyncing}
            disabled={sheetSyncing}
            leadingIcon={<RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => void handleSyncDemoSheet()}
          >
            {sheetSyncing ? 'Đang đồng bộ…' : 'Đồng bộ từ Sheet'}
          </Button>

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

          <Button
            variant="ghost"
            size="sm"
            leadingIcon={<ExternalLink size={15} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => void openDemoSheetInBrowser()}
          >
            Mở Sheet
          </Button>

          {sheetSnapshot && (
            <div className="dadmin-inline-actions dadmin-inline-actions--end">
              <Button
                variant={costSource === 'SHEET' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setCostSource('SHEET')}
              >
                Theo Google Sheet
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
            <Alert variant="success" title="Đã cập nhật từ Google Sheet" message={sheetNotice} />
          </div>
        )}
        {sheetError && (
          <div style={{ marginTop: 12 }}>
            <Alert variant="warning" title="Chưa thể đồng bộ tự động" message={sheetError} />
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
          <strong className="tabular-nums">{formatVnd(activeTotals.asset)}</strong>
          <span className="dadmin-kpi-card__title">Tài sản nhiều kỳ</span>
          <small>Tách riêng</small>
        </div>
        <div className="dadmin-kpi-card">
          <div className="dadmin-kpi-card__top">
            <Badge variant={activeTotals.provisionalProfit >= 0 ? 'success' : 'warning'}>
              Tạm tính
            </Badge>
          </div>
          <strong className="tabular-nums">{formatVnd(activeTotals.provisionalProfit)}</strong>
          <span className="dadmin-kpi-card__title">Lợi nhuận tạm tính</span>
          <small>{costSource === 'SHEET' && sheetSnapshot ? 'Google Sheet mẫu' : 'Sổ trên máy (Dữ liệu mẫu)'}</small>
        </div>
      </div>

      {sheetSnapshot && costSource === 'SHEET' && (
        <section className="dadmin-card">
          <div className="dadmin-card__head">
            <h2>
              Chi tiết đã đọc từ bảng chi phí ({sheetSnapshot.costItems.length} khoản mua ·{' '}
              {sheetSnapshot.salaryRows.length} nhân sự)
            </h2>
            <Badge variant="neutral">
              {sheetSnapshot.sourceMode === 'DIRECT_SHEET'
                ? 'Đồng bộ trực tiếp (Chỉ đọc)'
                : 'Nhập từ tệp CSV'}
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
                {sheetSnapshot.costItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="dadmin-empty-text">
                      Chưa có dòng chi mua nào được đọc từ các tab mua hàng.
                    </td>
                  </tr>
                ) : (
                  sheetSnapshot.costItems.slice(0, 40).map((item) => (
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
                {(Object.keys(CATEGORY_LABELS) as DemoExpenseCategory[]).map((key) => (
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
              {(Object.keys(CATEGORY_LABELS) as DemoExpenseCategory[]).map((key) => (
                <option key={key} value={key}>
                  {CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
            <Button
              variant="ghost"
              size="sm"
              leadingIcon={<RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={handleReset}
            >
              Khôi phục mẫu
            </Button>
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
