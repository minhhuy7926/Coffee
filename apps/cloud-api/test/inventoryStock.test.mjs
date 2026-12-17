import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import esbuild from "esbuild";

const wrangler = join(process.cwd(), "node_modules", "wrangler", "bin", "wrangler.js");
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

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("inventoryStock alerts strictly below 20%, writes priced IMPORT to Sheet before updating D1 stock, and blocks duplicate retries", async () => {
  const bundleDir = await mkdtemp(join(tmpdir(), "brewpos-stock-unit-"));
  let stockMod;
  try {
    const built = await esbuild.build({
      entryPoints: [join(process.cwd(), "src", "inventoryStock.ts")],
      bundle: true,
      format: "esm",
      platform: "neutral",
      write: false,
    });
    const outFile = join(bundleDir, "inventoryStock.mjs");
    await writeFile(outFile, built.outputFiles[0].text, "utf8");
    stockMod = await import(pathToFileURL(outFile).href);
  } catch (err) {
    await rm(bundleDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  assert.equal(stockMod.isLowStockItem(19.9, 100), true);
  assert.equal(stockMod.isLowStockItem(20, 100), false);
  assert.equal(stockMod.isLowStockItem(0.6, 3), false);
  assert.equal(stockMod.isLowStockItem(0.599, 3), true);
  assert.equal(stockMod.isLowStockItem(1.99, 10), true);
  assert.equal(stockMod.isLowStockItem(2, 10), false);

  const mig22 = await readFile(join(process.cwd(), "migrations", "0022_quick_purchase_and_inventory_stock.sql"), "utf8");
  const d1 = createInMemoryD1([mig22]);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const env = {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "test-sa@brewpos-demo.iam.gserviceaccount.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };

  try {
    // Create item at exact 20% (2 / 10) -> must NOT trigger low stock alert.
    const createResp = await stockMod.createAdminInventoryStockItem(
      new Request("https://local.test/api/v1/admin/inventory/stock", {
        method: "POST",
        body: JSON.stringify({
          name: "Sữa tươi",
          category: "INGREDIENTS",
          unit: "hộp",
          current_stock: 2,
          max_stock: 10,
          last_unit_cost_vnd: 35000,
          supplier: "NCC Mẫu",
        }),
      }),
      d1,
    );
    assert.equal(createResp.status, 201);
    const { item } = await createResp.json();
    assert.equal(item.is_low_stock, false);
    assert.equal(item.stock_percent, 20);

    // Use 0.01 -> 1.99 / 10 = 19.9% -> triggers low stock alert.
    const usageResp = await stockMod.recordAdminInventoryMovement(
      new Request(`https://local.test/api/v1/admin/inventory/stock/${item.item_id}/movements`, {
        method: "POST",
        body: JSON.stringify({
          kind: "USAGE",
          quantity: 0.01,
          note: "Pha chế",
          idempotency_key: "mov-usage-001",
        }),
      }),
      d1,
      env,
      "admin-1",
      item.item_id,
    );
    assert.equal(usageResp.status, 201);
    const usageBody = await usageResp.json();
    assert.equal(usageBody.item.current_stock, 1.99);
    assert.equal(usageBody.item.is_low_stock, true);

    // Priced IMPORT when Sheet fails -> MUST fail and MUST NOT update stock!
    let sheetCalls = 0;
    let sheetOk = false;
    const mockFetcher = async (url) => {
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "mock-google-token" }), { status: 200 });
      }
      sheetCalls += 1;
      if (!sheetOk) return new Response("error", { status: 502 });
      return new Response(JSON.stringify({ updates: { updatedRange: "'Sổ mua hàng (Nguyên liệu)'!A15:F15" } }), {
        status: 200,
      });
    };

    const makeImportReq = () =>
      new Request(`https://local.test/api/v1/admin/inventory/stock/${item.item_id}/movements`, {
        method: "POST",
        body: JSON.stringify({
          kind: "IMPORT",
          quantity: 3,
          unit_cost_vnd: 40000,
          note: "Nhập thêm sữa",
          idempotency_key: "mov-import-001",
        }),
      });

    const failedImport = await stockMod.recordAdminInventoryMovement(
      makeImportReq(),
      d1,
      env,
      "admin-1",
      item.item_id,
      mockFetcher,
    );
    assert.equal(failedImport.status, 502);
    assert.equal(sheetCalls, 1);

    const afterFailList = await (await stockMod.getAdminInventoryStock(d1)).json();
    assert.equal(afterFailList.items[0].current_stock, 1.99);

    // Retry once Sheet succeeds -> stock updates to 4.99, Sheet written once.
    sheetOk = true;
    const okImport = await stockMod.recordAdminInventoryMovement(
      makeImportReq(),
      d1,
      env,
      "admin-1",
      item.item_id,
      mockFetcher,
    );
    assert.equal(okImport.status, 201);
    const okBody = await okImport.json();
    assert.equal(okBody.status, "saved");
    assert.equal(okBody.item.current_stock, 4.99);
    assert.equal(okBody.item.last_unit_cost_vnd, 40000);
    assert.equal(okBody.item.is_low_stock, false);
    assert.equal(okBody.sheet_range, "'Sổ mua hàng (Nguyên liệu)'!A15:F15");
    assert.equal(sheetCalls, 2);

    // Replay with same idempotency_key -> duplicate, no 2nd Sheet write, no double stock increment.
    const replayImport = await stockMod.recordAdminInventoryMovement(
      makeImportReq(),
      d1,
      env,
      "admin-1",
      item.item_id,
      mockFetcher,
    );
    assert.equal(replayImport.status, 200);
    const replayBody = await replayImport.json();
    assert.equal(replayBody.status, "duplicate");
    assert.equal(sheetCalls, 2);

    const finalList = await (await stockMod.getAdminInventoryStock(d1)).json();
    assert.equal(finalList.items[0].current_stock, 4.99);
    assert.equal(finalList.movements.length, 2);
  } finally {
    await rm(bundleDir, { recursive: true, force: true }).catch(() => {});
  }
});

test("inventory stock routes enforce ADMIN role via Wrangler D1", async () => {
  const temp = await mkdtemp(join(tmpdir(), "brewpos-stock-e2e-"));
  const env = {
    ...process.env,
    CI: "1",
    XDG_CONFIG_HOME: join(temp, "config"),
    WRANGLER_SEND_METRICS: "false",
    WRANGLER_LOG_PATH: join(temp, "wrangler.log"),
  };
  const common = ["BREWPOS_DB", "--local", "--persist-to", join(temp, "state")];
  const run = (args) => {
    const result = spawnSync(process.execPath, [wrangler, ...args], {
      cwd: process.cwd(),
      env,
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const query = (sql) => JSON.parse(run(["d1", "execute", ...common, "--command", sql, "--json"]))[0].results;
  const adminToken = randomBytes(32).toString("base64url");
  const deviceToken = randomBytes(32).toString("base64url");
  let worker;

  try {
    run(["d1", "migrations", "apply", ...common]);
    query("INSERT INTO principals (principal_id,role) VALUES ('admin-stk','ADMIN'),('device-stk','DEVICE')");
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(`INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
      ('tok-admin-stk','admin-stk','${sha256Hex(adminToken)}',${expiry}),
      ('tok-device-stk','device-stk','${sha256Hex(deviceToken)}',${expiry})`);

    const port = await freePort();
    worker = spawn(
      process.execPath,
      [wrangler, "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", join(temp, "state")],
      { cwd: process.cwd(), env, stdio: "ignore" },
    );
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 100; i += 1) {
      try {
        ready = (await fetch(`${base}/health`)).ok;
      } catch {
        /* startup */
      }
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, "Wrangler started");

    const deviceRes = await fetch(`${base}/api/v1/admin/inventory/stock`, {
      headers: { authorization: `Bearer ${deviceToken}` },
    });
    assert.equal(deviceRes.status, 403);

    const createRes = await fetch(`${base}/api/v1/admin/inventory/stock`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Đường cát",
        category: "INGREDIENTS",
        unit: "kg",
        current_stock: 1.99,
        max_stock: 10,
        last_unit_cost_vnd: 25000,
        supplier: "",
      }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = await createRes.json();
    assert.equal(createdJson.item.is_low_stock, true);

    // Unconfigured Sheets -> IMPORT with price fails closed with 503 and does not mutate D1 stock.
    const failImportRes = await fetch(
      `${base}/api/v1/admin/inventory/stock/${createdJson.item.item_id}/movements`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({
          kind: "IMPORT",
          quantity: 2,
          unit_cost_vnd: 25000,
          note: "Nhập thử",
          idempotency_key: "e2e-import-001",
        }),
      },
    );
    assert.equal(failImportRes.status, 503);
    const listRes = await (await fetch(`${base}/api/v1/admin/inventory/stock`, {
      headers: { authorization: `Bearer ${adminToken}` },
    })).json();
    assert.equal(listRes.items[0].current_stock, 1.99);
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill("SIGTERM");
      await new Promise((resolve) => {
        worker.once("exit", resolve);
        setTimeout(resolve, 2000);
      });
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch(() => {});
  }
});
