import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import esbuild from "esbuild";

const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");

function createInMemoryD1(sqlMigrations) {
  const db = new DatabaseSync(":memory:");
  for (const sql of sqlMigrations) {
    db.exec(sql);
  }
  const makePrepared = (sql, params = []) => ({
    bind(...nextParams) {
      return makePrepared(sql, nextParams);
    },
    async first() {
      return db.prepare(sql).get(...params) ?? null;
    },
    async all() {
      return { results: db.prepare(sql).all(...params) };
    },
    async run() {
      const info = db.prepare(sql).run(...params);
      return { meta: { changes: Number(info.changes ?? 0) } };
    },
  });
  return {
    prepare(sql) {
      return makePrepared(sql);
    },
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

test("POST /api/v1/devices/self/inventory enforces DEVICE role, syncs real Kho + Công thức including fractional pieces, prunes removed recipes, and pushes APNs only on < 20% transition", async () => {
  const bundleDir = await mkdtemp(join(tmpdir(), "brewpos-dev-inv-sync-"));
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const apnsEnv = {
    APNS_TEAM_ID: "2HLF6M4TZ5",
    APNS_KEY_ID: "KEY1234567",
    APNS_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    APNS_BUNDLE_ID: "com.gianghuy.brewpos.admin",
  };

  try {
    const builtWorker = await esbuild.build({
      entryPoints: [join(process.cwd(), "src", "index.ts")],
      bundle: true,
      format: "esm",
      platform: "neutral",
      write: false,
    });
    const builtSync = await esbuild.build({
      entryPoints: [join(process.cwd(), "src", "deviceInventorySync.ts")],
      bundle: true,
      format: "esm",
      platform: "neutral",
      write: false,
    });
    await writeFile(join(bundleDir, "index.mjs"), builtWorker.outputFiles[0].text, "utf8");
    await writeFile(join(bundleDir, "deviceInventorySync.mjs"), builtSync.outputFiles[0].text, "utf8");

    const worker = (await import(pathToFileURL(join(bundleDir, "index.mjs")).href)).default;
    const syncMod = await import(pathToFileURL(join(bundleDir, "deviceInventorySync.mjs")).href);

    const migrations = await Promise.all(
      [
        "0001_initial.sql",
        "0002_auth.sql",
        "0005_menu_catalog.sql",
        "0012_inventory_drafts.sql",
        "0022_quick_purchase_and_inventory_stock.sql",
        "0023_admin_push_tokens.sql",
      ].map((name) => readFile(join(process.cwd(), "migrations", name), "utf8")),
    );
    const d1 = createInMemoryD1(migrations);

    const adminToken = "A".repeat(43);
    const deviceToken = "D".repeat(43);
    const now = Math.floor(Date.now() / 1000);
    await d1.prepare("INSERT INTO principals (principal_id, role) VALUES ('admin-1', 'ADMIN')").run();
    await d1
      .prepare("INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('t1', 'admin-1', ?1, ?2)")
      .bind(sha256Hex(adminToken), now + 3600)
      .run();
    await d1.prepare("INSERT INTO principals (principal_id, role) VALUES ('pos-1', 'DEVICE')").run();
    await d1
      .prepare("INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('t2', 'pos-1', ?1, ?2)")
      .bind(sha256Hex(deviceToken), now + 3600)
      .run();
    await d1
      .prepare("INSERT INTO admin_push_devices (device_token, principal_id, platform, apns_environment, bundle_id, alerts_enabled, updated_at_epoch) VALUES (?1, 'admin-1', 'ios', 'sandbox', 'com.gianghuy.brewpos.admin', 1, ?2)")
      .bind("ab".repeat(32), now)
      .run();

    await d1.prepare("INSERT INTO menu_categories (category_id, name, is_active, sort_order) VALUES ('coffee', 'Cà phê', 1, 1)").run();
    await d1
      .prepare("INSERT INTO menu_products (product_id, category_id, name, base_price_vnd, image_path, is_active, is_available, sort_order) VALUES ('coffee_01', 'coffee', 'Đen đá', 30000, 'images/den_da.jpg', 1, 1, 1), ('milk_tea_04', 'coffee', 'Trà sữa kem trứng', 45000, 'images/ts.jpg', 1, 1, 2)")
      .run();

    const env = { BREWPOS_DB: d1, ...apnsEnv };

    // 1. Auth + RBAC checks
    assert.equal(
      (await worker.fetch(new Request("https://local.test/api/v1/devices/self/inventory", { method: "POST" }), env)).status,
      401,
    );
    assert.equal(
      (
        await worker.fetch(
          new Request("https://local.test/api/v1/devices/self/inventory", {
            method: "POST",
            headers: { authorization: `Bearer ${adminToken}` },
          }),
          env,
        )
      ).status,
      403,
    );

    const pushCalls = [];
    const mockFetcher = async (url, init) => {
      pushCalls.push({ url, body: JSON.parse(init.body) });
      return new Response("", { status: 200 });
    };
    const pendingTasks = [];
    const mockCtx = { waitUntil: (p) => pendingTasks.push(p) };

    // 2. Initial sync (including low item with 0 stock) must NOT spam initial APNs alerts!
    const initialRes = await syncMod.syncDeviceInventorySnapshot(
      new Request("https://local.test/api/v1/devices/self/inventory", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          inventory: [
            {
              id: "ing-ca-phe",
              name: "Cà phê bột",
              category: "Cà phê & Trà",
              unit: "kg",
              currentStock: 5,
              maxStock: 10,
              lastUnitCostVnd: 235000,
              supplier: "NCC Đà Lạt",
            },
            {
              id: "ing-trung",
              name: "Trứng gà",
              category: "Sữa & Topping",
              unit: "quả",
              currentStock: 30,
              maxStock: 60,
              lastUnitCostVnd: 3500,
              supplier: "",
            },
            {
              id: "ing-ly",
              name: "Ly nhựa",
              category: "Bao bì tiêu hao",
              unit: "cái",
              currentStock: 0,
              maxStock: 500,
              lastUnitCostVnd: 900,
              supplier: "",
            },
          ],
          recipes: [
            {
              productId: "coffee_01",
              lines: [
                { itemId: "ing-ca-phe", quantity: 20 },
                { itemId: "ing-ly", quantity: 1 },
              ],
            },
            {
              productId: "milk_tea_04",
              lines: [{ itemId: "ing-trung", quantity: 0.3 }],
            },
          ],
        }),
      }),
      d1,
      "pos-1",
      apnsEnv,
      mockCtx,
      mockFetcher,
    );
    assert.equal(initialRes.status, 200);
    const initialJson = await initialRes.json();
    assert.equal(initialJson.synced_stock_items, 3);
    assert.equal(initialJson.synced_ingredients, 3);
    assert.equal(initialJson.synced_recipes, 2);
    await Promise.all(pendingTasks.splice(0));
    assert.equal(pushCalls.length, 0);

    // 3. Subsequent sync via worker.fetch where ing-ca-phe drops from 5kg (50%) to 1.5kg (15% < 20%)
    //    and milk_tea_04 recipe is removed -> should prune milk_tea_04 and mark removed items inactive.
    const updateRes = await syncMod.syncDeviceInventorySnapshot(
      new Request("https://local.test/api/v1/devices/self/inventory", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          inventory: [
            {
              id: "ing-ca-phe",
              name: "Cà phê bột",
              category: "Cà phê & Trà",
              unit: "kg",
              currentStock: 1.5,
              maxStock: 10,
              lastUnitCostVnd: 235000,
              supplier: "NCC Đà Lạt",
            },
          ],
          recipes: [
            {
              productId: "coffee_01",
              lines: [{ itemId: "ing-ca-phe", quantity: 25 }],
            },
          ],
        }),
      }),
      d1,
      "pos-1",
      apnsEnv,
      mockCtx,
      mockFetcher,
    );
    assert.equal(updateRes.status, 200);
    await Promise.all(pendingTasks.splice(0));
    assert.equal(pushCalls.length, 1);
    assert.equal(pushCalls[0].body.aps.alert.title, "Nguyên liệu sắp hết");
    assert.match(pushCalls[0].body.aps.alert.body, /Cà phê bột còn 1.5 kg/);

    const draftRows = await d1.prepare("SELECT product_id, quantity_milli FROM inventory_recipe_drafts").all();
    assert.deepEqual(
      draftRows.results.map((row) => ({ ...row })),
      [{ product_id: "coffee_01", quantity_milli: 25000 }],
    );

    const stockRows = await d1.prepare("SELECT item_id, current_stock FROM inventory_stock_items").all();
    assert.deepEqual(
      stockRows.results.map((row) => ({ ...row })),
      [{ item_id: "ing-ca-phe", current_stock: 1.5 }],
    );

    // 4. Route wiring smoke check via worker.fetch as DEVICE
    const routeRes = await worker.fetch(
      new Request("https://local.test/api/v1/devices/self/inventory", {
        method: "POST",
        headers: { authorization: `Bearer ${deviceToken}`, "content-type": "application/json" },
        body: JSON.stringify({ inventory: [], recipes: [] }),
      }),
      env,
    );
    assert.equal(routeRes.status, 200);

    // 5. Real-world edge cases: 64 items with 61 stocked + 3 low-stock, same name in different piece units,
    //    custom item with maxStock = 0, and replacing prior stk-* items without UNIQUE collisions.
    await d1
      .prepare(
        "INSERT INTO inventory_stock_items (item_id, name, category, unit, current_stock, max_stock, last_unit_cost_vnd, supplier, updated_at_epoch) VALUES ('stk-old-1', 'Sữa chua', 'INGREDIENTS', 'hũ', 0, 100, 5000, '', ?1)",
      )
      .bind(now)
      .run();

    const sixtyFourItems = [
      { id: "inv-sc-hu", name: "Sữa chua", category: "Sữa & Topping", unit: "hũ", currentStock: 50, maxStock: 100, lastUnitCostVnd: 5000 },
      { id: "inv-sc-hop", name: "Sữa chua", category: "Sữa & Topping", unit: "hộp", currentStock: 20, maxStock: 40, lastUnitCostVnd: 18000 },
      { id: "inv-zero-max", name: "Nước lọc", category: "Khác", unit: "bình", currentStock: 2, maxStock: 0, lastUnitCostVnd: 15000 },
    ];
    for (let i = 4; i <= 64; i += 1) {
      const isLow = i >= 62;
      sixtyFourItems.push({
        id: `inv-custom-${i}`,
        name: `Nguyên liệu ${i}`,
        category: i === 64 ? "Bao bì tiêu hao" : "Cà phê & Trà",
        unit: "kg",
        currentStock: isLow ? 1 : 5,
        maxStock: 10,
        lastUnitCostVnd: 50000,
      });
    }

    const realWorldRes = await worker.fetch(
      new Request("https://local.test/api/v1/devices/self/inventory", {
        method: "POST",
        headers: { authorization: `Bearer ${deviceToken}`, "content-type": "application/json" },
        body: JSON.stringify({ inventory: sixtyFourItems, recipes: [] }),
      }),
      env,
    );
    assert.equal(realWorldRes.status, 200);
    const realWorldJson = await realWorldRes.json();
    assert.equal(realWorldJson.synced_stock_items, 64);
    assert.equal(realWorldJson.synced_ingredients, 64);
    assert.equal(realWorldJson.skipped_invalid_items, 0);

    const finalStock = await d1
      .prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN current_stock > 0 AND ROUND(current_stock * 1000) * 5 < ROUND(max_stock * 1000) THEN 1 ELSE 0 END) AS low_count FROM inventory_stock_items")
      .first();
    assert.equal(finalStock.total, 64);
    assert.equal(finalStock.low_count, 3);
  } finally {
    await rm(bundleDir, { recursive: true, force: true }).catch(() => {});
  }
});
