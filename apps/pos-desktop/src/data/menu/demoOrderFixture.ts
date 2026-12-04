import { photodataMenu } from './photodataSource';
import type { DemoOrderLine, DemoOrderSnapshot } from './types';

export type DemoOrderPreset = 'default' | 'many';

const DEFAULT_FIXTURE_SPECS: ReadonlyArray<{ readonly itemId: string; readonly quantity: number }> = [
  { itemId: 'coffee_01', quantity: 1 },
  { itemId: 'coffee_04', quantity: 2 },
  { itemId: 'matcha_01', quantity: 1 },
  { itemId: 'fruit_tea_01', quantity: 1 },
  { itemId: 'milk_tea_02', quantity: 1 },
  { itemId: 'snack_01', quantity: 1 },
];

const MANY_FIXTURE_SPECS: ReadonlyArray<{ readonly itemId: string; readonly quantity: number }> = [
  { itemId: 'coffee_01', quantity: 2 },
  { itemId: 'coffee_03', quantity: 1 },
  { itemId: 'coffee_04', quantity: 1 },
  { itemId: 'matcha_01', quantity: 1 },
  { itemId: 'matcha_03', quantity: 1 },
  { itemId: 'fruit_tea_01', quantity: 2 },
  { itemId: 'yogurt_01', quantity: 1 },
  { itemId: 'milk_tea_01', quantity: 1 },
  { itemId: 'smoothie_02', quantity: 1 },
  { itemId: 'snack_09', quantity: 1 },
];

function buildDemoOrder(
  orderCode: string,
  specs: ReadonlyArray<{ readonly itemId: string; readonly quantity: number }>,
): DemoOrderSnapshot {
  const lines: DemoOrderLine[] = specs.map((spec, idx) => {
    const item = photodataMenu.itemsById.get(spec.itemId);
    if (!item) {
      throw new Error(`Demo fixture references missing menu item "${spec.itemId}".`);
    }
    return {
      lineId: `demo-line-${idx + 1}-${item.id}`,
      item,
      quantity: spec.quantity,
      lineTotalVnd: item.priceVnd * spec.quantity,
    };
  });

  const totalQuantity = lines.reduce((sum, line) => sum + line.quantity, 0);
  const subtotalVnd = lines.reduce((sum, line) => sum + line.lineTotalVnd, 0);

  return {
    orderCode,
    tableOrChannel: 'Tại quầy · Bàn 04',
    isDemo: true,
    lines,
    totalQuantity,
    subtotalVnd,
    totalVnd: subtotalVnd,
  };
}

export function getDemoOrderSnapshot(preset: DemoOrderPreset = 'default'): DemoOrderSnapshot {
  if (preset === 'many') {
    return buildDemoOrder('DEMO-2409', MANY_FIXTURE_SPECS);
  }
  return buildDemoOrder('DEMO-2408', DEFAULT_FIXTURE_SPECS);
}
