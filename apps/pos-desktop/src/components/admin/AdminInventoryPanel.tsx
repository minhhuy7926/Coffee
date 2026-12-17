import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, ClipboardList, Package, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  saveDemoInventory,
  saveDemoStockMovements,
  type DemoInventoryItem,
  type DemoStockMovement,
} from '../../data/demoWorkspaceStore';
import { formatVnd } from '../../utils/formatMoney';
import { isLowStock } from '../../data/inventoryStock';
import { tauriCloudAdminTablesService } from '../../data/tables/cloudAdminTablesService';

import type { ProductRecipe } from '../../domain/inventory/recipes';
import {
  INVENTORY_CATEGORIES,
  MANUAL_MOVEMENT_LIMIT,
  applyOpeningStock,
  dishesUsingItem,
  isAutoMovement,
  recipeUnitChange,
  toItemDraft,
  trimMovements,
  validateItemDraft,
  vnDayKey,
  type ItemDraft,
  type OpeningRowInput,
  type ProductNameLike,
} from '../../domain/inventory/inventoryOps';
import { Alert, Badge, Button, Dialog, Input } from '../ui';

export interface AdminInventoryPanelProps {
  readonly items: readonly DemoInventoryItem[];
  readonly movements: readonly DemoStockMovement[];
  readonly onChange: (
    nextItems: DemoInventoryItem[],
    nextMovements: DemoStockMovement[],
  ) => void;
  readonly onCreatePurchaseExpense?: (title: string, amountVnd: number, category: 'INGREDIENT' | 'CONSUMABLE') => void;
  /** Công thức món, để chặn xóa và cảnh báo đổi đơn vị của nguyên liệu đang dùng. */
  readonly recipes?: readonly ProductRecipe[];
  readonly products?: readonly ProductNameLike[];
}

const NO_RECIPES: readonly ProductRecipe[] = [];
const NO_PRODUCTS: readonly ProductNameLike[] = [];

function todayIso(): string {
  const key = vnDayKey();
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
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
  recipes = NO_RECIPES,
  products = NO_PRODUCTS,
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
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [editing, setEditing] = useState<{ readonly id: string; readonly draft: ItemDraft } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  /** Set once the owner has seen the unit warning for this edit; the next save goes through. */
  const [unitWarning, setUnitWarning] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DemoInventoryItem | null>(null);
  const [deleteBlocked, setDeleteBlocked] = useState<{ readonly name: string; readonly dishes: string[] } | null>(null);
  const [openingOpen, setOpeningOpen] = useState(false);
  const [openingRows, setOpeningRows] = useState<Record<string, OpeningRowInput>>({});
  const [openingError, setOpeningError] = useState<string | null>(null);

  const lowStockItems = useMemo(
    () => items.filter(isLowStock),
    [items],
  );
  const outOfStockCount = lowStockItems.filter((item) => item.currentStock <= 0).length;

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (onlyLow && !isLowStock(item)) return false;
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.supplier.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [items, onlyLow, search, categoryFilter]);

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
    const nextMovements = trimMovements([nextMov, ...movements]);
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

  const closeForms = () => {
    setActiveAction(null);
    setAddingNew(false);
    setEditing(null);
    setOpeningOpen(false);
    setDeleteBlocked(null);
  };

  const startEdit = (item: DemoInventoryItem) => {
    closeForms();
    setEditing({ id: item.id, draft: toItemDraft(item) });
    setEditError(null);
    setUnitWarning(null);
    setNotice(null);
  };

  const setDraft = (field: keyof ItemDraft) => (value: string) => {
    setEditing((current) => (current ? { ...current, draft: { ...current.draft, [field]: value } } : current));
    if (field === 'unit') setUnitWarning(null);
  };

  const handleSaveEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const original = items.find((item) => item.id === editing.id);
    if (!original) {
      setEditing(null);
      return;
    }
    const result = validateItemDraft(
      editing.draft,
      items.filter((item) => item.id !== editing.id).map((item) => item.name),
    );
    if (!result.ok) {
      setEditError(result.error);
      return;
    }
    const change = recipeUnitChange(original.unit, result.value.unit);
    const dishes = dishesUsingItem(original.id, recipes, products);
    if (change && dishes.length > 0 && !unitWarning) {
      setEditError(null);
      setUnitWarning(
        `"${original.name}" đang có trong công thức của ${dishes.length} món. Định lượng đang tính theo ${change.before}, sau khi đổi sẽ tính theo ${change.after}. Kiểm tra lại Công thức món sau khi lưu.`,
      );
      return;
    }
    const nextItems = items.map((item) =>
      item.id === original.id
        ? { ...item, ...result.value, category: result.value.category as DemoInventoryItem['category'], updatedAt: todayIso() }
        : item,
    );
    saveDemoInventory(nextItems);
    onChange(nextItems, [...movements]);
    setEditing(null);
    setUnitWarning(null);
    setNotice(`Đã lưu thông tin "${result.value.name}".`);
  };

  const requestDelete = (item: DemoInventoryItem) => {
    closeForms();
    setNotice(null);
    const dishes = dishesUsingItem(item.id, recipes, products);
    if (dishes.length > 0) {
      setDeleteBlocked({ name: item.name, dishes });
      return;
    }
    setDeleteTarget(item);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const nextItems = items.filter((item) => item.id !== deleteTarget.id);
    saveDemoInventory(nextItems);
    onChange(nextItems, [...movements]);
    setNotice(`Đã xóa "${deleteTarget.name}" khỏi kho. Lịch sử phiếu vẫn giữ.`);
    setDeleteTarget(null);
  };

  const openOpening = () => {
    const wasOpen = openingOpen;
    closeForms();
    setOpeningOpen(!wasOpen);
    setOpeningRows({});
    setOpeningError(null);
    setNotice(null);
  };

  const setOpeningCell = (id: string, field: keyof OpeningRowInput, value: string) => {
    setOpeningRows((rows) => ({
      ...rows,
      [id]: { quantity: rows[id]?.quantity ?? '', unitCostVnd: rows[id]?.unitCostVnd ?? '', [field]: value },
    }));
  };

  const handleSaveOpening = (e: FormEvent) => {
    e.preventDefault();
    const result = applyOpeningStock(items, openingRows, nowVnStamp(), todayIso(), String(Date.now()));
    if (!result.ok) {
      setOpeningError(result.error);
      return;
    }
    // Keep every slip of this save even when it is longer than the usual 50-slip history.
    const nextMovements = trimMovements(
      [...result.movements, ...movements],
      vnDayKey(),
      Math.max(MANUAL_MOVEMENT_LIMIT, result.movements.length),
    );
    saveDemoInventory(result.items);
    saveDemoStockMovements(nextMovements);
    onChange(result.items, nextMovements);
    setOpeningOpen(false);
    setOpeningRows({});
    setNotice(`Đã nhập tồn đầu kỳ cho ${result.movements.length} nguyên liệu. Không tạo khoản chi.`);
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
          <Button
            variant="secondary"
            size="md"
            leadingIcon={<ClipboardList size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={openOpening}
            aria-expanded={openingOpen}
          >
            Nhập tồn đầu kỳ
          </Button>
          <Button variant="secondary" size="md" onClick={() => openImport()} disabled={items.length === 0 || actionBusy}>
            Nhập kho{importLines.length > 0 ? ` (${importLines.length})` : ''}
          </Button>
          <Button
            variant="primary"
            size="md"
            leadingIcon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => {
              const next = !addingNew;
              closeForms();
              setAddingNew(next);
            }}
          >
            {addingNew ? 'Đóng form thêm mới' : 'Thêm nguyên liệu'}
          </Button>
        </div>
      </div>

      {notice && <Alert variant="success" title="Cập nhật kho thành công" message={notice} />}
      {actionError && <Alert variant="error" title="Chưa cập nhật kho" message={actionError} />}
      {deleteBlocked && (
        <Alert
          variant="error"
          title={`Không xóa được "${deleteBlocked.name}"`}
          message={`Đang dùng trong ${deleteBlocked.dishes.length} món: ${deleteBlocked.dishes.join(', ')}. Bỏ nguyên liệu này khỏi công thức các món trên trước.`}
        />
      )}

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
            <Badge variant={outOfStockCount > 0 ? 'error' : lowStockItems.length > 0 ? 'warning' : 'success'}>
              {outOfStockCount > 0 ? `Hết ${outOfStockCount}` : lowStockItems.length > 0 ? 'Cần nhập' : 'Ổn định'}
            </Badge>
          </div>
          <strong className="tabular-nums">{lowStockItems.length} nguyên liệu cần nhập</strong>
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
                {INVENTORY_CATEGORIES.map((category) => (
                  <option key={category} value={category}>{category}</option>
                ))}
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

      {editing && (
        <form className="dadmin-card dadmin-inline-form" onSubmit={handleSaveEdit} noValidate aria-label="Sửa nguyên liệu">
          <h2>Sửa nguyên liệu</h2>
          {editError && <Alert variant="error" title="Chưa lưu" message={editError} />}
          {unitWarning && <Alert variant="warning" title="Đổi đơn vị" message={unitWarning} />}
          <div className="dadmin-form-grid-3">
            <Input label="Tên nguyên liệu" value={editing.draft.name} maxLength={80}
              onChange={(e) => setDraft('name')(e.target.value)} required />
            <label className="dadmin-field-label">
              <span>Nhóm</span>
              <select className="dadmin-select" value={editing.draft.category}
                onChange={(e) => setDraft('category')(e.target.value)}>
                {INVENTORY_CATEGORIES.map((category) => (
                  <option key={category} value={category}>{category}</option>
                ))}
              </select>
            </label>
            <Input label="Đơn vị" value={editing.draft.unit} maxLength={16}
              onChange={(e) => setDraft('unit')(e.target.value)} required />
            <Input label="Ngưỡng tối thiểu" inputMode="decimal" value={editing.draft.minStock}
              onChange={(e) => setDraft('minStock')(e.target.value)} />
            <Input label="Ngưỡng tối đa" inputMode="decimal" value={editing.draft.maxStock}
              onChange={(e) => setDraft('maxStock')(e.target.value)} />
            <Input label="Đơn giá nhập (₫)" inputMode="numeric" value={editing.draft.lastUnitCostVnd}
              onChange={(e) => setDraft('lastUnitCostVnd')(e.target.value)} />
            <Input label="Nhà cung cấp" value={editing.draft.supplier} maxLength={80}
              onChange={(e) => setDraft('supplier')(e.target.value)} />
          </div>
          <div className="dadmin-inline-actions">
            <Button type="submit" variant="primary" size="md">
              {unitWarning ? 'Vẫn lưu đơn vị mới' : 'Lưu thay đổi'}
            </Button>
            <Button type="button" variant="secondary" size="md" onClick={() => setEditing(null)}>
              Hủy
            </Button>
          </div>
        </form>
      )}

      {openingOpen && (
        <form className="dadmin-card dadmin-inline-form" onSubmit={handleSaveOpening} noValidate aria-label="Nhập tồn đầu kỳ">
          <h2>Nhập tồn đầu kỳ</h2>
          <p className="dadmin-subtext">Cộng vào tồn và ghi phiếu nhập. Không tạo khoản chi. Bỏ trống dòng không nhập.</p>
          {openingError && <Alert variant="error" title="Chưa lưu" message={openingError} />}
          <div className="dadmin-table-wrap" role="region" aria-label="Bảng nhập tồn đầu kỳ" tabIndex={0}>
            <table className="dadmin-table dadmin-opening-table">
              <thead>
                <tr>
                  <th scope="col">Nguyên liệu</th>
                  <th scope="col" className="is-num">Tồn hiện tại</th>
                  <th scope="col">Số lượng nhập</th>
                  <th scope="col">Đơn giá (₫)</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.name}</strong>
                      <div className="dadmin-subtext">{item.category}</div>
                    </td>
                    <td className="is-num tabular-nums">{item.currentStock} {item.unit}</td>
                    <td>
                      <input className="dadmin-opening-input" inputMode="decimal" autoComplete="off"
                        aria-label={`Số lượng nhập ${item.name} (${item.unit})`}
                        value={openingRows[item.id]?.quantity ?? ''}
                        onChange={(e) => setOpeningCell(item.id, 'quantity', e.target.value)} />
                    </td>
                    <td>
                      <input className="dadmin-opening-input" inputMode="numeric" autoComplete="off"
                        aria-label={`Đơn giá ${item.name}`} placeholder={String(item.lastUnitCostVnd)}
                        value={openingRows[item.id]?.unitCostVnd ?? ''}
                        onChange={(e) => setOpeningCell(item.id, 'unitCostVnd', e.target.value)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="dadmin-inline-actions">
            <Button type="submit" variant="primary" size="md">Lưu tồn đầu kỳ</Button>
            <Button type="button" variant="secondary" size="md" onClick={() => setOpeningOpen(false)}>Hủy</Button>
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
              <select className="dadmin-select" aria-label="Lọc theo nhóm" value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="ALL">Tất cả nhóm</option>
                {INVENTORY_CATEGORIES.map((category) => (
                  <option key={category} value={category}>{category}</option>
                ))}
              </select>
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
                Cần nhập ({lowStockItems.length})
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
                {filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={4} className="dadmin-empty-text">
                      {items.length === 0
                        ? 'Chưa có nguyên liệu. Bấm Thêm nguyên liệu, hoặc nạp mẫu ở Công thức món.'
                        : 'Không có nguyên liệu khớp bộ lọc.'}
                    </td>
                  </tr>
                )}
                {filteredItems.map((item) => {
                  const pct = Math.min(100, Math.round((item.currentStock / Math.max(1, item.maxStock)) * 100));
                  const isLow = isLowStock(item);
                  const isOut = item.currentStock <= 0;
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
                          <Badge variant={isOut ? 'error' : isLow ? 'warning' : 'success'}>
                            {isOut ? 'Hết' : isLow ? 'Sắp hết' : 'Đủ tồn'}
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
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Sửa ${item.name}`}
                            title="Sửa"
                            onClick={() => startEdit(item)}
                          >
                            <Pencil size={16} strokeWidth={1.75} aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Xóa ${item.name}`}
                            title="Xóa"
                            onClick={() => requestDelete(item)}
                          >
                            <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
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
                  </strong>{' '}
                  {isAutoMovement(m) && (
                    <Badge variant="neutral">Tự trừ theo công thức · chỉ xem</Badge>
                  )}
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
      <Dialog
        open={deleteTarget !== null}
        title={deleteTarget ? `Xóa "${deleteTarget.name}"?` : 'Xóa nguyên liệu?'}
        description="Nguyên liệu bị xóa khỏi kho. Lịch sử phiếu nhập xuất vẫn giữ."
        onClose={() => setDeleteTarget(null)}
        secondaryAction={{ label: 'Hủy', onClick: () => setDeleteTarget(null) }}
        primaryAction={{ label: 'Xóa', variant: 'destructive', onClick: confirmDelete }}
      />
    </div>
  );
}
