import { describe, expect, it } from 'vitest';
import {
  ALL_CATEGORY_ID,
  DEMO_SOLD_OUT_ITEM_IDS,
  demoAvailabilityById,
  filterMenuItems,
  isItemSoldOutDemo,
  matchesMenuSearch,
  normalizeVietnameseForSearch,
  photodataMenu,
} from './index';

describe('Vietnamese Menu Search, Filter & Demo Availability (BP-05)', () => {
  it('normalizes accented Vietnamese, đ/Đ, uppercase, and consecutive whitespace', () => {
    expect(normalizeVietnameseForSearch('Đen đá')).toBe('den da');
    expect(normalizeVietnameseForSearch('ĐEN   ĐÁ')).toBe('den da');
    expect(normalizeVietnameseForSearch('  Sữa   chua  mix vị  ')).toBe('sua chua mix vi');
    expect(normalizeVietnameseForSearch('Trà sữa trân châu đường đen')).toBe(
      'tra sua tran chau duong den',
    );
  });

  it('matches "Đen đá" across accented, unaccented, uppercase, and partial queries', () => {
    const denDa = photodataMenu.itemsById.get('coffee_01')!;
    expect(denDa.name).toBe('Đen đá');

    for (const query of ['đen đá', 'den da', 'ĐEN ĐÁ', 'den', 'đá', 'da']) {
      expect(matchesMenuSearch(denDa, query)).toBe(true);
    }

    expect(matchesMenuSearch(denDa, 'matcha')).toBe(false);
  });

  it('handles special characters and malformed regex-like inputs safely without throwing', () => {
    const iceCreamMix = photodataMenu.itemsById.get('ice_cream_07')!;
    expect(iceCreamMix.name).toBe('Kem mix vị (2 vị tự chọn)');

    expect(matchesMenuSearch(iceCreamMix, '(2 vị')).toBe(true);
    expect(matchesMenuSearch(iceCreamMix, '(2 vị tự chọn)')).toBe(true);
    expect(matchesMenuSearch(iceCreamMix, '2 vi')).toBe(true);

    expect(() =>
      filterMenuItems(photodataMenu.items, {
        categoryId: ALL_CATEGORY_ID,
        query: '[unclosed(.*+?^$\\',
      }),
    ).not.toThrow();

    expect(
      filterMenuItems(photodataMenu.items, {
        categoryId: ALL_CATEGORY_ID,
        query: '[unclosed(.*+?^$\\',
      }),
    ).toHaveLength(0);
  });

  it('composes category filtering with search and preserves Photodata manifest order', () => {
    const originalFirstId = photodataMenu.items[0]?.id;
    const matchaResults = filterMenuItems(photodataMenu.items, {
      categoryId: ALL_CATEGORY_ID,
      query: 'matcha',
    });
    expect(matchaResults).toHaveLength(5);
    expect(matchaResults.map((i) => i.id)).toEqual([
      'matcha_01',
      'matcha_02',
      'matcha_03',
      'matcha_04',
      'matcha_05',
    ]);

    const coffeeSalt = filterMenuItems(photodataMenu.items, {
      categoryId: 'coffee',
      query: 'muoi',
    });
    expect(coffeeSalt.map((i) => i.id)).toEqual(['coffee_04']);

    // Cross-category exclusion
    const noCrossMatch = filterMenuItems(photodataMenu.items, {
      categoryId: 'coffee',
      query: 'matcha',
    });
    expect(noCrossMatch).toHaveLength(0);

    // Photodata remains untouched
    expect(photodataMenu.items).toHaveLength(55);
    expect(photodataMenu.items[0]?.id).toBe(originalFirstId);
  });

  it('marks isolated DEMO sold-out items without altering Photodata records', () => {
    expect(DEMO_SOLD_OUT_ITEM_IDS.length).toBeGreaterThanOrEqual(1);
    for (const id of DEMO_SOLD_OUT_ITEM_IDS) {
      expect(photodataMenu.itemsById.has(id)).toBe(true);
      expect(demoAvailabilityById[id]).toBe('sold_out_demo');
      expect(isItemSoldOutDemo(id)).toBe(true);
    }

    expect(isItemSoldOutDemo('coffee_01')).toBe(false);
    expect(Object.isFrozen(demoAvailabilityById)).toBe(true);
  });
});
