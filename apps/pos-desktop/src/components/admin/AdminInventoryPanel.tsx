import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Package, Plus, Search, Trash2 } from 'lucide-react';
import {
  saveDemoInventory,
  saveDemoStockMovements,
  type DemoInventoryItem,
  type DemoStockMovement,
} from '../../data/demoWorkspaceStore';
import { formatVnd } from '../../utils/formatMoney';
import { isLowStock } from '../../data/inventoryStock';
import { tauriCloudAdminTablesService } from '../../data/tables/cloudAdminTablesService';
import { Alert, Badge, Button, Input } from '../ui';

export interface AdminInventoryPanelProps {
  readonly items: readonly DemoInventoryItem[];
  readonly movements: readonly DemoStockMovement[];
  readonly onChange: (
    nextItems: DemoInventoryItem[],
    nextMovements: DemoStockMovement[],
  ) => void;
  readonly onCreatePurchaseExpense?: (title: string, amountVnd: number, category: 'INGREDIENT' | 'CONSUMABLE') => void;
}

interface ImportLine {
  id: string;
  itemId: string;
  quantity: string;
  unitCost: string;
  idempotencyKey: string;
}

function newImportLine(item?: DemoInventoryItem): ImportLine {
  return {
    id: crypto.randomUUID(),
    itemId: item?.id ?? '',
    quantity: '1',
    unitCost: item ? String(item.lastUnitCostVnd) : '',
    idempotencyKey: crypto.randomUUID(),
  };
}

function nowVnStamp(): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
}

export function AdminInventoryPanel({
  items,
  movements,
  onChange,
  onCreatePurchaseExpense,
}: AdminInventoryPanelProps) {
  const [search, setSearch] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [activeAction, setActiveAction] = useState<{
    item: DemoInventoryItem;
    kind: 'USAGE' | 'WASTE';
  } | null>(null);
  const [actionQty, setActionQty] = useState('5');
  const [actionNote, setActionNote] = useState('');
  const [importLines, setImportLines] = useState<ImportLine[]>([]);
  const [importNote, setImportNote] = useState('');

  // New ingredient form
  const [addingNew, setAddingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<DemoInventoryItem['category']>('Cà phê & Trà');
  const [newUnit, setNewUnit] = useState('kg');
  const [newStock, setNewStock] = useState('10');
  const [newMax, setNewMax] = useState('20');
  const [newCost, setNewCost] = useState('120000');
  const [newSupplier, setNewSupplier] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const importInFlightRef = useRef(false);
  const savedInventoryRef = useRef({ items: [...items], movements: [...movements] });

  useEffect(() => {
    savedInventoryRef.current = { items: [...items], movements: [...movements] };
  }, [items, movements]);

  const lowStockItems = useMemo(
    () => items.filter(isLowStock),
    [items],
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (onlyLow && !isLowStock(item)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.supplier.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [items, onlyLow, search]);

  const estimatedInventoryValueVnd = useMemo(
    () =>
      items.reduce(
        (sum, item) => sum + Math.round(item.currentStock * item.lastUnitCostVnd),
        0,
      ),
    [items],
  );

  const openMovement = (item: DemoInventoryItem, kind: 'USAGE' | 'WASTE') => {
    setActiveAction({ item, kind });
    setActionQty('1');
    setActionNote(
      kind === 'WASTE' ? 'Hao hụt / hết hạn' : 'Xuất pha chế trong ca',
    );
    setNotice(null);
    setActionError(null);
  };

  const openImport = (item?: DemoInventoryItem) => {
    setActiveAction(null);
    setNotice(null);
    setActionError(null);
    setImportLines((current) => {
      if (item && current.some((line) => line.itemId === item.id)) return current;
      if (!item && current.length >= items.length) return current;
      return [...current, newImportLine(item)];
    });
  };

  const updateImportLine = (id: string, patch: Partial<ImportLine>) => {
    setImportLines((current) => current.map((line) =>
      line.id === id ? { ...line, ...patch, idempotencyKey: crypto.randomUUID() } : line,
    ));
  };

  const handleSubmitImports = async (event: FormEvent) => {
    event.preventDefault();
    if (importInFlightRef.current || importLines.length === 0) return;
    const selected = new Set<string>();
    let prepared: { line: ImportLine; item: DemoInventoryItem; quantity: number; unitCost: number; totalVnd: number }[];
    try {
      prepared = importLines.map((line) => {
      const item = items.find((candidate) => candidate.id === line.itemId);
      const quantity = Number(line.quantity.replace(',', '.'));
      const unitCost = Number(line.unitCost.replace(/[^\d]/g, ''));
      if (!item || !Number.isFinite(quantity) || quantity <= 0 || !Number.isSafeInteger(unitCost) || unitCost <= 0) {
        throw new Error('Chọn nguyên liệu, nhập số lượng và đơn giá lớn hơn 0 cho từng dòng.');
      }
      if (selected.has(item.id)) throw new Error('Mỗi nguyên liệu chỉ được có một dòng trong phiếu.');
      selected.add(item.id);
      const totalVnd = Math.round(quantity * unitCost);
      if (!Number.isSafeInteger(totalVnd) || totalVnd <= 0) throw new Error('Thành tiền của một dòng không hợp lệ.');
      return { line, item, quantity, unitCost, totalVnd };
      });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Phiếu nhập chưa hợp lệ.');
      return;
    }
    if (!tauriCloudAdminTablesService.available) {
      setActionError('Chỉ có thể ghi khoản mua vào Sheet trong ứng dụng BrewPOS.');
      return;
    }
    importInFlightRef.current = true;
    setActionBusy(true);
    setActionError(null);
    let completed = 0;
    let nextItems = [...savedInventoryRef.current.items];
    let nextMovements = [...savedInventoryRef.current.movements];
    try {
      for (const { line, item, quantity, unitCost, totalVnd } of prepared) {
        await tauriCloudAdminTablesService.quickPurchase({
          tab: item.category === 'Bao bì tiêu hao' ? 'SUPPLIES' : 'INGREDIENTS',
          item_name: item.name,
          quantity,
          unit: item.unit,
          amount_vnd: totalVnd,
          note: importNote.trim(),
          idempotency_key: line.idempotencyKey,
        });
        nextItems = nextItems.map((current) => current.id === item.id ? {
          ...current,
          currentStock: Math.round((current.currentStock + quantity) * 100) / 100,
          lastUnitCostVnd: unitCost,
          updatedAt: new Date().toISOString().slice(0, 10),
        } : current);
        nextMovements = [{
          id: `mov-${crypto.randomUUID()}`,
          itemId: item.id,
          itemName: item.name,
          kind: 'IMPORT' as const,
          quantity,
          unit: item.unit,
          unitCostVnd: unitCost,
          totalVnd,
          note: importNote.trim() || 'Nhập kho bổ sung',
          createdAt: nowVnStamp(),
        }, ...nextMovements].slice(0, 50);
        saveDemoInventory(nextItems);
        saveDemoStockMovements(nextMovements);
        savedInventoryRef.current = { items: nextItems, movements: nextMovements };
        onChange(nextItems, nextMovements);
        onCreatePurchaseExpense?.(
          `Nhập ${quantity} ${item.unit} ${item.name}`,
          totalVnd,
          item.category === 'Bao bì tiêu hao' ? 'CONSUMABLE' : 'INGREDIENT',
        );
        completed += 1;
        setImportLines((current) => current.filter((entry) => entry.id !== line.id));
      }
      setImportNote('');
      setNotice(`Đã nhập ${completed} nguyên liệu và ghi từng khoản mua vào Google Sheet.`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Không thể ghi khoản mua vào Sheet.';
      setActionError(completed > 0
        ? `Đã ghi ${completed}/${prepared.length} dòng. Các dòng còn lại chưa nhập; bấm thử lại. ${detail}`
        : detail);
    } finally {
      importInFlightRef.current = false;
      setActionBusy(false);
    }
  };

  const handleSubmitMovement = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeAction || actionBusy) return;
    const qty = Number(actionQty.replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0) return;
    const unitCost = activeAction.item.lastUnitCostVnd;
    const nextItems = items.map((item) =>
      item.id === activeAction.item.id
        ? {
            ...item,
            currentStock: Math.max(0, Math.round((item.currentStock - qty) * 100) / 100),
            updatedAt: new Date().toISOString().slice(0, 10),
          }
        : item,
    );

    const totalVnd = Math.round(qty * unitCost);
    setActionBusy(true);
    setActionError(null);
    try {
    const nextMov: DemoStockMovement = {
      id: `mov-${crypto.randomUUID()}`,
      itemId: activeAction.item.id,
      itemName: activeAction.item.name,
      kind: activeAction.kind,
      quantity: qty,
      unit: activeAction.item.unit,
      unitCostVnd: unitCost,
      totalVnd,
      note: actionNote.trim() || 'Cập nhật tồn kho',
      createdAt: nowVnStamp(),
    };
    const nextMovements = [nextMov, ...movements].slice(0, 50);
    saveDemoInventory(nextItems);
    saveDemoStockMovements(nextMovements);
    onChange(nextItems, nextMovements);

    setNotice(`Đã xuất ${qty} ${activeAction.item.unit} "${activeAction.item.name}".`);
    setActiveAction(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Chưa cập nhật được tồn kho.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddIngredient = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const stock = Math.max(0, Number(newStock) || 0);
    const max = Math.max(stock, Number(newMax) || 20);
    const cost = Math.max(0, Math.round(Number(newCost.replace(/[^\d]/g, '')) || 0));
    const created: DemoInventoryItem = {
      id: `inv-${Date.now()}`,
      name: trimmed,
      category: newCategory,
      unit: newUnit.trim() || 'đơn vị',
      currentStock: stock,
      minStock: max * 0.2,
      maxStock: max,
      lastUnitCostVnd: cost,
      supplier: newSupplier.trim() || 'Tự nhập',
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    const nextItems = [created, ...items];
    saveDemoInventory(nextItems);
    onChange(nextItems, [...movements]);
    setNewName('');
    setAddingNew(false);
    setNotice(`Đã thêm nguyên liệu "${created.name}" vào sổ kho trên máy.`);
  };

  return (
    <div className="dadmin-stack">
      <div className="dadmin-hero">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h1>Kho nguyên liệu</h1>
        </div>
        <div className="dadmin-inline-actions">
          <Button variant="secondary" size="md" onClick={() => openImport()} disabled={items.length === 0 || actionBusy}>
            Nhập kho{importLines.length > 0 ? ` (${importLines.length})` : ''}
          </Button>
          <Button
            variant="primary"
            size="md"
            leadingIcon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => setAddingNew((v) => !v)}
          >
            {addingNew ? 'Đóng form thêm mới' : 'Thêm nguyên liệu'}
          </Button>
        </div>
      </div>

      {notice && <Alert variant="success" title="Cập nhật kho thành công" message={notice} />}
      {actionError && <Alert variant="error" title="Chưa cập nhật kho" message={actionError} />}

      <div className="dadmin-kpi-grid">
        <div className="dadmin-kpi-card">
          <div className="dadmin-kpi-card__top">
            <span className="dadmin-kpi-icon">
              <Package size={19} strokeWidth={1.75} aria-hidden="true" />
            </span>
          </div>
          <strong className="tabular-nums">{items.length} mặt hàng</strong>
          <span className="dadmin-kpi-card__title">Danh mục nguyên liệu</span>
          <small>Cảnh báo khi dưới 20% mức tồn tối đa</small>
        </div>

        <div className="dadmin-kpi-card">
          <div className="dadmin-kpi-card__top">
            <span className="dadmin-kpi-icon">
              <AlertTriangle size={19} strokeWidth={1.75} aria-hidden="true" />
            </span>
            <Badge variant={lowStockItems.length > 0 ? 'warning' : 'success'}>
              {lowStockItems.length > 0 ? 'Cần nhập' : 'Ổn định'}
            </Badge>
          </div>
          <strong className="tabular-nums">{lowStockItems.length} món sắp hết</strong>
          <span className="dadmin-kpi-card__title">Cảnh báo tồn thấp</span>
          <small>Dưới 20% mức tồn tối đa</small>
        </div>

        <div className="dadmin-kpi-card">
          <div className="dadmin-kpi-card__top">
            <span className="dadmin-kpi-icon">
              <ArrowDownLeft size={19} strokeWidth={1.75} aria-hidden="true" />
            </span>
          </div>
          <strong className="tabular-nums">{formatVnd(estimatedInventoryValueVnd)}</strong>
          <span className="dadmin-kpi-card__title">Giá trị tồn ước tính</span>
          <small>Tồn hiện tại × Đơn giá nhập gần nhất</small>
        </div>

        <div className="dadmin-kpi-card">
          <div className="dadmin-kpi-card__top">
            <span className="dadmin-kpi-icon">
              <ArrowUpRight size={19} strokeWidth={1.75} aria-hidden="true" />
            </span>
          </div>
          <strong className="tabular-nums">{movements.length} phiếu</strong>
          <span className="dadmin-kpi-card__title">Phiếu nhập / xuất gần đây</span>
          <small>Nhập kho có giá tiền được ghi vào Sheet</small>
        </div>
      </div>

      {addingNew && (
        <form className="dadmin-card dadmin-inline-form" onSubmit={handleAddIngredient}>
          <h2>Thêm nguyên liệu / vật tư mới</h2>
          <div className="dadmin-form-grid-3">
            <Input
              label="Tên nguyên liệu"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ví dụ: Sữa yến mạch Barista…"
              required
            />
            <label className="dadmin-field-label">
              <span>Nhóm</span>
              <select
                className="dadmin-select"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as DemoInventoryItem['category'])}
              >
                <option value="Cà phê & Trà">Cà phê & Trà</option>
                <option value="Sữa & Topping">Sữa & Topping</option>
                <option value="Đường & Siro">Đường & Siro</option>
                <option value="Hoa quả tươi">Hoa quả tươi</option>
                <option value="Đồ ăn vặt">Đồ ăn vặt</option>
                <option value="Bao bì tiêu hao">Bao bì tiêu hao</option>
              </select>
            </label>
            <Input
              label="Đơn vị chuẩn"
              value={newUnit}
              onChange={(e) => setNewUnit(e.target.value)}
              placeholder="kg, lít, hộp, lốc…"
              required
            />
            <Input
              label="Tồn ban đầu"
              inputMode="decimal"
              value={newStock}
              onChange={(e) => setNewStock(e.target.value)}
            />
            <Input
              label="Mức tồn tối đa (để tính 20%)"
              inputMode="decimal"
              value={newMax}
              onChange={(e) => setNewMax(e.target.value)}
            />
            <Input
              label="Đơn giá nhập (VND)"
              inputMode="numeric"
              value={newCost}
              onChange={(e) => setNewCost(e.target.value)}
            />
            <Input
              label="Nhà cung cấp"
              value={newSupplier}
              onChange={(e) => setNewSupplier(e.target.value)}
            />
          </div>
          <div className="dadmin-inline-actions">
            <Button type="submit" variant="primary" size="md">
              Lưu nguyên liệu
            </Button>
            <Button type="button" variant="secondary" size="md" onClick={() => setAddingNew(false)}>
              Hủy
            </Button>
          </div>
        </form>
      )}

      {importLines.length > 0 && (
        <form className="dadmin-card dadmin-inline-form" onSubmit={handleSubmitImports}>
          <h2>Phiếu nhập kho · {importLines.length} nguyên liệu</h2>
          <div className="dadmin-import-lines">
            {importLines.map((line, index) => {
              const item = items.find((candidate) => candidate.id === line.itemId);
              const quantity = Number(line.quantity.replace(',', '.'));
              const cost = Number(line.unitCost.replace(/[^\d]/g, ''));
              const lineTotal = Number.isFinite(quantity * cost) ? Math.round(quantity * cost) : 0;
              return (
                <div className="dadmin-import-line" key={line.id}>
                  <label className="dadmin-field-label">
                    <span>Nguyên liệu {index + 1}</span>
                    <select
                      className="dadmin-select"
                      value={line.itemId}
                      onChange={(event) => {
                        const selectedItem = items.find((candidate) => candidate.id === event.target.value);
                        updateImportLine(line.id, {
                          itemId: event.target.value,
                          unitCost: selectedItem ? String(selectedItem.lastUnitCostVnd) : '',
                        });
                      }}
                      disabled={actionBusy}
                      required
                    >
                      <option value="">Chọn nguyên liệu</option>
                      {items.map((candidate) => (
                        <option key={candidate.id} value={candidate.id} disabled={importLines.some((other) => other.id !== line.id && other.itemId === candidate.id)}>
                          {candidate.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Input
                    label={`Số lượng${item ? ` (${item.unit})` : ''}`}
                    inputMode="decimal"
                    value={line.quantity}
                    onChange={(event) => updateImportLine(line.id, { quantity: event.target.value })}
                    disabled={actionBusy}
                    required
                  />
                  <Input
                    label="Đơn giá (VND)"
                    inputMode="numeric"
                    value={line.unitCost}
                    onChange={(event) => updateImportLine(line.id, { unitCost: event.target.value })}
                    disabled={actionBusy}
                    required
                  />
                  <div className="dadmin-import-line__total tabular-nums">
                    <span>Thành tiền</span>
                    <strong>{formatVnd(Math.max(0, lineTotal))}</strong>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Xóa dòng ${index + 1}`}
                    onClick={() => setImportLines((current) => current.filter((entry) => entry.id !== line.id))}
                    disabled={actionBusy}
                  >
                    <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </div>
              );
            })}
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => openImport()} disabled={actionBusy || importLines.length >= items.length}>
            + Thêm dòng
          </Button>
          <div className="dadmin-import-footer">
            <Input label="Ghi chú phiếu" value={importNote} onChange={(event) => setImportNote(event.target.value)} disabled={actionBusy} />
            <strong className="tabular-nums">Tổng: {formatVnd(importLines.reduce((sum, line) => {
              const quantity = Number(line.quantity.replace(',', '.'));
              const cost = Number(line.unitCost.replace(/[^\d]/g, ''));
              return sum + (Number.isFinite(quantity * cost) ? Math.max(0, Math.round(quantity * cost)) : 0);
            }, 0))}</strong>
          </div>
          <div className="dadmin-inline-actions">
            <Button type="submit" variant="primary" size="md" loading={actionBusy} disabled={actionBusy}>
              Nhập {importLines.length} nguyên liệu và ghi Sheet
            </Button>
            <Button type="button" variant="secondary" size="md" onClick={() => { setImportLines([]); setImportNote(''); }} disabled={actionBusy}>
              Hủy phiếu
            </Button>
          </div>
        </form>
      )}

      {activeAction && (
        <form className="dadmin-card dadmin-inline-form" onSubmit={handleSubmitMovement}>
          <h2>
            {activeAction.kind === 'WASTE'
                ? `Ghi nhận hao hụt: ${activeAction.item.name}`
                : `Xuất dùng pha chế: ${activeAction.item.name}`}
          </h2>
          <div className="dadmin-form-grid-3">
            <Input
              label={`Số lượng (${activeAction.item.unit})`}
              inputMode="decimal"
              value={actionQty}
              onChange={(e) => setActionQty(e.target.value)}
              required
            />
            <Input
              label="Ghi chú phiếu"
              value={actionNote}
              onChange={(e) => setActionNote(e.target.value)}
            />
          </div>
          <div className="dadmin-inline-actions">
            <Button type="submit" variant="primary" size="md" loading={actionBusy} disabled={actionBusy}>
              Xác nhận cập nhật kho
            </Button>
            <Button type="button" variant="secondary" size="md" onClick={() => setActiveAction(null)}>
              Hủy
            </Button>
          </div>
        </form>
      )}

      <div className="dadmin-two-col">
        <section className="dadmin-card">
          <div className="dadmin-card__head">
            <h2>Danh sách tồn kho ({filteredItems.length})</h2>
            <div className="dadmin-inline-actions">
              <div className="dadmin-search-box dadmin-search-box--sm">
                <Search size={14} strokeWidth={1.75} aria-hidden="true" />
                <input
                  type="search"
                  placeholder="Tìm nguyên liệu…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <Button
                variant={onlyLow ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setOnlyLow((v) => !v)}
              >
                Sắp hết ({lowStockItems.length})
              </Button>
            </div>
          </div>

          <p className="dadmin-table-hint">Kéo ngang để xem đầy đủ các cột</p>
          <div
            className="dadmin-table-wrap"
            role="region"
            aria-label="Bảng tồn kho nguyên liệu"
            tabIndex={0}
          >
            <table className="dadmin-table">
              <thead>
                <tr>
                  <th scope="col">Nguyên liệu</th>
                  <th scope="col">Tồn kho</th>
                  <th scope="col" className="is-num">Đơn giá gần nhất</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const pct = Math.min(100, Math.round((item.currentStock / Math.max(1, item.maxStock)) * 100));
                  const isLow = isLowStock(item);
                  return (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.name}</strong>
                        <div className="dadmin-subtext">
                          {item.category} · {item.supplier}
                        </div>
                      </td>
                      <td>
                        <div className="dadmin-stock-cell">
                          <span className="tabular-nums">
                            <strong>{item.currentStock}</strong> / {item.maxStock} {item.unit}
                          </span>
                          <Badge variant={isLow ? 'warning' : 'success'}>
                            {isLow ? 'Sắp hết' : 'Đủ tồn'}
                          </Badge>
                        </div>
                        <div className="dadmin-progress" aria-hidden="true">
                          <div
                            className={`dadmin-progress__bar ${isLow ? 'is-low' : ''}`}
                            style={{ width: `${Math.max(pct, 6)}%` }}
                          />
                        </div>
                      </td>
                      <td className="is-num tabular-nums">{formatVnd(item.lastUnitCostVnd)}</td>
                      <td>
                        <div className="dadmin-inline-actions">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openImport(item)}
                            disabled={actionBusy}
                          >
                            {importLines.some((line) => line.itemId === item.id) ? 'Đã chọn' : '+ Nhập'}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openMovement(item, 'USAGE')}
                            disabled={actionBusy}
                          >
                            − Xuất
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="dadmin-card">
          <div className="dadmin-card__head">
            <h2>Lịch sử phiếu nhập / xuất</h2>
          </div>
          <div className="dadmin-alert-list">
            {movements.slice(0, 8).map((m) => (
              <div key={m.id} className="dadmin-alert-item">
                <div>
                  <strong>
                    {m.kind === 'IMPORT' ? 'Nhập kho' : m.kind === 'WASTE' ? 'Hao hụt' : 'Xuất dùng'}:{' '}
                    {m.itemName}
                  </strong>
                  <p>
                    {m.kind === 'IMPORT' ? '+' : '−'}
                    {m.quantity} {m.unit} · <span className="tabular-nums">{formatVnd(m.totalVnd)}</span> ·{' '}
                    {m.note}
                  </p>
                  <p>{m.createdAt}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
