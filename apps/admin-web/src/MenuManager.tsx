import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Plus, RefreshCw } from 'lucide-react';
import { loadMenuCatalog, publishMenuRevision, type MenuCatalog, type MenuCategory, type MenuProduct, type MenuVariant } from './api';

type Kind = 'product' | 'category' | 'variant';
type Filter = 'all' | 'visible' | 'hidden';
type Draft = { kind: Kind; id: string; name: string; category_id: string; product_id: string;
  price: string; image_path: string; is_active: boolean; is_available: boolean; sort_order: string };

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const idPattern = /^[a-z][a-z0-9_]{0,63}$/;
const imagePattern = /^images\/[a-z0-9_]+\/[a-z0-9_]+\.jpg$/;

function emptyDraft(kind: Kind): Draft {
  return { kind, id: '', name: '', category_id: '', product_id: '', price: '', image_path: '',
    is_active: true, is_available: true, sort_order: '0' };
}

function toDraft(kind: Kind, value: MenuCategory | MenuProduct | MenuVariant): Draft {
  if (kind === 'category') {
    const item = value as MenuCategory;
    return { ...emptyDraft(kind), id: item.id, name: item.name, is_active: item.is_active, sort_order: String(item.sort_order) };
  }
  if (kind === 'product') {
    const item = value as MenuProduct;
    return { ...emptyDraft(kind), id: item.id, name: item.name, category_id: item.category_id,
      price: String(item.base_price_vnd), image_path: item.image_path, is_active: item.is_active,
      is_available: item.is_available, sort_order: String(item.sort_order) };
  }
  const item = value as MenuVariant;
  return { ...emptyDraft(kind), id: item.id, name: item.name, product_id: item.product_id,
    price: String(item.price_adjustment_vnd), is_active: item.is_active };
}

export function MenuManager() {
  const [catalog, setCatalog] = useState<MenuCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [kind, setKind] = useState<Kind>('product');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true); setError('');
    try { setCatalog(await loadMenuCatalog()); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Không thể tải thực đơn.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const rows = useMemo(() => {
    const source = kind === 'product' ? catalog?.products : kind === 'category' ? catalog?.categories : catalog?.variants;
    return (source ?? []).filter((item) => {
      const matchesText = `${item.id} ${item.name}`.toLocaleLowerCase('vi-VN').includes(query.trim().toLocaleLowerCase('vi-VN'));
      const matchesFilter = filter === 'all' || (filter === 'visible' ? item.is_active : !item.is_active);
      return matchesText && matchesFilter;
    });
  }, [catalog, kind, query, filter]);

  function changeKind(next: Kind) {
    setKind(next); setDraft(null); setError(''); setNotice(''); setQuery(''); setFilter('all');
  }
  function update<K extends keyof Draft>(key: K, value: Draft[K]) { setDraft((current) => current ? { ...current, [key]: value } : current); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!catalog || !draft || saving) return;
    setError(''); setNotice('');
    if (!idPattern.test(draft.id) || !draft.name.trim() || draft.name !== draft.name.trim()) {
      setError('Mã và tên phải hợp lệ; mã dùng chữ thường, số và dấu gạch dưới.'); return;
    }
    const sortOrder = Number(draft.sort_order);
    const price = Number(draft.price);
    if (!Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) {
      setError('Thứ tự hiển thị phải là số nguyên từ 0 đến 100.000.'); return;
    }
    if (draft.kind !== 'category' && (!Number.isSafeInteger(price) || price < (draft.kind === 'product' ? 1 : 0) || price > 1000000000)) {
      setError('Giá phải là số nguyên VND hợp lệ.'); return;
    }
    if (draft.kind === 'product' && (!idPattern.test(draft.category_id) || !imagePattern.test(draft.image_path))) {
      setError('Chọn nhóm và nhập đường dẫn ảnh Photodata hợp lệ, ví dụ images/coffee/den_da.jpg.'); return;
    }
    if (draft.kind === 'variant' && !idPattern.test(draft.product_id)) {
      setError('Chọn món cho biến thể.'); return;
    }
    const changes = draft.kind === 'category'
      ? { categories: [{ id: draft.id, name: draft.name, is_active: draft.is_active, sort_order: sortOrder }] }
      : draft.kind === 'product'
        ? { products: [{ id: draft.id, category_id: draft.category_id, name: draft.name,
            base_price_vnd: price, image_path: draft.image_path, is_active: draft.is_active,
            is_available: draft.is_available, sort_order: sortOrder }] }
        : { variants: [{ id: draft.id, product_id: draft.product_id, name: draft.name,
            price_adjustment_vnd: price, is_active: draft.is_active }] };
    setSaving(true);
    try {
      await publishMenuRevision(catalog.revision, changes);
      const updated = await loadMenuCatalog();
      setCatalog(updated); setDraft(null); setEditing(false);
      setNotice(`Đã lưu phiên bản ${updated.revision}. POS sẽ nhận thay đổi khi đồng bộ.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể lưu thay đổi.');
    } finally { setSaving(false); }
  }

  const plural = kind === 'product' ? 'món' : kind === 'category' ? 'nhóm' : 'biến thể';
  return <div className="admin-menu-manager">
    <div className="admin-menu-toolbar">
      <div className="admin-menu-tabs" role="group" aria-label="Loại dữ liệu thực đơn">
        {([['product', 'Món'], ['category', 'Nhóm'], ['variant', 'Biến thể']] as const).map(([id, label]) =>
          <button key={id} aria-pressed={kind === id} type="button" onClick={() => changeKind(id)}>{label}</button>)}
      </div>
      <button className="admin-secondary-button" type="button" onClick={() => void refresh()} disabled={loading}>
        <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />Tải lại
      </button>
    </div>
    {error && <div className="admin-inline-error" role="alert"><AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />{error}</div>}
    {notice && <p className="admin-inline-success" role="status">{notice}</p>}
    <section className="admin-section" aria-label="Danh sách thực đơn">
      <div className="admin-menu-list-head">
        <div><h2>Danh sách {plural}</h2><p>{catalog ? `${rows.length} ${plural} · Phiên bản ${catalog.revision}` : 'Đang tải dữ liệu Cloud…'}</p></div>
        <button className="admin-primary-button admin-menu-add" type="button" onClick={() => { setDraft(emptyDraft(kind)); setEditing(false); }} disabled={loading || !catalog}>
          <Plus size={17} strokeWidth={1.75} aria-hidden="true" />Thêm {kind === 'product' ? 'món' : kind === 'category' ? 'nhóm' : 'biến thể'}
        </button>
      </div>
      <div className="admin-menu-filters">
        <div><label htmlFor="menu-search">Tìm theo tên hoặc mã</label><input id="menu-search" name="menuSearch" type="search" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" /></div>
        <div><label htmlFor="menu-status">Hiển thị</label><select id="menu-status" name="menuStatus" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}><option value="all">Tất cả</option><option value="visible">Đang hiện</option><option value="hidden">Đã ẩn</option></select></div>
      </div>
      {loading ? <p className="admin-table-state" aria-busy="true">Đang tải thực đơn…</p>
        : rows.length === 0 ? <p className="admin-table-state">Chưa có {plural} phù hợp. Hãy tạo mới hoặc đổi bộ lọc.</p>
          : <div className="admin-table-scroll"><table className="admin-menu-table"><thead><tr><th scope="col">Tên và mã</th><th scope="col">Chi tiết</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead><tbody>
            {rows.map((item) => <tr key={item.id}>
              <td data-label="Tên và mã"><strong>{item.name}</strong><code>{item.id}</code></td>
              <td data-label="Chi tiết">{kind === 'product' ? money((item as MenuProduct).base_price_vnd) : kind === 'variant' ? `+${money((item as MenuVariant).price_adjustment_vnd)}` : `Thứ tự ${(item as MenuCategory).sort_order}`}</td>
              <td data-label="Trạng thái"><span className={item.is_active ? 'admin-state-active' : 'admin-state-hidden'}>{item.is_active ? 'Đang hiện' : 'Đã ẩn'}</span></td>
              <td data-label="Thao tác"><button type="button" className="admin-table-action" onClick={() => { setDraft(toDraft(kind, item)); setEditing(true); }}>Sửa</button></td>
            </tr>)}
          </tbody></table></div>}
    </section>
    {draft && <section className="admin-section admin-menu-editor" aria-labelledby="menu-editor-heading">
      <h2 id="menu-editor-heading">{editing ? 'Chỉnh sửa' : 'Thêm'} {kind === 'product' ? 'món' : kind === 'category' ? 'nhóm' : 'biến thể'}</h2>
      <form onSubmit={(event) => void submit(event)}>
        <div className="admin-form-grid">
          <div><label htmlFor="menu-id">Mã</label><input id="menu-id" name="id" value={draft.id} onChange={(event) => update('id', event.target.value)} disabled={editing} required autoComplete="off" spellCheck={false} /></div>
          <div><label htmlFor="menu-name">Tên</label><input id="menu-name" name="name" value={draft.name} onChange={(event) => update('name', event.target.value)} required autoComplete="off" /></div>
          {kind === 'product' && <>
            <div><label htmlFor="menu-category">Nhóm</label><select id="menu-category" name="category" value={draft.category_id} onChange={(event) => update('category_id', event.target.value)} required><option value="">Chọn nhóm</option>{catalog?.categories.filter((cat) => cat.is_active).map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}</select></div>
            <div><label htmlFor="menu-price">Giá cơ bản (VND)</label><input id="menu-price" name="price" type="number" inputMode="numeric" min="1" max="1000000000" step="1" value={draft.price} onChange={(event) => update('price', event.target.value)} required /></div>
            <div className="admin-form-wide"><label htmlFor="menu-image">Đường dẫn ảnh Photodata</label><input id="menu-image" name="imagePath" value={draft.image_path} onChange={(event) => update('image_path', event.target.value)} placeholder="images/coffee/den_da.jpg" required autoComplete="off" spellCheck={false} /></div>
          </>}
          {kind === 'variant' && <>
            <div><label htmlFor="menu-product">Món</label><select id="menu-product" name="product" value={draft.product_id} onChange={(event) => update('product_id', event.target.value)} required><option value="">Chọn món</option>{catalog?.products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></div>
            <div><label htmlFor="menu-price">Phụ thu (VND)</label><input id="menu-price" name="price" type="number" inputMode="numeric" min="0" max="1000000000" step="1" value={draft.price} onChange={(event) => update('price', event.target.value)} required /></div>
          </>}
          {kind === 'category' && <div><label htmlFor="menu-sort">Thứ tự</label><input id="menu-sort" name="sortOrder" type="number" inputMode="numeric" min="0" max="100000" step="1" value={draft.sort_order} onChange={(event) => update('sort_order', event.target.value)} required /></div>}
          {kind === 'product' && <div><label htmlFor="menu-sort">Thứ tự</label><input id="menu-sort" name="sortOrder" type="number" inputMode="numeric" min="0" max="100000" step="1" value={draft.sort_order} onChange={(event) => update('sort_order', event.target.value)} required /></div>}
        </div>
        <div className="admin-checks"><label><input type="checkbox" checked={draft.is_active} onChange={(event) => update('is_active', event.target.checked)} />Hiển thị trên POS</label>
          {kind === 'product' && <label><input type="checkbox" checked={draft.is_available} onChange={(event) => update('is_available', event.target.checked)} />Còn bán</label>}
        </div>
        <div className="admin-form-actions"><button type="button" className="admin-secondary-button" onClick={() => setDraft(null)}>Hủy</button><button className="admin-primary-button" type="submit" disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu phiên bản mới'}</button></div>
      </form>
    </section>}
  </div>;
}
