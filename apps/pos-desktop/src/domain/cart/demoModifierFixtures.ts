import { isItemSoldOutDemo, photodataMenu, type MenuItem } from '../../data/menu';
import { addCartItem, createEmptyCart } from './cartOperations';
import type { CartState, ModifierGroupSchema, ModifierOption, SizeOption } from './types';

/**
 * SOURCE DATA topping items extracted from Photodata (`category_id === 'topping'`).
 * Tagged `DEMO_CONFIGURATION` when offered as optional add-ons on `milk_tea` items
 * pending final owner confirmation of per-category topping compatibility rules.
 */
export const DEMO_MILK_TEA_TOPPING_OPTIONS: readonly ModifierOption[] = Object.freeze(
  (photodataMenu.itemsByCategoryId.get('topping') ?? []).map((item) => ({
    id: `demo-topping-${item.id}`,
    groupId: 'demo-milk-tea-toppings',
    name: item.name,
    priceVnd: item.priceVnd,
    quantity: 1,
    origin: 'DEMO_CONFIGURATION' as const,
  })),
);

const NON_TOPPING_TARGET_CATEGORIES = new Set(['topping', 'snack']);

export function getDemoToppingsForItem(item: MenuItem): readonly ModifierOption[] {
  if (!NON_TOPPING_TARGET_CATEGORIES.has(item.categoryId)) {
    return DEMO_MILK_TEA_TOPPING_OPTIONS;
  }
  return [];
}

/**
 * Identifies items whose customization rules require owner decision (`PENDING_OWNER_DECISION`),
 * such as `ice_cream_07` ("Kem mix vị (2 vị tự chọn)") because confirmed flavor list does not exist yet.
 */
export function isPendingFlavorSelectionItem(item: MenuItem): boolean {
  return item.id === 'ice_cream_07';
}

/**
 * Isolated fixtures for deterministic unit testing ONLY (never shown as real production sizes/flavors).
 */
export const TEST_SIZE_FIXTURES: Readonly<Record<'S' | 'M' | 'L', SizeOption>> = Object.freeze({
  S: {
    id: 'test-size-s',
    label: 'Size S (Test)',
    adjustmentVnd: 0,
    available: true,
    origin: 'DEMO_CONFIGURATION',
  },
  M: {
    id: 'test-size-m',
    label: 'Size M (Test)',
    adjustmentVnd: 5000,
    available: true,
    origin: 'DEMO_CONFIGURATION',
  },
  L: {
    id: 'test-size-l',
    label: 'Size L (Test)',
    adjustmentVnd: 10000,
    available: true,
    origin: 'DEMO_CONFIGURATION',
  },
});

export const TEST_ICE_CREAM_2FLAVOR_GROUP: ModifierGroupSchema = Object.freeze({
  id: 'test-ice-cream-flavors',
  name: 'Chọn 2 vị kem (Test Fixture)',
  minSelections: 2,
  maxSelections: 2,
  origin: 'PENDING_OWNER_DECISION',
});

export type DemoCartSeedPreset = 'single' | 'many' | 'tc07';

/**
 * Creates a deterministic interactive cart seeded from real Photodata items for QA/screenshots only.
 */
export function createSeededDemoCart(preset: DemoCartSeedPreset): CartState {
  let cart = createEmptyCart('DEMO-CART');
  const coffee01 = photodataMenu.itemsById.get('coffee_01');
  const coffee04 = photodataMenu.itemsById.get('coffee_04');
  const milkTea02 = photodataMenu.itemsById.get('milk_tea_02');
  const matcha01 = photodataMenu.itemsById.get('matcha_01');
  const fruitTea01 = photodataMenu.itemsById.get('fruit_tea_01');
  const snack01 = photodataMenu.itemsById.get('snack_01');
  const topping01 = DEMO_MILK_TEA_TOPPING_OPTIONS[0];

  if (preset === 'tc07') {
    if (coffee01 && !isItemSoldOutDemo(coffee01.id)) {
      cart = addCartItem(cart, {
        productId: coffee01.id,
        productName: coffee01.name,
        imageSrc: coffee01.imageSrc,
        basePriceVnd: coffee01.priceVnd,
        quantity: 2,
      });
    }
    if (snack01 && !isItemSoldOutDemo(snack01.id)) {
      cart = addCartItem(cart, {
        productId: snack01.id,
        productName: snack01.name,
        imageSrc: snack01.imageSrc,
        basePriceVnd: snack01.priceVnd,
        quantity: 1,
      });
    }
    return cart;
  }

  if (coffee01 && !isItemSoldOutDemo(coffee01.id)) {
    cart = addCartItem(cart, {
      productId: coffee01.id,
      productName: coffee01.name,
      imageSrc: coffee01.imageSrc,
      basePriceVnd: coffee01.priceVnd,
      quantity: 1,
      note: 'Ít đá',
    });
  }

  if (preset === 'single') {
    return cart;
  }

  if (coffee04 && !isItemSoldOutDemo(coffee04.id)) {
    cart = addCartItem(cart, {
      productId: coffee04.id,
      productName: coffee04.name,
      imageSrc: coffee04.imageSrc,
      basePriceVnd: coffee04.priceVnd,
      quantity: 2,
    });
  }
  if (milkTea02 && !isItemSoldOutDemo(milkTea02.id)) {
    cart = addCartItem(cart, {
      productId: milkTea02.id,
      productName: milkTea02.name,
      imageSrc: milkTea02.imageSrc,
      basePriceVnd: milkTea02.priceVnd,
      quantity: 1,
      modifiers: [
        { id: 'sugar_50', groupId: 'sugar_level', name: '50% đường', priceVnd: 0, origin: 'DEMO_CONFIGURATION' },
        ...(topping01 ? [topping01] : []),
      ],
    });
  }
  if (matcha01 && !isItemSoldOutDemo(matcha01.id)) {
    cart = addCartItem(cart, {
      productId: matcha01.id,
      productName: matcha01.name,
      imageSrc: matcha01.imageSrc,
      basePriceVnd: matcha01.priceVnd,
      quantity: 1,
    });
  }
  if (fruitTea01 && !isItemSoldOutDemo(fruitTea01.id)) {
    cart = addCartItem(cart, {
      productId: fruitTea01.id,
      productName: fruitTea01.name,
      imageSrc: fruitTea01.imageSrc,
      basePriceVnd: fruitTea01.priceVnd,
      quantity: 1,
    });
  }
  if (snack01 && !isItemSoldOutDemo(snack01.id)) {
    cart = addCartItem(cart, {
      productId: snack01.id,
      productName: snack01.name,
      imageSrc: snack01.imageSrc,
      basePriceVnd: snack01.priceVnd,
      quantity: 1,
    });
  }

  return cart;
}
