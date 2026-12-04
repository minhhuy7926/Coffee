const SAFE_RELATIVE_IMAGE_PATTERN = /^images\/[a-z0-9_]+\/[a-z0-9_]+\.jpg$/i;

export function isSafePhotodataImagePath(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== 'string') {
    return false;
  }
  const normalized = rawPath.trim();
  if (
    normalized.includes('..') ||
    normalized.includes('\\') ||
    normalized.startsWith('/') ||
    normalized.includes('://')
  ) {
    return false;
  }
  return SAFE_RELATIVE_IMAGE_PATTERN.test(normalized);
}

/**
 * Resolves a validated photodata relative path (e.g. `images/coffee/den_da.jpg`)
 * into a local static Vite/Tauri public asset URL (`/photodata/images/coffee/den_da.jpg`).
 */
export function resolvePhotodataImageUrl(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/^\.\//, '');
  if (!isSafePhotodataImagePath(cleaned)) {
    throw new Error(`Invalid or unsafe photodata image path: "${rawPath}"`);
  }
  return `/photodata/${cleaned}`;
}
