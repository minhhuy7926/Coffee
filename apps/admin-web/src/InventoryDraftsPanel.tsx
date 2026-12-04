import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, Plus, RefreshCw } from 'lucide-react';
import {
  loadInventoryDraftConfig, loadMenuCatalog, saveInventoryIngredient, saveInventoryRecipe,
  type InventoryDraftConfig, type InventoryIngredientDraft, type MenuCatalog,
} from './api';

type RecipeLine = { ingredient_id: string; quantity: string };
const unitLabel = (unit: InventoryIngredientDraft['unit']) => unit === 'cai' ? 'cái' : unit;
const formatQty = (milli: number) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(milli / 1000);

function parseMilli(raw: string, wholeOnly: boolean): number | null {
  const value = raw.trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.replace(',', '.').split('.');
  if (wholeOnly && fraction.replace(/0/g, '').length) return null;
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  return Number.isSafeInteger(milli) && milli > 0 && milli <= 1_000_000_000_000 ? milli : null;
}

export function InventoryDraftsPanel({ demoMode = false }: { demoMode?: boolean }) {
  const [config, setConfig] = useState<InventoryDraftConfig | null>(null);
  const [menu, setMenu] = useState<MenuCatalog | null>(null);
  const [loading, setLoading] = useState(!demoMode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [unit, setUnit] = useState<InventoryIngredientDraft['unit']>('g');
  const [threshold, setThreshold] = useState('0');
  const [active, setActive] = useState(true);
  const [productId, setProductId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [lines, setLines] = useState<RecipeLine[]>([]);

  const refresh = useCallback(async () => {
    if (demoMode) return;
    setLoading(true); setError('');
    try {
      const [nextConfig, nextMenu] = await Promise.all([loadInventoryDraftConfig(), loadMenuCatalog()]);
      setConfig(nextConfig); setMenu(nextMenu);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể tải cấu hình nguyên liệu.');
    } finally { setLoading(false); }
  }, [demoMode]);
  useEffect(() => { void refresh(); }, [refresh]);

  function chooseRecipe(nextProductId: string, nextVariantId: string, source = config) {
    setProductId(nextProductId); setVariantId(nextVariantId);
    setLines((source?.recipes ?? []).filter((line) => line.product_id === nextProductId && line.variant_id === nextVariantId)
      .map((line) => ({ ingredient_id: line.ingredient_id, quantity: String(line.quantity_milli / 1000) })));
    setError(''); setNotice('');
  }

  function chooseIngredient(item: InventoryIngredientDraft) {
    setEditingId(item.ingredient_id); setName(item.name); setUnit(item.unit);
    setThreshold(String(item.reorder_threshold_milli / 1000)); setActive(item.is_active);
    setError(''); setNotice('');
  }

  async function submitIngredient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedThreshold = threshold.trim() === '0' ? 0 : parseMilli(threshold, unit === 'cai');
    if (!name.trim() || parsedThreshold === null) {
      setError('Nhập tên và ngưỡng cảnh báo hợp lệ; đơn vị “cái” phải là số nguyên.'); return;
    }
    setSaving(true); setError(''); setNotice('');
    try {
      await saveInventoryIngredient({ name: name.trim(), unit, reorder_threshold_milli: parsedThreshold, is_active: active }, editingId ?? undefined);
      setEditingId(null); setName(''); setUnit('g'); setThreshold('0'); setActive(true);
      await refresh(); setNotice('Đã lưu nguyên liệu nháp. Chưa tính tồn kho và giá vốn.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không lưu được nguyên liệu.');
    } finally { setSaving(false); }
  }

  async function submitRecipe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!productId || !lines.length) { setError('Chọn món và thêm ít nhất 1 nguyên liệu.'); return; }
    const seen = new Set<string>();
    const parsed: { ingredient_id: string; quantity_milli: number }[] = [];
    for (const line of lines) {
      const ingredient = config?.ingredients.find((item) => item.ingredient_id === line.ingredient_id && item.is_active);
      const milli = parseMilli(line.quantity, ingredient?.unit === 'cai');
      if (!ingredient || milli === null || seen.has(line.ingredient_id)) {
        setError('Mỗi nguyên liệu đang bật chỉ được xuất hiện 1 lần; định lượng phải lớn hơn 0.'); return;
      }
      seen.add(line.ingredient_id); parsed.push({ ingredient_id: line.ingredient_id, quantity_milli: milli });
    }
    setSaving(true); setError(''); setNotice('');
    try {
      await saveInventoryRecipe(productId, variantId, parsed);
      const next = await loadInventoryDraftConfig(); setConfig(next);
      chooseRecipe(productId, variantId, next);
      setNotice('Đã lưu công thức nháp. Hệ thống chưa trừ kho hoặc tính COGS.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không lưu được công thức.');
    } finally { setSaving(false); }
  }

  const variants = (menu?.variants ?? []).filter((item) => item.product_id === productId);
  const availableIngredients = (config?.ingredients ?? []).filter((item) => item.is_active);

  return (
    <section className="admin-section inventory-drafts-panel" aria-labelledby="inventory-drafts-heading">
      <div className="admin-section-heading">
        <h2 id="inventory-drafts-heading">Nguyên liệu & công thức nháp</h2>
        <button type="button" className="admin-secondary-button" onClick={() => void refresh()} disabled={loading || saving || demoMode}>
          <RefreshCw size={16} aria-hidden="true" /> Tải lại
        </button>
      </div>
      <div className="admin-notice" role="status">
        <AlertTriangle size={18} aria-hidden="true" />
        <div><strong>Công thức chưa có hiệu lực</strong><p>Cần nhập tồn đầu kỳ, giá nhập, hao hụt và công thức đầy đủ trước khi bật trừ kho theo đơn bán.</p></div>
      </div>
      {demoMode && <p className="admin-table-state">Chế độ xem mẫu chỉ hiển thị dữ liệu minh họa. Đăng nhập Quản trị để lưu cấu hình.</p>}
      {loading && <p role="status" className="admin-table-state">Đang tải cấu hình…</p>}
      {error && <p role="alert" className="admin-form-error">{error}</p>}
      {notice && <p role="status" aria-live="polite">{notice}</p>}
      {!demoMode && config && menu && (
        <div className="inventory-drafts-grid">
          <div>
            <h3>Danh mục nguyên liệu</h3>
            {config.ingredients.length === 0 ? <p>Chưa có nguyên liệu. Thêm nguyên liệu đầu tiên ở biểu mẫu dưới đây.</p> : (
              <div className="admin-table-scroll"><table className="admin-menu-table">
                <thead><tr><th scope="col">Nguyên liệu</th><th scope="col">Đơn vị</th><th scope="col">Ngưỡng</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead>
                <tbody>{config.ingredients.map((item) => <tr key={item.ingredient_id}>
                  <td><strong>{item.name}</strong></td><td data-label="Đơn vị">{unitLabel(item.unit)}</td>
                  <td data-label="Ngưỡng" className="tabular-nums">{formatQty(item.reorder_threshold_milli)} {unitLabel(item.unit)}</td>
                  <td data-label="Trạng thái">{item.is_active ? 'Đang bật' : 'Tạm ẩn'}</td>
                  <td data-label="Thao tác"><button type="button" className="admin-secondary-button" onClick={() => chooseIngredient(item)}>Sửa</button></td>
                </tr>)}</tbody>
              </table></div>
            )}
            <form onSubmit={(event) => void submitIngredient(event)} className="inventory-drafts-form">
              <h3>{editingId ? 'Sửa nguyên liệu' : 'Thêm nguyên liệu'}</h3>
              <div className="admin-form-grid">
                <div><label htmlFor="draft-ingredient-name">Tên nguyên liệu</label><input id="draft-ingredient-name" name="ingredient_name" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required /></div>
                <div><label htmlFor="draft-ingredient-unit">Đơn vị chuẩn</label><select id="draft-ingredient-unit" name="ingredient_unit" value={unit} onChange={(e) => setUnit(e.target.value as InventoryIngredientDraft['unit'])}><option value="g">g</option><option value="ml">ml</option><option value="cai">cái</option></select></div>
                <div><label htmlFor="draft-ingredient-threshold">Cảnh báo khi dưới</label><input id="draft-ingredient-threshold" name="reorder_threshold" inputMode="decimal" autoComplete="off" value={threshold} onChange={(e) => setThreshold(e.target.value)} required /></div>
                <div><label className="inventory-drafts-check"><input type="checkbox" name="ingredient_active" checked={active} onChange={(e) => setActive(e.target.checked)} /> Đang sử dụng</label></div>
              </div>
              <div className="admin-form-actions">
                {editingId && <button type="button" className="admin-secondary-button" onClick={() => { setEditingId(null); setName(''); setThreshold('0'); setUnit('g'); setActive(true); }}>Hủy sửa</button>}
                <button type="submit" className="admin-primary-button" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu nguyên liệu nháp'}</button>
              </div>
            </form>
          </div>
          <div>
            <h3>Công thức theo món và size</h3>
            <form onSubmit={(event) => void submitRecipe(event)} className="inventory-drafts-form">
              <div className="admin-form-grid">
                <div><label htmlFor="draft-recipe-product">Món</label><select id="draft-recipe-product" name="recipe_product" value={productId} onChange={(e) => chooseRecipe(e.target.value, '')}><option value="">— Chọn món —</option>{menu.products.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
                <div><label htmlFor="draft-recipe-variant">Size</label><select id="draft-recipe-variant" name="recipe_variant" value={variantId} onChange={(e) => chooseRecipe(productId, e.target.value)} disabled={!productId}><option value="">Mặc định / không có size</option>{variants.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
              </div>
              {lines.map((line, index) => {
                const item = config.ingredients.find((entry) => entry.ingredient_id === line.ingredient_id);
                return <div className="inventory-drafts-line" key={index}>
                  <label>Nguyên liệu <select name={`recipe_ingredient_${index}`} value={line.ingredient_id} onChange={(e) => setLines((old) => old.map((row, i) => i === index ? { ...row, ingredient_id: e.target.value } : row))}><option value="">— Chọn —</option>{availableIngredients.map((entry) => <option key={entry.ingredient_id} value={entry.ingredient_id}>{entry.name} ({unitLabel(entry.unit)})</option>)}</select></label>
                  <label>Định lượng ({item ? unitLabel(item.unit) : 'đơn vị'}) <input name={`recipe_quantity_${index}`} inputMode="decimal" autoComplete="off" value={line.quantity} onChange={(e) => setLines((old) => old.map((row, i) => i === index ? { ...row, quantity: e.target.value } : row))} /></label>
                  <button type="button" className="admin-secondary-button" aria-label={`Bỏ dòng nguyên liệu ${index + 1}`} onClick={() => setLines((old) => old.filter((_, i) => i !== index))}>Bỏ dòng</button>
                </div>;
              })}
              <div className="admin-form-actions">
                <button type="button" className="admin-secondary-button" disabled={!productId || availableIngredients.length === 0 || saving} onClick={() => setLines((old) => [...old, { ingredient_id: '', quantity: '' }])}><Plus size={16} aria-hidden="true" /> Thêm nguyên liệu</button>
                <button type="submit" className="admin-primary-button" disabled={!productId || lines.length === 0 || saving}>{saving ? 'Đang lưu…' : 'Lưu công thức nháp'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
