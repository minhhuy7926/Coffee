import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { InventoryDraftsPanel } from './InventoryDraftsPanel';

const loadConfig = vi.fn();
const loadMenu = vi.fn();
const saveIngredient = vi.fn();
const saveRecipe = vi.fn();

vi.mock('./api', () => ({
  loadInventoryDraftConfig: (...args: unknown[]) => loadConfig(...args),
  loadMenuCatalog: (...args: unknown[]) => loadMenu(...args),
  saveInventoryIngredient: (...args: unknown[]) => saveIngredient(...args),
  saveInventoryRecipe: (...args: unknown[]) => saveRecipe(...args),
}));

beforeEach(() => {
  vi.clearAllMocks();
  loadConfig.mockResolvedValue({
    ingredients: [{ ingredient_id: 'ing_milk', name: 'Sữa tươi', unit: 'ml',
      reorder_threshold_milli: 1500000, is_active: true, updated_at_epoch: 1 }],
    recipes: [], costing_status: 'NOT_READY', stock_status: 'NOT_CONFIGURED', message: 'Chưa tính.',
  });
  loadMenu.mockResolvedValue({ revision: 1, categories: [],
    products: [{ id: 'latte', name: 'Latte', category_id: 'coffee', base_price_vnd: 35000,
      image_path: '', is_active: true, is_available: true, sort_order: 0 }],
    variants: [{ id: 'latte_m', product_id: 'latte', name: 'M', price_adjustment_vnd: 0, is_active: true }],
  });
  saveIngredient.mockResolvedValue(undefined);
  saveRecipe.mockResolvedValue(undefined);
});

it('saves an Admin recipe draft with integer milliunits and keeps COGS unavailable', async () => {
  render(<InventoryDraftsPanel />);
  expect(await screen.findByText('Sữa tươi')).toBeVisible();
  expect(screen.getByText('Công thức chưa có hiệu lực')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Món'), { target: { value: 'latte' } });
  fireEvent.change(screen.getByLabelText('Size'), { target: { value: 'latte_m' } });
  fireEvent.click(screen.getByRole('button', { name: 'Thêm nguyên liệu' }));
  fireEvent.change(screen.getByLabelText('Nguyên liệu'), { target: { value: 'ing_milk' } });
  fireEvent.change(screen.getByLabelText('Định lượng (ml)'), { target: { value: '160,5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu công thức nháp' }));
  await waitFor(() => expect(saveRecipe).toHaveBeenCalledWith('latte', 'latte_m', [
    { ingredient_id: 'ing_milk', quantity_milli: 160500 },
  ]));
  expect(await screen.findByText('Đã lưu công thức nháp. Hệ thống chưa trừ kho hoặc tính COGS.')).toBeVisible();
});
