import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const wrangler = join(process.cwd(), "node_modules", "wrangler", "bin", "wrangler.js");
const hash = (value) => createHash("sha256").update(value).digest("hex");
function run(args, env) {
  const r = spawnSync(process.execPath, [wrangler, ...args], { cwd: process.cwd(), env, encoding: "utf8", timeout: 30000 });
  assert.equal(r.error, undefined, r.error?.message);
  return { code: r.status, output: `${r.stdout}\n${r.stderr}` };
}
async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const value = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return value;
}

test("BP19 ordered menu revisions and protected device pull", async () => {
  const temp = await mkdtemp(join(tmpdir(), "brewpos-bp19-"));
  const state = join(temp, "state");
  const env = { ...process.env, CI: "1", XDG_CONFIG_HOME: join(temp, "config"), WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: join(temp, "wrangler.log") };
  const common = ["BREWPOS_DB", "--local", "--persist-to", state];
  const execute = (sql) => run(["d1", "execute", ...common, "--command", sql, "--json"], env);
  let child;
  try {
    assert.equal(run(["d1", "migrations", "apply", ...common], env).code, 0);
    const change = (price) => JSON.stringify({ products: [{ id: "coffee_01", base_price_vnd: price, is_available: true }] });
    const first = change(30000);
    const second = change(35000);
    const insert = (revision, previous, json) => `INSERT INTO menu_revisions (revision, previous_revision, changes_json, payload_hash) VALUES (${revision}, ${previous}, '${json}', '${hash(json)}')`;
    assert.equal(execute(insert(1, 0, first)).code, 0);
    assert.notEqual(execute(insert(4, 3, second)).code, 0, "missing predecessor must fail");
    assert.equal(execute(insert(2, 1, second)).code, 0);
    assert.notEqual(execute(insert(2, 1, second)).code, 0, "duplicate revision must fail");
    assert.notEqual(execute("UPDATE menu_revisions SET payload_hash = '" + "0".repeat(64) + "' WHERE revision = 2").code, 0);
    const deviceToken = randomBytes(32).toString("base64url");
    const staffToken = randomBytes(32).toString("base64url");
    assert.equal(execute("INSERT INTO principals (principal_id, role) VALUES ('device-a','DEVICE'),('staff','STAFF')").code, 0);
    const expires = Math.floor(Date.now() / 1000) + 3600;
    assert.equal(execute(`INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('device-token','device-a','${hash(deviceToken)}',${expires}),('staff-token','staff','${hash(staffToken)}',${expires})`).code, 0);
    const port = await freePort();
    let logs = "";
    child = spawn(process.execPath, [wrangler, "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", state], { cwd: process.cwd(), env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => { logs += chunk.toString(); });
    child.stderr.on("data", (chunk) => { logs += chunk.toString(); });
    const base = `http://127.0.0.1:${port}`;
    for (let n = 0; n < 100; n += 1) {
      if (child.exitCode !== null) throw new Error(`Worker exited: ${logs}`);
      try { if ((await fetch(`${base}/health`)).status === 200) break; }
      catch { /* starting */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const get = (after, token) => fetch(`${base}/api/v1/menu/revisions?after=${after}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    assert.equal((await get(0, null)).status, 401);
    assert.equal((await get(0, staffToken)).status, 403);
    assert.equal((await get("bad", deviceToken)).status, 400);
    const all = await get(0, deviceToken);
    assert.equal(all.status, 200);
    const allBody = await all.json();
    assert.deepEqual(allBody.revisions.map((r) => r.revision), [1, 2]);
    assert.equal(allBody.latest_revision, 2);
    assert.equal(allBody.revisions[1].payload_hash, hash(second));
    const delta = await get(1, deviceToken);
    assert.deepEqual((await delta.json()).revisions.map((r) => r.revision), [2]);
    const none = await get(2, deviceToken);
    assert.deepEqual((await none.json()).revisions, []);
    console.log("BP19_CLOUD rev1=30000 rev2=35000 after_1=[2] after_2=[] missing=401 staff=403 invalid=400 gap_rejected=true immutable=true");
  } finally {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
