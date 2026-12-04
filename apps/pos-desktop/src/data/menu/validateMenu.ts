import { isSafePhotodataImagePath, resolvePhotodataImageUrl } from './imageResolver';
import type { ManifestRaw, MenuCategory, MenuDataset, MenuItem } from './types';

export function validateAndNormalizeManifest(raw: ManifestRaw): MenuDataset {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Photodata manifest must be a valid JSON object.');
  }
  if (raw.currency !== 'VND') {
    throw new Error(`Expected currency VND, got "${raw.currency}".`);
  }
  if (!Array.isArray(raw.categories) || raw.categories.length === 0) {
    throw new Error('Photodata manifest must define at least one category.');
  }
  if (!Array.isArray(raw.items) || raw.items.length === 0) {
    throw new Error('Photodata manifest must define at least one item.');
  }
  if (raw.item_count !== raw.items.length) {
    throw new Error(
      `Manifest item_count (${raw.item_count}) does not match items length (${raw.items.length}).`,
    );
  }

  const categoryMap = new Map<string, MenuCategory>();
  const categories: MenuCategory[] = raw.categories.map((cat) => {
    const id = cat.id.trim();
    const name = cat.name.trim();
    if (!id || !name) {
      throw new Error('Category id and name must be non-empty.');
    }
    if (categoryMap.has(id)) {
      throw new Error(`Duplicate category id "${id}" in photodata manifest.`);
    }
    if (!Number.isInteger(cat.count) || cat.count <= 0) {
      throw new Error(`Invalid count (${cat.count}) for category "${id}".`);
    }
    const normalized: MenuCategory = { id, name, count: cat.count };
    categoryMap.set(id, normalized);
    return normalized;
  });

  const itemsById = new Map<string, MenuItem>();
  const itemsByCategoryId = new Map<string, MenuItem[]>();
  for (const cat of categories) {
    itemsByCategoryId.set(cat.id, []);
  }

  const items: MenuItem[] = raw.items.map((item) => {
    const id = item.id.trim();
    const name = item.name.trim();
    if (!id || !name) {
      throw new Error('Menu item id and name must be non-empty.');
    }
    if (itemsById.has(id)) {
      throw new Error(`Duplicate menu item id "${id}" in photodata manifest.`);
    }
    const category = categoryMap.get(item.category_id);
    if (!category) {
      throw new Error(`Item "${id}" references unknown category "${item.category_id}".`);
    }
    if (category.name !== item.category.trim()) {
      throw new Error(
        `Item "${id}" category label "${item.category}" mismatches "${category.name}".`,
      );
    }
    if (!Number.isInteger(item.price) || item.price <= 0) {
      throw new Error(`Item "${id}" must have a positive integer VND price, got ${item.price}.`);
    }
    if (item.currency !== 'VND') {
      throw new Error(`Item "${id}" must use currency VND, got "${item.currency}".`);
    }
    if (!isSafePhotodataImagePath(item.image)) {
      throw new Error(`Item "${id}" has unsafe or invalid image path "${item.image}".`);
    }
    if (item.image_width !== 640 || item.image_height !== 640) {
      throw new Error(
        `Item "${id}" has unexpected dimensions ${item.image_width}x${item.image_height}.`,
      );
    }

    const normalized: MenuItem = {
      id,
      name,
      categoryId: category.id,
      categoryName: category.name,
      priceVnd: item.price,
      currency: 'VND',
      rawImagePath: item.image,
      imageSrc: resolvePhotodataImageUrl(item.image),
      imageWidth: item.image_width,
      imageHeight: item.image_height,
      imageSource: item.image_source,
      aiGenerated: Boolean(item.ai_generated),
    };

    itemsById.set(id, normalized);
    itemsByCategoryId.get(category.id)?.push(normalized);
    return normalized;
  });

  for (const cat of categories) {
    const grouped = itemsByCategoryId.get(cat.id) ?? [];
    if (grouped.length !== cat.count) {
      throw new Error(
        `Category "${cat.id}" expects ${cat.count} items, but found ${grouped.length}.`,
      );
    }
  }

  return {
    version: raw.version,
    currency: 'VND',
    itemCount: items.length,
    categories,
    items,
    itemsById,
    itemsByCategoryId,
  };
}
