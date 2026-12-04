import { ALL_CATEGORY_ID } from './photodataSource';
import type { MenuItem } from './types';

const COMBINING_MARKS_REGEX = /[\u0300-\u036f]/g;
const VIETNAMESE_D_REGEX = /[đĐ]/g;
const WHITESPACE_RUN_REGEX = /\s+/g;

/**
 * Normalizes Vietnamese text for case- and diacritic-insensitive substring matching:
 * 1. Replaces `đ`/`Đ` with `d`.
 * 2. Decomposes Unicode (`NFD`) and strips combining diacritical marks.
 * 3. Converts to lowercase and collapses consecutive whitespace.
 * Uses fixed literal regexes only (never builds regex from user input).
 */
export function normalizeVietnameseForSearch(input: string): string {
  if (!input || typeof input !== 'string') {
    return '';
  }

  return input
    .replace(VIETNAMESE_D_REGEX, 'd')
    .normalize('NFD')
    .replace(COMBINING_MARKS_REGEX, '')
    .toLowerCase()
    .replace(WHITESPACE_RUN_REGEX, ' ')
    .trim();
}

export function matchesMenuSearch(item: MenuItem, query: string): boolean {
  const normalizedQuery = normalizeVietnameseForSearch(query);
  if (!normalizedQuery) {
    return true;
  }

  const normalizedName = normalizeVietnameseForSearch(item.name);
  return normalizedName.includes(normalizedQuery);
}

export interface FilterMenuOptions {
  readonly categoryId: string;
  readonly query: string;
}

/**
 * Filters menu items by category and Vietnamese search query while preserving
 * the original manifest item order and keeping all source records immutable.
 */
export function filterMenuItems(
  items: readonly MenuItem[],
  options: FilterMenuOptions,
): readonly MenuItem[] {
  const { categoryId, query } = options;
  const hasCategoryFilter = Boolean(categoryId) && categoryId !== ALL_CATEGORY_ID;
  const normalizedQuery = normalizeVietnameseForSearch(query);

  if (!hasCategoryFilter && !normalizedQuery) {
    return items;
  }

  return items.filter((item) => {
    if (hasCategoryFilter && item.categoryId !== categoryId) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    return normalizeVietnameseForSearch(item.name).includes(normalizedQuery);
  });
}
