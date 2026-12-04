import rawManifest from './photodata.manifest.json';
import type { ManifestRaw, MenuDataset } from './types';
import { validateAndNormalizeManifest } from './validateMenu';

export const ALL_CATEGORY_ID = 'all' as const;

export const photodataMenu: MenuDataset = validateAndNormalizeManifest(
  rawManifest as ManifestRaw,
);
