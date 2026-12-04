import { useMemo, useState, type FormEvent } from 'react';
import { Ban, CheckCircle2, EyeOff, Pencil, Plus, Save, Search } from 'lucide-react';
import {
  createCatalogProductInSqlite,
  updateCatalogProductInSqlite,
  type MenuCategory,
  type MenuItem,
} from '../../data/menu';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Dialog, EmptyState, Input } from '../ui';

export interface MenuManagerDialogProps {
  readonly open: boolean;
  readonly categories: readonly MenuCategory[];
  readonly items: readonly MenuItem[];
  readonly onClose: () => void;
  readonly onCatalogChanged: () => void;
}

export function MenuManagerDialog({
  open,
  categories,
  items,
  onClose,
  onCatalogChanged,
}: MenuManagerDialogProps) {
  const [tab, setTab] = useState<'list' | 'create'>('list');
  const [filterText, setFilterText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmHideId, setConfirmHideId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');

  const [newCategoryId, setNewCategoryId] = useState(categories[0]?.id ?? 'coffee');
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const filteredItems = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) || item.categoryName.toLowerCase().includes(q),
    );
  }, [filterText, items]);

  if (!open) return null;

  const parsePrice = (raw: string): number | null => {
    const digits = raw.replace(/\./g, '').trim();
    if (!/^\d+$/.test(digits)) return null;
    const value = Number(digits);
    return Number.isSafeInteger(value) && value > 0 && value <= 1_000_000_000 ? value : null;
  };

  const startEdit = (item: MenuItem) => {
    setEditingId(item.id);
    setConfirmHideId(null);
    setEditName(item.name);
    setEditPrice(String(item.priceVnd));
    setEditCategoryId(item.categoryId);
    setError(null);
    setNotice(null);
  };

  const handleSaveEdit = (item: MenuItem) => {
    const parsedPrice = parsePrice(editPrice);
    if (!editName.trim() || !parsedPrice) {
      setError('Tên món không được trống và giá phải là số nguyên VND hợp lệ (> 0).');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    void updateCatalogProductInSqlite({
      id: item.id,
      category_id: editCategoryId || item.categoryId,
      name: editName.trim(),
      base_price_vnd: parsedPrice,
      currency: 'VND',
      image_path: item.rawImagePath || 'images/coffee/den_da.jpg',
      is_active: true,
      is_available: item.isAvailable !== false,
    })
      .then(() => {
        setEditingId(null);
        setNotice(`Đã cập nhật "${editName.trim()}" (${formatVnd(parsedPrice)}).`);
        onCatalogChanged();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể cập nhật món.'))
      .finally(() => setBusy(false));
  };

  const handleToggleAvailability = (item: MenuItem) => {
    const nextAvailable = item.isAvailable === false;
    setBusy(true);
    setError(null);
    setNotice(null);
    void updateCatalogProductInSqlite({
      id: item.id,
      category_id: item.categoryId,
      name: item.name,
      base_price_vnd: item.priceVnd,
      currency: 'VND',
      image_path: item.rawImagePath || 'images/coffee/den_da.jpg',
      is_active: true,
      is_available: nextAvailable,
    })
      .then(() => {
        setNotice(
          nextAvailable
            ? `Đã mở bán lại "${item.name}".`
            : `Đã đánh dấu hết hàng "${item.name}".`,
        );
        onCatalogChanged();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể đổi trạng thái món.'))
      .finally(() => setBusy(false));
  };

  const handleHideItem = (item: MenuItem) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    void updateCatalogProductInSqlite({
      id: item.id,
      category_id: item.categoryId,
      name: item.name,
      base_price_vnd: item.priceVnd,
      currency: 'VND',
      image_path: item.rawImagePath || 'images/coffee/den_da.jpg',
      is_active: false,
      is_available: false,
    })
      .then(() => {
        setConfirmHideId(null);
        setNotice(`Đã ẩn "${item.name}" khỏi thực đơn.`);
        onCatalogChanged();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể ẩn món.'))
      .finally(() => setBusy(false));
  };

  const handleCreateProduct = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const parsedPrice = parsePrice(newPrice);
    if (!newName.trim() || !parsedPrice) {
      setError('Vui lòng nhập tên món và giá VND hợp lệ (ví dụ: 35000).');
      return;
    }
    const categoryId = newCategoryId || categories[0]?.id || 'coffee';
    const sampleImage =
      items.find((i) => i.categoryId === categoryId && i.rawImagePath)?.rawImagePath ||
      items[0]?.rawImagePath ||
      'images/coffee/den_da.jpg';
    const productId = `custom_${Date.now()}`;

    setBusy(true);
    setError(null);
    setNotice(null);
    void createCatalogProductInSqlite({
      id: productId,
      category_id: categoryId,
      name: newName.trim(),
      base_price_vnd: parsedPrice,
      currency: 'VND',
      image_path: sampleImage,
      image_width: 640,
      image_height: 640,
      image_source: 'pos_custom',
      ai_generated: false,
      is_active: true,
      is_available: true,
      sort_order: items.length + 1,
    })
      .then(() => {
        setNotice(`Đã thêm món "${newName.trim()}" (${formatVnd(parsedPrice)}) vào thực đơn.`);
        setNewName('');
        setNewPrice('');
        setTab('list');
        onCatalogChanged();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể thêm món mới.'))
      .finally(() => setBusy(false));
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Quản lý thực đơn"
      description="Thêm món mới, sửa giá, bật/tắt hết hàng hoặc ẩn món trên máy."
      busy={busy}
      className="pos-menu-manager-dialog"
    >
      <div className="pos-dialog-stack">
        <div className="pos-dialog-tabs" role="tablist" aria-label="Chế độ quản lý thực đơn">
          <Button
            role="tab"
            aria-selected={tab === 'list'}
            variant={tab === 'list' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setTab('list')}
          >
            {`Danh sách món (${items.length})`}
          </Button>
          <Button
            role="tab"
            aria-selected={tab === 'create'}
            variant={tab === 'create' ? 'primary' : 'secondary'}
            size="sm"
            leadingIcon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => {
              setTab('create');
              setError(null);
              setNotice(null);
            }}
          >
            Thêm món mới
          </Button>
        </div>

        {notice && <Alert variant="success" title="Thành công" message={notice} />}
        {error && <Alert variant="error" title="Không thể thực hiện" message={error} />}

        {tab === 'create' ? (
          <form onSubmit={handleCreateProduct} className="pos-dialog-form">
            <div className="pos-dialog-select-group">
              <label htmlFor="new-product-cat" className="pos-dialog-select-label">
                Danh mục
              </label>
              <select
                id="new-product-cat"
                name="categoryId"
                value={newCategoryId}
                disabled={busy}
                onChange={(e) => setNewCategoryId(e.target.value)}
                className="pos-dialog-select"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Tên món mới"
              name="newProductName"
              autoComplete="off"
              value={newName}
              disabled={busy}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ví dụ: Cà phê sữa tươi…"
              maxLength={80}
              required
            />
            <Input
              label="Giá bán (VND)"
              name="newProductPrice"
              inputMode="numeric"
              autoComplete="off"
              value={newPrice}
              disabled={busy}
              onChange={(e) => setNewPrice(e.target.value)}
              placeholder="Ví dụ: 35000…"
              required
            />
            <Button
              type="submit"
              variant="primary"
              disabled={busy}
              loading={busy}
              loadingText="Đang lưu…"
              leadingIcon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}
            >
              Lưu món mới vào thực đơn
            </Button>
          </form>
        ) : (
          <>
            <Input
              label="Tìm nhanh món trong thực đơn"
              name="menuFilter"
              autoComplete="off"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Gõ tên món hoặc danh mục…"
            />
            <div className="pos-dialog-scroll">
              {filteredItems.length === 0 ? (
                <EmptyState
                  icon={<Search size={24} strokeWidth={1.75} aria-hidden="true" />}
                  title="Không tìm thấy món phù hợp"
                  description="Thử từ khóa khác hoặc xóa bộ lọc để xem toàn bộ thực đơn."
                  action={
                    filterText.trim() ? (
                      <Button variant="secondary" size="sm" onClick={() => setFilterText('')}>
                        Xóa từ khóa
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                filteredItems.map((item) => {
                  const isEditing = editingId === item.id;
                  const isConfirmingHide = confirmHideId === item.id;
                  const isSoldOut = item.isAvailable === false;
                  return (
                    <div key={item.id} className="pos-dialog-card">
                      {isEditing ? (
                        <div className="pos-dialog-form">
                          <Input
                            label="Tên món"
                            name="editName"
                            autoComplete="off"
                            value={editName}
                            disabled={busy}
                            onChange={(e) => setEditName(e.target.value)}
                          />
                          <Input
                            label="Giá bán (VND)"
                            name="editPrice"
                            inputMode="numeric"
                            autoComplete="off"
                            value={editPrice}
                            disabled={busy}
                            onChange={(e) => setEditPrice(e.target.value)}
                          />
                          <div className="pos-dialog-card__actions">
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={busy}
                              loading={busy}
                              loadingText="Đang lưu…"
                              leadingIcon={<Save size={16} strokeWidth={1.75} aria-hidden="true" />}
                              onClick={() => handleSaveEdit(item)}
                            >
                              Lưu thay đổi
                            </Button>
                            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setEditingId(null)}>
                              Hủy
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="pos-dialog-card--row pos-dialog-toolbar">
                          <div>
                            <div className="pos-dialog-card__title">
                              <span>{item.name}</span>
                              {isSoldOut && <Badge variant="warning">Hết hàng</Badge>}
                            </div>
                            <div className="pos-dialog-card__meta">
                              {item.categoryName} ·{' '}
                              <strong className="tabular-nums">{formatVnd(item.priceVnd)}</strong>
                            </div>
                          </div>
                          <div className="pos-dialog-card__actions">
                            {isConfirmingHide ? (
                              <>
                                <Button
                                  variant="destructive"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => handleHideItem(item)}
                                >
                                  Xác nhận ẩn
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => setConfirmHideId(null)}
                                >
                                  Hủy
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={busy}
                                  leadingIcon={
                                    isSoldOut ? (
                                      <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
                                    ) : (
                                      <Ban size={16} strokeWidth={1.75} aria-hidden="true" />
                                    )
                                  }
                                  onClick={() => handleToggleAvailability(item)}
                                >
                                  {isSoldOut ? 'Mở bán' : 'Hết hàng'}
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={busy}
                                  leadingIcon={<Pencil size={16} strokeWidth={1.75} aria-hidden="true" />}
                                  onClick={() => startEdit(item)}
                                >
                                  Sửa
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  leadingIcon={<EyeOff size={16} strokeWidth={1.75} aria-hidden="true" />}
                                  title="Ẩn món khỏi màn hình bán"
                                  onClick={() => setConfirmHideId(item.id)}
                                >
                                  Ẩn
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
