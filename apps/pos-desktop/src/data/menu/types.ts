export interface ManifestCategoryRaw {
  readonly id: string;
  readonly name: string;
  readonly count: number;
}

export interface ManifestItemRaw {
  readonly id: string;
  readonly name: string;
  readonly category_id: string;
  readonly category: string;
  readonly price: number;
  readonly currency: string;
  readonly image: string;
  readonly image_width: number;
  readonly image_height: number;
  readonly image_source: string;
  readonly ai_generated: boolean;
}

export interface ManifestRaw {
  readonly version: string;
  readonly currency: string;
  readonly image_base: string;
  readonly item_count: number;
  readonly categories: readonly ManifestCategoryRaw[];
  readonly items: readonly ManifestItemRaw[];
}

export interface MenuCategory {
  readonly id: string;
  readonly name: string;
  readonly count: number;
}

export interface MenuVariant {
  readonly id: string;
  readonly productId: string;
  readonly name: string;
  readonly priceAdjustmentVnd: number;
  readonly isActive: boolean;
  readonly updatedAt: string;
}

export interface MenuItem {
  readonly id: string;
  readonly name: string;
  readonly categoryId: string;
  readonly categoryName: string;
  readonly priceVnd: number;
  readonly currency: 'VND';
  readonly rawImagePath: string;
  readonly imageSrc: string;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly imageSource: string;
  readonly aiGenerated: boolean;
  readonly isActive?: boolean;
  readonly isAvailable?: boolean;
  readonly variants?: readonly MenuVariant[];
}

export interface MenuDataset {
  readonly version: string;
  readonly currency: 'VND';
  readonly itemCount: number;
  readonly categories: readonly MenuCategory[];
  readonly items: readonly MenuItem[];
  readonly itemsById: ReadonlyMap<string, MenuItem>;
  readonly itemsByCategoryId: ReadonlyMap<string, readonly MenuItem[]>;
}

export interface DemoOrderLine {
  readonly lineId: string;
  readonly item: MenuItem;
  readonly quantity: number;
  readonly lineTotalVnd: number;
}

export interface DemoOrderSnapshot {
  readonly orderCode: string;
  readonly tableOrChannel: string;
  readonly isDemo: true;
  readonly lines: readonly DemoOrderLine[];
  readonly totalQuantity: number;
  readonly subtotalVnd: number;
  readonly totalVnd: number;
}
