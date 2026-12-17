import {
  createInventoryStockItem,
  loadInventoryDraftConfig,
  saveInventoryIngredient,
  saveInventoryRecipe,
  type AdminInventoryStockItem,
  type InventoryDraftConfig,
  type InventoryIngredientDraft,
  type MenuProduct,
  type SeedInventoryRecipesResult,
} from './api';

export interface SeedIngredientSpec {
  readonly id: string;
  readonly name: string;
  readonly stockCategory: 'INGREDIENTS' | 'SUPPLIES';
  readonly stockUnit: string;
  readonly recipeUnit: InventoryIngredientDraft['unit'];
  readonly maxStock: number;
  readonly unitCostVnd: number;
}

export interface SeedRecipeSpec {
  readonly productId: string;
  readonly productName: string;
  readonly lines: readonly (readonly [ingredientId: string, quantity: number])[];
}

export function normalizeVnKey(value: string): string {
  return value.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

type RawSeedItem = readonly [
  id: string,
  name: string,
  stockCategory: 'INGREDIENTS' | 'SUPPLIES',
  stockUnit: string,
  maxStock: number,
  unitCostVnd: number,
];

const RAW_SEED_ITEMS: readonly RawSeedItem[] = [
  ['ing-ca-phe', 'Cà phê bột pha phin', 'INGREDIENTS', 'kg', 5, 235_000],
  ['ing-matcha', 'Bột matcha', 'INGREDIENTS', 'kg', 1, 600_000],
  ['ing-hong-tra', 'Hồng trà (trà đen)', 'INGREDIENTS', 'kg', 2, 200_000],
  ['ing-tra-lai', 'Trà lài / trà xanh nhài', 'INGREDIENTS', 'kg', 2, 180_000],
  ['ing-sua-tuoi', 'Sữa tươi không đường', 'INGREDIENTS', 'lít', 30, 34_000],
  ['ing-sua-dac', 'Sữa đặc có đường', 'INGREDIENTS', 'kg', 10, 60_000],
  ['ing-sua-chua', 'Sữa chua (hũ 100g)', 'INGREDIENTS', 'hũ', 100, 5_000],
  ['ing-kem-beo', 'Bột kem béo (creamer)', 'INGREDIENTS', 'kg', 5, 90_000],
  ['ing-cot-dua', 'Nước cốt dừa', 'INGREDIENTS', 'lít', 5, 70_000],
  ['ing-kem-tuoi', 'Kem tươi whipping', 'INGREDIENTS', 'lít', 5, 150_000],
  ['ing-bot-pho-mai', 'Bột phô mai', 'INGREDIENTS', 'kg', 2, 200_000],
  ['ing-trung', 'Trứng gà', 'INGREDIENTS', 'quả', 60, 3_500],
  ['ing-kem-nen', 'Kem nền vani (hộp)', 'INGREDIENTS', 'lít', 10, 70_000],
  ['ing-tran-chau-den', 'Trân châu đen (khô)', 'INGREDIENTS', 'kg', 6, 45_000],
  ['ing-tran-chau-trang', 'Trân châu trắng giòn (khô)', 'INGREDIENTS', 'kg', 3, 80_000],
  ['ing-nha-dam', 'Nha đam', 'INGREDIENTS', 'kg', 5, 30_000],
  ['ing-duong', 'Đường cát trắng', 'INGREDIENTS', 'kg', 10, 25_000],
  ['ing-nuoc-duong', 'Nước đường (syrup tự nấu)', 'INGREDIENTS', 'lít', 10, 30_000],
  ['ing-duong-den', 'Siro đường đen', 'INGREDIENTS', 'lít', 5, 90_000],
  ['ing-sot-socola', 'Sốt socola', 'INGREDIENTS', 'kg', 2, 180_000],
  ['ing-mut-dau', 'Mứt dâu', 'INGREDIENTS', 'kg', 3, 160_000],
  ['ing-mut-viet-quat', 'Mứt việt quất', 'INGREDIENTS', 'kg', 3, 200_000],
  ['ing-siro-bac-ha', 'Siro bạc hà', 'INGREDIENTS', 'lít', 2, 120_000],
  ['ing-dao-ngam', 'Đào ngâm (cả nước)', 'INGREDIENTS', 'kg', 5, 70_000],
  ['ing-muoi', 'Muối', 'INGREDIENTS', 'kg', 1, 10_000],
  ['ing-muoi-ot', 'Muối ớt / bột ớt chấm', 'INGREDIENTS', 'kg', 1, 80_000],
  ['ing-xoai', 'Xoài chín', 'INGREDIENTS', 'kg', 10, 40_000],
  ['ing-xoai-xanh', 'Xoài xanh', 'INGREDIENTS', 'kg', 10, 35_000],
  ['ing-dau', 'Dâu tây', 'INGREDIENTS', 'kg', 3, 150_000],
  ['ing-cam', 'Cam', 'INGREDIENTS', 'kg', 15, 35_000],
  ['ing-quyt', 'Quýt', 'INGREDIENTS', 'kg', 8, 40_000],
  ['ing-chanh', 'Chanh', 'INGREDIENTS', 'quả', 100, 1_500],
  ['ing-chanh-leo', 'Chanh leo', 'INGREDIENTS', 'kg', 3, 50_000],
  ['ing-dua-xiem', 'Dừa xiêm', 'INGREDIENTS', 'quả', 60, 15_000],
  ['ing-dua-hau', 'Dưa hấu', 'INGREDIENTS', 'kg', 15, 15_000],
  ['ing-dua-mat', 'Dứa mật', 'INGREDIENTS', 'kg', 15, 30_000],
  ['ing-bo', 'Bơ sáp', 'INGREDIENTS', 'kg', 8, 60_000],
  ['ing-mang-cau', 'Mãng cầu xiêm', 'INGREDIENTS', 'kg', 5, 70_000],
  ['ing-nho-xanh', 'Nho xanh', 'INGREDIENTS', 'kg', 5, 90_000],
  ['ing-coc', 'Cóc', 'INGREDIENTS', 'kg', 8, 30_000],
  ['ing-hoa-qua-mix', 'Hoa quả mix theo mùa (dưa, thanh long, nho…)', 'INGREDIENTS', 'kg', 15, 50_000],
  ['ing-sa', 'Sả cây', 'INGREDIENTS', 'kg', 1, 30_000],
  ['ing-snack', 'Snack gói', 'INGREDIENTS', 'gói', 60, 6_000],
  ['ing-huong-duong', 'Hướng dương', 'INGREDIENTS', 'kg', 5, 90_000],
  ['ing-kho-heo', 'Khô heo', 'INGREDIENTS', 'kg', 3, 350_000],
  ['ing-kho-ga', 'Khô gà lá chanh', 'INGREDIENTS', 'kg', 3, 300_000],
  ['ing-kho-bo', 'Khô bò', 'INGREDIENTS', 'kg', 3, 500_000],
  ['ing-lon-gac-bep', 'Thịt lợn gác bếp', 'INGREDIENTS', 'kg', 4, 450_000],
  ['ing-xuc-xich', 'Xúc xích', 'INGREDIENTS', 'cái', 60, 5_000],
  ['ing-lap-xuong', 'Lạp xưởng', 'INGREDIENTS', 'kg', 3, 250_000],
  ['ing-ly', 'Ly nhựa kèm nắp', 'SUPPLIES', 'cái', 1000, 900],
  ['ing-ong-hut', 'Ống hút', 'SUPPLIES', 'cái', 2000, 150],
  ['ing-coc-kem', 'Cốc giấy + thìa (kem, sữa chua)', 'SUPPLIES', 'cái', 500, 1_200],
  ['ing-hop-an-vat', 'Hộp / túi đựng đồ ăn vặt', 'SUPPLIES', 'cái', 500, 800],
  ['ing-da', 'Đá viên', 'SUPPLIES', 'kg', 100, 3_000],
];

function toRecipeUnit(stockUnit: string): InventoryIngredientDraft['unit'] {
  if (stockUnit === 'kg') return 'g';
  if (stockUnit === 'lít') return 'ml';
  return 'cai';
}

export const RECIPE_SEED_INGREDIENTS: readonly SeedIngredientSpec[] = RAW_SEED_ITEMS.map(
  ([id, name, stockCategory, stockUnit, maxStock, unitCostVnd]) => ({
    id,
    name,
    stockCategory,
    stockUnit,
    recipeUnit: toRecipeUnit(stockUnit),
    maxStock,
    unitCostVnd,
  }),
);

type Line = readonly [ingredientId: string, quantity: number];

const CUP = (iceGram: number): Line[] => [
  ['ing-da', iceGram],
  ['ing-ly', 1],
  ['ing-ong-hut', 1],
];

const PRODUCT_NAMES: Readonly<Record<string, string>> = {
  coffee_01: 'Đen đá',
  coffee_02: 'Nâu đá',
  coffee_03: 'Caffe bạc xỉu',
  coffee_04: 'Caffe muối',
  matcha_01: 'Matcha latte',
  matcha_02: 'Matcha xoài',
  matcha_03: 'Matcha dâu',
  matcha_04: 'Matcha việt quất',
  matcha_05: 'Coco matcha',
  fruit_tea_01: 'Trà hoa quả nhiệt đới',
  fruit_tea_02: 'Trà đào cam sả',
  fruit_tea_03: 'Trà xoài',
  fruit_tea_04: 'Trà quýt',
  fruit_tea_05: 'Trà nho xanh',
  fruit_tea_06: 'Trà chanh nha đam',
  yogurt_01: 'Sữa chua hoa quả Mộc Nhiên',
  yogurt_02: 'Sữa chua lắc xoài',
  yogurt_03: 'Sữa chua lắc dâu',
  yogurt_04: 'Sữa chua việt quất',
  yogurt_05: 'Sữa chua nguyên bản',
  milk_tea_01: 'Sữa tươi trân châu đường đen',
  milk_tea_02: 'Trà sữa trân châu đường đen',
  milk_tea_03: 'Hồng trà sữa',
  milk_tea_04: 'Trà sữa kem trứng nướng',
  juice_01: 'Nước ép dứa mật',
  juice_02: 'Nước ép cam',
  juice_03: 'Nước ép dưa hấu',
  juice_04: 'Dừa lạnh',
  smoothie_01: 'Bơ già dừa non',
  smoothie_02: 'Sinh tố xoài',
  smoothie_03: 'Sinh tố mãng cầu',
  smoothie_04: 'Sinh tố bơ',
  ice_cream_01: 'Kem hoa quả Mộc Nhiên',
  ice_cream_02: 'Kem dừa',
  ice_cream_03: 'Kem dâu',
  ice_cream_04: 'Kem việt quất',
  ice_cream_05: 'Kem socola',
  ice_cream_06: 'Kem bạc hà',
  ice_cream_07: 'Kem mix vị (2 vị tự chọn)',
  topping_01: 'Trân châu giòn',
  topping_02: 'Trân châu dẻo',
  topping_03: 'Nha đam',
  topping_04: 'Kem trứng',
  topping_05: 'Kem cheese',
  snack_01: 'Snack',
  snack_02: 'Hướng dương',
  snack_03: 'Hoa quả',
  snack_04: 'Xoài lắc',
  snack_05: 'Cóc lắc',
  snack_06: 'Khô heo',
  snack_07: 'Khô gà',
  snack_08: 'Khô bò',
  snack_09: 'Set thịt lợn gác bếp 200g',
  snack_10: 'Xúc xích',
  snack_11: 'Lạp xưởng',
};

const SEED_LINES: Readonly<Record<string, readonly Line[]>> = {
  coffee_01: [['ing-ca-phe', 20], ['ing-duong', 15], ...CUP(200)],
  coffee_02: [['ing-ca-phe', 20], ['ing-sua-dac', 35], ...CUP(200)],
  coffee_03: [['ing-ca-phe', 10], ['ing-sua-dac', 35], ['ing-sua-tuoi', 60], ...CUP(200)],
  coffee_04: [['ing-ca-phe', 20], ['ing-sua-dac', 25], ['ing-kem-tuoi', 40], ['ing-muoi', 1], ...CUP(200)],
  matcha_01: [['ing-matcha', 4], ['ing-sua-tuoi', 150], ['ing-nuoc-duong', 20], ...CUP(200)],
  matcha_02: [['ing-matcha', 3], ['ing-sua-tuoi', 120], ['ing-xoai', 80], ['ing-nuoc-duong', 15], ...CUP(180)],
  matcha_03: [['ing-matcha', 3], ['ing-sua-tuoi', 120], ['ing-mut-dau', 30], ...CUP(180)],
  matcha_04: [['ing-matcha', 3], ['ing-sua-tuoi', 120], ['ing-mut-viet-quat', 30], ...CUP(180)],
  matcha_05: [['ing-matcha', 3], ['ing-sua-tuoi', 80], ['ing-cot-dua', 60], ['ing-nuoc-duong', 15], ...CUP(180)],
  fruit_tea_01: [['ing-tra-lai', 5], ['ing-hoa-qua-mix', 80], ['ing-chanh-leo', 30], ['ing-nuoc-duong', 30], ...CUP(200)],
  fruit_tea_02: [['ing-hong-tra', 5], ['ing-dao-ngam', 80], ['ing-cam', 60], ['ing-sa', 10], ['ing-nuoc-duong', 25], ...CUP(200)],
  fruit_tea_03: [['ing-tra-lai', 5], ['ing-xoai', 100], ['ing-nuoc-duong', 25], ...CUP(200)],
  fruit_tea_04: [['ing-tra-lai', 5], ['ing-quyt', 100], ['ing-nuoc-duong', 25], ...CUP(200)],
  fruit_tea_05: [['ing-tra-lai', 5], ['ing-nho-xanh', 80], ['ing-nuoc-duong', 25], ...CUP(200)],
  fruit_tea_06: [['ing-tra-lai', 4], ['ing-chanh', 1], ['ing-nha-dam', 40], ['ing-nuoc-duong', 30], ...CUP(200)],
  yogurt_01: [['ing-sua-chua', 2], ['ing-hoa-qua-mix', 120], ['ing-sua-dac', 15], ['ing-da', 80], ['ing-coc-kem', 1]],
  yogurt_02: [['ing-sua-chua', 2], ['ing-xoai', 80], ['ing-sua-dac', 15], ...CUP(150)],
  yogurt_03: [['ing-sua-chua', 2], ['ing-mut-dau', 20], ['ing-sua-dac', 10], ...CUP(150)],
  yogurt_04: [['ing-sua-chua', 2], ['ing-mut-viet-quat', 20], ['ing-sua-dac', 10], ...CUP(150)],
  yogurt_05: [['ing-sua-chua', 2], ['ing-sua-dac', 15], ...CUP(150)],
  milk_tea_01: [['ing-sua-tuoi', 200], ['ing-duong-den', 30], ['ing-tran-chau-den', 25], ...CUP(150)],
  milk_tea_02: [['ing-hong-tra', 5], ['ing-kem-beo', 30], ['ing-duong-den', 30], ['ing-tran-chau-den', 25], ...CUP(150)],
  milk_tea_03: [['ing-hong-tra', 6], ['ing-kem-beo', 30], ['ing-nuoc-duong', 25], ...CUP(180)],
  milk_tea_04: [['ing-hong-tra', 6], ['ing-kem-beo', 30], ['ing-nuoc-duong', 20], ['ing-trung', 0.3], ['ing-kem-tuoi', 15], ['ing-duong', 8], ...CUP(150)],
  juice_01: [['ing-dua-mat', 350], ['ing-nuoc-duong', 15], ...CUP(120)],
  juice_02: [['ing-cam', 400], ['ing-nuoc-duong', 10], ...CUP(100)],
  juice_03: [['ing-dua-hau', 400], ['ing-nuoc-duong', 10], ...CUP(100)],
  juice_04: [['ing-dua-xiem', 1], ['ing-ong-hut', 1]],
  smoothie_01: [['ing-bo', 120], ['ing-dua-xiem', 0.5], ['ing-sua-dac', 25], ['ing-sua-tuoi', 50], ...CUP(150)],
  smoothie_02: [['ing-xoai', 150], ['ing-sua-dac', 25], ['ing-sua-tuoi', 50], ...CUP(150)],
  smoothie_03: [['ing-mang-cau', 150], ['ing-sua-dac', 25], ['ing-sua-tuoi', 50], ...CUP(150)],
  smoothie_04: [['ing-bo', 150], ['ing-sua-dac', 30], ['ing-sua-tuoi', 50], ...CUP(150)],
  ice_cream_01: [['ing-kem-nen', 120], ['ing-hoa-qua-mix', 100], ['ing-sua-dac', 10], ['ing-coc-kem', 1]],
  ice_cream_02: [['ing-kem-nen', 100], ['ing-cot-dua', 40], ['ing-coc-kem', 1]],
  ice_cream_03: [['ing-kem-nen', 100], ['ing-mut-dau', 30], ['ing-coc-kem', 1]],
  ice_cream_04: [['ing-kem-nen', 100], ['ing-mut-viet-quat', 30], ['ing-coc-kem', 1]],
  ice_cream_05: [['ing-kem-nen', 100], ['ing-sot-socola', 30], ['ing-coc-kem', 1]],
  ice_cream_06: [['ing-kem-nen', 100], ['ing-siro-bac-ha', 20], ['ing-coc-kem', 1]],
  ice_cream_07: [['ing-kem-nen', 120], ['ing-mut-dau', 15], ['ing-sot-socola', 15], ['ing-coc-kem', 1]],
  topping_01: [['ing-tran-chau-trang', 30]],
  topping_02: [['ing-tran-chau-den', 25]],
  topping_03: [['ing-nha-dam', 50], ['ing-nuoc-duong', 10]],
  topping_04: [['ing-trung', 0.3], ['ing-kem-tuoi', 15], ['ing-duong', 8]],
  topping_05: [['ing-kem-tuoi', 15], ['ing-bot-pho-mai', 6], ['ing-sua-tuoi', 10]],
  snack_01: [['ing-snack', 1]],
  snack_02: [['ing-huong-duong', 100], ['ing-hop-an-vat', 1]],
  snack_03: [['ing-hoa-qua-mix', 400], ['ing-hop-an-vat', 1]],
  snack_04: [['ing-xoai-xanh', 250], ['ing-muoi-ot', 10], ['ing-hop-an-vat', 1]],
  snack_05: [['ing-coc', 250], ['ing-muoi-ot', 10], ['ing-hop-an-vat', 1]],
  snack_06: [['ing-kho-heo', 40], ['ing-hop-an-vat', 1]],
  snack_07: [['ing-kho-ga', 40], ['ing-hop-an-vat', 1]],
  snack_08: [['ing-kho-bo', 30], ['ing-hop-an-vat', 1]],
  snack_09: [['ing-lon-gac-bep', 200], ['ing-hop-an-vat', 1]],
  snack_10: [['ing-xuc-xich', 1]],
  snack_11: [['ing-lap-xuong', 30]],
};

export const RECIPE_SEED_RECIPES: readonly SeedRecipeSpec[] = Object.entries(SEED_LINES).map(
  ([productId, lines]) => ({
    productId,
    productName: PRODUCT_NAMES[productId] ?? productId,
    lines,
  }),
);

/**
 * Fallback non-destructive seed via existing Cloud endpoints when the deployed Worker
 * does not yet expose POST /api/v1/admin/inventory/seed-recipes.
 */
export async function seedRecipesFallbackViaLiveApi(params: {
  readonly products: readonly MenuProduct[];
  readonly stockItems: readonly AdminInventoryStockItem[];
  readonly currentConfig: InventoryDraftConfig;
  readonly onProgress?: (completed: number, total: number) => void;
}): Promise<SeedInventoryRecipesResult> {
  const existingStockNames = new Set(params.stockItems.map((item) => normalizeVnKey(item.name)));
  const existingIngNames = new Set(params.currentConfig.ingredients.map((item) => normalizeVnKey(item.name)));

  const missingStock = RECIPE_SEED_INGREDIENTS.filter(
    (seed) => !existingStockNames.has(normalizeVnKey(seed.name)),
  );
  const missingIng = RECIPE_SEED_INGREDIENTS.filter(
    (seed) => !existingIngNames.has(normalizeVnKey(seed.name)),
  );

  const productById = new Set(params.products.map((p) => p.id));
  const productByName = new Map<string, string>();
  for (const p of params.products) {
    const key = normalizeVnKey(p.name);
    if (!productByName.has(key)) productByName.set(key, p.id);
  }
  const configuredProducts = new Set(
    params.currentConfig.recipes.filter((r) => r.variant_id === '').map((r) => r.product_id),
  );

  const pendingRecipes: { targetProductId: string; seed: SeedRecipeSpec }[] = [];
  let skippedRecipes = 0;
  let unmatchedRecipes = 0;

  for (const seed of RECIPE_SEED_RECIPES) {
    const matchedId = productById.has(seed.productId)
      ? seed.productId
      : productByName.get(normalizeVnKey(seed.productName));
    if (!matchedId) {
      unmatchedRecipes += 1;
      continue;
    }
    if (configuredProducts.has(matchedId)) {
      skippedRecipes += 1;
      continue;
    }
    pendingRecipes.push({ targetProductId: matchedId, seed });
  }

  const totalSteps = missingStock.length + missingIng.length + pendingRecipes.length;
  let doneSteps = 0;
  const tick = () => {
    doneSteps += 1;
    params.onProgress?.(doneSteps, totalSteps);
  };

  let addedStockItems = 0;
  for (const seed of missingStock) {
    try {
      await createInventoryStockItem({
        name: seed.name,
        category: seed.stockCategory,
        unit: seed.stockUnit,
        current_stock: 0,
        max_stock: seed.maxStock,
        last_unit_cost_vnd: seed.unitCostVnd,
        supplier: '',
      });
      addedStockItems += 1;
    } catch {
      /* Ignore duplicate conflicts and continue seeding remaining stock items. */
    }
    tick();
  }

  let addedIngredients = 0;
  for (const seed of missingIng) {
    try {
      await saveInventoryIngredient({
        name: seed.name,
        unit: seed.recipeUnit,
        reorder_threshold_milli: 0,
        is_active: true,
      });
      addedIngredients += 1;
    } catch {
      /* Ignore duplicate conflicts and resolve exact ID on config reload. */
    }
    tick();
  }

  const latestConfig =
    missingIng.length > 0 ? await loadInventoryDraftConfig() : params.currentConfig;
  const ingIdByName = new Map<string, { ingredient_id: string; unit: InventoryIngredientDraft['unit'] }>();
  for (const ing of latestConfig.ingredients) {
    const key = normalizeVnKey(ing.name);
    if (!ingIdByName.has(key)) {
      ingIdByName.set(key, { ingredient_id: ing.ingredient_id, unit: ing.unit });
    }
  }
  const seedSpecById = new Map(RECIPE_SEED_INGREDIENTS.map((item) => [item.id, item]));

  let addedRecipes = 0;
  for (const entry of pendingRecipes) {
    const lines: { ingredient_id: string; quantity_milli: number; unit: InventoryIngredientDraft['unit'] }[] = [];
    for (const [seedIngId, qty] of entry.seed.lines) {
      const spec = seedSpecById.get(seedIngId);
      const target = spec ? ingIdByName.get(normalizeVnKey(spec.name)) : undefined;
      if (!target) continue;
      lines.push({
        ingredient_id: target.ingredient_id,
        quantity_milli: Math.round(qty * 1000),
        unit: target.unit,
      });
    }
    if (lines.length > 0) {
      const payload = lines.map(({ ingredient_id, quantity_milli }) => ({ ingredient_id, quantity_milli }));
      try {
        await saveInventoryRecipe(entry.targetProductId, '', payload);
        addedRecipes += 1;
      } catch {
        const hasFractionalCai = lines.some(
          (line) => line.unit === 'cai' && line.quantity_milli % 1000 !== 0,
        );
        if (hasFractionalCai) {
          const rounded = lines.map((line) => ({
            ingredient_id: line.ingredient_id,
            quantity_milli:
              line.unit === 'cai' && line.quantity_milli % 1000 !== 0
                ? Math.ceil(line.quantity_milli / 1000) * 1000
                : line.quantity_milli,
          }));
          await saveInventoryRecipe(entry.targetProductId, '', rounded);
          addedRecipes += 1;
        }
      }
    }
    tick();
  }

  return {
    status: 'seeded',
    added_stock_items: addedStockItems,
    added_ingredients: addedIngredients,
    added_recipes: addedRecipes,
    skipped_recipes: skippedRecipes,
    unmatched_recipes: unmatchedRecipes,
    total_configured_recipes: configuredProducts.size + addedRecipes,
  };
}
