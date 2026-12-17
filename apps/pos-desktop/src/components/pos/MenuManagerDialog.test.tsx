import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuCategory, MenuItem } from '../../data/menu';
import { MenuManagerDialog } from './MenuManagerDialog';

const createMock = vi.fn().mockResolvedValue({});
const updateMock = vi.fn().mockResolvedValue({});

vi.mock('../../data/menu', async () => {
  const actual = await vi.importActual<typeof import('../../data/menu')>('../../data/menu');
  return {
    ...actual,
    createCatalogProductInSqlite: (...args: unknown[]) => createMock(...args),
    updateCatalogProductInSqlite: (...args: unknown[]) => updateMock(...args),
  };
});

const SAMPLE_CATEGORIES: MenuCategory[] = [
  { id: 'coffee', name: 'Cà phê', count: 1 },
  { id: 'tea', name: 'Trà', count: 0 },
];

const SAMPLE_ITEMS: MenuItem[] = [
  {
    id: 'den_da',
    name: 'Đen đá',
    priceVnd: 25000,
    currency: 'VND',
    categoryId: 'coffee',
    categoryName: 'Cà phê',
    imageSrc: '/photodata/images/coffee/den_da.jpg',
    rawImagePath: 'images/coffee/den_da.jpg',
    imageWidth: 640,
    imageHeight: 640,
    imageSource: 'photodata',
    aiGenerated: false,
    isAvailable: true,
  },
];

describe('MenuManagerDialog', () => {
  beforeEach(() => {
    createMock.mockClear();
    updateMock.mockClear();
  });

  it('cho phép chọn hình ảnh sản phẩm khi thêm món mới và lưu data URL offline', async () => {
    const onCatalogChanged = vi.fn();
    render(
      <MenuManagerDialog
        open
        categories={SAMPLE_CATEGORIES}
        items={SAMPLE_ITEMS}
        onClose={() => {}}
        onCatalogChanged={onCatalogChanged}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Thêm món mới/i }));

    const fileInput = screen.getByLabelText(/Hình ảnh sản phẩm/i) as HTMLInputElement;
    const pngFile = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'latte.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });

    await waitFor(() => {
      const preview = screen.getByAltText('Xem trước ảnh món') as HTMLImageElement;
      expect(preview.src).toMatch(/^data:image\/png;base64,/);
    });

    fireEvent.change(screen.getByLabelText(/Tên món mới/i), {
      target: { value: 'Latte Kem Muối' },
    });
    fireEvent.change(screen.getByLabelText(/Giá bán/i), {
      target: { value: '45000' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Lưu món mới vào thực đơn/i }));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledTimes(1);
    });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        category_id: 'coffee',
        name: 'Latte Kem Muối',
        base_price_vnd: 45000,
        image_source: 'pos_upload',
        image_path: expect.stringMatching(/^data:image\/png;base64,/),
      }),
    );
    expect(onCatalogChanged).toHaveBeenCalled();
  });

  it('từ chối định dạng ảnh không an toàn (SVG) và hiển thị cảnh báo', async () => {
    render(
      <MenuManagerDialog
        open
        categories={SAMPLE_CATEGORIES}
        items={SAMPLE_ITEMS}
        onClose={() => {}}
        onCatalogChanged={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Thêm món mới/i }));
    const fileInput = screen.getByLabelText(/Hình ảnh sản phẩm/i);
    const svgFile = new File(['<svg></svg>'], 'bad.svg', { type: 'image/svg+xml' });
    fireEvent.change(fileInput, { target: { files: [svgFile] } });

    await waitFor(() => {
      expect(screen.getByText(/Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP/i)).toBeInTheDocument();
    });
  });

  it('filters inactive products, finds unaccented names and reopens sales', async () => {
    const changed = vi.fn();
    render(<MenuManagerDialog open categories={SAMPLE_CATEGORIES}
      items={[...SAMPLE_ITEMS, { ...SAMPLE_ITEMS[0], id: 'iced', name: 'Đá xay', isActive: false }]}
      onClose={() => {}} onCatalogChanged={changed} />);
    fireEvent.change(screen.getByLabelText('Lọc trạng thái kinh doanh'), { target: { value: 'inactive' } });
    expect(screen.queryByText('Đen đá')).toBeNull();
    fireEvent.change(screen.getByLabelText('Tìm nhanh món trong thực đơn'), { target: { value: 'da xay' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mở bán lại' }));
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 'iced', is_active: true, is_available: true,
    }));
  });

  it('cho phép đổi ảnh khi chỉnh sửa món hiện có', async () => {
    render(
      <MenuManagerDialog
        open
        categories={SAMPLE_CATEGORIES}
        items={SAMPLE_ITEMS}
        onClose={() => {}}
        onCatalogChanged={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Sửa$/i }));
    const editImageInput = screen.getByLabelText(/Hình ảnh sản phẩm/i);
    const jpegFile = new File([new Uint8Array([255, 216, 255, 224])], 'den-da.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(editImageInput, { target: { files: [jpegFile] } });

    await waitFor(() => {
      const preview = screen.getByAltText('Xem trước ảnh món') as HTMLImageElement;
      expect(preview.src).toMatch(/^data:image\/jpeg;base64,/);
    });

    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }));

    await waitFor(() => {
      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'den_da',
          image_path: expect.stringMatching(/^data:image\/jpeg;base64,/),
        }),
      );
    });
  });
});
