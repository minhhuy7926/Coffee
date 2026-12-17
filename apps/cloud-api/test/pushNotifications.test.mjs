import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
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

async function bundleTsModule(bundleDir, entryFile, outName) {
  const built = await esbuild.build({
    entryPoints: [join(process.cwd(), "src", entryFile)],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
  });
  const outFile = join(bundleDir, outName);
  await writeFile(outFile, built.outputFiles[0].text, "utf8");
  return import(pathToFileURL(outFile).href);
}

test("APNs ES256 JWT signs cleanly and push routes + shift/stock triggers + 410 pruning work end-to-end", async () => {
  const bundleDir = await mkdtemp(join(tmpdir(), "brewpos-push-test-"));
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const apnsEnv = {
    APNS_TEAM_ID: "2HLF6M4TZ5",
    APNS_KEY_ID: "ABCD1234EF",
    APNS_PRIVATE_KEY: privatePem.replace(/\n/g, "\\n"),
    APNS_BUNDLE_ID: "com.gianghuy.brewpos.admin",
  };

  try {
    const pushMod = await bundleTsModule(bundleDir, "pushNotifications.ts", "pushNotifications.mjs");
    const shiftsMod = await bundleTsModule(bundleDir, "shifts.ts", "shifts.mjs");
    const stockMod = await bundleTsModule(bundleDir, "inventoryStock.ts", "inventoryStock.mjs");
    const workerMod = await bundleTsModule(bundleDir, "index.ts", "index.mjs");
    const worker = workerMod.default;

    // 1. Verify ES256 JWT header, payload, and ECDSA P-256 signature.
    const jwt = await pushMod.buildApnsJwt(apnsEnv, 1797500000);
    const [headerB64, payloadB64, sigB64] = jwt.split(".");
    assert.ok(headerB64 && payloadB64 && sigB64);
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    assert.deepEqual(header, { alg: "ES256", kid: "ABCD1234EF" });
    assert.deepEqual(payload, { iss: "2HLF6M4TZ5", iat: 1797500000 });
    const sigOk = verify(
      "sha256",
      Buffer.from(`${headerB64}.${payloadB64}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(sigB64, "base64url"),
    );
    assert.equal(sigOk, true);

    // 2. Setup D1 with required migrations (including 0023_admin_push_tokens.sql).
    const migrations = await Promise.all(
      [
        "0001_initial.sql",
        "0002_auth.sql",
        "0006_device_sync_status.sql",
        "0010_demo_sheet_and_shifts.sql",
        "0019_shift_admin_reviews.sql",
        "0020_shift_handover_reference.sql",
        "0022_quick_purchase_and_inventory_stock.sql",
        "0023_admin_push_tokens.sql",
      ].map((name) => readFile(join(process.cwd(), "migrations", name), "utf8")),
    );
    const d1 = createInMemoryD1(migrations);

    const adminToken = "A".repeat(43);
    const deviceToken = "D".repeat(43);
    const now = Math.floor(Date.now() / 1000);
    await d1.prepare("INSERT INTO principals (principal_id, role) VALUES (?1, 'ADMIN')").bind("admin-main").run();
    await d1
      .prepare(
        "INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES (?1, 'admin-main', ?2, ?3)",
      )
      .bind("tok-admin", sha256Hex(adminToken), now + 3600)
      .run();
    await d1.prepare("INSERT INTO principals (principal_id, role) VALUES (?1, 'DEVICE')").bind("pos-1").run();
    await d1
      .prepare(
        "INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES (?1, 'pos-1', ?2, ?3)",
      )
      .bind("tok-device", sha256Hex(deviceToken), now + 3600)
      .run();

    const env = { BREWPOS_DB: d1, ...apnsEnv };

    // 3. RBAC check: DEVICE cannot access /api/v1/admin/push/status or /devices.
    const devForbidden = await worker.fetch(
      new Request("https://local.test/api/v1/admin/push/status", {
        headers: { authorization: `Bearer ${deviceToken}` },
      }),
      env,
    );
    assert.equal(devForbidden.status, 403);

    const unauth = await worker.fetch(new Request("https://local.test/api/v1/admin/push/status"), env);
    assert.equal(unauth.status, 401);

    // 4. Register Admin APNs device token.
    const apnsHexToken = "ab".repeat(32);
    const regResp = await worker.fetch(
      new Request("https://local.test/api/v1/admin/push/devices", {
        method: "POST",
        headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({
          device_token: apnsHexToken.toUpperCase(),
          apns_environment: "sandbox",
          bundle_id: "com.gianghuy.brewpos.admin",
          alerts_enabled: true,
        }),
      }),
      env,
    );
    assert.equal(regResp.status, 200);
    const regJson = await regResp.json();
    assert.equal(regJson.status, "registered");
    assert.equal(regJson.apns_configured, true);
    assert.equal(regJson.active_devices, 1);

    // 5. Capture shift_review push triggered once on needs_admin_review = true.
    const pushedCalls = [];
    const mockFetcher = async (url, init) => {
      pushedCalls.push({ url, init, body: JSON.parse(init.body) });
      return new Response("", { status: 200 });
    };
    const pendingTasks = [];
    const mockCtx = {
      waitUntil(promise) {
        pendingTasks.push(promise);
      },
    };

    const shiftReq = () =>
      new Request("https://local.test/api/v1/devices/self/shifts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          shift_id: "shift-001",
          shift_code: "CA-0021",
          shift_type: "SANG",
          status: "SHIFT_CLOSED",
          opening_float_vnd: 500000,
          expected_cash_vnd: 1500000,
          counted_cash_vnd: 1450000,
          closing_variance_vnd: -50000,
          needs_admin_review: true,
          opened_at: "2026-12-17T07:00:00Z",
          closed_at: "2026-12-17T14:00:00Z",
          closed_by_name_snapshot: "Lan",
        }),
      });

    const shiftRes1 = await shiftsMod.upsertDeviceShiftSummary(shiftReq(), d1, "pos-1", apnsEnv, mockCtx, mockFetcher);
    assert.equal(shiftRes1.status, 200);
    await Promise.all(pendingTasks.splice(0));
    assert.equal(pushedCalls.length, 1);
    assert.equal(pushedCalls[0].url, `https://api.sandbox.push.apple.com/3/device/${apnsHexToken}`);
    assert.equal(pushedCalls[0].init.headers["apns-topic"], "com.gianghuy.brewpos.admin");
    assert.equal(pushedCalls[0].init.headers["apns-push-type"], "alert");
    assert.equal(pushedCalls[0].body.aps.alert.title, "Có ca cần duyệt");
    assert.match(pushedCalls[0].body.aps.alert.body, /CA-0021/);
    assert.equal(pushedCalls[0].body.aps.sound, "default");
    assert.equal(pushedCalls[0].body.brewpos.target, "shifts");

    // Re-syncing the same flagged shift must NOT resend duplicate APNs push.
    const shiftRes2 = await shiftsMod.upsertDeviceShiftSummary(shiftReq(), d1, "pos-1", apnsEnv, mockCtx, mockFetcher);
    assert.equal(shiftRes2.status, 200);
    await Promise.all(pendingTasks.splice(0));
    assert.equal(pushedCalls.length, 1);

    // 6. Crossing < 20% triggers low_stock push.
    const createStockRes = await stockMod.createAdminInventoryStockItem(
      new Request("https://local.test/api/v1/admin/inventory/stock", {
        method: "POST",
        body: JSON.stringify({
          name: "Sữa đặc",
          category: "INGREDIENTS",
          unit: "lon",
          current_stock: 3,
          max_stock: 10,
          last_unit_cost_vnd: 25000,
        }),
      }),
      d1,
      apnsEnv,
      mockCtx,
      mockFetcher,
    );
    assert.equal(createStockRes.status, 201);
    const { item } = await createStockRes.json();
    await Promise.all(pendingTasks.splice(0));
    assert.equal(pushedCalls.length, 1); // 30% does not alert

    const usageRes = await stockMod.recordAdminInventoryMovement(
      new Request(`https://local.test/api/v1/admin/inventory/stock/${item.item_id}/movements`, {
        method: "POST",
        body: JSON.stringify({
          kind: "USAGE",
          quantity: 1.5,
          note: "Pha chế",
        }),
      }),
      d1,
      apnsEnv,
      "admin-main",
      item.item_id,
      mockFetcher,
      mockCtx,
    );
    assert.equal(usageRes.status, 201);
    await Promise.all(pendingTasks.splice(0));
    assert.equal(pushedCalls.length, 2);
    assert.equal(pushedCalls[1].body.aps.alert.title, "Nguyên liệu sắp hết");
    assert.match(pushedCalls[1].body.aps.alert.body, /Sữa đặc còn 1.5 lon/);
    assert.equal(pushedCalls[1].body.brewpos.target, "inventory");

    // 7. Test push endpoint prunes 410 Unregistered token automatically.
    const testPushRes = await pushMod.sendAdminTestPush(
      new Request("https://local.test/api/v1/admin/push/test", {
        method: "POST",
        body: JSON.stringify({ delay_seconds: 0 }),
      }),
      d1,
      apnsEnv,
      async () => new Response(JSON.stringify({ reason: "Unregistered" }), { status: 410 }),
    );
    assert.equal(testPushRes.status, 502);
    const statusAfter410 = await worker.fetch(
      new Request("https://local.test/api/v1/admin/push/status", {
        headers: { authorization: `Bearer ${adminToken}` },
      }),
      env,
    );
    const statusJson = await statusAfter410.json();
    assert.equal(statusJson.active_devices, 0);
  } finally {
    await rm(bundleDir, { recursive: true, force: true }).catch(() => {});
  }
});
