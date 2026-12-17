import type { ProductRecipe } from '../../domain/inventory/recipes';
import type { DemoInventoryItem } from '../demoWorkspaceStore';

/**
 * Bộ nguyên liệu và công thức MẪU cho 55 món trong `photodata/menu.csv`.
 * Định lượng theo mức phổ biến của quán nước Việt Nam (ly ~500ml) — chủ quán chỉnh lại
 * trong màn "Công thức món". Đơn giá là giá tham khảo, nên cập nhật theo lần nhập thật.
 * Tồn đầu = 0: hãy "Nhập kho" tồn đầu kỳ trước khi bán để cảnh báo sắp hết có ý nghĩa.
 */

type SeedItem = readonly [
  id: string,
  name: string,
  category: DemoInventoryItem['category'],
  unit: string,
  minStock: number,
  maxStock: number,
  unitCostVnd: number,
];

const SEED_ITEMS: readonly SeedItem[] = [
  // Cà phê & Trà
  ['ing-ca-phe', 'Cà phê bột pha phin', 'Cà phê & Trà', 'kg', 1, 5, 235_000],
  ['ing-matcha', 'Bột matcha', 'Cà phê & Trà', 'kg', 0.2, 1, 600_000],
  ['ing-hong-tra', 'Hồng trà (trà đen)', 'Cà phê & Trà', 'kg', 0.3, 2, 200_000],
  ['ing-tra-lai', 'Trà lài / trà xanh nhài', 'Cà phê & Trà', 'kg', 0.3, 2, 180_000],
  // Sữa, kem & topping
  ['ing-sua-tuoi', 'Sữa tươi không đường', 'Sữa & Topping', 'lít', 5, 30, 34_000],
  ['ing-sua-dac', 'Sữa đặc có đường', 'Sữa & Topping', 'kg', 2, 10, 60_000],
  ['ing-sua-chua', 'Sữa chua (hũ 100g)', 'Sữa & Topping', 'hũ', 20, 100, 5_000],
  ['ing-kem-beo', 'Bột kem béo (creamer)', 'Sữa & Topping', 'kg', 1, 5, 90_000],
  ['ing-cot-dua', 'Nước cốt dừa', 'Sữa & Topping', 'lít', 1, 5, 70_000],
  ['ing-kem-tuoi', 'Kem tươi whipping', 'Sữa & Topping', 'lít', 1, 5, 150_000],
  ['ing-bot-pho-mai', 'Bột phô mai', 'Sữa & Topping', 'kg', 0.3, 2, 200_000],
  ['ing-trung', 'Trứng gà', 'Sữa & Topping', 'quả', 10, 60, 3_500],
  ['ing-kem-nen', 'Kem nền vani (hộp)', 'Sữa & Topping', 'lít', 2, 10, 70_000],
  ['ing-tran-chau-den', 'Trân châu đen (khô)', 'Sữa & Topping', 'kg', 1, 6, 45_000],
  ['ing-tran-chau-trang', 'Trân châu trắng giòn (khô)', 'Sữa & Topping', 'kg', 0.5, 3, 80_000],
  ['ing-nha-dam', 'Nha đam', 'Sữa & Topping', 'kg', 1, 5, 30_000],
  // Đường & siro
  ['ing-duong', 'Đường cát trắng', 'Đường & Siro', 'kg', 2, 10, 25_000],
  ['ing-nuoc-duong', 'Nước đường (syrup tự nấu)', 'Đường & Siro', 'lít', 2, 10, 30_000],
  ['ing-duong-den', 'Siro đường đen', 'Đường & Siro', 'lít', 1, 5, 90_000],
  ['ing-sot-socola', 'Sốt socola', 'Đường & Siro', 'kg', 0.3, 2, 180_000],
  ['ing-mut-dau', 'Mứt dâu', 'Đường & Siro', 'kg', 0.5, 3, 160_000],
  ['ing-mut-viet-quat', 'Mứt việt quất', 'Đường & Siro', 'kg', 0.5, 3, 200_000],
  ['ing-siro-bac-ha', 'Siro bạc hà', 'Đường & Siro', 'lít', 0.3, 2, 120_000],
  ['ing-dao-ngam', 'Đào ngâm (cả nước)', 'Đường & Siro', 'kg', 1, 5, 70_000],
  ['ing-muoi', 'Muối', 'Đường & Siro', 'kg', 0.2, 1, 10_000],
  ['ing-muoi-ot', 'Muối ớt / bột ớt chấm', 'Đường & Siro', 'kg', 0.2, 1, 80_000],
  // Hoa quả tươi
  ['ing-xoai', 'Xoài chín', 'Hoa quả tươi', 'kg', 2, 10, 40_000],
  ['ing-xoai-xanh', 'Xoài xanh', 'Hoa quả tươi', 'kg', 2, 10, 35_000],
  ['ing-dau', 'Dâu tây', 'Hoa quả tươi', 'kg', 0.5, 3, 150_000],
  ['ing-cam', 'Cam', 'Hoa quả tươi', 'kg', 3, 15, 35_000],
  ['ing-quyt', 'Quýt', 'Hoa quả tươi', 'kg', 2, 8, 40_000],
  ['ing-chanh', 'Chanh', 'Hoa quả tươi', 'quả', 20, 100, 1_500],
  ['ing-chanh-leo', 'Chanh leo', 'Hoa quả tươi', 'kg', 0.5, 3, 50_000],
  ['ing-dua-xiem', 'Dừa xiêm', 'Hoa quả tươi', 'quả', 10, 60, 15_000],
  ['ing-dua-hau', 'Dưa hấu', 'Hoa quả tươi', 'kg', 3, 15, 15_000],
  ['ing-dua-mat', 'Dứa mật', 'Hoa quả tươi', 'kg', 3, 15, 30_000],
  ['ing-bo', 'Bơ sáp', 'Hoa quả tươi', 'kg', 2, 8, 60_000],
  ['ing-mang-cau', 'Mãng cầu xiêm', 'Hoa quả tươi', 'kg', 1, 5, 70_000],
  ['ing-nho-xanh', 'Nho xanh', 'Hoa quả tươi', 'kg', 1, 5, 90_000],
  ['ing-coc', 'Cóc', 'Hoa quả tươi', 'kg', 2, 8, 30_000],
  ['ing-hoa-qua-mix', 'Hoa quả mix theo mùa (dưa, thanh long, nho…)', 'Hoa quả tươi', 'kg', 3, 15, 50_000],
  ['ing-sa', 'Sả cây', 'Hoa quả tươi', 'kg', 0.2, 1, 30_000],
  // Đồ ăn vặt
  ['ing-snack', 'Snack gói', 'Đồ ăn vặt', 'gói', 10, 60, 6_000],
  ['ing-huong-duong', 'Hướng dương', 'Đồ ăn vặt', 'kg', 1, 5, 90_000],
  ['ing-kho-heo', 'Khô heo', 'Đồ ăn vặt', 'kg', 0.5, 3, 350_000],
  ['ing-kho-ga', 'Khô gà lá chanh', 'Đồ ăn vặt', 'kg', 0.5, 3, 300_000],
  ['ing-kho-bo', 'Khô bò', 'Đồ ăn vặt', 'kg', 0.5, 3, 500_000],
  ['ing-lon-gac-bep', 'Thịt lợn gác bếp', 'Đồ ăn vặt', 'kg', 1, 4, 450_000],
  ['ing-xuc-xich', 'Xúc xích', 'Đồ ăn vặt', 'cái', 10, 60, 5_000],
  ['ing-lap-xuong', 'Lạp xưởng', 'Đồ ăn vặt', 'kg', 0.5, 3, 250_000],
  // Bao bì & đá
  ['ing-ly', 'Ly nhựa kèm nắp', 'Bao bì tiêu hao', 'cái', 100, 1000, 900],
  ['ing-ong-hut', 'Ống hút', 'Bao bì tiêu hao', 'cái', 200, 2000, 150],
  ['ing-coc-kem', 'Cốc giấy + thìa (kem, sữa chua)', 'Bao bì tiêu hao', 'cái', 50, 500, 1_200],
  ['ing-hop-an-vat', 'Hộp / túi đựng đồ ăn vặt', 'Bao bì tiêu hao', 'cái', 50, 500, 800],
  ['ing-da', 'Đá viên', 'Bao bì tiêu hao', 'kg', 20, 100, 3_000],
];

export const RECIPE_SEED_INVENTORY: readonly DemoInventoryItem[] = SEED_ITEMS.map(
  ([id, name, category, unit, minStock, maxStock, lastUnitCostVnd]) => ({
    id,
    name,
    category,
    unit,
    currentStock: 0,
    minStock,
    maxStock,
    lastUnitCostVnd,
    supplier: 'Chưa ghi nhà cung cấp',
    updatedAt: '2026-12-17',
  }),
);

type Line = readonly [itemId: string, quantity: number];

/** Ly + ống hút + đá cho đồ uống mang đi. */
const CUP = (iceGram: number): Line[] => [
  ['ing-da', iceGram],
  ['ing-ly', 1],
  ['ing-ong-hut', 1],
];

const SEED_RECIPES: Readonly<Record<string, readonly Line[]>> = {
  // Cà phê
  coffee_01: [['ing-ca-phe', 20], ['ing-duong', 15], ...CUP(200)],
  coffee_02: [['ing-ca-phe', 20], ['ing-sua-dac', 35], ...CUP(200)],
  coffee_03: [['ing-ca-phe', 10], ['ing-sua-dac', 35], ['ing-sua-tuoi', 60], ...CUP(200)],
  coffee_04: [['ing-ca-phe', 20], ['ing-sua-dac', 25], ['ing-kem-tuoi', 40], ['ing-muoi', 1], ...CUP(200)],
  // Matcha
  matcha_01: [['ing-matcha', 4], ['ing-sua-tuoi', 150], ['ing-nuoc-duong', 20], ...CUP(200)],
  matcha_02: [['ing-matcha', 3], ['ing-sua-tuoi', 120], ['ing-xoai', 80], ['ing-nuoc-duong', 15], ...CUP(180)],
  matcha_03: [['ing-matcha', 3], ['ing-sua-tuoi', 120], ['ing-mut-dau', 30], ...CUP(180)],
  matcha_04: [['ing-matcha', 3], ['ing-sua-tuoi', 120], ['ing-mut-viet-quat', 30], ...CUP(180)],
  matcha_05: [['ing-matcha', 3], ['ing-sua-tuoi', 80], ['ing-cot-dua', 60], ['ing-nuoc-duong', 15], ...CUP(180)],
  // Trà hoa quả
  fruit_tea_01: [['ing-tra-lai', 5], ['ing-hoa-qua-mix', 80], ['ing-chanh-leo', 30], ['ing-nuoc-duong', 30], ...CUP(200)],
  fruit_tea_02: [['ing-hong-tra', 5], ['ing-dao-ngam', 80], ['ing-cam', 60], ['ing-sa', 10], ['ing-nuoc-duong', 25], ...CUP(200)],
  fruit_tea_03: [['ing-tra-lai', 5], ['ing-xoai', 100], ['ing-nuoc-duong', 25], ...CUP(200)],
  fruit_tea_04: [['ing-tra-lai', 5], ['ing-quyt', 100], ['ing-nuoc-duong', 25], ...CUP(200)],
  fruit_tea_05: [['ing-tra-lai', 5], ['ing-nho-xanh', 80], ['ing-nuoc-duong', 25], ...CUP(200)],
  fruit_tea_06: [['ing-tra-lai', 4], ['ing-chanh', 1], ['ing-nha-dam', 40], ['ing-nuoc-duong', 30], ...CUP(200)],
  // Sữa chua
  yogurt_01: [['ing-sua-chua', 2], ['ing-hoa-qua-mix', 120], ['ing-sua-dac', 15], ['ing-da', 80], ['ing-coc-kem', 1]],
  yogurt_02: [['ing-sua-chua', 2], ['ing-xoai', 80], ['ing-sua-dac', 15], ...CUP(150)],
  yogurt_03: [['ing-sua-chua', 2], ['ing-mut-dau', 20], ['ing-sua-dac', 10], ...CUP(150)],
  yogurt_04: [['ing-sua-chua', 2], ['ing-mut-viet-quat', 20], ['ing-sua-dac', 10], ...CUP(150)],
  yogurt_05: [['ing-sua-chua', 2], ['ing-sua-dac', 15], ...CUP(150)],
  // Trà sữa (trân châu tính theo khối lượng khô)
  milk_tea_01: [['ing-sua-tuoi', 200], ['ing-duong-den', 30], ['ing-tran-chau-den', 25], ...CUP(150)],
  milk_tea_02: [['ing-hong-tra', 5], ['ing-kem-beo', 30], ['ing-duong-den', 30], ['ing-tran-chau-den', 25], ...CUP(150)],
  milk_tea_03: [['ing-hong-tra', 6], ['ing-kem-beo', 30], ['ing-nuoc-duong', 25], ...CUP(180)],
  milk_tea_04: [['ing-hong-tra', 6], ['ing-kem-beo', 30], ['ing-nuoc-duong', 20], ['ing-trung', 0.3], ['ing-kem-tuoi', 15], ['ing-duong', 8], ...CUP(150)],
  // Nước ép
  juice_01: [['ing-dua-mat', 350], ['ing-nuoc-duong', 15], ...CUP(120)],
  juice_02: [['ing-cam', 400], ['ing-nuoc-duong', 10], ...CUP(100)],
  juice_03: [['ing-dua-hau', 400], ['ing-nuoc-duong', 10], ...CUP(100)],
  juice_04: [['ing-dua-xiem', 1], ['ing-ong-hut', 1]],
  // Sinh tố
  smoothie_01: [['ing-bo', 120], ['ing-dua-xiem', 0.5], ['ing-sua-dac', 25], ['ing-sua-tuoi', 50], ...CUP(150)],
  smoothie_02: [['ing-xoai', 150], ['ing-sua-dac', 25], ['ing-sua-tuoi', 50], ...CUP(150)],
  smoothie_03: [['ing-mang-cau', 150], ['ing-sua-dac', 25], ['ing-sua-tuoi', 50], ...CUP(150)],
  smoothie_04: [['ing-bo', 150], ['ing-sua-dac', 30], ['ing-sua-tuoi', 50], ...CUP(150)],
  // Kem
  ice_cream_01: [['ing-kem-nen', 120], ['ing-hoa-qua-mix', 100], ['ing-sua-dac', 10], ['ing-coc-kem', 1]],
  ice_cream_02: [['ing-kem-nen', 100], ['ing-cot-dua', 40], ['ing-coc-kem', 1]],
  ice_cream_03: [['ing-kem-nen', 100], ['ing-mut-dau', 30], ['ing-coc-kem', 1]],
  ice_cream_04: [['ing-kem-nen', 100], ['ing-mut-viet-quat', 30], ['ing-coc-kem', 1]],
  ice_cream_05: [['ing-kem-nen', 100], ['ing-sot-socola', 30], ['ing-coc-kem', 1]],
  ice_cream_06: [['ing-kem-nen', 100], ['ing-siro-bac-ha', 20], ['ing-coc-kem', 1]],
  ice_cream_07: [['ing-kem-nen', 120], ['ing-mut-dau', 15], ['ing-sot-socola', 15], ['ing-coc-kem', 1]],
  // Topping (bán lẻ hoặc chọn kèm món đều trừ theo công thức này)
  topping_01: [['ing-tran-chau-trang', 30]],
  topping_02: [['ing-tran-chau-den', 25]],
  topping_03: [['ing-nha-dam', 50], ['ing-nuoc-duong', 10]],
  topping_04: [['ing-trung', 0.3], ['ing-kem-tuoi', 15], ['ing-duong', 8]],
  topping_05: [['ing-kem-tuoi', 15], ['ing-bot-pho-mai', 6], ['ing-sua-tuoi', 10]],
  // Đồ ăn vặt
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

export const RECIPE_SEED: readonly ProductRecipe[] = Object.entries(SEED_RECIPES).map(
  ([productId, lines]) => ({
    productId,
    lines: lines.map(([itemId, quantity]) => ({ itemId, quantity })),
    note: 'Công thức mẫu — chỉnh lại theo quán',
    updatedAt: '2026-12-17',
  }),
);

/**
 * Gộp bộ mẫu vào dữ liệu hiện có mà KHÔNG ghi đè: chỉ thêm nguyên liệu chưa có (theo id)
 * và công thức cho món chưa có công thức.
 */
export function mergeRecipeSeed(
  inventory: readonly DemoInventoryItem[],
  recipes: readonly ProductRecipe[],
): {
  readonly inventory: DemoInventoryItem[];
  readonly recipes: ProductRecipe[];
  readonly addedItems: number;
  readonly addedRecipes: number;
} {
  const haveItem = new Set(inventory.map((i) => i.id));
  const haveRecipe = new Set(recipes.filter((r) => r.lines.length > 0).map((r) => r.productId));
  const newItems = RECIPE_SEED_INVENTORY.filter((i) => !haveItem.has(i.id));
  const newRecipes = RECIPE_SEED.filter((r) => !haveRecipe.has(r.productId));
  return {
    inventory: [...inventory, ...newItems],
    recipes: [...recipes.filter((r) => !newRecipes.some((n) => n.productId === r.productId)), ...newRecipes],
    addedItems: newItems.length,
    addedRecipes: newRecipes.length,
  };
}
