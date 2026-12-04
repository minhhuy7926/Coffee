export type DemoAvailabilityStatus = 'available_demo' | 'sold_out_demo';

/**
 * Isolated DEMO-only availability overrides keyed by verified Photodata item IDs.
 * Never mutates `photodata/manifest.json` or implies real-world stock status.
 */
export const DEMO_SOLD_OUT_ITEM_IDS: ReadonlyArray<string> = [
  'coffee_03', // Caffe bạc xỉu
  'matcha_05', // Coco matcha
  'snack_09', // Set thịt lợn gác bếp 200g
];

export const demoAvailabilityById: Readonly<Record<string, DemoAvailabilityStatus>> =
  Object.freeze(
    Object.fromEntries(DEMO_SOLD_OUT_ITEM_IDS.map((id) => [id, 'sold_out_demo' as const])),
  );

export function isItemSoldOutDemo(
  itemId: string,
  availabilityMap: Readonly<Record<string, DemoAvailabilityStatus>> = demoAvailabilityById,
): boolean {
  return availabilityMap[itemId] === 'sold_out_demo';
}
