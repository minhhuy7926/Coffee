import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, BookOpen, Plus, RefreshCw } from 'lucide-react';
import { loadMenuCatalog, publishMenuRevision, type MenuCatalog, type MenuCategory, type MenuProduct, type MenuVariant } from './api';
import { BottomSheet } from './components/BottomSheet';
import { SYNTHETIC_MENU } from './demoFixtures';

type Kind = 'product' | 'category' | 'variant';
type Filter = 'all' | 'visible' | 'hidden';
type Draft = {
  kind: Kind;
  id: string;
  name: string;
  category_id: string;
  product_id: string;
  price: string;
  image_path: string;
  is_active: boolean;
  is_available: boolean;
  sort_order: string;
};

const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)}\u00a0₫`;
const idPattern = /^[a-z][a-z0-9_]{0,63}$/;
const imagePattern = /^images\/[a-z0-9_]+\/[a-z0-9_]+\.jpg$/;

function slugifyId(name: string): string {
  const cleaned = name
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return '';
  const prefixed = /^[a-z]/.test(cleaned) ? cleaned : `m_${cleaned}`;
  return prefixed.slice(0, 64);
}

function emptyDraft(kind: Kind): Draft {
  return {
    kind,
    id: '',
    name: '',
    category_id: '',
    product_id: '',
    price: '',
    image_path: '',
    is_active: true,
    is_available: true,
    sort_order: '0',
  };
}

function toDraft(kind: Kind, value: MenuCategory | MenuProduct | MenuVariant): Draft {
  if (kind === 'category') {
    const item = value as MenuCategory;
    return { ...emptyDraft(kind), id: item.id, name: item.name, is_active: item.is_active, sort_order: String(item.sort_order) };
  }
  if (kind === 'product') {
    const item = value as MenuProduct;
    return {
      ...emptyDraft(kind),
      id: item.id,
      name: item.name,
      category_id: item.category_id,
      price: String(item.base_price_vnd),
      image_path: item.image_path,
      is_active: item.is_active,
      is_available: item.is_available,
      sort_order: String(item.sort_order),
    };
  }
  const item = value as MenuVariant;
  return {
    ...emptyDraft(kind),
    id: item.id,
    name: item.name,
    product_id: item.product_id,
    price: String(item.price_adjustment_vnd),
    is_active: item.is_active,
  };
}

export function MenuManager({ demoMode = false }: { demoMode?: boolean }) {
  const [catalog, setCatalog] = useState<MenuCatalog | null>(demoMode ? SYNTHETIC_MENU : null);
  const [loading, setLoading] = useState(!demoMode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [kind, setKind] = useState<Kind>('product');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState(false);
  const [manualId, setManualId] = useState(false);
  const [manualImage, setManualImage] = useState(false);
  const [quickProduct, setQuickProduct] = useState<MenuProduct | null>(null);
  const [quickPrice, setQuickPrice] = useState('');
  const [quickAvailable, setQuickAvailable] = useState(true);

  const refresh = useCallback(async () => {
    if (demoMode) {
      setCatalog(SYNTHETIC_MENU);
      setLoading(false);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      setCatalog(await loadMenuCatalog());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể tải thực đơn.');
    } finally {
      setLoading(false);
    }
  }, [demoMode]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const rows = useMemo(() => {
    const source = kind === 'product' ? catalog?.products : kind === 'category' ? catalog?.categories : catalog?.variants;
    return (source ?? []).filter((item) => {
      const matchesText = `${item.id} ${item.name}`.toLocaleLowerCase('vi-VN').includes(query.trim().toLocaleLowerCase('vi-VN'));
      const matchesFilter = filter === 'all' || (filter === 'visible' ? item.is_active : !item.is_active);
      return matchesText && matchesFilter;
    });
  }, [catalog, kind, query, filter]);

  function changeKind(next: Kind) {
    setKind(next);
    setDraft(null);
    setError('');
    setNotice('');
    setQuery('');
    setFilter('all');
  }

  function openNewDraft(targetKind: Kind) {
    const next = emptyDraft(targetKind);
    if (targetKind === 'product') {
      const firstActiveCat = catalog?.categories.find((cat) => cat.is_active)?.id ?? '';
      next.category_id = firstActiveCat;
    } else if (targetKind === 'variant') {
      const firstActiveProduct = catalog?.products.find((prod) => prod.is_active)?.id ?? catalog?.products[0]?.id ?? '';
      next.product_id = firstActiveProduct;
    }
    setManualId(false);
    setManualImage(false);
    setDraft(next);
    setEditing(false);
  }

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    if (key === 'id' && !editing) setManualId(true);
    if (key === 'image_path' && !editing) setManualImage(true);
    setDraft((current) => {
      if (!current) return current;
      const updated = { ...current, [key]: value };
      if (!editing && key === 'name' && typeof value === 'string') {
        const nextId = manualId ? current.id : slugifyId(value);
        updated.id = nextId;
        if (current.kind === 'product' && !manualImage) {
          updated.image_path = nextId ? `images/menu/${nextId}.jpg` : '';
        }
      }
      return updated;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!catalog || !draft || saving) return;
    setError('');
    setNotice('');
    if (!idPattern.test(draft.id) || !draft.name.trim() || draft.name !== draft.name.trim()) {
      setError('Mã dùng chữ thường, số và dấu gạch dưới; tên không để trống.');
      return;
    }
    const sortOrder = Number(draft.sort_order);
    const price = Number(draft.price);
    if (!Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) {
      setError('Thứ tự phải là số nguyên từ 0 đến 100.000.');
      return;
    }
    if (draft.kind !== 'category' && (!Number.isSafeInteger(price) || price < (draft.kind === 'product' ? 1 : 0) || price > 1000000000)) {
      setError('Giá phải là số nguyên VND hợp lệ.');
      return;
    }
    if (draft.kind === 'product' && (!idPattern.test(draft.category_id) || !imagePattern.test(draft.image_path))) {
      setError('Chọn nhóm và nhập đường dẫn ảnh hợp lệ (vd: images/coffee/den_da.jpg).');
      return;
    }
    if (draft.kind === 'variant' && !idPattern.test(draft.product_id)) {
      setError('Chọn món cho biến thể.');
      return;
    }
    const changes =
      draft.kind === 'category'
        ? { categories: [{ id: draft.id, name: draft.name, is_active: draft.is_active, sort_order: sortOrder }] }
        : draft.kind === 'product'
          ? {
              products: [
                {
                  id: draft.id,
                  category_id: draft.category_id,
                  name: draft.name,
                  base_price_vnd: price,
                  image_path: draft.image_path,
                  is_active: draft.is_active,
                  is_available: draft.is_available,
                  sort_order: sortOrder,
                },
              ],
            }
          : {
              variants: [
                {
                  id: draft.id,
                  product_id: draft.product_id,
                  name: draft.name,
                  price_adjustment_vnd: price,
                  is_active: draft.is_active,
                },
              ],
            };
    setSaving(true);
    try {
      await publishMenuRevision(catalog.revision, changes);
      const updated = await loadMenuCatalog();
      setCatalog(updated);
      setDraft(null);
      setEditing(false);
      setNotice('Đã lưu thực đơn.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể lưu thay đổi.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleQuickSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!catalog || !quickProduct || saving) return;
    const nextPrice = Number(quickPrice);
    if (!Number.isSafeInteger(nextPrice) || nextPrice < 1 || nextPrice > 1000000000) {
      setError('Giá bán VND phải là số nguyên dương hợp lệ.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await publishMenuRevision(catalog.revision, {
        products: [
          {
            id: quickProduct.id,
            category_id: quickProduct.category_id,
            name: quickProduct.name,
            base_price_vnd: nextPrice,
            image_path: quickProduct.image_path,
            is_active: quickProduct.is_active,
            is_available: quickAvailable,
            sort_order: quickProduct.sort_order,
          },
        ],
      });
      const updated = await loadMenuCatalog();
      setCatalog(updated);
      setQuickProduct(null);
      setNotice(`Đã cập nhật "${quickProduct.name}" (${money(nextPrice)}).`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể cập nhật nhanh món.');
    } finally {
      setSaving(false);
    }
  }

  const plural = kind === 'product' ? 'món' : kind === 'category' ? 'nhóm' : 'biến thể';

  return (
    <div className="admin-menu-manager">
      <div className="admin-menu-toolbar">
        <div className="admin-menu-tabs" role="group" aria-label="Loại dữ liệu thực đơn">
          {([
            ['product', 'Món'],
            ['category', 'Nhóm'],
            ['variant', 'Biến thể'],
          ] as const).map(([id, label]) => (
            <button key={id} aria-pressed={kind === id} type="button" onClick={() => changeKind(id)}>
              {label}
            </button>
          ))}
        </div>
        <button
          className="admin-secondary-button admin-icon-button"
          type="button"
          aria-label="Tải lại"
          onClick={() => void refresh()}
          disabled={loading}
        >
          <RefreshCw size={17} strokeWidth={1.75} className={loading ? 'admin-spin' : undefined} aria-hidden="true" />
        </button>
      </div>

      {error && (
        <div className="admin-inline-error" role="alert">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {notice && <p className="admin-inline-success" role="status">{notice}</p>}

      <section className="admin-section" aria-label="Danh sách thực đơn">
        <div className="admin-menu-list-head">
          <div>
            <h2>Danh sách {plural}</h2>
            <p>{catalog ? `${rows.length} ${plural}` : 'Đang tải…'}</p>
          </div>
          <button
            className="admin-primary-button admin-menu-add"
            type="button"
            onClick={() => openNewDraft(kind)}
            disabled={loading || !catalog}
          >
            <Plus size={17} strokeWidth={1.75} aria-hidden="true" />
            Thêm {plural}
          </button>
        </div>

        <div className="admin-menu-filters">
          <div>
            <label htmlFor="menu-search">Tìm theo tên hoặc mã</label>
            <input
              id="menu-search"
              name="menuSearch"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoComplete="off"
            />
          </div>
          <div>
            <label htmlFor="menu-status">Trạng thái</label>
            <select
              id="menu-status"
              name="menuStatus"
              value={filter}
              onChange={(event) => setFilter(event.target.value as Filter)}
            >
              <option value="all">Tất cả</option>
              <option value="visible">{kind === 'product' ? 'Đang kinh doanh' : 'Đang hiện'}</option>
              <option value="hidden">{kind === 'product' ? 'Ngừng bán' : 'Đã ẩn'}</option>
            </select>
          </div>
        </div>

        {loading ? (
          <p className="admin-table-state" aria-busy="true">Đang tải thực đơn…</p>
        ) : rows.length === 0 ? (
          !query.trim() && filter === 'all' ? (
            <div className="admin-empty-state">
              <BookOpen size={28} strokeWidth={1.75} aria-hidden="true" />
              <strong>Thực đơn Cloud chưa có {plural}</strong>
              {kind === 'product' &&
              (catalog?.categories.filter((cat) => cat.is_active).length ?? 0) === 0 ? (
                <>
                  <p>
                    Chưa có nhóm món nào trên Cloud. Đồng bộ từ POS Windows hoặc tạo nhóm đầu tiên ngay trên app.
                  </p>
                  <button
                    type="button"
                    className="admin-primary-button admin-menu-add"
                    onClick={() => {
                      setKind('category');
                      openNewDraft('category');
                    }}
                    disabled={!catalog}
                  >
                    <Plus size={17} strokeWidth={1.75} aria-hidden="true" />
                    Tạo nhóm đầu tiên
                  </button>
                </>
              ) : (
                <>
                  <p>Đồng bộ thực đơn từ máy POS Windows lên Cloud hoặc bấm tạo mới ngay bên dưới.</p>
                  <button
                    type="button"
                    className="admin-primary-button admin-menu-add"
                    onClick={() => openNewDraft(kind)}
                    disabled={!catalog}
                  >
                    <Plus size={17} strokeWidth={1.75} aria-hidden="true" />
                    Thêm {plural}
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="admin-empty-state">
              <BookOpen size={28} strokeWidth={1.75} aria-hidden="true" />
              <strong>Chưa có {plural} phù hợp</strong>
              <p>Thử đổi từ khóa tìm kiếm hoặc chọn trạng thái khác.</p>
              <button
                type="button"
                className="admin-secondary-button"
                onClick={() => {
                  setQuery('');
                  setFilter('all');
                }}
              >
                Xóa lọc
              </button>
            </div>
          )
        ) : (
          <div className="admin-ios-list">
            {rows.map((item) => (
              <div key={item.id} className="admin-ios-row admin-ios-row--actions">
                <div className="admin-ios-row__main">
                  <div className="admin-ios-row__title-line">
                    <strong>{item.name}</strong>
                    <span
                      className={
                        kind === 'product' && !(item as MenuProduct).is_available && item.is_active
                          ? 'admin-state-warning'
                          : item.is_active
                            ? 'admin-state-active'
                            : 'admin-state-hidden'
                      }
                    >
                      {kind === 'product' && !(item as MenuProduct).is_available && item.is_active
                        ? 'Hết hàng'
                        : item.is_active
                          ? (kind === 'product' ? 'Đang bán' : 'Đang hiện')
                          : (kind === 'product' ? 'Ngừng bán' : 'Đã ẩn')}
                    </span>
                  </div>
                  <div className="admin-ios-row__sub">
                    <code className="admin-ios-code">{item.id}</code>
                    <span>·</span>
                    <strong className="tabular-nums">
                      {kind === 'product'
                        ? money((item as MenuProduct).base_price_vnd)
                        : kind === 'variant'
                          ? `+${money((item as MenuVariant).price_adjustment_vnd)}`
                          : `Thứ tự ${(item as MenuCategory).sort_order}`}
                    </strong>
                  </div>
                </div>
                <div className="admin-inline-actions">
                  {kind === 'product' && (
                    <button
                      type="button"
                      className="admin-table-action"
                      onClick={() => {
                        const p = item as MenuProduct;
                        setQuickProduct(p);
                        setQuickPrice(String(p.base_price_vnd));
                        setQuickAvailable(p.is_available);
                      }}
                    >
                      Sửa nhanh
                    </button>
                  )}
                  <button
                    type="button"
                    className="admin-table-action"
                    onClick={() => {
                      setManualId(true);
                      setManualImage(true);
                      setDraft(toDraft(kind, item));
                      setEditing(true);
                    }}
                  >
                    Sửa
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <BottomSheet
        open={Boolean(draft)}
        title={draft ? `${editing ? 'Sửa' : 'Thêm'} ${plural}` : 'Thực đơn'}
        onClose={() => {
          setDraft(null);
          setEditing(false);
        }}
      >
        {draft && (
          <form className="admin-menu-editor" onSubmit={(event) => void submit(event)}>
            {draft.kind === 'product' &&
              (catalog?.categories.filter((cat) => cat.is_active).length ?? 0) === 0 && (
                <div className="admin-notice admin-notice--compact" role="status">
                  <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
                  <div>
                    <strong>Chưa có nhóm món</strong>
                    <p>Hãy tạo ít nhất 1 nhóm trước khi thêm món mới.</p>
                    <button
                      type="button"
                      className="admin-table-action"
                      onClick={() => {
                        setKind('category');
                        openNewDraft('category');
                      }}
                    >
                      Chuyển sang tạo nhóm
                    </button>
                  </div>
                </div>
              )}
            <div className="admin-form-grid">
              <div>
                <label htmlFor="menu-id">Mã</label>
                <input
                  id="menu-id"
                  name="id"
                  value={draft.id}
                  onChange={(event) => update('id', event.target.value)}
                  disabled={editing}
                  required
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div>
                <label htmlFor="menu-name">Tên</label>
                <input
                  id="menu-name"
                  name="name"
                  value={draft.name}
                  onChange={(event) => update('name', event.target.value)}
                  required
                  autoComplete="off"
                />
              </div>
              {draft.kind === 'product' && (
                <>
                  <div>
                    <label htmlFor="menu-category">Nhóm</label>
                    <select
                      id="menu-category"
                      name="category"
                      value={draft.category_id}
                      onChange={(event) => update('category_id', event.target.value)}
                      required
                    >
                      <option value="">Chọn nhóm</option>
                      {catalog?.categories
                        .filter((cat) => cat.is_active)
                        .map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="menu-price">Giá cơ bản (VND)</label>
                    <input
                      id="menu-price"
                      name="price"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="1000000000"
                      step="1"
                      value={draft.price}
                      onChange={(event) => update('price', event.target.value)}
                      required
                    />
                  </div>
                  <div className="admin-form-wide">
                    <label htmlFor="menu-image">Đường dẫn ảnh</label>
                    <input
                      id="menu-image"
                      name="imagePath"
                      value={draft.image_path}
                      onChange={(event) => update('image_path', event.target.value)}
                      placeholder="images/coffee/den_da.jpg"
                      required
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </div>
                </>
              )}
              {draft.kind === 'variant' && (
                <>
                  <div>
                    <label htmlFor="menu-product">Món</label>
                    <select
                      id="menu-product"
                      name="product"
                      value={draft.product_id}
                      onChange={(event) => update('product_id', event.target.value)}
                      required
                    >
                      <option value="">Chọn món</option>
                      {catalog?.products.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="menu-price">Phụ thu (VND)</label>
                    <input
                      id="menu-price"
                      name="price"
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max="1000000000"
                      step="1"
                      value={draft.price}
                      onChange={(event) => update('price', event.target.value)}
                      required
                    />
                  </div>
                </>
              )}
              {(draft.kind === 'category' || draft.kind === 'product') && (
                <div>
                  <label htmlFor="menu-sort">Thứ tự</label>
                  <input
                    id="menu-sort"
                    name="sortOrder"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="100000"
                    step="1"
                    value={draft.sort_order}
                    onChange={(event) => update('sort_order', event.target.value)}
                    required
                  />
                </div>
              )}
            </div>
            <div className="admin-checks">
              <label>
                <input
                  type="checkbox"
                  checked={draft.is_active}
                  onChange={(event) => update('is_active', event.target.checked)}
                />
                {draft.kind === 'product' ? 'Cho phép bán trên POS' : 'Hiển thị trên POS'}
              </label>
              {draft.kind === 'product' && (
                <label>
                  <input
                    type="checkbox"
                    checked={draft.is_available}
                    onChange={(event) => update('is_available', event.target.checked)}
                  />
                  Còn bán
                </label>
              )}
            </div>
            <div className="admin-form-actions">
              <button type="button" className="admin-secondary-button" onClick={() => setDraft(null)}>
                Hủy
              </button>
              <button className="admin-primary-button" type="submit" disabled={saving || demoMode}>
                {saving ? 'Đang lưu…' : 'Lưu thay đổi'}
              </button>
            </div>
          </form>
        )}
      </BottomSheet>

      <BottomSheet
        open={Boolean(quickProduct)}
        title={quickProduct ? `Sửa nhanh: ${quickProduct.name}` : 'Sửa nhanh'}
        subtitle="Cập nhật giá & tình trạng bán."
        onClose={() => setQuickProduct(null)}
      >
        <form onSubmit={(event) => void toggleQuickSave(event)} className="admin-quick-sheet-form">
          <label>
            Giá bán (VND)
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max="1000000000"
              step="1"
              value={quickPrice}
              onChange={(event) => setQuickPrice(event.target.value)}
              required
            />
          </label>
          <label className="admin-checks-single">
            <input
              type="checkbox"
              checked={quickAvailable}
              onChange={(event) => setQuickAvailable(event.target.checked)}
            />
            <span>Còn bán</span>
          </label>
          <div className="admin-form-actions">
            <button type="button" className="admin-secondary-button" onClick={() => setQuickProduct(null)}>
              Hủy
            </button>
            <button type="submit" className="admin-primary-button" disabled={saving || demoMode}>
              {saving ? 'Đang lưu…' : 'Lưu & Đồng bộ'}
            </button>
          </div>
        </form>
      </BottomSheet>
    </div>
  );
}