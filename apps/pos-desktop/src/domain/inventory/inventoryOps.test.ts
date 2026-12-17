import { describe, expect, it } from 'vitest';
import {
  applyOpeningStock,
  dishesUsingItem,
  isAutoMovement,
  recipeUnitChange,
  toItemDraft,
  trimMovements,
  validateItemDraft,
  vnDayKey,
} from './inventoryOps';
import type { ProductRecipe } from './recipes';

const recipes: ProductRecipe[] = [
  { productId: 'p-nau-da', lines: [{ itemId: 'inv-ca-phe', quantity: 18 }, { itemId: 'inv-sua-dac', quantity: 30 }], updatedAt: '2026-12-17' },
  { productId: 'p-den-da', lines: [{ itemId: 'inv-ca-phe', quantity: 18 }], updatedAt: '2026-12-17' },
  { productId: 'p-tra', lines: [{ itemId: 'inv-ca-phe', quantity: 0 }], updatedAt: '2026-12-17' },
];
const products = [
  { id: 'p-den-da', name: 'Đen đá' },
  { id: 'p-nau-da', name: 'Nâu đá' },
  { id: 'p-tra', name: 'Trà đào' },
];

const item = {
  id: 'inv-ca-phe', name: 'Cà phê hạt', category: 'Cà phê & Trà', unit: 'kg',
  currentStock: 2, minStock: 1, maxStock: 10, lastUnitCostVnd: 250_000, supplier: 'Tự nhập', updatedAt: '2026-12-16',
};

describe('inventory ops', () => {
  it('lists the dishes that use an ingredient, in menu order, ignoring zero quantities', () => {
    expect(dishesUsingItem('inv-ca-phe', recipes, products)).toEqual(['Đen đá', 'Nâu đá']);
    expect(dishesUsingItem('inv-sua-dac', recipes, products)).toEqual(['Nâu đá']);
    expect(dishesUsingItem('inv-khac', recipes, products)).toEqual([]);
  });

  it('keeps a recipe owner that is no longer on the menu visible by id', () => {
    expect(dishesUsingItem('inv-sua-dac', recipes, [])).toEqual(['p-nau-da']);
  });

  it('reports how the recipe unit changes when the stock unit changes', () => {
    expect(recipeUnitChange('kg', 'KG ')).toBeNull();
    expect(recipeUnitChange('kg', 'lít')).toEqual({ before: 'g', after: 'ml' });
    expect(recipeUnitChange('hộp', 'kg')).toEqual({ before: 'hộp', after: 'g' });
  });

  it('never drops today’s automatic slips when trimming history', () => {
    const today = '20261217';
    const manual = Array.from({ length: 60 }, (_, i) => ({ id: `mov-${i}` }));
    const list = [...manual, { id: `auto-usage-${today}-inv-ca-phe` }, { id: 'auto-usage-20261201-inv-ca-phe' }];
    const kept = trimMovements(list, today, 50);
    expect(kept).toHaveLength(51);
    expect(kept.at(-1)).toEqual({ id: `auto-usage-${today}-inv-ca-phe` });
    expect(kept.some((m) => m.id === 'auto-usage-20261201-inv-ca-phe')).toBe(false);
    expect(trimMovements(list.slice(0, 10), today, 50)).toHaveLength(10);
  });

  it('recognises automatic slips and builds the Vietnam day key', () => {
    expect(isAutoMovement({ id: 'auto-usage-20261217-x' })).toBe(true);
    expect(isAutoMovement({ id: 'mov-1' })).toBe(false);
    // 17:30 UTC on 16/12 is already 17/12 in Vietnam.
    expect(vnDayKey(new Date('2026-12-16T17:30:00Z'))).toBe('20261217');
  });

  it('validates an edited ingredient', () => {
    const draft = toItemDraft(item);
    const ok = validateItemDraft({ ...draft, name: '  Cà phê Robusta ', minStock: '1,5' }, ['Sữa đặc']);
    expect(ok).toEqual({
      ok: true,
      value: { name: 'Cà phê Robusta', category: 'Cà phê & Trà', unit: 'kg', minStock: 1.5, maxStock: 10, lastUnitCostVnd: 250_000, supplier: 'Tự nhập' },
    });
    expect(validateItemDraft({ ...draft, name: ' ' }, [])).toMatchObject({ ok: false });
    expect(validateItemDraft({ ...draft, name: 'sữa đặc' }, ['Sữa đặc'])).toEqual({ ok: false, error: 'Đã có nguyên liệu tên "sữa đặc".' });
    expect(validateItemDraft({ ...draft, minStock: '20' }, [])).toEqual({ ok: false, error: 'Ngưỡng tối thiểu không được lớn hơn tối đa.' });
    expect(validateItemDraft({ ...draft, category: 'Khác' }, [])).toMatchObject({ ok: false });
    expect(validateItemDraft({ ...draft, unit: '' }, [])).toMatchObject({ ok: false });
  });

  it('records opening stock as IMPORT slips for the filled rows only', () => {
    const other = { ...item, id: 'inv-sua-dac', name: 'Sữa đặc', unit: 'hộp', currentStock: 0, lastUnitCostVnd: 30_000 };
    const result = applyOpeningStock([item, other], {
      'inv-ca-phe': { quantity: '1,5', unitCostVnd: '240.000' },
      'inv-sua-dac': { quantity: '', unitCostVnd: '' },
    }, '17/12/2026 08:00', '2026-12-17', 'seed');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items[0]).toMatchObject({ currentStock: 3.5, lastUnitCostVnd: 240_000, updatedAt: '2026-12-17' });
    expect(result.items[1]).toBe(other);
    expect(result.movements).toEqual([{
      id: 'mov-opening-seed-inv-ca-phe', itemId: 'inv-ca-phe', itemName: 'Cà phê hạt', kind: 'IMPORT',
      quantity: 1.5, unit: 'kg', unitCostVnd: 240_000, totalVnd: 360_000, note: 'Tồn đầu kỳ', createdAt: '17/12/2026 08:00',
    }]);
  });

  it('keeps the last unit cost when the cost cell is empty and rejects bad rows as a whole', () => {
    const kept = applyOpeningStock([item], { 'inv-ca-phe': { quantity: '2', unitCostVnd: '' } }, 's', 'd', 'x');
    expect(kept.ok && kept.movements[0].unitCostVnd).toBe(250_000);
    expect(applyOpeningStock([item], { 'inv-ca-phe': { quantity: '-1', unitCostVnd: '' } }, 's', 'd', 'x'))
      .toEqual({ ok: false, error: 'Số lượng của "Cà phê hạt" phải lớn hơn 0.' });
    expect(applyOpeningStock([item], {}, 's', 'd', 'x'))
      .toEqual({ ok: false, error: 'Nhập số lượng cho ít nhất một nguyên liệu.' });
  });
});
