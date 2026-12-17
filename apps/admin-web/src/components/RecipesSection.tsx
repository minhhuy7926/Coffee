import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, BookOpen, ChevronRight, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import {
  loadInventoryDraftConfig,
  loadMenuCatalog,
  saveInventoryIngredient,
  saveInventoryRecipe,
  type AdminInventoryStockItem,
  type InventoryDraftConfig,
  type InventoryIngredientDraft,
  type MenuCatalog,
  type MenuProduct,
} from '../api';
import { SYNTHETIC_MENU } from '../demoFixtures';
import { BottomSheet } from './BottomSheet';

interface RecipeLineDraft {
  ingredient_id: string;
  quantity: string;
}

type RecipeFilter = 'all' | 'configured' | 'missing';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const unitLabel = (unit: InventoryIngredientDraft['unit']) => (unit === 'cai' ? 'cái' : unit);

function parseMilli(raw: string, wholeOnly: boolean): number | null {
  const value = raw.trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.replace(',', '.').split('.');
  if (wholeOnly && fraction.replace(/0/g, '').length > 0) return null;
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  return Number.isSafeInteger(milli) && milli > 0 && milli <= 1_000_000_000_000 ? milli : null;
}

function estimateLineCostVnd(
  ingredient: InventoryIngredientDraft | undefined,
  quantityMilli: number,
  stockItems: readonly AdminInventoryStockItem[],
): number | null {
  if (!ingredient) return null;
  const stock = stockItems.find(
    (entry) => entry.name.trim().toLowerCase() === ingredient.name.trim().toLowerCase(),
  );
  if (!stock || stock.last_unit_cost_vnd <= 0) return null;

  const qty = quantityMilli / 1000;
  const stockUnit = stock.unit.trim().toLowerCase();
  let multiplier: number | null = null;
  if (ingredient.unit === 'g') {
    if (stockUnit === 'kg') multiplier = qty / 1000;
    else if (stockUnit === 'g' || stockUnit === 'gram') multiplier = qty;
  } else if (ingredient.unit === 'ml') {
    if (stockUnit === 'lít' || stockUnit === 'lit' || stockUnit === 'l') multiplier = qty / 1000;
    else if (stockUnit === 'ml') multiplier = qty;
  } else if (
    stockUnit === 'cái' ||
    stockUnit === 'cai' ||
    stockUnit === 'quả' ||
    stockUnit === 'qua' ||
    stockUnit === 'hộp' ||
    stockUnit === 'hop' ||
    stockUnit === 'gói' ||
    stockUnit === 'goi' ||
    stockUnit === 'hũ' ||
    stockUnit === 'hu'
  ) {
    multiplier = qty;
  }

  return multiplier === null ? null : Math.round(multiplier * stock.last_unit_cost_vnd);
}

export function RecipesSection({
  demoMode = false,
  stockItems,
}: {
  demoMode?: boolean;
  stockItems: readonly AdminInventoryStockItem[];
}) {
  const [menu, setMenu] = useState<MenuCatalog | null>(demoMode ? SYNTHETIC_MENU : null);
  const [config, setConfig] = useState<InventoryDraftConfig | null>(
    demoMode
      ? {
          ingredients: [],
          recipes: [],
          costing_status: 'NOT_READY',
          stock_status: 'NOT_CONFIGURED',
          message: '',
        }
      : null,
  );
  const [loading, setLoading] = useState(!demoMode);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<RecipeFilter>('all');

  const [selectedProduct, setSelectedProduct] = useState<MenuProduct | null>(null);
  const [variantId, setVariantId] = useState('');
  const [lines, setLines] = useState<RecipeLineDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [sheetError, setSheetError] = useState('');

  const [newIngOpen, setNewIngOpen] = useState(false);
  const [newIngName, setNewIngName] = useState('');
  const [newIngUnit, setNewIngUnit] = useState<InventoryIngredientDraft['unit']>('g');
  const [newIngBusy, setNewIngBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (demoMode) {
      setMenu(SYNTHETIC_MENU);
      setConfig({
        ingredients: [],
        recipes: [],
        costing_status: 'NOT_READY',
        stock_status: 'NOT_CONFIGURED',
        message: '',
      });
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [nextMenu, nextConfig] = await Promise.all([loadMenuCatalog(), loadInventoryDraftConfig()]);
      setMenu(nextMenu);
      setConfig(nextConfig);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể tải danh sách công thức.');
    } finally {
      setLoading(false);
    }
  }, [demoMode]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const activeIngredients = useMemo(
    () => (config?.ingredients ?? []).filter((item) => item.is_active),
    [config],
  );

  const recipeSummaryByProduct = useMemo(() => {
    const map = new Map<string, { lineCount: number; costVnd: number | null }>();
    const allLines = config?.recipes ?? [];
    const ingList = config?.ingredients ?? [];

    for (const product of menu?.products ?? []) {
      const productLines = allLines.filter((line) => line.product_id === product.id);
      const baseLines = productLines.filter((line) => line.variant_id === '');
      const costSource = baseLines.length > 0 ? baseLines : productLines;
      let totalCost: number | null = costSource.length > 0 ? 0 : null;
      if (totalCost !== null) {
        for (const line of costSource) {
          const ing = ingList.find((entry) => entry.ingredient_id === line.ingredient_id);
          const lineCost = estimateLineCostVnd(ing, line.quantity_milli, stockItems);
          if (lineCost === null) {
            totalCost = null;
            break;
          }
          totalCost += lineCost;
        }
      }
      map.set(product.id, { lineCount: productLines.length, costVnd: totalCost });
    }
    return map;
  }, [config, menu, stockItems]);

  const products = useMemo(() => menu?.products ?? [], [menu]);
  const configuredCount = useMemo(
    () => products.filter((p) => (recipeSummaryByProduct.get(p.id)?.lineCount ?? 0) > 0).length,
    [products, recipeSummaryByProduct],
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((product) => {
      const hasRecipe = (recipeSummaryByProduct.get(product.id)?.lineCount ?? 0) > 0;
      if (filter === 'configured' && !hasRecipe) return false;
      if (filter === 'missing' && hasRecipe) return false;
      if (!q) return true;
      return product.name.toLowerCase().includes(q);
    });
  }, [filter, products, recipeSummaryByProduct, search]);

  function openProductRecipe(product: MenuProduct, nextVariantId = '', source = config) {
    setSelectedProduct(product);
    setVariantId(nextVariantId);
    const matched = (source?.recipes ?? []).filter(
      (line) => line.product_id === product.id && line.variant_id === nextVariantId,
    );
    setLines(
      matched.map((line) => ({
        ingredient_id: line.ingredient_id,
        quantity: String(line.quantity_milli / 1000),
      })),
    );
    setSheetError('');
    setNewIngOpen(false);
    setNewIngName('');
  }

  function switchVariant(nextVariantId: string) {
    if (!selectedProduct) return;
    openProductRecipe(selectedProduct, nextVariantId, config);
  }

  async function handleCreateIngredient() {
    if (newIngBusy) return;
    if (demoMode) {
      setSheetError('Chế độ dữ liệu mẫu không lưu vào Cloud.');
      return;
    }
    const cleanName = newIngName.trim();
    if (!cleanName) {
      setSheetError('Nhập tên nguyên liệu cần thêm.');
      return;
    }
    setNewIngBusy(true);
    setSheetError('');
    try {
      await saveInventoryIngredient({
        name: cleanName,
        unit: newIngUnit,
        reorder_threshold_milli: 0,
        is_active: true,
      });
      const updated = await loadInventoryDraftConfig();
      setConfig(updated);
      const created = updated.ingredients.find(
        (item) => item.name.toLowerCase() === cleanName.toLowerCase() && item.unit === newIngUnit,
      );
      if (created) {
        setLines((prev) => {
          const emptyIdx = prev.findIndex((row) => !row.ingredient_id);
          if (emptyIdx >= 0) {
            return prev.map((row, i) => (i === emptyIdx ? { ...row, ingredient_id: created.ingredient_id } : row));
          }
          return [...prev, { ingredient_id: created.ingredient_id, quantity: '1' }];
        });
      }
      setNewIngOpen(false);
      setNewIngName('');
    } catch (failure) {
      setSheetError(failure instanceof Error ? failure.message : 'Không thêm được nguyên liệu.');
    } finally {
      setNewIngBusy(false);
    }
  }

  async function handleSaveRecipe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProduct || saving) return;
    if (demoMode) {
      setSheetError('Chế độ dữ liệu mẫu không lưu vào Cloud.');
      return;
    }

    const seen = new Set<string>();
    const parsed: { ingredient_id: string; quantity_milli: number }[] = [];
    for (const line of lines) {
      if (!line.ingredient_id && !line.quantity.trim()) continue;
      const ingredient = activeIngredients.find((item) => item.ingredient_id === line.ingredient_id);
      const milli = ingredient ? parseMilli(line.quantity, ingredient.unit === 'cai') : null;
      if (!ingredient || milli === null || seen.has(line.ingredient_id)) {
        setSheetError('Chọn nguyên liệu hợp lệ (không trùng) và định lượng > 0; “cái” phải là số nguyên.');
        return;
      }
      seen.add(line.ingredient_id);
      parsed.push({ ingredient_id: line.ingredient_id, quantity_milli: milli });
    }

    setSaving(true);
    setSheetError('');
    setNotice('');
    try {
      await saveInventoryRecipe(selectedProduct.id, variantId, parsed);
      const updated = await loadInventoryDraftConfig();
      setConfig(updated);
      setNotice(`Đã lưu công thức "${selectedProduct.name}".`);
      setSelectedProduct(null);
    } catch (failure) {
      setSheetError(failure instanceof Error ? failure.message : 'Không lưu được công thức.');
    } finally {
      setSaving(false);
    }
  }

  const productVariants = useMemo(
    () => (menu?.variants ?? []).filter((item) => item.product_id === selectedProduct?.id),
    [menu, selectedProduct],
  );

  const selectedVariantObj = productVariants.find((v) => v.id === variantId);
  const selectedSalePrice = selectedProduct
    ? selectedProduct.base_price_vnd + (selectedVariantObj?.price_adjustment_vnd ?? 0)
    : 0;

  const liveDraftCost = useMemo(() => {
    if (lines.length === 0) return null;
    let total = 0;
    for (const line of lines) {
      const ing = activeIngredients.find((entry) => entry.ingredient_id === line.ingredient_id);
      const milli = ing ? parseMilli(line.quantity, ing.unit === 'cai') : null;
      if (!ing || milli === null) return null;
      const cost = estimateLineCostVnd(ing, milli, stockItems);
      if (cost === null) return null;
      total += cost;
    }
    return total;
  }, [activeIngredients, lines, stockItems]);

  return (
    <div className="admin-stack">
      <div className="admin-toolbar-row">
        <label className="admin-inline-search">
          <Search size={16} strokeWidth={1.75} aria-hidden="true" />
          <input
            type="search"
            aria-label="Tìm món trong công thức"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Tìm món…"
            autoComplete="off"
          />
        </label>
        <div className="admin-inline-actions admin-recipe-filters">
          <div className="admin-menu-tabs" role="group" aria-label="Lọc công thức món">
            <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              Tất cả ({products.length})
            </button>
            <button type="button" aria-pressed={filter === 'configured'} onClick={() => setFilter('configured')}>
              Đã có ({configuredCount})
            </button>
            <button type="button" aria-pressed={filter === 'missing'} onClick={() => setFilter('missing')}>
              Chưa có ({products.length - configuredCount})
            </button>
          </div>
          <button
            type="button"
            className="admin-secondary-button admin-icon-button"
            aria-label="Làm mới công thức"
            onClick={() => void refresh()}
            disabled={loading}
          >
            <RefreshCw size={17} strokeWidth={1.75} className={loading ? 'admin-spin' : undefined} aria-hidden="true" />
          </button>
        </div>
      </div>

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
          Đang tải thực đơn &amp; công thức…
        </p>
      )}

      {!loading && !error && (
        <section className="admin-section admin-section--inset" aria-labelledby="recipes-list-heading">
          <div className="admin-section-heading">
            <h2 id="recipes-list-heading">
              <BookOpen size={18} strokeWidth={1.75} aria-hidden="true" /> Công thức món
            </h2>
            <span className="tabular-nums">{filteredProducts.length} món</span>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="admin-empty-state">
              <BookOpen size={28} strokeWidth={1.75} aria-hidden="true" />
              <strong>{products.length === 0 ? 'Chưa có món trong thực đơn' : 'Không tìm thấy món phù hợp'}</strong>
            </div>
          ) : (
            <div className="admin-ios-list">
              {filteredProducts.map((product) => {
                const summary = recipeSummaryByProduct.get(product.id);
                const count = summary?.lineCount ?? 0;
                const cost = summary?.costVnd ?? null;
                return (
                  <button
                    key={product.id}
                    type="button"
                    className="admin-ios-row"
                    onClick={() => openProductRecipe(product)}
                  >
                    <span className="admin-ios-row__main">
                      <span className="admin-ios-row__title-line">
                        <strong>{product.name}</strong>
                        <span className={count > 0 ? 'admin-state-active' : 'admin-state-hidden'}>
                          {count > 0 ? `${count} nguyên liệu` : 'Chưa có'}
                        </span>
                      </span>
                      <span className="admin-ios-row__sub tabular-nums">
                        Giá bán {money(product.base_price_vnd)}
                        {cost !== null ? ` · Vốn ~${money(cost)}` : ''}
                      </span>
                    </span>
                    <span className="admin-ios-row__chevron">
                      <span>Sửa</span>
                      <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      <BottomSheet
        open={Boolean(selectedProduct)}
        dismissible={!saving && !newIngBusy}
        title={selectedProduct?.name ?? 'Công thức món'}
        onClose={() => {
          if (!saving && !newIngBusy) setSelectedProduct(null);
        }}
      >
        {selectedProduct && (
          <form className="admin-quick-sheet-form" onSubmit={(event) => void handleSaveRecipe(event)} aria-busy={saving}>
            {productVariants.length > 0 && (
              <label htmlFor="recipe-variant-select">
                Size
                <select
                  id="recipe-variant-select"
                  value={variantId}
                  onChange={(event) => switchVariant(event.target.value)}
                  disabled={saving}
                >
                  <option value="">Mặc định</option>
                  {productVariants.map((variant) => (
                    <option key={variant.id} value={variant.id}>
                      {variant.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {lines.length === 0 && (
              <p className="admin-table-state">Chưa có định lượng cho món này.</p>
            )}

            {lines.map((line, index) => {
              const selectedIng = activeIngredients.find((entry) => entry.ingredient_id === line.ingredient_id);
              return (
                <div key={`${variantId}-${index}`} className="admin-recipe-line">
                  <select
                    aria-label={`Nguyên liệu ${index + 1}`}
                    value={line.ingredient_id}
                    onChange={(event) =>
                      setLines((old) =>
                        old.map((row, i) => (i === index ? { ...row, ingredient_id: event.target.value } : row)),
                      )
                    }
                    disabled={saving}
                  >
                    <option value="">— Chọn nguyên liệu —</option>
                    {activeIngredients.map((entry) => (
                      <option key={entry.ingredient_id} value={entry.ingredient_id}>
                        {entry.name} ({unitLabel(entry.unit)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="tabular-nums"
                    aria-label={`Định lượng ${index + 1}`}
                    placeholder="Số lượng"
                    value={line.quantity}
                    onChange={(event) =>
                      setLines((old) =>
                        old.map((row, i) => (i === index ? { ...row, quantity: event.target.value } : row)),
                      )
                    }
                    disabled={saving}
                  />
                  <span className="admin-recipe-unit">{selectedIng ? unitLabel(selectedIng.unit) : 'đv'}</span>
                  <button
                    type="button"
                    className="admin-secondary-button admin-recipe-remove"
                    aria-label={`Xóa dòng ${index + 1}`}
                    onClick={() => setLines((old) => old.filter((_, i) => i !== index))}
                    disabled={saving}
                  >
                    <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              );
            })}

            <div className="admin-inline-actions">
              <button
                type="button"
                className="admin-secondary-button admin-stock-action-btn"
                onClick={() => setLines((old) => [...old, { ingredient_id: '', quantity: '' }])}
                disabled={saving}
              >
                <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>Thêm dòng</span>
              </button>
              <button
                type="button"
                className="admin-secondary-button admin-stock-action-btn"
                onClick={() => setNewIngOpen((prev) => !prev)}
                disabled={saving}
              >
                <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>Tạo nguyên liệu</span>
              </button>
            </div>

            {newIngOpen && (
              <div className="admin-recipe-new-ing">
                <input
                  type="text"
                  aria-label="Tên nguyên liệu mới"
                  placeholder="Tên nguyên liệu (vd: Sữa đặc)"
                  value={newIngName}
                  maxLength={100}
                  onChange={(event) => setNewIngName(event.target.value)}
                  disabled={newIngBusy}
                />
                <select
                  aria-label="Đơn vị nguyên liệu mới"
                  value={newIngUnit}
                  onChange={(event) => setNewIngUnit(event.target.value as InventoryIngredientDraft['unit'])}
                  disabled={newIngBusy}
                >
                  <option value="g">g</option>
                  <option value="ml">ml</option>
                  <option value="cai">cái</option>
                </select>
                <button
                  type="button"
                  className="admin-secondary-button admin-stock-action-btn"
                  onClick={() => void handleCreateIngredient()}
                  disabled={newIngBusy || demoMode}
                >
                  {newIngBusy ? 'Đang tạo…' : 'Thêm vào danh mục'}
                </button>
              </div>
            )}

            {liveDraftCost !== null && (
              <div className="admin-recipe-cost-bar tabular-nums">
                <span>Giá bán {money(selectedSalePrice)}</span>
                <strong>Vốn ~{money(liveDraftCost)}</strong>
              </div>
            )}

            {sheetError && (
              <div className="admin-inline-error" role="alert">
                <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>{sheetError}</span>
              </div>
            )}

            <div className="admin-form-actions">
              <button
                type="button"
                className="admin-secondary-button"
                onClick={() => setSelectedProduct(null)}
                disabled={saving}
              >
                Đóng
              </button>
              <button type="submit" className="admin-primary-button" disabled={saving || demoMode}>
                {saving ? 'Đang lưu…' : 'Lưu công thức'}
              </button>
            </div>
          </form>
        )}
      </BottomSheet>
    </div>
  );
}
