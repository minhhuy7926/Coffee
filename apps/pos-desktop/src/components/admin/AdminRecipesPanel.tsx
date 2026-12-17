import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BookOpenCheck, ChefHat, Plus, Search, Trash2, Wand2 } from 'lucide-react';
import type { DemoInventoryItem } from '../../data/demoWorkspaceStore';
import { mergeRecipeSeed } from '../../data/inventory/recipeSeed';
import type { MenuItem } from '../../data/menu';
import {
  recipeCostVnd,
  recipeUnitFor,
  type ProductRecipe,
  type RecipeLine,
} from '../../domain/inventory/recipes';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button } from '../ui';
import './adminRecipes.css';

export interface AdminRecipesPanelProps {
  readonly products: readonly MenuItem[];
  readonly items: readonly DemoInventoryItem[];
  readonly recipes: readonly ProductRecipe[];
  readonly onChange: (nextRecipes: ProductRecipe[], nextItems?: DemoInventoryItem[]) => void;
}

interface DraftLine {
  readonly key: string;
  readonly itemId: string;
  readonly quantity: string;
}

const qtyFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 });

function toDraft(recipe: ProductRecipe | undefined): DraftLine[] {
  return (recipe?.lines ?? []).map((line, index) => ({
    key: `${line.itemId}-${index}`,
    itemId: line.itemId,
    quantity: String(line.quantity).replace('.', ','),
  }));
}

function parseQty(raw: string): number {
  const value = Number(raw.trim().replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function foodCostBadge(pct: number): 'success' | 'warning' | 'error' {
  if (pct <= 35) return 'success';
  if (pct <= 45) return 'warning';
  return 'error';
}

export function AdminRecipesPanel({ products, items, recipes, onChange }: AdminRecipesPanelProps) {
  const [search, setSearch] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(products[0]?.id ?? null);
  const [draft, setDraft] = useState<DraftLine[]>(() =>
    toDraft(recipes.find((r) => r.productId === (products[0]?.id ?? ''))),
  );
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Dữ liệu SQLite tải xong sau lần render đầu: đồng bộ lại món đang chọn nếu chưa sửa dở.
  useEffect(() => {
    if (!selectedId && products[0]) setSelectedId(products[0].id);
  }, [products, selectedId]);
  useEffect(() => {
    if (dirty || !selectedId) return;
    setDraft(toDraft(recipes.find((r) => r.productId === selectedId)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipes, selectedId]);

  const recipeById = useMemo(() => new Map(recipes.map((r) => [r.productId, r])), [recipes]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const sortedItems = useMemo(
    () => [...items].sort((a, b) => a.category.localeCompare(b.category, 'vi') || a.name.localeCompare(b.name, 'vi')),
    [items],
  );

  const configuredCount = products.filter((p) => (recipeById.get(p.id)?.lines.length ?? 0) > 0).length;
  const selected = products.find((p) => p.id === selectedId) ?? null;

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.categoryName.toLowerCase().includes(q))
      .map((p) => {
        const recipe = recipeById.get(p.id);
        const cost = recipeCostVnd(recipe, items);
        const has = (recipe?.lines.length ?? 0) > 0;
        return { product: p, has, cost, pct: p.priceVnd > 0 ? Math.round((cost / p.priceVnd) * 100) : 0 };
      })
      .filter((row) => !onlyMissing || !row.has);
  }, [items, onlyMissing, products, recipeById, search]);

  const draftLines: RecipeLine[] = draft
    .map((d) => ({ itemId: d.itemId, quantity: parseQty(d.quantity) }))
    .filter((l) => l.itemId && l.quantity > 0);
  const draftCost = recipeCostVnd({ lines: draftLines }, items);
  const draftPct = selected && selected.priceVnd > 0 ? Math.round((draftCost / selected.priceVnd) * 100) : 0;

  const selectProduct = (productId: string) => {
    if (dirty && !window.confirm('Công thức đang sửa chưa lưu. Bỏ thay đổi và chuyển món?')) return;
    setSelectedId(productId);
    setDraft(toDraft(recipeById.get(productId)));
    setDirty(false);
    setError(null);
  };

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setDraft((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setDirty(true);
  };

  const addLine = () => {
    const firstUnused = sortedItems.find((i) => !draft.some((d) => d.itemId === i.id));
    setDraft((prev) => [...prev, { key: `new-${Date.now()}`, itemId: firstUnused?.id ?? '', quantity: '' }]);
    setDirty(true);
  };

  const removeLine = (key: string) => {
    setDraft((prev) => prev.filter((l) => l.key !== key));
    setDirty(true);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const ids = draftLines.map((l) => l.itemId);
    if (new Set(ids).size !== ids.length) {
      setError('Mỗi nguyên liệu chỉ nên xuất hiện một lần trong công thức — hãy gộp định lượng lại.');
      return;
    }
    if (draft.some((d) => d.itemId && d.quantity.trim() && parseQty(d.quantity) === 0)) {
      setError('Định lượng phải là số lớn hơn 0 (ví dụ 20 hoặc 0,5).');
      return;
    }
    const next: ProductRecipe = {
      productId: selected.id,
      lines: draftLines,
      note: recipeById.get(selected.id)?.note === 'Công thức mẫu — chỉnh lại theo quán' ? 'Đã chỉnh theo quán' : recipeById.get(selected.id)?.note,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    onChange([...recipes.filter((r) => r.productId !== selected.id), next]);
    setDirty(false);
    setError(null);
    setNotice(`Đã lưu công thức "${selected.name}" (${draftLines.length} nguyên liệu, giá vốn ${formatVnd(draftCost)}).`);
  };

  const handleSeed = () => {
    const merged = mergeRecipeSeed(items, recipes);
    if (merged.addedItems === 0 && merged.addedRecipes === 0) {
      setNotice('Bộ mẫu đã có đủ: mọi món mẫu đều đã có công thức, không thêm gì mới.');
      return;
    }
    onChange(merged.recipes, merged.inventory);
    if (selected) setDraft(toDraft(merged.recipes.find((r) => r.productId === selected.id)));
    setDirty(false);
    setNotice(
      `Đã thêm ${merged.addedItems} nguyên liệu và ${merged.addedRecipes} công thức mẫu. Công thức bạn đã sửa được giữ nguyên. Nhớ nhập tồn đầu kỳ ở tab Kho nguyên liệu.`,
    );
  };

  return (
    <div className="dadmin-stack">
      <div className="dadmin-hero">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h1>Công thức món</h1>
          <Badge variant={configuredCount === products.length ? 'success' : 'warning'}>
            {configuredCount}/{products.length} món có công thức
          </Badge>
        </div>
        <Button
          variant="secondary"
          size="md"
          leadingIcon={<Wand2 size={16} strokeWidth={1.75} aria-hidden="true" />}
          onClick={handleSeed}
        >
          Nạp công thức mẫu
        </Button>
      </div>

      <p className="dadmin-recipes-intro">
        Mỗi khi đơn được thanh toán, máy tự trừ nguyên liệu trong kho theo công thức dưới đây (topping chọn kèm
        được trừ theo công thức của món topping). Khi nguyên liệu xuống dưới ngưỡng tối thiểu, màn bán hàng sẽ báo
        để nhập thêm.
      </p>

      {notice && <Alert variant="success" title="Đã cập nhật công thức" message={notice} />}

      <div className="dadmin-two-col dadmin-recipes-layout">
        <section className="dadmin-card">
          <div className="dadmin-card__head">
            <h2>Món ({rows.length})</h2>
            <div className="dadmin-inline-actions">
              <div className="dadmin-search-box dadmin-search-box--sm">
                <Search size={14} strokeWidth={1.75} aria-hidden="true" />
                <input
                  type="search"
                  placeholder="Tìm món…"
                  aria-label="Tìm món"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <Button variant={onlyMissing ? 'primary' : 'secondary'} size="sm" onClick={() => setOnlyMissing((v) => !v)}>
                Chưa có ({products.length - configuredCount})
              </Button>
            </div>
          </div>
          <div className="dadmin-table-wrap" role="region" aria-label="Danh sách món và giá vốn" tabIndex={0}>
            <table className="dadmin-table">
              <thead>
                <tr>
                  <th scope="col">Món</th>
                  <th scope="col" className="is-num">Giá bán</th>
                  <th scope="col" className="is-num">Giá vốn NL</th>
                  <th scope="col" className="is-num">% giá vốn</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ product, has, cost, pct }) => (
                  <tr
                    key={product.id}
                    className={`dadmin-recipes-row ${product.id === selectedId ? 'is-selected' : ''}`}
                    onClick={() => selectProduct(product.id)}
                  >
                    <td>
                      <button
                        type="button"
                        className="dadmin-recipes-pick"
                        aria-pressed={product.id === selectedId}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectProduct(product.id);
                        }}
                      >
                        <strong>{product.name}</strong>
                        <span className="dadmin-subtext">{product.categoryName}</span>
                      </button>
                    </td>
                    <td className="is-num tabular-nums">{formatVnd(product.priceVnd)}</td>
                    <td className="is-num tabular-nums">{has ? formatVnd(cost) : '—'}</td>
                    <td className="is-num">
                      {has ? (
                        <Badge variant={foodCostBadge(pct)}>{pct}%</Badge>
                      ) : (
                        <Badge variant="warning">Chưa có</Badge>
                      )}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="dadmin-recipes-empty">
                      {onlyMissing ? 'Món nào cũng đã có công thức.' : 'Không tìm thấy món phù hợp.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="dadmin-card dadmin-recipes-editor">
          {!selected ? (
            <div className="dadmin-recipes-empty">
              <ChefHat size={28} strokeWidth={1.5} aria-hidden="true" />
              <p>Chọn một món bên trái để xem và sửa công thức.</p>
            </div>
          ) : (
            <form onSubmit={handleSave}>
              <div className="dadmin-card__head">
                <h2>
                  <BookOpenCheck size={18} strokeWidth={1.75} aria-hidden="true" /> {selected.name}
                </h2>
                {dirty && <Badge variant="warning">Chưa lưu</Badge>}
              </div>

              {error && <Alert variant="error" title="Chưa lưu được" message={error} />}

              {items.length === 0 ? (
                <p className="dadmin-recipes-empty">
                  Kho chưa có nguyên liệu. Bấm “Nạp công thức mẫu” hoặc thêm nguyên liệu ở tab Kho nguyên liệu.
                </p>
              ) : (
                <div className="dadmin-recipes-lines">
                  {draft.length > 0 && (
                    <div className="dadmin-recipes-line dadmin-recipes-line--head" aria-hidden="true">
                      <span>Nguyên liệu</span>
                      <span>Định lượng / phần</span>
                      <span className="is-num">Giá vốn</span>
                      <span />
                    </div>
                  )}
                  {draft.length === 0 && (
                    <p className="dadmin-recipes-empty">Món này chưa có công thức nên sẽ không bị trừ kho khi bán.</p>
                  )}
                  {draft.map((line) => {
                    const item = itemById.get(line.itemId);
                    const unit = item ? recipeUnitFor(item.unit) : null;
                    const qty = parseQty(line.quantity);
                    const lineCost = item && unit ? Math.round(qty * unit.toStock * item.lastUnitCostVnd) : 0;
                    return (
                      <div key={line.key} className="dadmin-recipes-line">
                        <select
                          className="dadmin-select dadmin-recipes-line__item"
                          aria-label="Nguyên liệu"
                          value={line.itemId}
                          onChange={(e) => updateLine(line.key, { itemId: e.target.value })}
                        >
                          {!item && <option value="">— Chọn nguyên liệu —</option>}
                          {sortedItems.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name}
                            </option>
                          ))}
                        </select>
                        <span className="dadmin-recipes-qty">
                          <input
                            className="dadmin-recipes-input tabular-nums"
                            aria-label={`Định lượng${unit ? ` (${unit.unit})` : ''}`}
                            inputMode="decimal"
                            value={line.quantity}
                            placeholder="0"
                            onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                          />
                          <span className="dadmin-recipes-qty__unit">{unit?.unit ?? ''}</span>
                        </span>
                        <span className="dadmin-recipes-line__cost tabular-nums" aria-label="Giá vốn dòng">
                          {formatVnd(lineCost)}
                          {item && unit && unit.toStock !== 1 && qty > 0 && (
                            <small>
                              = {qtyFormat.format(qty * unit.toStock)} {item.unit}
                            </small>
                          )}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Bỏ ${item?.name ?? 'dòng này'}`}
                          onClick={() => removeLine(line.key)}
                        >
                          <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
                        </Button>
                      </div>
                    );
                  })}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    leadingIcon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}
                    onClick={addLine}
                  >
                    Thêm nguyên liệu
                  </Button>
                </div>
              )}

              <dl className="dadmin-recipes-summary">
                <div>
                  <dt>Giá vốn nguyên liệu / phần</dt>
                  <dd className="tabular-nums">{formatVnd(draftCost)}</dd>
                </div>
                <div>
                  <dt>Giá bán</dt>
                  <dd className="tabular-nums">{formatVnd(selected.priceVnd)}</dd>
                </div>
                <div>
                  <dt>Lãi gộp / phần</dt>
                  <dd className="tabular-nums">{formatVnd(Math.max(0, selected.priceVnd - draftCost))}</dd>
                </div>
                <div>
                  <dt>% giá vốn</dt>
                  <dd>
                    <Badge variant={foodCostBadge(draftPct)}>{draftPct}%</Badge>
                  </dd>
                </div>
              </dl>
              <p className="dadmin-subtext">
                Giá vốn tính theo đơn giá nhập gần nhất trong kho. Quán nước thường giữ khoảng 25–35%.
              </p>

              <div className="dadmin-inline-actions">
                <Button type="submit" variant="primary" size="md" disabled={!dirty}>
                  Lưu công thức
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  disabled={!dirty}
                  onClick={() => {
                    setDraft(toDraft(recipeById.get(selected.id)));
                    setDirty(false);
                    setError(null);
                  }}
                >
                  Hoàn tác
                </Button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
