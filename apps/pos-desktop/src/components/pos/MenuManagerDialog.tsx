import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Ban,
  CheckCircle2,
  EyeOff,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
} from 'lucide-react';
import {
  createCatalogProductInSqlite,
  isSafeCustomImageDataUrl,
  normalizeVietnameseForSearch,
  readAndCompressProductImage,
  resolveProductImageUrl,
  updateCatalogProductInSqlite,
  type MenuCategory,
  type MenuItem,
} from '../../data/menu';
import { formatVnd } from '../../utils/formatMoney';
import { Alert, Badge, Button, Dialog, EmptyState, Input } from '../ui';

function safeResolveImageUrl(rawPath: string | undefined, fallbackSrc?: string): string {
  if (rawPath) {
    try {
      return resolveProductImageUrl(rawPath);
    } catch {
      // Fall back to existing resolved URL or bundled default image
    }
  }
  return fallbackSrc || '/photodata/images/coffee/den_da.jpg';
}

export interface MenuManagerDialogProps {
  readonly open: boolean;
  readonly categories: readonly MenuCategory[];
  readonly items: readonly MenuItem[];
  readonly onClose: () => void;
  readonly onCatalogChanged: () => void;
}

interface ProductImageFieldProps {
  readonly inputId: string;
  readonly label: string;
  readonly previewSrc: string;
  readonly buttonLabel: string;
  readonly hasCustomImage: boolean;
  readonly resetLabel: string;
  readonly disabled: boolean;
  readonly onFileSelected: (file: File) => void;
  readonly onReset: () => void;
}

function ProductImageField({
  inputId,
  label,
  previewSrc,
  buttonLabel,
  hasCustomImage,
  resetLabel,
  disabled,
  onFileSelected,
  onReset,
}: ProductImageFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      onFileSelected(file);
    }
  };

  return (
    <div className="pos-dialog-select-group">
      <label htmlFor={inputId} className="pos-dialog-select-label">
        {label}
      </label>
      <div className="pos-menu-image-field">
        <div className="pos-menu-image-field__preview">
          <img src={previewSrc} alt="Xem trước ảnh món" className="pos-menu-image-field__img" />
        </div>
        <div className="pos-menu-image-field__controls">
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={disabled}
            onChange={handleFileChange}
            className="pos-sr-only"
          />
          <div className="pos-dialog-card__actions">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={disabled}
              leadingIcon={<ImagePlus size={16} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => inputRef.current?.click()}
            >
              {buttonLabel}
            </Button>
            {hasCustomImage && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                leadingIcon={<RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />}
                onClick={onReset}
              >
                {resetLabel}
              </Button>
            )}
          </div>
          <p className="pos-menu-image-field__hint">
            Hỗ trợ JPG, PNG, WebP (dưới 5 MB). Tự tối ưu 360×360 lưu offline.
          </p>
        </div>
      </div>
    </div>
  );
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
  const [activeFilter, setActiveFilter] = useState('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmHideId, setConfirmHideId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');
  const [editImagePath, setEditImagePath] = useState('');

  const [newCategoryId, setNewCategoryId] = useState(categories[0]?.id ?? 'coffee');
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newImageDataUrl, setNewImageDataUrl] = useState<string | null>(null);
  const [newImageSize, setNewImageSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 640,
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const filteredItems = useMemo(() => {
    const q = normalizeVietnameseForSearch(filterText);
    return items.filter((item) => {
      if (activeFilter !== 'all' && (item.isActive !== false) !== (activeFilter === 'active')) return false;
      return normalizeVietnameseForSearch(item.name + ' ' + item.categoryName).includes(q);
    });
  }, [activeFilter, filterText, items]);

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
    setEditImagePath(item.rawImagePath || 'images/coffee/den_da.jpg');
    setError(null);
    setNotice(null);
  };

  const handleSelectImageFile = async (file: File, target: 'create' | 'edit') => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const processed = await readAndCompressProductImage(file);
      if (target === 'create') {
        setNewImageDataUrl(processed.dataUrl);
        setNewImageSize({ width: processed.width, height: processed.height });
      } else {
        setEditImagePath(processed.dataUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xử lý hình ảnh đã chọn.');
    } finally {
      setBusy(false);
    }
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
      image_path: editImagePath || item.rawImagePath || 'images/coffee/den_da.jpg',
      is_active: item.isActive !== false,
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
    const nextAvailable = item.isActive === false || item.isAvailable === false;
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
      is_available: item.isAvailable !== false,
    })
      .then(() => {
        setConfirmHideId(null);
        setNotice(`Đã ngừng bán "${item.name}".`);
        onCatalogChanged();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể ngừng bán món.'))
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
    const hasUploadedImage = Boolean(newImageDataUrl);

    setBusy(true);
    setError(null);
    setNotice(null);
    void createCatalogProductInSqlite({
      id: productId,
      category_id: categoryId,
      name: newName.trim(),
      base_price_vnd: parsedPrice,
      currency: 'VND',
      image_path: newImageDataUrl || sampleImage,
      image_width: hasUploadedImage ? newImageSize.width : 640,
      image_height: hasUploadedImage ? newImageSize.height : 640,
      image_source: hasUploadedImage ? 'pos_upload' : 'pos_custom',
      ai_generated: false,
      is_active: true,
      is_available: true,
      sort_order: items.length + 1,
    })
      .then(() => {
        setNotice(`Đã thêm món "${newName.trim()}" (${formatVnd(parsedPrice)}) vào thực đơn.`);
        setNewName('');
        setNewPrice('');
        setNewImageDataUrl(null);
        setNewImageSize({ width: 640, height: 640 });
        setTab('list');
        onCatalogChanged();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không thể thêm món mới.'))
      .finally(() => setBusy(false));
  };

  const defaultCreateImageRaw =
    items.find((i) => i.categoryId === (newCategoryId || categories[0]?.id) && i.rawImagePath)
      ?.rawImagePath ||
    items[0]?.rawImagePath ||
    'images/coffee/den_da.jpg';
  const createPreviewSrc =
    newImageDataUrl || safeResolveImageUrl(defaultCreateImageRaw, items[0]?.imageSrc);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Quản lý thực đơn"
      description="Thêm món mới, sửa giá, cập nhật tình trạng hết hàng hoặc ngừng bán món trên máy."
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
            <ProductImageField
              inputId="new-product-image"
              label="Hình ảnh sản phẩm"
              previewSrc={createPreviewSrc}
              buttonLabel={newImageDataUrl ? 'Chọn ảnh khác' : 'Chọn ảnh…'}
              hasCustomImage={Boolean(newImageDataUrl)}
              resetLabel="Dùng ảnh mặc định"
              disabled={busy}
              onFileSelected={(file) => void handleSelectImageFile(file, 'create')}
              onReset={() => {
                setNewImageDataUrl(null);
                setNewImageSize({ width: 640, height: 640 });
              }}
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
            <select
              aria-label="Lọc trạng thái kinh doanh"
              className="pos-dialog-select"
              value={activeFilter}
              onChange={(e) => setActiveFilter(e.target.value)}
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="active">Đang kinh doanh</option>
              <option value="inactive">Ngừng bán</option>
            </select>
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
                          <ProductImageField
                            inputId={`edit-product-image-${item.id}`}
                            label="Hình ảnh sản phẩm"
                            previewSrc={safeResolveImageUrl(
                              editImagePath || item.rawImagePath || 'images/coffee/den_da.jpg',
                              item.imageSrc,
                            )}
                            buttonLabel="Đổi ảnh"
                            hasCustomImage={
                              isSafeCustomImageDataUrl(editImagePath) ||
                              editImagePath !== (item.rawImagePath || 'images/coffee/den_da.jpg')
                            }
                            resetLabel="Khôi phục ảnh gốc"
                            disabled={busy}
                            onFileSelected={(file) => void handleSelectImageFile(file, 'edit')}
                            onReset={() =>
                              setEditImagePath(item.rawImagePath || 'images/coffee/den_da.jpg')
                            }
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
                          <div className="pos-menu-list-item-main">
                            <img
                              src={
                                item.imageSrc ||
                                safeResolveImageUrl(item.rawImagePath || 'images/coffee/den_da.jpg')
                              }
                              alt={item.name}
                              className="pos-menu-list-thumb"
                            />
                            <div>
                              <div className="pos-dialog-card__title">
                                <span>{item.name}</span>
                                {item.isActive === false && <Badge variant="warning">Ngừng bán</Badge>}
                                {item.isActive !== false && isSoldOut && <Badge variant="warning">Hết hàng</Badge>}
                              </div>
                              <div className="pos-dialog-card__meta">
                                {item.categoryName} ·{' '}
                                <strong className="tabular-nums">{formatVnd(item.priceVnd)}</strong>
                              </div>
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
                                  Xác nhận ngừng bán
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
                                    item.isActive === false || isSoldOut ? (
                                      <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
                                    ) : (
                                      <Ban size={16} strokeWidth={1.75} aria-hidden="true" />
                                    )
                                  }
                                  onClick={() => handleToggleAvailability(item)}
                                >
                                  {item.isActive === false ? 'Mở bán lại' : isSoldOut ? 'Mở bán' : 'Hết hàng'}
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
                                  disabled={busy || item.isActive === false}
                                  leadingIcon={<EyeOff size={16} strokeWidth={1.75} aria-hidden="true" />}
                                  title="Ngừng bán món trên POS"
                                  onClick={() => setConfirmHideId(item.id)}
                                >
                                  Ngừng bán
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
