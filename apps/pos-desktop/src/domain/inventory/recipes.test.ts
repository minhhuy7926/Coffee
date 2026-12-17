import { describe, expect, it } from 'vitest';
import { photodataMenu } from '../../data/menu';
import { RECIPE_SEED, RECIPE_SEED_INVENTORY, mergeRecipeSeed } from '../../data/inventory/recipeSeed';
import {
  applyUsage,
  computeConsumption,
  isLowStock,
  newlyLowItems,
  recipeCostVnd,
  recipeUnitFor,
  type ProductRecipe,
  type StockItemLike,
} from './recipes';

const items: StockItemLike[] = [
  { id: 'cf', name: 'Cà phê', unit: 'kg', currentStock: 1, minStock: 0.5, maxStock: 4, lastUnitCostVnd: 200_000 },
  { id: 'milk', name: 'Sữa tươi', unit: 'lít', currentStock: 2, minStock: 1, maxStock: 5, lastUnitCostVnd: 30_000 },
  { id: 'cup', name: 'Ly', unit: 'cái', currentStock: 3, minStock: 2, maxStock: 10, lastUnitCostVnd: 1_000 },
  { id: 'tc', name: 'Trân châu', unit: 'kg', currentStock: 0.6, minStock: 0.5, maxStock: 2, lastUnitCostVnd: 40_000 },
];
const recipes: ProductRecipe[] = [
  { productId: 'latte', updatedAt: '', lines: [{ itemId: 'cf', quantity: 18 }, { itemId: 'milk', quantity: 150 }, { itemId: 'cup', quantity: 1 }] },
  { productId: 'topping_02', updatedAt: '', lines: [{ itemId: 'tc', quantity: 25 }] },
];

describe('recipe unit conversion', () => {
  it('uses g for kg stock, ml for litre stock and the stock unit otherwise', () => {
    expect(recipeUnitFor('kg')).toEqual({ unit: 'g', toStock: 0.001 });
    expect(recipeUnitFor('lít')).toEqual({ unit: 'ml', toStock: 0.001 });
    expect(recipeUnitFor('quả')).toEqual({ unit: 'quả', toStock: 1 });
  });
});

describe('computeConsumption', () => {
  it('only warns below 20 percent, including zero stock', () => {
    const cup = items[2];
    expect(isLowStock({ ...cup, currentStock: 2 })).toBe(false);
    expect(isLowStock({ ...cup, currentStock: 1.999 })).toBe(true);
    expect(isLowStock({ ...cup, currentStock: 0 })).toBe(true);
  });

  it('multiplies by quantity and adds topping modifiers', () => {
    const { usage, missingRecipes } = computeConsumption(
      [{ productId: 'latte', quantity: 2, modifiers: [{ id: 'demo-topping-topping_02', quantity: 1 }] }],
      recipes,
      items,
    );
    expect(usage.get('cf')).toBe(0.036);
    expect(usage.get('milk')).toBe(0.3);
    expect(usage.get('cup')).toBe(2);
    expect(usage.get('tc')).toBe(0.05);
    expect(missingRecipes).toEqual([]);
  });

  it('reports products without a recipe', () => {
    const { usage, missingRecipes } = computeConsumption([{ productId: 'unknown', quantity: 1, modifiers: [] }], recipes, items);
    expect(usage.size).toBe(0);
    expect(missingRecipes).toEqual(['unknown']);
  });

  it('applies usage without going negative and flags newly low items', () => {
    const { usage } = computeConsumption([{ productId: 'latte', quantity: 2, modifiers: [] }], recipes, items);
    const after = applyUsage(items, usage);
    expect(after.find((i) => i.id === 'cup')?.currentStock).toBe(1);
    expect(newlyLowItems(items, after).map((i) => i.id)).toEqual(['cup']);
    const drained = applyUsage(items, new Map([['cup', 99]]));
    expect(drained.find((i) => i.id === 'cup')?.currentStock).toBe(0);
  });

  it('computes cost per serving from latest unit cost', () => {
    // 18g × 200k/kg + 150ml × 30k/l + 1 × 1k = 3.600 + 4.500 + 1.000
    expect(recipeCostVnd(recipes[0], items)).toBe(9_100);
  });
});

describe('recipe seed', () => {
  it('covers every product in the photodata menu', () => {
    const seeded = new Set(RECIPE_SEED.map((r) => r.productId));
    const missing = photodataMenu.items.filter((p) => !seeded.has(p.id)).map((p) => p.id);
    expect(missing).toEqual([]);
  });

  it('only references ingredients that exist in the seed inventory, with positive quantities', () => {
    const ids = new Set(RECIPE_SEED_INVENTORY.map((i) => i.id));
    for (const recipe of RECIPE_SEED) {
      for (const line of recipe.lines) {
        expect(ids.has(line.itemId), `${recipe.productId} → ${line.itemId}`).toBe(true);
        expect(line.quantity).toBeGreaterThan(0);
      }
    }
    expect(ids.size).toBe(RECIPE_SEED_INVENTORY.length);
  });

  it('keeps every seeded drink below its selling price', () => {
    for (const product of photodataMenu.items) {
      const cost = recipeCostVnd(RECIPE_SEED.find((r) => r.productId === product.id), RECIPE_SEED_INVENTORY);
      expect(cost, product.id).toBeLessThan(product.priceVnd);
    }
  });

  it('merges without overwriting recipes the owner already edited', () => {
    const edited: ProductRecipe = { productId: 'coffee_01', updatedAt: 'x', lines: [{ itemId: 'ing-ca-phe', quantity: 25 }] };
    const merged = mergeRecipeSeed([], [edited]);
    expect(merged.recipes.find((r) => r.productId === 'coffee_01')).toBe(edited);
    expect(merged.addedRecipes).toBe(RECIPE_SEED.length - 1);
    expect(merged.addedItems).toBe(RECIPE_SEED_INVENTORY.length);
    expect(mergeRecipeSeed(merged.inventory, merged.recipes).addedItems).toBe(0);
  });
});
