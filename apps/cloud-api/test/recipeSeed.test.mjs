import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

test("POST /api/v1/admin/inventory/seed-recipes enforces ADMIN, seeds 55 ingredients & 55 recipes non-destructively, and allows fractional piece quantities", async () => {
  const bundleDir = await mkdtemp(join(tmpdir(), "brewpos-recipe-seed-"));
  try {
    const builtWorker = await esbuild.build({
      entryPoints: [join(process.cwd(), "src", "index.ts")],
      bundle: true,
      format: "esm",
      platform: "neutral",
      write: false,
    });
    const builtSeed = await esbuild.build({
      entryPoints: [join(process.cwd(), "src", "recipeSeed.ts")],
      bundle: true,
      format: "esm",
      platform: "neutral",
      write: false,
    });
    const workerOut = join(bundleDir, "index.mjs");
    const seedOut = join(bundleDir, "recipeSeed.mjs");
    await writeFile(workerOut, builtWorker.outputFiles[0].text, "utf8");
    await writeFile(seedOut, builtSeed.outputFiles[0].text, "utf8");

    const worker = (await import(pathToFileURL(workerOut).href)).default;
    const seedMod = await import(pathToFileURL(seedOut).href);

    const migrations = await Promise.all(
      [
        "0001_initial.sql",
        "0002_auth.sql",
        "0005_menu_catalog.sql",
        "0012_inventory_drafts.sql",
        "0022_quick_purchase_and_inventory_stock.sql",
      ].map((name) => readFile(join(process.cwd(), "migrations", name), "utf8")),
    );
    const d1 = createInMemoryD1(migrations);

    const adminToken = "A".repeat(43);
    const deviceToken = "D".repeat(43);
    const now = Math.floor(Date.now() / 1000);
    await d1.prepare("INSERT INTO principals (principal_id, role) VALUES (?1, 'ADMIN')").bind("admin-1").run();
    await d1
      .prepare(
        "INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('t1', 'admin-1', ?1, ?2)",
      )
      .bind(sha256Hex(adminToken), now + 3600)
      .run();
    await d1.prepare("INSERT INTO principals (principal_id, role) VALUES (?1, 'DEVICE')").bind("pos-1").run();
    await d1
      .prepare(
        "INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('t2', 'pos-1', ?1, ?2)",
      )
      .bind(sha256Hex(deviceToken), now + 3600)
      .run();

    // Seed menu products: mix of exact IDs + one name-matched custom ID ("custom_den_da" -> "Đen đá")
    await d1
      .prepare("INSERT INTO menu_categories (category_id, name, is_active, sort_order) VALUES ('cat1', 'Đồ uống', 1, 1)")
      .run();
    for (let i = 0; i < seedMod.RECIPE_SEED_RECIPES.length; i += 1) {
      const r = seedMod.RECIPE_SEED_RECIPES[i];
      const pid = i === 0 ? "custom_den_da" : r.productId;
      await d1
        .prepare(
          "INSERT INTO menu_products (product_id, category_id, name, base_price_vnd, image_path, is_active, is_available, sort_order) VALUES (?1, 'cat1', ?2, 35000, 'images/item.jpg', 1, 1, ?3)",
        )
        .bind(pid, r.productName, i + 1)
        .run();
    }

    // Custom pre-existing recipe for coffee_02 ("Nâu đá") must NEVER be overwritten.
    await d1
      .prepare(
        "INSERT INTO inventory_ingredients (ingredient_id, name, unit, reorder_threshold_milli, is_active, updated_at_epoch) VALUES ('custom-cf', 'Cà phê bột pha phin', 'g', 0, 1, ?1)",
      )
      .bind(now)
      .run();
    await d1
      .prepare(
        "INSERT INTO inventory_recipe_drafts (product_id, variant_id, ingredient_id, quantity_milli, updated_at_epoch) VALUES ('coffee_02', '', 'custom-cf', 99000, ?1)",
      )
      .bind(now)
      .run();

    const env = { BREWPOS_DB: d1 };

    assert.equal(
      (await worker.fetch(new Request("https://local.test/api/v1/admin/inventory/seed-recipes", { method: "POST" }), env))
        .status,
      401,
    );
    assert.equal(
      (
        await worker.fetch(
          new Request("https://local.test/api/v1/admin/inventory/seed-recipes", {
            method: "POST",
            headers: { authorization: `Bearer ${deviceToken}` },
          }),
          env,
        )
      ).status,
      403,
    );

    const seedRes1 = await worker.fetch(
      new Request("https://local.test/api/v1/admin/inventory/seed-recipes", {
        method: "POST",
        headers: { authorization: `Bearer ${adminToken}` },
      }),
      env,
    );
    assert.equal(seedRes1.status, 200);
    const body1 = await seedRes1.json();
    assert.equal(body1.added_stock_items, 55);
    assert.equal(body1.added_ingredients, 54); // Cà phê bột pha phin already existed
    assert.equal(body1.added_recipes, 54); // coffee_02 skipped to preserve user edit
    assert.equal(body1.skipped_recipes, 1);
    assert.equal(body1.unmatched_recipes, 0);
    assert.equal(body1.total_configured_recipes, 55);

    // Custom coffee_02 quantity remains 99000 (99g), while name-matched custom_den_da was seeded!
    const coffee02Line = await d1
      .prepare("SELECT quantity_milli FROM inventory_recipe_drafts WHERE product_id = 'coffee_02' AND variant_id = ''")
      .first();
    assert.equal(coffee02Line.quantity_milli, 99000);

    const denDaLines = await d1
      .prepare("SELECT COUNT(*) AS c FROM inventory_recipe_drafts WHERE product_id = 'custom_den_da' AND variant_id = ''")
      .first();
    assert.equal(denDaLines.c, 5);

    // Fractional piece quantities like 0.3 egg (300 milli) & 0.5 coconut (500 milli) are saved & editable via PUT
    const eggLine = await d1
      .prepare(
        "SELECT quantity_milli FROM inventory_recipe_drafts WHERE product_id = 'milk_tea_04' AND ingredient_id = 'ing-trung'",
      )
      .first();
    assert.equal(eggLine.quantity_milli, 300);

    const putFractional = await worker.fetch(
      new Request("https://local.test/api/v1/admin/inventory/recipes/milk_tea_04", {
        method: "PUT",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({
          variant_id: "",
          lines: [{ ingredient_id: "ing-trung", quantity_milli: 400 }],
        }),
      }),
      env,
    );
    assert.equal(putFractional.status, 200);

    // Idempotent second run adds 0 new items/recipes
    const seedRes2 = await worker.fetch(
      new Request("https://local.test/api/v1/admin/inventory/seed-recipes", {
        method: "POST",
        headers: { authorization: `Bearer ${adminToken}` },
      }),
      env,
    );
    assert.equal(seedRes2.status, 200);
    const body2 = await seedRes2.json();
    assert.equal(body2.added_stock_items, 0);
    assert.equal(body2.added_ingredients, 0);
    assert.equal(body2.added_recipes, 0);
  } finally {
    await rm(bundleDir, { recursive: true, force: true }).catch(() => {});
  }
});
