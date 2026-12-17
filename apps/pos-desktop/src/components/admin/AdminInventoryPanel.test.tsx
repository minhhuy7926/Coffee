import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminInventoryPanel } from './AdminInventoryPanel';
import type { DemoInventoryItem, DemoStockMovement } from '../../data/demoWorkspaceStore';

const quickPurchase = vi.hoisted(() => vi.fn());
vi.mock('../../data/tables/cloudAdminTablesService', () => ({
  tauriCloudAdminTablesService: { available: true, quickPurchase },
}));

const items: DemoInventoryItem[] = [
  { id: 'milk', name: 'Sữa', category: 'Sữa & Topping', unit: 'hộp', currentStock: 2, minStock: 1,
    maxStock: 10, lastUnitCostVnd: 20000, supplier: 'A', updatedAt: '2026-12-17' },
  { id: 'cups', name: 'Ly giấy', category: 'Bao bì tiêu hao', unit: 'cái', currentStock: 5, minStock: 1,
    maxStock: 20, lastUnitCostVnd: 1000, supplier: 'B', updatedAt: '2026-12-17' },
];

function renderPanel() {
  const onChange = vi.fn<(nextItems: DemoInventoryItem[], nextMovements: DemoStockMovement[]) => void>();
  const onCreatePurchaseExpense = vi.fn();
  render(<AdminInventoryPanel items={items} movements={[]} onChange={onChange} onCreatePurchaseExpense={onCreatePurchaseExpense} />);
  const addButtons = screen.getAllByRole('button', { name: '+ Nhập' });
  fireEvent.click(addButtons[0]);
  fireEvent.click(addButtons[1]);
  return { onChange, onCreatePurchaseExpense };
}

describe('AdminInventoryPanel multi-item import', () => {
  beforeEach(() => quickPurchase.mockReset().mockResolvedValue({ status: 'created', range: 'A1' }));

  it('writes each ingredient to its Sheet tab and updates both stock balances', async () => {
    const { onChange, onCreatePurchaseExpense } = renderPanel();
    expect(screen.getByText('Phiếu nhập kho · 2 nguyên liệu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Nhập 2 nguyên liệu và ghi Sheet' }));
    await waitFor(() => expect(quickPurchase).toHaveBeenCalledTimes(2));
    expect(quickPurchase).toHaveBeenNthCalledWith(1, expect.objectContaining({ tab: 'INGREDIENTS', item_name: 'Sữa', amount_vnd: 20000 }));
    expect(quickPurchase).toHaveBeenNthCalledWith(2, expect.objectContaining({ tab: 'SUPPLIES', item_name: 'Ly giấy', amount_vnd: 1000 }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    const [savedItems, savedMovements] = onChange.mock.lastCall!;
    expect(savedItems.map((item) => item.currentStock)).toEqual([3, 6]);
    expect(savedMovements).toHaveLength(2);
    expect(onCreatePurchaseExpense).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(/Đã nhập 2 nguyên liệu/)).toBeInTheDocument();
  });

  it('keeps only the failed line for retry without resending a successful purchase', async () => {
    quickPurchase.mockResolvedValueOnce({ status: 'created', range: 'A1' })
      .mockRejectedValueOnce(new Error('Sheet chưa phản hồi'));
    const { onChange } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Nhập 2 nguyên liệu và ghi Sheet' }));
    expect(await screen.findByText(/Đã ghi 1\/2 dòng/)).toBeInTheDocument();
    expect(screen.getByText('Phiếu nhập kho · 1 nguyên liệu')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Nhập 1 nguyên liệu và ghi Sheet' }));
    await waitFor(() => expect(quickPurchase).toHaveBeenCalledTimes(3));
    expect(quickPurchase.mock.calls.map(([input]) => input.item_name)).toEqual(['Sữa', 'Ly giấy', 'Ly giấy']);
    expect(quickPurchase.mock.calls[1][0].idempotency_key).toBe(quickPurchase.mock.calls[2][0].idempotency_key);
    const [savedItems] = onChange.mock.lastCall!;
    expect(savedItems.map((item) => item.currentStock)).toEqual([3, 6]);
  });
  it('keeps every opening slip even when one save is longer than the 50-slip history', () => {
    const many: DemoInventoryItem[] = Array.from({ length: 55 }, (_, i) => ({ ...items[1], id: `inv-${i}`, name: `Vật tư ${i}` }));
    const existingSlip: DemoStockMovement = {
      id: 'existing', itemId: 'inv-0', itemName: 'Vật tư 0', kind: 'USAGE',
      quantity: 1, unit: 'cái', unitCostVnd: 1000, totalVnd: 1000,
      note: 'Đã dùng', createdAt: '17/12/2026 08:00',
    };
    const onChange = vi.fn();
    render(<AdminInventoryPanel items={many} movements={[existingSlip]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Nhập tồn đầu kỳ' }));
    const cells = screen.getAllByLabelText(/^Số lượng nhập /);
    expect(cells).toHaveLength(55);
    for (const cell of cells) fireEvent.change(cell, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu tồn đầu kỳ' }));
    const nextMovements: DemoStockMovement[] = onChange.mock.calls[0][1];
    expect(nextMovements.filter((m) => m.note === 'Tồn đầu kỳ')).toHaveLength(55);
  }, 20_000);
});
