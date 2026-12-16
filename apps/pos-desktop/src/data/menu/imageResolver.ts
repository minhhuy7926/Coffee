const SAFE_RELATIVE_IMAGE_PATTERN = /^images\/[a-z0-9_]+\/[a-z0-9_]+\.jpg$/i;
const SAFE_CUSTOM_DATA_URL_PATTERN =
  /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export const MAX_CUSTOM_IMAGE_DATA_URL_LEN = 350_000;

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

export function isSafeCustomImageDataUrl(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== 'string') {
    return false;
  }
  const normalized = rawPath.trim();
  if (normalized.length > MAX_CUSTOM_IMAGE_DATA_URL_LEN) {
    return false;
  }
  return SAFE_CUSTOM_DATA_URL_PATTERN.test(normalized);
}

export function isSafeProductImagePath(rawPath: string): boolean {
  return isSafePhotodataImagePath(rawPath) || isSafeCustomImageDataUrl(rawPath);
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

export function resolveProductImageUrl(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/^\.\//, '');
  if (isSafeCustomImageDataUrl(cleaned)) {
    return cleaned;
  }
  return resolvePhotodataImageUrl(cleaned);
}
