import { describe, expect, it } from 'vitest';
import { photodataMenu } from '../../data/menu';
import {
  addCartItem,
  calculateCartTotal,
  calculateLineTotal,
  calculateUnitPrice,
  CartDomainError,
  clearCart,
  createEmptyCart,
  MAX_CART_QUANTITY,
  MAX_NOTE_LENGTH,
  removeCartItem,
  TEST_ICE_CREAM_2FLAVOR_GROUP,
  TEST_SIZE_FIXTURES,
  updateCartItemModifiers,
  updateCartItemNote,
  updateCartItemQuantity,
  validateDiscount,
  validateModifierGroupSelection,
  type ModifierOption,
} from './index';

describe('BrewPOS Deterministic VND Cart Domain Math (BP-06)', () => {
  it('TC-BP06-01: calculates exact INTEGER VND for 2 x (30,000 + 5,000) = 70,000 without floats', () => {
    const testTopping: ModifierOption = {
      id: 'test-topping-5k',
      groupId: 'test-toppings',
      name: 'Topping thử nghiệm 5k',
      priceVnd: 5000,
      quantity: 1,
      origin: 'DEMO_CONFIGURATION',
    };

    const unitPrice = calculateUnitPrice(30000, null, [testTopping]);
    expect(unitPrice).toBe(35000);
    expect(Number.isSafeInteger(unitPrice)).toBe(true);

    const lineTotal = calculateLineTotal(30000, 2, null, [testTopping]);
    expect(lineTotal).toBe(70000);
    expect(Number.isSafeInteger(lineTotal)).toBe(true);

    let cart = createEmptyCart('TEST-01');
    cart = addCartItem(cart, {
      productId: 'test_product_30k',
      productName: 'Món thử nghiệm 30k',
      basePriceVnd: 30000,
      quantity: 2,
      modifiers: [testTopping],
    });

    const totals = calculateCartTotal(cart.lines, cart.discount);
    expect(totals.totalQuantity).toBe(2);
    expect(totals.subtotalVnd).toBe(70000);
    expect(totals.discountVnd).toBe(0);
    expect(totals.totalVnd).toBe(70000);
  });

  it('TC-BP06-02: supports add, merge identical config, separate different modifiers/notes, increment/decrement, 1->0 removal, line removal & clearCart', () => {
    const denDa = photodataMenu.itemsById.get('coffee_01')!;
    const milkTea = photodataMenu.itemsById.get('milk_tea_02')!;
    const topping: ModifierOption = {
      id: 'demo-topping-topping_01',
      groupId: 'demo-milk-tea-toppings',
      name: 'Trân châu dẻo',
      priceVnd: 5000,
      quantity: 1,
      origin: 'DEMO_CONFIGURATION',
    };

    let cart = createEmptyCart('TEST-02');

    // Add first item
    cart = addCartItem(cart, {
      productId: denDa.id,
      productName: denDa.name,
      basePriceVnd: denDa.priceVnd,
      quantity: 1,
    });
    expect(cart.lines).toHaveLength(1);
    expect(calculateCartTotal(cart.lines).totalVnd).toBe(30000);

    // Add identical configuration -> merges quantity to 2
    cart = addCartItem(cart, {
      productId: denDa.id,
      productName: denDa.name,
      basePriceVnd: denDa.priceVnd,
      quantity: 1,
    });
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0]?.quantity).toBe(2);
    expect(calculateCartTotal(cart.lines).totalVnd).toBe(60000);

    // Add same product with note -> stays separate line
    cart = addCartItem(cart, {
      productId: denDa.id,
      productName: denDa.name,
      basePriceVnd: denDa.priceVnd,
      quantity: 1,
      note: 'Ít đá',
    });
    expect(cart.lines).toHaveLength(2);
    expect(calculateCartTotal(cart.lines).totalVnd).toBe(90000);

    // Add product with topping & test size fixture -> distinct line
    cart = addCartItem(cart, {
      productId: milkTea.id,
      productName: milkTea.name,
      basePriceVnd: milkTea.priceVnd,
      quantity: 1,
      size: TEST_SIZE_FIXTURES.M,
      modifiers: [topping],
    });
    expect(cart.lines).toHaveLength(3);
    // 90,000 + (40,000 + 5,000 size M + 5,000 topping) = 140,000
    expect(calculateCartTotal(cart.lines).totalVnd).toBe(140000);

    // Update note & quantity, decrement 1 -> 0 removes cleanly without orphans
    const noteLineId = cart.lines[1]!.lineId;
    cart = updateCartItemNote(cart, noteLineId, 'Không đường');
    expect(cart.lines[1]?.note).toBe('Không đường');

    cart = updateCartItemQuantity(cart, noteLineId, 3);
    expect(cart.lines[1]?.quantity).toBe(3);

    cart = updateCartItemQuantity(cart, noteLineId, 1);
    cart = updateCartItemQuantity(cart, noteLineId, 0);
    expect(cart.lines).toHaveLength(2);
    expect(cart.lines.some((line) => line.lineId === noteLineId)).toBe(false);

    // Remove specific line
    const firstLineId = cart.lines[0]!.lineId;
    cart = removeCartItem(cart, firstLineId);
    expect(cart.lines).toHaveLength(1);
    expect(calculateCartTotal(cart.lines).totalVnd).toBe(50000);

    // Clear entire cart -> empty and 0 VND
    cart = clearCart(cart);
    expect(cart.lines).toHaveLength(0);
    const clearedTotals = calculateCartTotal(cart.lines, cart.discount);
    expect(clearedTotals.totalQuantity).toBe(0);
    expect(clearedTotals.subtotalVnd).toBe(0);
    expect(clearedTotals.totalVnd).toBe(0);
  });

  it('TC-BP06-03: rejects negative/float/NaN/Infinity/overflow values, invalid discounts, invalid modifiers & invalid sold-out adds', () => {
    expect(() => calculateUnitPrice(-1000)).toThrow(CartDomainError);
    expect(() => calculateUnitPrice(30000.5)).toThrow(CartDomainError);
    expect(() => calculateUnitPrice(Number.NaN)).toThrow(CartDomainError);
    expect(() => calculateUnitPrice(Number.POSITIVE_INFINITY)).toThrow(CartDomainError);
    expect(() => calculateUnitPrice(Number.MAX_SAFE_INTEGER + 1)).toThrow(CartDomainError);

    expect(() => calculateLineTotal(30000, 0)).toThrow(CartDomainError);
    expect(() => calculateLineTotal(30000, -1)).toThrow(CartDomainError);
    expect(() => calculateLineTotal(30000, 1.5)).toThrow(CartDomainError);
    expect(() => calculateLineTotal(30000, Number.NaN)).toThrow(CartDomainError);
    expect(() => calculateLineTotal(30000, MAX_CART_QUANTITY + 1)).toThrow(CartDomainError);

    // Overflow via large safe basePriceVnd * valid quantity > Number.MAX_SAFE_INTEGER
    expect(() => calculateLineTotal(Math.floor(Number.MAX_SAFE_INTEGER / 2) + 10, 3)).toThrow(
      /vượt giới hạn/,
    );

    // Invalid modifier price
    const badModifier: ModifierOption = {
      id: 'bad-mod',
      groupId: 'g1',
      name: 'Invalid mod',
      priceVnd: -500,
      origin: 'DEMO_CONFIGURATION',
    };
    expect(() => calculateUnitPrice(30000, null, [badModifier])).toThrow(CartDomainError);
    expect(() =>
      calculateUnitPrice(30000, null, [{ ...badModifier, priceVnd: 2500.25 }]),
    ).toThrow(CartDomainError);

    // Discount boundary rules (rejects negative, > subtotal, allows exact test fixture <= subtotal)
    expect(() =>
      validateDiscount(
        { id: 'd1', label: 'Neg', amountVnd: -1000, origin: 'TEST_FIXTURE' },
        50000,
      ),
    ).toThrow(CartDomainError);
    expect(() =>
      validateDiscount(
        { id: 'd2', label: 'Over', amountVnd: 51000, origin: 'TEST_FIXTURE' },
        50000,
      ),
    ).toThrow(CartDomainError);
    expect(
      validateDiscount(
        { id: 'd3', label: 'Valid test fixture', amountVnd: 10000, origin: 'TEST_FIXTURE' },
        50000,
      ),
    ).toBe(10000);

    // Sold-out & note length & 2-flavor validation
    const cart = createEmptyCart('TEST-03');
    expect(() =>
      addCartItem(cart, {
        productId: 'coffee_03',
        productName: 'Caffe bạc xỉu',
        basePriceVnd: 40000,
        quantity: 1,
        soldOutDemo: true,
      }),
    ).toThrow(/hết hàng/);

    expect(() =>
      addCartItem(cart, {
        productId: 'coffee_01',
        productName: 'Đen đá',
        basePriceVnd: 30000,
        quantity: 1,
        note: 'a'.repeat(MAX_NOTE_LENGTH + 1),
      }),
    ).toThrow(/vượt quá/);

    expect(() => validateModifierGroupSelection(TEST_ICE_CREAM_2FLAVOR_GROUP, ['f1'])).toThrow(
      CartDomainError,
    );
    expect(() =>
      validateModifierGroupSelection(TEST_ICE_CREAM_2FLAVOR_GROUP, ['f1', 'f2', 'f3']),
    ).toThrow(CartDomainError);
    expect(() =>
      validateModifierGroupSelection(TEST_ICE_CREAM_2FLAVOR_GROUP, ['f1', 'f2']),
    ).not.toThrow();

    // Immutable modifier/quantity error leaves input cart untouched
    const seeded = addCartItem(cart, {
      productId: 'coffee_01',
      productName: 'Đen đá',
      basePriceVnd: 30000,
      quantity: 1,
    });
    const lineId = seeded.lines[0]!.lineId;
    expect(() => updateCartItemQuantity(seeded, lineId, -2)).toThrow(CartDomainError);
    expect(() => updateCartItemModifiers(seeded, lineId, null, [badModifier])).toThrow(
      CartDomainError,
    );
    expect(seeded.lines[0]?.quantity).toBe(1);
    expect(seeded.lines[0]?.modifiers).toHaveLength(0);
  });
});
