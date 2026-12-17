import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminInventoryPanel } from './AdminInventoryPanel';
import type { DemoInventoryItem, DemoStockMovement } from '../../data/demoWorkspaceStore';
import type { ProductRecipe } from '../../domain/inventory/recipes';

const items: DemoInventoryItem[] = [
  { id: 'inv-ca-phe', name: 'Cà phê hạt', category: 'Cà phê & Trà', unit: 'kg', currentStock: 2, minStock: 1, maxStock: 10, lastUnitCostVnd: 250_000, supplier: 'Tự nhập', updatedAt: '2026-12-16' },
  { id: 'inv-coc', name: 'Cốc nhựa', category: 'Bao bì tiêu hao', unit: 'cái', currentStock: 100, minStock: 50, maxStock: 500, lastUnitCostVnd: 800, supplier: 'Tự nhập', updatedAt: '2026-12-16' },
];
const recipes: ProductRecipe[] = [
  { productId: 'p-nau-da', lines: [{ itemId: 'inv-ca-phe', quantity: 18 }], updatedAt: '2026-12-17' },
];
const products = [{ id: 'p-nau-da', name: 'Nâu đá' }];
const autoSlip: DemoStockMovement = {
  id: 'auto-usage-20261217-inv-ca-phe', itemId: 'inv-ca-phe', itemName: 'Cà phê hạt', kind: 'USAGE',
  quantity: 0.036, unit: 'kg', unitCostVnd: 250_000, totalVnd: 9_000, note: 'Tự trừ theo công thức', createdAt: '17/12/2026 09:00',
};

function renderPanel(overrides: Partial<Parameters<typeof AdminInventoryPanel>[0]> = {}) {
  const onChange = vi.fn();
  const onCreatePurchaseExpense = vi.fn();
  render(
    <AdminInventoryPanel items={items} movements={[autoSlip]} onChange={onChange}
      onCreatePurchaseExpense={onCreatePurchaseExpense} recipes={recipes} products={products} {...overrides} />,
  );
  return { onChange, onCreatePurchaseExpense };
}

describe('AdminInventoryPanel', () => {
  it('edits an ingredient and warns before changing the unit of one used in a recipe', () => {
    const { onChange } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Sửa Cà phê hạt' }));
    const form = screen.getByRole('form', { name: 'Sửa nguyên liệu' });
    fireEvent.change(within(form).getByLabelText(/^Đơn vị/), { target: { value: 'gói' } });
    fireEvent.change(within(form).getByLabelText('Nhà cung cấp'), { target: { value: 'Nhà rang A' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Lưu thay đổi' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(within(form).getByText(/đang có trong công thức của 1 món/)).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Vẫn lưu đơn vị mới' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const [nextItems, nextMovements] = onChange.mock.calls[0];
    expect(nextItems[0]).toMatchObject({ id: 'inv-ca-phe', unit: 'gói', supplier: 'Nhà rang A', currentStock: 2 });
    expect(nextMovements).toEqual([autoSlip]);
  });

  it('blocks deleting an ingredient used in a recipe and names the dishes', () => {
    const { onChange } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Xóa Cà phê hạt' }));
    expect(screen.getByText(/Đang dùng trong 1 món: Nâu đá/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('deletes an unused ingredient after confirmation', () => {
    const { onChange } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Xóa Cốc nhựa' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].map((i: DemoInventoryItem) => i.id)).toEqual(['inv-ca-phe']);
  });

  it('saves opening stock for many ingredients at once without creating an expense', () => {
    const { onChange, onCreatePurchaseExpense } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Nhập tồn đầu kỳ' }));
    fireEvent.change(screen.getByLabelText('Số lượng nhập Cà phê hạt (kg)'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Số lượng nhập Cốc nhựa (cái)'), { target: { value: '400' } });
    fireEvent.change(screen.getByLabelText('Đơn giá Cốc nhựa'), { target: { value: '750' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu tồn đầu kỳ' }));
    expect(onCreatePurchaseExpense).not.toHaveBeenCalled();
    const [nextItems, nextMovements] = onChange.mock.calls[0];
    expect(nextItems.map((i: DemoInventoryItem) => i.currentStock)).toEqual([5, 500]);
    expect(nextItems[1].lastUnitCostVnd).toBe(750);
    expect(nextMovements.filter((m: DemoStockMovement) => m.note === 'Tồn đầu kỳ' && m.kind === 'IMPORT')).toHaveLength(2);
    expect(nextMovements).toContainEqual(autoSlip);
  });

  it('filters by group and marks automatic slips as view-only', () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText('Lọc theo nhóm'), { target: { value: 'Bao bì tiêu hao' } });
    const table = screen.getByRole('region', { name: 'Bảng tồn kho nguyên liệu' });
    expect(within(table).getByText('Cốc nhựa')).toBeInTheDocument();
    expect(within(table).queryByText('Cà phê hạt')).not.toBeInTheDocument();
    expect(screen.getByText('Tự trừ theo công thức · chỉ xem')).toBeInTheDocument();
  });
});
