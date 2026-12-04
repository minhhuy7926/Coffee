import { describe, expect, it } from 'vitest';
import publicManifestRaw from '../../../public/photodata/manifest.json';
import menuCsvRaw from '../../../../../photodata/menu.csv?raw';
import {
  getDemoOrderSnapshot,
  isSafePhotodataImagePath,
  photodataMenu,
  resolvePhotodataImageUrl,
  validateAndNormalizeManifest,
  type ManifestRaw,
} from './index';

const publicImagesGlob = import.meta.glob('../../../public/photodata/images/*/*.jpg');
const sourceImagesGlob = import.meta.glob('../../../../../photodata/images/*/*.jpg');

describe('Photodata menu dataset & integrity (BP-04)', () => {
  it('loads exactly 10 categories and 55 items with unique IDs and positive integer VND prices', () => {
    expect(photodataMenu.currency).toBe('VND');
    expect(photodataMenu.categories).toHaveLength(10);
    expect(photodataMenu.itemCount).toBe(55);
    expect(photodataMenu.items).toHaveLength(55);

    const seenCategories = new Set(photodataMenu.categories.map((c) => c.id));
    expect(seenCategories.size).toBe(10);

    const seenItems = new Set(photodataMenu.items.map((item) => item.id));
    expect(seenItems.size).toBe(55);

    for (const item of photodataMenu.items) {
      expect(Number.isInteger(item.priceVnd)).toBe(true);
      expect(item.priceVnd).toBeGreaterThan(0);
      expect(item.currency).toBe('VND');
      expect(item.name.trim().length).toBeGreaterThan(0);
      expect(item.imageWidth).toBe(640);
      expect(item.imageHeight).toBe(640);
    }
  });

  it('ensures every category count matches grouped items', () => {
    let total = 0;
    for (const category of photodataMenu.categories) {
      const grouped = photodataMenu.itemsByCategoryId.get(category.id) ?? [];
      expect(grouped).toHaveLength(category.count);
      total += grouped.length;
    }
    expect(total).toBe(55);
  });

  it('validates safe relative image paths and confirms all 55 files exist in both source and public photodata', () => {
    expect(isSafePhotodataImagePath('images/coffee/den_da.jpg')).toBe(true);
    expect(isSafePhotodataImagePath('../secret.jpg')).toBe(false);
    expect(isSafePhotodataImagePath('/photodata/images/coffee/den_da.jpg')).toBe(false);
    expect(isSafePhotodataImagePath('https://example.com/a.jpg')).toBe(false);
    expect(isSafePhotodataImagePath('images\\coffee\\den_da.jpg')).toBe(false);
    expect(resolvePhotodataImageUrl('images/coffee/den_da.jpg')).toBe(
      '/photodata/images/coffee/den_da.jpg',
    );

    const publicKeys = new Set(Object.keys(publicImagesGlob));
    const sourceKeys = new Set(Object.keys(sourceImagesGlob));
    expect(publicKeys.size).toBe(55);
    expect(sourceKeys.size).toBe(55);

    for (const item of photodataMenu.items) {
      expect(item.imageSrc).toBe(`/photodata/${item.rawImagePath}`);
      expect(publicKeys.has(`../../../public/photodata/${item.rawImagePath}`)).toBe(true);
      expect(sourceKeys.has(`../../../../../photodata/${item.rawImagePath}`)).toBe(true);
    }
  });

  it('keeps public/photodata/manifest.json and photodata/menu.csv 100% consistent across all 55 products', () => {
    const normalizedPublic = validateAndNormalizeManifest(publicManifestRaw as ManifestRaw);
    expect(normalizedPublic.itemCount).toBe(55);
    expect(normalizedPublic.categories).toEqual(photodataMenu.categories);

    const lines = menuCsvRaw.trim().split(/\r?\n/);
    expect(lines).toHaveLength(56);

    const headers = lines[0]?.split(',');
    expect(headers).toEqual([
      'id',
      'name',
      'category_id',
      'category',
      'price',
      'currency',
      'image',
    ]);

    for (let i = 1; i < lines.length; i += 1) {
      const cols = lines[i]?.split(',') ?? [];
      expect(cols).toHaveLength(7);
      const [id, name, categoryId, categoryName, priceText, currency, image] = cols;
      const item = photodataMenu.itemsById.get(id);
      expect(item).toBeDefined();
      expect(item?.name).toBe(name);
      expect(item?.categoryId).toBe(categoryId);
      expect(item?.categoryName).toBe(categoryName);
      expect(item?.priceVnd).toBe(Number(priceText));
      expect(item?.currency).toBe(currency);
      expect(item?.rawImagePath).toBe(image);
    }
  });

  it('rejects duplicate IDs cleanly during manifest validation', () => {
    const first = photodataMenu.items[0]!;
    expect(() =>
      validateAndNormalizeManifest({
        version: '1.0',
        currency: 'VND',
        image_base: './',
        item_count: 2,
        categories: [{ id: first.categoryId, name: first.categoryName, count: 2 }],
        items: [
          {
            id: first.id,
            name: first.name,
            category_id: first.categoryId,
            category: first.categoryName,
            price: first.priceVnd,
            currency: 'VND',
            image: first.rawImagePath,
            image_width: 640,
            image_height: 640,
            image_source: first.imageSource,
            ai_generated: true,
          },
          {
            id: first.id,
            name: first.name,
            category_id: first.categoryId,
            category: first.categoryName,
            price: first.priceVnd,
            currency: 'VND',
            image: first.rawImagePath,
            image_width: 640,
            image_height: 640,
            image_source: first.imageSource,
            ai_generated: true,
          },
        ],
      }),
    ).toThrow(/Duplicate menu item id/);
  });

  it('builds consistent static demo order fixtures using only photodata items', () => {
    const defaultOrder = getDemoOrderSnapshot('default');
    expect(defaultOrder.isDemo).toBe(true);
    expect(defaultOrder.lines.length).toBeGreaterThanOrEqual(5);
    const defaultSum = defaultOrder.lines.reduce(
      (sum, line) => sum + line.item.priceVnd * line.quantity,
      0,
    );
    expect(defaultOrder.subtotalVnd).toBe(defaultSum);
    expect(defaultOrder.totalVnd).toBe(defaultSum);

    const manyOrder = getDemoOrderSnapshot('many');
    expect(manyOrder.lines.length).toBeGreaterThanOrEqual(10);
    const manySum = manyOrder.lines.reduce(
      (sum, line) => sum + line.item.priceVnd * line.quantity,
      0,
    );
    expect(manyOrder.totalVnd).toBe(manySum);
  });
});
