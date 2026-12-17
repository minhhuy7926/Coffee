import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronRight,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  createInventoryStockItem,
  loadInventoryDraftConfig,
  loadMenuCatalog,
  saveInventoryIngredient,
  saveInventoryRecipe,
  seedInventoryRecipes,
  type AdminInventoryStockItem,
  type InventoryDraftConfig,
  type InventoryIngredientDraft,
  type MenuCatalog,
  type MenuProduct,
} from '../api';
import { SYNTHETIC_MENU } from '../demoFixtures';
import {
  normalizeVnKey,
  RECIPE_SEED_INGREDIENTS,
  RECIPE_SEED_RECIPES,
  seedRecipesFallbackViaLiveApi,
} from '../recipeSeed';
import { BottomSheet } from './BottomSheet';

interface RecipeLineDraft {
  ingredient_id: string;
  quantity: string;
}

type RecipeFilter = 'all' | 'configured' | 'missing';

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;

function stockMatchForIngredient(
  ingredient: InventoryIngredientDraft | undefined,
  stockItems: readonly AdminInventoryStockItem[],
): AdminInventoryStockItem | undefined {
  if (!ingredient) return undefined;
  const target = normalizeVnKey(ingredient.name);
  return stockItems.find((entry) => normalizeVnKey(entry.name) === target);
}

function friendlyUnitLabel(
  ingredient: InventoryIngredientDraft | undefined,
  stockItems: readonly AdminInventoryStockItem[],
): string {
  if (!ingredient) return 'đv';
  if (ingredient.unit !== 'cai') return ingredient.unit;
  const matched = stockMatchForIngredient(ingredient, stockItems);
  return matched?.unit || 'cái';
}

function costBadgeClass(pct: number): string {
  if (pct <= 35) return 'admin-state-active';
  if (pct <= 45) return 'admin-state-warning';
  return 'admin-state-danger';
}

function parseMilli(raw: string): number | null {
  const value = raw.trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.replace(',', '.').split('.');
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  return Number.isSafeInteger(milli) && milli > 0 && milli <= 1_000_000_000_000 ? milli : null;
}

function estimateLineCostVnd(
  ingredient: InventoryIngredientDraft | undefined,
  quantityMilli: number,
  stockItems: readonly AdminInventoryStockItem[],
): number | null {
  const stock = stockMatchForIngredient(ingredient, stockItems);
  if (!ingredient || !stock || stock.last_unit_cost_vnd <= 0) return null;

  const qty = quantityMilli / 1000;
  const stockUnit = normalizeVnKey(stock.unit);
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
  onStockChanged,
}: {
  demoMode?: boolean;
  stockItems: readonly AdminInventoryStockItem[];
  onStockChanged?: () => void;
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
  const [seeding, setSeeding] = useState(false);
  const [seedProgress, setSeedProgress] = useState<{ done: number; total: number } | null>(null);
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
  const [newIngCost, setNewIngCost] = useState('');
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

  const categoryNameById = useMemo(
    () => new Map((menu?.categories ?? []).map((cat) => [cat.id, cat.name])),
    [menu],
  );

  const recipeSummaryByProduct = useMemo(() => {
    const map = new Map<
      string,
      { lineCount: number; costVnd: number | null; pct: number | null; marginVnd: number | null }
    >();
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
      const pct =
        totalCost !== null && product.base_price_vnd > 0
          ? Math.round((totalCost / product.base_price_vnd) * 100)
          : null;
      const marginVnd = totalCost !== null ? product.base_price_vnd - totalCost : null;
      map.set(product.id, { lineCount: productLines.length, costVnd: totalCost, pct, marginVnd });
    }
    return map;
  }, [config, menu, stockItems]);

  const products = useMemo(() => menu?.products ?? [], [menu]);
  const configuredCount = useMemo(
    () => products.filter((p) => (recipeSummaryByProduct.get(p.id)?.lineCount ?? 0) > 0).length,
    [products, recipeSummaryByProduct],
  );

  const avgCostPct = useMemo(() => {
    const pcts: number[] = [];
    for (const p of products) {
      const summary = recipeSummaryByProduct.get(p.id);
      if (summary?.pct !== null && summary?.pct !== undefined) pcts.push(summary.pct);
    }
    if (pcts.length === 0) return null;
    return Math.round(pcts.reduce((acc, v) => acc + v, 0) / pcts.length);
  }, [products, recipeSummaryByProduct]);

  const canSeedStarter = useMemo(() => {
    if (demoMode || !config || !menu) return false;
    const ingNames = new Set(config.ingredients.map((item) => normalizeVnKey(item.name)));
    const stockNames = new Set(stockItems.map((item) => normalizeVnKey(item.name)));
    const hasMissingIngOrStock = RECIPE_SEED_INGREDIENTS.some(
      (seed) => !ingNames.has(normalizeVnKey(seed.name)) || !stockNames.has(normalizeVnKey(seed.name)),
    );
    if (hasMissingIngOrStock) return true;

    const configuredProductIds = new Set(
      config.recipes.filter((r) => r.variant_id === '').map((r) => r.product_id),
    );
    const productById = new Set(products.map((p) => p.id));
    const productByName = new Map(products.map((p) => [normalizeVnKey(p.name), p.id]));
    return RECIPE_SEED_RECIPES.some((seed) => {
      const matched = productById.has(seed.productId)
        ? seed.productId
        : productByName.get(normalizeVnKey(seed.productName));
      return Boolean(matched && !configuredProductIds.has(matched));
    });
  }, [config, demoMode, menu, products, stockItems]);

  const filteredProducts = useMemo(() => {
    const q = normalizeVnKey(search);
    return products.filter((product) => {
      const hasRecipe = (recipeSummaryByProduct.get(product.id)?.lineCount ?? 0) > 0;
      if (filter === 'configured' && !hasRecipe) return false;
      if (filter === 'missing' && hasRecipe) return false;
      if (!q) return true;
      const catName = categoryNameById.get(product.category_id) ?? '';
      return (
        normalizeVnKey(product.name).includes(q) || normalizeVnKey(catName).includes(q)
      );
    });
  }, [categoryNameById, filter, products, recipeSummaryByProduct, search]);

  async function handleSeedStarter() {
    if (seeding || demoMode || !menu || !config) return;
    setSeeding(true);
    setSeedProgress(null);
    setError('');
    setNotice('');
    try {
      let summary = await seedInventoryRecipes();
      if (summary === null) {
        summary = await seedRecipesFallbackViaLiveApi({
          products,
          stockItems,
          currentConfig: config,
          onProgress: (done, total) => setSeedProgress({ done, total }),
        });
      }
      const [nextMenu, nextConfig] = await Promise.all([loadMenuCatalog(), loadInventoryDraftConfig()]);
      setMenu(nextMenu);
      setConfig(nextConfig);
      onStockChanged?.();

      if (
        summary.added_stock_items === 0 &&
        summary.added_ingredients === 0 &&
        summary.added_recipes === 0
      ) {
        setNotice('Bộ công thức mẫu đã có đủ trên Cloud (không ghi đè công thức bạn đã sửa).');
      } else {
        setNotice(
          `Đã nạp ${Math.max(summary.added_stock_items, summary.added_ingredients)} nguyên liệu và ${summary.added_recipes} công thức mẫu (giữ nguyên món đã sửa). Nhớ nhập tồn đầu ở tab Kho.`,
        );
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không nạp được bộ công thức mẫu.');
    } finally {
      setSeeding(false);
      setSeedProgress(null);
    }
  }

  function openProductRecipe(product: MenuProduct, nextVariantId = '', source = config) {
    setSelectedProduct(product);
    setVariantId(nextVariantId);
    const matched = (source?.recipes ?? []).filter(
      (line) => line.product_id === product.id && line.variant_id === nextVariantId,
    );
    setLines(
      matched.map((line) => ({
        ingredient_id: line.ingredient_id,
        quantity: String(line.quantity_milli / 1000).replace('.', ','),
      })),
    );
    setSheetError('');
    setNewIngOpen(false);
    setNewIngName('');
    setNewIngCost('');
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
    const unitCostVnd = Math.max(0, Math.round(Number(newIngCost.replace(/[^\d]/g, '')) || 0));
    setNewIngBusy(true);
    setSheetError('');
    try {
      await saveInventoryIngredient({
        name: cleanName,
        unit: newIngUnit,
        reorder_threshold_milli: 0,
        is_active: true,
      });

      const alreadyInStock = stockItems.some(
        (entry) => normalizeVnKey(entry.name) === normalizeVnKey(cleanName),
      );
      if (!alreadyInStock) {
        const stockUnit = newIngUnit === 'g' ? 'kg' : newIngUnit === 'ml' ? 'lít' : 'cái';
        try {
          await createInventoryStockItem({
            name: cleanName,
            category: 'INGREDIENTS',
            unit: stockUnit,
            current_stock: 0,
            max_stock: 10,
            last_unit_cost_vnd: unitCostVnd,
            supplier: '',
          });
          onStockChanged?.();
        } catch {
          /* Best-effort sync to Kho; recipe ingredient creation already succeeded. */
        }
      }

      const updated = await loadInventoryDraftConfig();
      setConfig(updated);
      const created = updated.ingredients.find(
        (item) => normalizeVnKey(item.name) === normalizeVnKey(cleanName) && item.unit === newIngUnit,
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
      setNewIngCost('');
    } catch (failure) {
      setSheetError(failure instanceof Error ? failure.message : 'Không thêm được nguyên liệu.');
    } finally {
      setNewIngBusy(false);
    }
  }

  async function saveLinesForSelected(
    nextLines: readonly { ingredient_id: string; quantity_milli: number }[],
    cleared = false,
  ) {
    if (!selectedProduct || saving) return;
    if (demoMode) {
      setSheetError('Chế độ dữ liệu mẫu không lưu vào Cloud.');
      return;
    }
    setSaving(true);
    setSheetError('');
    setNotice('');
    try {
      await saveInventoryRecipe(selectedProduct.id, variantId, nextLines);
      const updated = await loadInventoryDraftConfig();
      setConfig(updated);
      setNotice(
        cleared
          ? `Đã xóa công thức "${selectedProduct.name}".`
          : `Đã lưu công thức "${selectedProduct.name}".`,
      );
      setSelectedProduct(null);
    } catch (failure) {
      setSheetError(failure instanceof Error ? failure.message : 'Không lưu được công thức.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveRecipe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProduct || saving) return;

    const seen = new Set<string>();
    const parsed: { ingredient_id: string; quantity_milli: number }[] = [];
    for (const line of lines) {
      if (!line.ingredient_id && !line.quantity.trim()) continue;
      const ingredient = activeIngredients.find((item) => item.ingredient_id === line.ingredient_id);
      const milli = ingredient ? parseMilli(line.quantity) : null;
      if (!ingredient || milli === null || seen.has(line.ingredient_id)) {
        setSheetError('Chọn nguyên liệu hợp lệ (không trùng) và định lượng > 0.');
        return;
      }
      seen.add(line.ingredient_id);
      parsed.push({ ingredient_id: line.ingredient_id, quantity_milli: milli });
    }

    await saveLinesForSelected(parsed, parsed.length === 0);
  }

  const productVariants = useMemo(
    () => (menu?.variants ?? []).filter((item) => item.product_id === selectedProduct?.id),
    [menu, selectedProduct],
  );

  const selectedVariantObj = productVariants.find((v) => v.id === variantId);
  const selectedSalePrice = selectedProduct
    ? selectedProduct.base_price_vnd + (selectedVariantObj?.price_adjustment_vnd ?? 0)
    : 0;

  const hasSavedLines = useMemo(() => {
    if (!selectedProduct || !config) return false;
    return config.recipes.some(
      (line) => line.product_id === selectedProduct.id && line.variant_id === variantId,
    );
  }, [config, selectedProduct, variantId]);

  const liveDraftCost = useMemo(() => {
    if (lines.length === 0) return null;
    let total = 0;
    for (const line of lines) {
      const ing = activeIngredients.find((entry) => entry.ingredient_id === line.ingredient_id);
      const milli = ing ? parseMilli(line.quantity) : null;
      if (!ing || milli === null) return null;
      const cost = estimateLineCostVnd(ing, milli, stockItems);
      if (cost === null) return null;
      total += cost;
    }
    return total;
  }, [activeIngredients, lines, stockItems]);

  const liveDraftPct =
    liveDraftCost !== null && selectedSalePrice > 0
      ? Math.round((liveDraftCost / selectedSalePrice) * 100)
      : null;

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
            placeholder="Tìm món hoặc nhóm…"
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
          {canSeedStarter && (
            <button
              type="button"
              className="admin-secondary-button admin-stock-action-btn"
              onClick={() => void handleSeedStarter()}
              disabled={loading || seeding}
            >
              {seeding ? (
                <Loader2 size={16} strokeWidth={1.75} className="admin-spin" aria-hidden="true" />
              ) : (
                <Wand2 size={16} strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>
                {seeding
                  ? seedProgress
                    ? `Đang nạp ${seedProgress.done}/${seedProgress.total}…`
                    : 'Đang nạp mẫu…'
                  : 'Nạp công thức mẫu'}
              </span>
            </button>
          )}
          <button
            type="button"
            className="admin-secondary-button admin-icon-button"
            aria-label="Làm mới công thức"
            onClick={() => void refresh()}
            disabled={loading || seeding}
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
        <>
          <div className="admin-compact-stats admin-compact-stats--three">
            <section className="admin-revenue-card">
              <h2>Đã có công thức</h2>
              <strong className="tabular-nums">
                {configuredCount} / {products.length}
              </strong>
            </section>
            <section className="admin-revenue-card">
              <h2>Giá vốn TB</h2>
              <strong className="tabular-nums">{avgCostPct !== null ? `${avgCostPct}%` : '—'}</strong>
            </section>
            <section className="admin-revenue-card">
              <h2>Nguyên liệu</h2>
              <strong className="tabular-nums">{activeIngredients.length}</strong>
            </section>
          </div>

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
                {products.length > 0 && canSeedStarter && (
                  <button
                    type="button"
                    className="admin-primary-button"
                    onClick={() => void handleSeedStarter()}
                    disabled={seeding}
                  >
                    <Wand2 size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>Nạp 55 công thức mẫu</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="admin-ios-list">
                {filteredProducts.map((product) => {
                  const summary = recipeSummaryByProduct.get(product.id);
                  const count = summary?.lineCount ?? 0;
                  const cost = summary?.costVnd ?? null;
                  const margin = summary?.marginVnd ?? null;
                  const pct = summary?.pct ?? null;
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
                          {pct !== null && (
                            <span className={`${costBadgeClass(pct)} tabular-nums`}>{pct}% vốn</span>
                          )}
                        </span>
                        <span className="admin-ios-row__sub tabular-nums">
                          Giá bán {money(product.base_price_vnd)}
                          {cost !== null ? ` · Vốn ~${money(cost)}` : ''}
                          {margin !== null ? ` · Lãi ~${money(margin)}` : ''}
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
        </>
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
              const unitText = friendlyUnitLabel(selectedIng, stockItems);
              const lineMilli = selectedIng ? parseMilli(line.quantity) : null;
              const lineCost =
                selectedIng && lineMilli !== null
                  ? estimateLineCostVnd(selectedIng, lineMilli, stockItems)
                  : null;
              return (
                <div key={`${variantId}-${index}`} className="admin-recipe-line-wrap">
                  <div className="admin-recipe-line">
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
                          {entry.name} ({friendlyUnitLabel(entry, stockItems)})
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
                    <span className="admin-recipe-unit">{unitText}</span>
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
                  {lineCost !== null && (
                    <span className="admin-recipe-line-cost tabular-nums">Ước tính ~{money(lineCost)}</span>
                  )}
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
                  <option value="g">g (kho kg)</option>
                  <option value="ml">ml (kho lít)</option>
                  <option value="cai">cái / quả / hũ</option>
                </select>
                <input
                  type="text"
                  inputMode="numeric"
                  className="admin-recipe-new-ing__cost tabular-nums"
                  aria-label="Đơn giá nhập tham khảo"
                  placeholder={`Đơn giá (đ/${newIngUnit === 'g' ? 'kg' : newIngUnit === 'ml' ? 'lít' : 'cái'}, tùy chọn)`}
                  value={newIngCost}
                  onChange={(event) => setNewIngCost(event.target.value)}
                  disabled={newIngBusy}
                />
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
                <div className="admin-recipe-cost-grid">
                  <span>Giá bán {money(selectedSalePrice)}</span>
                  <strong>Vốn ~{money(liveDraftCost)}</strong>
                  <span>Lãi ~{money(selectedSalePrice - liveDraftCost)}</span>
                </div>
                {liveDraftPct !== null && (
                  <span className={costBadgeClass(liveDraftPct)}>{liveDraftPct}% vốn</span>
                )}
              </div>
            )}

            {sheetError && (
              <div className="admin-inline-error" role="alert">
                <AlertTriangle size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>{sheetError}</span>
              </div>
            )}

            <div className="admin-form-actions">
              {hasSavedLines && (
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => void saveLinesForSelected([], true)}
                  disabled={saving || demoMode}
                >
                  Xóa công thức
                </button>
              )}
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
