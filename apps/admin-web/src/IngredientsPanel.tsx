import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Package,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  createInventoryStockItem,
  loadInventoryStock,
  recordInventoryStockMovement,
  type AdminInventoryStockItem,
  type AdminInventoryStockMovement,
} from './api';
import { BottomSheet } from './components/BottomSheet';
import { RecipesSection } from './components/RecipesSection';
import { SYNTHETIC_INVENTORY_STOCK } from './demoFixtures';
import { isLowStock, stockPercent } from './inventoryStock';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;

const formatTime = (epoch: number | null | undefined) =>
  !epoch
    ? '—'
    : new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(epoch * 1000);

const MOVEMENT_LABEL: Record<AdminInventoryStockMovement['kind'], string> = {
  IMPORT: 'Nhập kho',
  USAGE: 'Xuất dùng',
  WASTE: 'Hao hụt',
};

export function IngredientsPanel({
  demoMode = false,
  initialOnlyLow = false,
  initialView = 'all',
}: {
  demoMode?: boolean;
  initialOnlyLow?: boolean;
  initialView?: 'all' | 'recipes';
}) {
  const [items, setItems] = useState<readonly AdminInventoryStockItem[]>(
    demoMode ? SYNTHETIC_INVENTORY_STOCK.items : [],
  );
  const [movements, setMovements] = useState<readonly AdminInventoryStockMovement[]>(
    demoMode ? SYNTHETIC_INVENTORY_STOCK.movements : [],
  );
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'all' | 'low' | 'recipes'>(
    initialView === 'recipes' ? 'recipes' : initialOnlyLow ? 'low' : 'all',
  );

  useEffect(() => {
    setViewMode(initialView === 'recipes' ? 'recipes' : initialOnlyLow ? 'low' : 'all');
  }, [initialOnlyLow, initialView]);

  const [addingOpen, setAddingOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<'INGREDIENTS' | 'SUPPLIES'>('INGREDIENTS');
  const [newUnit, setNewUnit] = useState('kg');
  const [newCurrent, setNewCurrent] = useState('10');
  const [newMax, setNewMax] = useState('20');
  const [newCost, setNewCost] = useState('120000');
  const [newSupplier, setNewSupplier] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState('');

  const [activeAction, setActiveAction] = useState<{
    item: AdminInventoryStockItem;
    kind: 'IMPORT' | 'USAGE' | 'WASTE';
  } | null>(null);
  const [actionQty, setActionQty] = useState('5');
  const [actionCost, setActionCost] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const movementIdempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  const refresh = useCallback(async () => {
    if (demoMode) {
      setItems(SYNTHETIC_INVENTORY_STOCK.items);
      setMovements(SYNTHETIC_INVENTORY_STOCK.movements);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await loadInventoryStock();
      setItems(result.items);
      setMovements(result.movements);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể tải dữ liệu kho nguyên liệu.');
    } finally {
      setLoading(false);
    }
  }, [demoMode]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const lowStockCount = useMemo(
    () => items.filter((item) => isLowStock(item.current_stock, item.max_stock)).length,
    [items],
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      const low = isLowStock(item.current_stock, item.max_stock);
      if (viewMode === 'low' && !low) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.unit.toLowerCase().includes(q) ||
        item.supplier.toLowerCase().includes(q)
      );
    });
  }, [items, search, viewMode]);

  const estimatedTotalVnd = useMemo(
    () =>
      items.reduce(
        (sum, item) => sum + Math.round(item.current_stock * item.last_unit_cost_vnd),
        0,
      ),
    [items],
  );

  function openMovement(item: AdminInventoryStockItem, kind: 'IMPORT' | 'USAGE' | 'WASTE') {
    setActiveAction({ item, kind });
    setActionQty(kind === 'IMPORT' ? '5' : '1');
    setActionCost(String(item.last_unit_cost_vnd));
    setActionNote(
      kind === 'IMPORT' ? 'Nhập kho bổ sung' : kind === 'WASTE' ? 'Hao hụt / hết hạn' : 'Xuất pha chế',
    );
    setActionError('');
    setNotice('');
    movementIdempotencyRef.current = null;
  }

  async function handleCreateItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (addBusy) return;
    if (demoMode) {
      setAddError('Chế độ dữ liệu mẫu không lưu vào Cloud.');
      return;
    }
    const name = newName.trim();
    const unit = newUnit.trim();
    const currentStock = Number(newCurrent.replace(',', '.'));
    const maxStock = Number(newMax.replace(',', '.'));
    const unitCost = Math.max(0, Math.round(Number(newCost.replace(/[^\d]/g, '')) || 0));
    if (!name || !unit || !Number.isFinite(currentStock) || currentStock < 0 || !Number.isFinite(maxStock) || maxStock <= 0) {
      setAddError('Nhập tên, đơn vị, tồn hiện tại (>= 0) và mức tối đa (> 0).');
      return;
    }
    setAddBusy(true);
    setAddError('');
    setNotice('');
    try {
      const created = await createInventoryStockItem({
        name,
        category: newCategory,
        unit,
        current_stock: currentStock,
        max_stock: maxStock,
        last_unit_cost_vnd: unitCost,
        supplier: newSupplier.trim(),
      });
      setItems((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'vi')));
      setAddingOpen(false);
      setNewName('');
      setNewSupplier('');
      setNotice(`Đã thêm "${created.name}" vào kho Cloud.`);
    } catch (failure) {
      setAddError(failure instanceof Error ? failure.message : 'Không thêm được nguyên liệu.');
    } finally {
      setAddBusy(false);
    }
  }

  async function handleSubmitMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeAction || actionBusy) return;
    if (demoMode) {
      setActionError('Chế độ dữ liệu mẫu không ghi lên Cloud/Sheet.');
      return;
    }
    const qty = Number(actionQty.replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0) {
      setActionError('Nhập số lượng lớn hơn 0.');
      return;
    }
    const unitCost =
      activeAction.kind === 'IMPORT'
        ? Math.max(0, Math.round(Number(actionCost.replace(/[^\d]/g, '')) || 0))
        : activeAction.item.last_unit_cost_vnd;
    const noteText = actionNote.trim();
    const signature = JSON.stringify({
      itemId: activeAction.item.item_id,
      kind: activeAction.kind,
      qty,
      unitCost,
      note: noteText,
    });
    if (!movementIdempotencyRef.current || movementIdempotencyRef.current.signature !== signature) {
      movementIdempotencyRef.current = { signature, key: crypto.randomUUID() };
    }

    setActionBusy(true);
    setActionError('');
    setNotice('');
    try {
      const result = await recordInventoryStockMovement(activeAction.item.item_id, {
        kind: activeAction.kind,
        quantity: qty,
        unit_cost_vnd: activeAction.kind === 'IMPORT' ? unitCost : undefined,
        note: noteText,
        idempotency_key: movementIdempotencyRef.current.key,
      });
      movementIdempotencyRef.current = null;
      setItems((prev) =>
        prev.map((item) => (item.item_id === result.item.item_id ? result.item : item)),
      );
      if (result.status !== 'duplicate') {
        setMovements((prev) => [result.movement, ...prev].slice(0, 50));
      }
      const totalVnd = Math.round(qty * unitCost);
      setNotice(
        activeAction.kind === 'IMPORT' && totalVnd > 0
          ? result.status === 'duplicate'
            ? `Phiếu nhập "${activeAction.item.name}" đã được ghi trước đó (${result.sheet_range ?? 'demochitieu'}), không ghi trùng.`
            : `Đã nhập ${qty} ${activeAction.item.unit} "${activeAction.item.name}" (${money(totalVnd)}) và ghi lên Google Sheet.`
          : `Đã ghi ${MOVEMENT_LABEL[activeAction.kind].toLowerCase()} ${qty} ${activeAction.item.unit} "${activeAction.item.name}".`,
      );
      setActiveAction(null);
    } catch (failure) {
      setActionError(
        failure instanceof Error ? failure.message : 'Chưa ghi được biến động kho. Tồn kho chưa thay đổi.',
      );
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="admin-stack">
      {initialView !== 'recipes' && <div className="admin-toolbar-row">
        <div className="admin-menu-tabs" role="group" aria-label="Lọc tồn kho">
          <button type="button" aria-pressed={viewMode === 'all'} onClick={() => setViewMode('all')}>
            Tất cả ({items.length})
          </button>
          <button type="button" aria-pressed={viewMode === 'low'} onClick={() => setViewMode('low')}>
            Sắp hết (&lt; 20%) ({lowStockCount})
          </button>
          <button type="button" aria-pressed={viewMode === 'recipes'} onClick={() => setViewMode('recipes')}>
            Công thức
          </button>
        </div>
        {viewMode !== 'recipes' && (
          <>
            <label className="admin-inline-search">
              <Search size={16} strokeWidth={1.75} aria-hidden="true" />
              <input
                type="search"
                aria-label="Tìm nguyên liệu trong kho"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Tìm nguyên liệu…"
                autoComplete="off"
              />
            </label>
            <div className="admin-inline-actions">
              <button
                type="button"
                className="admin-secondary-button admin-icon-button"
                aria-label="Làm mới kho nguyên liệu"
                onClick={() => void refresh()}
                disabled={loading}
              >
                <RefreshCw size={17} strokeWidth={1.75} className={loading ? 'admin-spin' : undefined} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="admin-primary-button"
                onClick={() => {
                  setAddingOpen(true);
                  setAddError('');
                  setNotice('');
                }}
              >
                <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>Thêm nguyên liệu</span>
              </button>
            </div>
          </>
        )}
      </div>}

      {viewMode === 'recipes' ? (
        <>
          {error && (
            <div className="admin-inline-error" role="alert">
              <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>Không tải được tồn kho để tính giá vốn: {error}</span>
            </div>
          )}
          <RecipesSection demoMode={demoMode} stockItems={items} onStockChanged={() => void refresh()} />
        </>
      ) : (
        <>
          {notice && (
            <p className="admin-inline-success" role="status" aria-live="polite">
              {notice}
            </p>
          )}
          {error && (
            <div className="admin-inline-error" role="alert">
              <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          {loading && (
            <p className="admin-table-state" role="status" aria-busy="true">
              Đang tải kho nguyên liệu…
            </p>
          )}

          {!loading && (
            <>
              <div className="admin-compact-stats admin-compact-stats--three">
                <section className="admin-revenue-card">
                  <h2>Mặt hàng</h2>
                  <strong className="tabular-nums">{items.length}</strong>
                </section>
                <section className="admin-revenue-card">
                  <h2>Sắp hết (&lt; 20%)</h2>
                  <strong className={`tabular-nums ${lowStockCount > 0 ? 'admin-text-danger' : ''}`}>
                    {lowStockCount}
                  </strong>
                </section>
                <section className="admin-revenue-card">
                  <h2>Giá trị tồn</h2>
                  <strong className="tabular-nums">{money(estimatedTotalVnd)}</strong>
                </section>
              </div>

              <section
                className={`admin-section ${filteredItems.length > 0 ? 'admin-section--inset' : ''}`}
                aria-labelledby="inventory-stock-heading"
              >
                <div className="admin-section-heading">
                  <h2 id="inventory-stock-heading">
                    <Package size={18} strokeWidth={1.75} aria-hidden="true" /> Danh sách tồn kho
                  </h2>
                  <span className="tabular-nums">{filteredItems.length} mặt hàng</span>
                </div>

                {filteredItems.length === 0 ? (
                  <div className="admin-empty-state">
                    <Package size={28} strokeWidth={1.75} aria-hidden="true" />
                    <strong>{items.length === 0 ? 'Chưa có nguyên liệu trong kho' : 'Không có mặt hàng phù hợp'}</strong>
                  </div>
                ) : (
                  <div className="admin-ios-list">
                    {filteredItems.map((item) => {
                      const low = isLowStock(item.current_stock, item.max_stock);
                      const pct = stockPercent(item.current_stock, item.max_stock);
                      return (
                        <div key={item.item_id} className="admin-ios-row admin-ios-row--static admin-stock-row">
                          <div className="admin-ios-row__main">
                            <div className="admin-ios-row__title-line">
                              <strong>{item.name}</strong>
                              <span className={low ? 'admin-state-danger' : 'admin-state-active'}>
                                {low ? 'Sắp hết' : 'Đủ dùng'}
                              </span>
                            </div>
                            <div className="admin-ios-row__sub admin-ios-row__sub--block">
                              <span className="tabular-nums">
                                Còn {item.current_stock} / {item.max_stock} {item.unit} ({pct}%)
                              </span>
                              <span className="tabular-nums">
                                {item.category === 'SUPPLIES' ? 'Đồ dùng' : 'Nguyên liệu'} · Giá gần nhất {money(item.last_unit_cost_vnd)}
                                {item.supplier ? ` · ${item.supplier}` : ''}
                              </span>
                            </div>
                          </div>
                          <div className="admin-stock-row__actions">
                            <button
                              type="button"
                              className="admin-primary-button admin-stock-action-btn"
                              onClick={() => openMovement(item, 'IMPORT')}
                            >
                              <ArrowDownLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                              <span>Nhập kho</span>
                            </button>
                            <button
                              type="button"
                              className="admin-secondary-button admin-stock-action-btn"
                              onClick={() => openMovement(item, 'USAGE')}
                            >
                              <ArrowUpRight size={15} strokeWidth={1.75} aria-hidden="true" />
                              <span>Xuất dùng</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section
                className={`admin-section ${movements.length > 0 ? 'admin-section--inset' : ''}`}
                aria-labelledby="inventory-movements-heading"
              >
                <div className="admin-section-heading">
                  <h2 id="inventory-movements-heading">Biến động kho gần đây</h2>
                  <span className="tabular-nums">{movements.length} phiếu</span>
                </div>
                {movements.length === 0 ? (
                  <p className="admin-table-state">Chưa có phiếu nhập hoặc xuất kho.</p>
                ) : (
                  <div className="admin-ios-list">
                    {movements.slice(0, 15).map((mov) => (
                      <div key={mov.movement_id} className="admin-ios-row admin-ios-row--static">
                        <div className="admin-ios-row__main">
                          <div className="admin-ios-row__title-line">
                            <strong>
                              {mov.item_name || 'Nguyên liệu'} · {MOVEMENT_LABEL[mov.kind]}
                            </strong>
                            {mov.sheet_updated_range && <span className="admin-state-active">Đã ghi Sheet</span>}
                          </div>
                          <div className="admin-ios-row__sub admin-ios-row__sub--block">
                            <span className="tabular-nums">
                              {mov.kind === 'IMPORT' ? '+' : '−'}
                              {mov.quantity} {mov.unit || ''} · {formatTime(mov.created_at_epoch)}
                            </span>
                            {mov.note && <span>{mov.note}</span>}
                          </div>
                        </div>
                        <div className="admin-ios-row__aside">
                          <strong className="tabular-nums">
                            {mov.total_vnd > 0 ? money(mov.total_vnd) : 'Không phát sinh tiền'}
                          </strong>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}

      <BottomSheet
        open={addingOpen}
        dismissible={!addBusy}
        title="Thêm nguyên liệu"
        onClose={() => {
          if (!addBusy) setAddingOpen(false);
        }}
      >
        <form className="admin-cloud-setup-form" onSubmit={(event) => void handleCreateItem(event)} aria-busy={addBusy}>
          <div className="admin-form-grid">
            <div>
              <label htmlFor="inv-new-name">Tên nguyên liệu</label>
              <input
                id="inv-new-name"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="vd: Sữa tươi thanh trùng"
                maxLength={120}
                disabled={addBusy}
                required
              />
            </div>
            <div>
              <label htmlFor="inv-new-category">Nhóm (khi ghi Sheet)</label>
              <select
                id="inv-new-category"
                value={newCategory}
                onChange={(event) => setNewCategory(event.target.value as 'INGREDIENTS' | 'SUPPLIES')}
                disabled={addBusy}
              >
                <option value="INGREDIENTS">Nguyên liệu</option>
                <option value="SUPPLIES">Đồ dùng</option>
              </select>
            </div>
            <div>
              <label htmlFor="inv-new-unit">Đơn vị</label>
              <input
                id="inv-new-unit"
                value={newUnit}
                onChange={(event) => setNewUnit(event.target.value)}
                placeholder="kg, hộp, cái…"
                maxLength={30}
                disabled={addBusy}
                required
              />
            </div>
            <div>
              <label htmlFor="inv-new-current">Tồn hiện tại</label>
              <input
                id="inv-new-current"
                inputMode="decimal"
                className="tabular-nums"
                value={newCurrent}
                onChange={(event) => setNewCurrent(event.target.value)}
                disabled={addBusy}
                required
              />
            </div>
            <div>
              <label htmlFor="inv-new-max">Mức tối đa</label>
              <input
                id="inv-new-max"
                inputMode="decimal"
                className="tabular-nums"
                value={newMax}
                onChange={(event) => setNewMax(event.target.value)}
                disabled={addBusy}
                required
              />
            </div>
            <div>
              <label htmlFor="inv-new-cost">Đơn giá gần nhất (₫)</label>
              <input
                id="inv-new-cost"
                inputMode="numeric"
                className="tabular-nums"
                value={newCost}
                onChange={(event) => setNewCost(event.target.value)}
                disabled={addBusy}
              />
            </div>
            <div>
              <label htmlFor="inv-new-supplier">Nhà cung cấp (tùy chọn)</label>
              <input
                id="inv-new-supplier"
                value={newSupplier}
                onChange={(event) => setNewSupplier(event.target.value)}
                maxLength={120}
                disabled={addBusy}
              />
            </div>
          </div>
          {addError && <p role="alert" className="admin-form-error">{addError}</p>}
          <div className="admin-setup-actions">
            <button type="button" className="admin-secondary-button" disabled={addBusy} onClick={() => setAddingOpen(false)}>
              Hủy
            </button>
            <button type="submit" className="admin-primary-button" disabled={addBusy} aria-busy={addBusy}>
              {addBusy ? 'Đang lưu…' : 'Lưu nguyên liệu'}
            </button>
          </div>
        </form>
      </BottomSheet>

      <BottomSheet
        open={Boolean(activeAction)}
        dismissible={!actionBusy}
        title={
          activeAction
            ? `${activeAction.kind === 'IMPORT' ? 'Nhập kho' : 'Xuất kho'}: ${activeAction.item.name}`
            : ''
        }
        subtitle={
          activeAction
            ? `Hiện còn ${activeAction.item.current_stock} / ${activeAction.item.max_stock} ${activeAction.item.unit}`
            : undefined
        }
        onClose={() => {
          if (!actionBusy) setActiveAction(null);
        }}
      >
        {activeAction && (
          <form className="admin-cloud-setup-form" onSubmit={(event) => void handleSubmitMovement(event)} aria-busy={actionBusy}>
            {activeAction.kind !== 'IMPORT' && (
              <div className="admin-menu-tabs" role="group" aria-label="Loại xuất kho">
                <button
                  type="button"
                  aria-pressed={activeAction.kind === 'USAGE'}
                  onClick={() => setActiveAction({ item: activeAction.item, kind: 'USAGE' })}
                  disabled={actionBusy}
                >
                  Xuất dùng
                </button>
                <button
                  type="button"
                  aria-pressed={activeAction.kind === 'WASTE'}
                  onClick={() => setActiveAction({ item: activeAction.item, kind: 'WASTE' })}
                  disabled={actionBusy}
                >
                  Hao hụt
                </button>
              </div>
            )}
            <div className="admin-form-grid">
              <div>
                <label htmlFor="inv-mov-qty">Số lượng ({activeAction.item.unit})</label>
                <input
                  id="inv-mov-qty"
                  inputMode="decimal"
                  className="tabular-nums"
                  value={actionQty}
                  onChange={(event) => setActionQty(event.target.value)}
                  disabled={actionBusy}
                  required
                />
              </div>
              {activeAction.kind === 'IMPORT' && (
                <div>
                  <label htmlFor="inv-mov-cost">Đơn giá (₫/{activeAction.item.unit})</label>
                  <input
                    id="inv-mov-cost"
                    inputMode="numeric"
                    className="tabular-nums"
                    value={actionCost}
                    onChange={(event) => setActionCost(event.target.value)}
                    disabled={actionBusy}
                  />
                </div>
              )}
              <div>
                <label htmlFor="inv-mov-note">Ghi chú</label>
                <input
                  id="inv-mov-note"
                  value={actionNote}
                  onChange={(event) => setActionNote(event.target.value)}
                  maxLength={240}
                  disabled={actionBusy}
                />
              </div>
            </div>
            {activeAction.kind === 'IMPORT' && (
              <p className="admin-field-hint tabular-nums">
                Thành tiền:{' '}
                {money(
                  Math.max(
                    0,
                    Math.round(
                      (Number(actionQty.replace(',', '.')) || 0) *
                        (Number(actionCost.replace(/[^\d]/g, '')) || 0),
                    ),
                  ),
                )}
                . Nhập kho có giá tiền sẽ ghi vào Sheet demochitieu trước khi cập nhật tồn kho.
              </p>
            )}
            {actionError && <p role="alert" className="admin-form-error">{actionError}</p>}
            <div className="admin-setup-actions">
              <button
                type="button"
                className="admin-secondary-button"
                disabled={actionBusy}
                onClick={() => setActiveAction(null)}
              >
                Hủy
              </button>
              <button type="submit" className="admin-primary-button" disabled={actionBusy} aria-busy={actionBusy}>
                {actionBusy
                  ? 'Đang ghi…'
                  : activeAction.kind === 'IMPORT'
                    ? 'Xác nhận nhập kho'
                    : 'Xác nhận xuất'}
              </button>
            </div>
          </form>
        )}
      </BottomSheet>
    </div>
  );
}
