import { hashToken } from "./auth";

type Category = { id: string; name: string; is_active: boolean; sort_order: number };
type Product = { id: string; category_id: string; name: string; base_price_vnd: number;
  image_path: string; is_active: boolean; is_available: boolean; sort_order: number };
type Variant = { id: string; product_id: string; name: string; price_adjustment_vnd: number; is_active: boolean };
type Changes = { categories: Category[]; products: Product[]; variants: Variant[] };

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  } });
}

const idPattern = /^[a-z][a-z0-9_]{0,63}$/;
const imagePattern = /^images\/[a-z0-9_]+\/[a-z0-9_]+\.jpg$/;
const validId = (value: unknown) => typeof value === "string" && idPattern.test(value);
const validName = (value: unknown, max: number) => typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= max;
const validSort = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 100000;
const validPrice = (value: unknown, allowZero: boolean) => Number.isSafeInteger(value) && Number(value) >= (allowZero ? 0 : 1) && Number(value) <= 1000000000;

function validateChanges(value: unknown): Changes | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const categories = body.categories ?? [];
  const products = body.products ?? [];
  const variants = body.variants ?? [];
  if (!Array.isArray(categories) || !Array.isArray(products) || !Array.isArray(variants)
    || categories.length + products.length + variants.length < 1
    || categories.length + products.length + variants.length > 100) return null;
  const seen = new Set<string>();
  for (const category of categories) {
    if (!category || typeof category !== "object" || Array.isArray(category)) return null;
    const item = category as Record<string, unknown>;
    if (!validId(item.id) || !validName(item.name, 80) || typeof item.is_active !== "boolean"
      || !validSort(item.sort_order) || seen.has(`c:${item.id}`)) return null;
    seen.add(`c:${item.id}`);
  }
  for (const product of products) {
    if (!product || typeof product !== "object" || Array.isArray(product)) return null;
    const item = product as Record<string, unknown>;
    if (!validId(item.id) || !validId(item.category_id) || !validName(item.name, 120)
      || !validPrice(item.base_price_vnd, false) || typeof item.image_path !== "string"
      || !imagePattern.test(item.image_path) || typeof item.is_active !== "boolean"
      || typeof item.is_available !== "boolean" || !validSort(item.sort_order)
      || seen.has(`p:${item.id}`)) return null;
    seen.add(`p:${item.id}`);
  }
  for (const variant of variants) {
    if (!variant || typeof variant !== "object" || Array.isArray(variant)) return null;
    const item = variant as Record<string, unknown>;
    if (!validId(item.id) || !validId(item.product_id) || !validName(item.name, 80)
      || !validPrice(item.price_adjustment_vnd, true) || typeof item.is_active !== "boolean"
      || seen.has(`v:${item.id}`)) return null;
    seen.add(`v:${item.id}`);
  }
  return { categories: categories as Category[], products: products as Product[], variants: variants as Variant[] };
}

export async function getAdminMenu(db: D1Database): Promise<Response> {
  const [categories, products, variants, latest] = await Promise.all([
    db.prepare("SELECT category_id AS id, name, is_active, sort_order FROM menu_categories ORDER BY sort_order, category_id").all<Category>(),
    db.prepare("SELECT product_id AS id, category_id, name, base_price_vnd, image_path, is_active, is_available, sort_order FROM menu_products ORDER BY sort_order, product_id").all<Product>(),
    db.prepare("SELECT variant_id AS id, product_id, name, price_adjustment_vnd, is_active FROM menu_variants ORDER BY variant_id").all<Variant>(),
    db.prepare("SELECT COALESCE(MAX(revision),0) AS revision FROM menu_revisions").first<{ revision: number }>(),
  ]);
  return reply({ revision: latest?.revision ?? 0,
    categories: categories.results.map((item) => ({ ...item, is_active: Boolean(item.is_active) })),
    products: products.results.map((item) => ({ ...item, is_active: Boolean(item.is_active), is_available: Boolean(item.is_available) })),
    variants: variants.results.map((item) => ({ ...item, is_active: Boolean(item.is_active) })),
  });
}

export async function postAdminMenuRevision(request: Request, db: D1Database): Promise<Response> {
  let raw: string;
  try { raw = await request.text(); } catch { return reply({ error: "INVALID_BODY" }, 400); }
  if (raw.length > 100000) return reply({ error: "BODY_TOO_LARGE" }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return reply({ error: "INVALID_JSON" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "INVALID_BODY" }, 400);
  const requestBody = body as Record<string, unknown>;
  const expectedRevision = requestBody.expected_revision;
  const changes = validateChanges(requestBody.changes);
  if (!Number.isSafeInteger(expectedRevision) || Number(expectedRevision) < 0 || !changes) {
    return reply({ error: "INVALID_MENU_CHANGE" }, 400);
  }
  const current = await db.prepare("SELECT COALESCE(MAX(revision),0) AS revision FROM menu_revisions").first<{ revision: number }>();
  if ((current?.revision ?? 0) !== expectedRevision) return reply({ error: "REVISION_CONFLICT", current_revision: current?.revision ?? 0 }, 409);
  const revision = Number(expectedRevision) + 1;
  const changesJson = JSON.stringify(changes);
  const payloadHash = await hashToken(changesJson);
  const statements: D1PreparedStatement[] = [db.prepare(
    "INSERT INTO menu_revisions (revision, previous_revision, changes_json, payload_hash) VALUES (?1, ?2, ?3, ?4)",
  ).bind(revision, expectedRevision, changesJson, payloadHash)];
  for (const item of changes.categories) statements.push(db.prepare(
    `INSERT INTO menu_categories (category_id, name, is_active, sort_order) VALUES (?1,?2,?3,?4)
     ON CONFLICT(category_id) DO UPDATE SET name=excluded.name, is_active=excluded.is_active,
       sort_order=excluded.sort_order, updated_at_epoch=unixepoch()`,
  ).bind(item.id, item.name, Number(item.is_active), item.sort_order));
  for (const item of changes.products) statements.push(db.prepare(
    `INSERT INTO menu_products (product_id, category_id, name, base_price_vnd, image_path, is_active, is_available, sort_order)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
     ON CONFLICT(product_id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name,
       base_price_vnd=excluded.base_price_vnd, image_path=excluded.image_path,
       is_active=excluded.is_active, is_available=excluded.is_available,
       sort_order=excluded.sort_order, updated_at_epoch=unixepoch()`,
  ).bind(item.id, item.category_id, item.name, item.base_price_vnd, item.image_path,
    Number(item.is_active), Number(item.is_available), item.sort_order));
  for (const item of changes.variants) statements.push(db.prepare(
    `INSERT INTO menu_variants (variant_id, product_id, name, price_adjustment_vnd, is_active)
     VALUES (?1,?2,?3,?4,?5)
     ON CONFLICT(variant_id) DO UPDATE SET product_id=excluded.product_id, name=excluded.name,
       price_adjustment_vnd=excluded.price_adjustment_vnd, is_active=excluded.is_active,
       updated_at_epoch=unixepoch()`,
  ).bind(item.id, item.product_id, item.name, item.price_adjustment_vnd, Number(item.is_active)));
  try { await db.batch(statements); }
  catch { return reply({ error: "MENU_CHANGE_REJECTED" }, 409); }
  return reply({ revision, previous_revision: expectedRevision, payload_hash: payloadHash }, 201);
}
