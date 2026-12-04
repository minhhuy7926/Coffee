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
async function port() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const value = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return value;
}
async function start(state, env) {
  const listenPort = await port();
  const child = spawn(process.execPath, [wrangler, "dev", "--local", "--ip", "127.0.0.1", "--port", String(listenPort), "--persist-to", state, "--var", "BP18_FAULT_INJECTION:1"], {
    cwd: process.cwd(), env, stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => { logs += chunk.toString(); });
  child.stderr.on("data", (chunk) => { logs += chunk.toString(); });
  const base = `http://127.0.0.1:${listenPort}`;
  for (let n = 0; n < 100; n += 1) {
    if (child.exitCode !== null) throw new Error(`Worker exited: ${logs}`);
    try { if ((await fetch(`${base}/health`)).status === 200) return { child, base }; }
    catch { /* Worker is still starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill("SIGTERM");
  throw new Error(`Worker startup timeout: ${logs}`);
}
async function stop(child) {
  if (child.exitCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
}

test("BP18 duplicate ACK, lost ACK retry, payload conflict", async () => {
  const temp = await mkdtemp(join(tmpdir(), "brewpos-bp18-"));
  const state = join(temp, "state");
  const env = { ...process.env, CI: "1", XDG_CONFIG_HOME: join(temp, "config"), WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: join(temp, "wrangler.log") };
  const common = ["BREWPOS_DB", "--local", "--persist-to", state];
  const execute = (sql) => run(["d1", "execute", ...common, "--command", sql, "--json"], env);
  const credential = randomBytes(32).toString("base64url");
  let worker;
  try {
    const migration = run(["d1", "migrations", "apply", ...common], env);
    assert.equal(migration.code, 0, migration.output);
    assert.equal(execute("INSERT INTO principals (principal_id, role) VALUES ('device-a','DEVICE')").code, 0);
    assert.equal(execute(`INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('device-token', 'device-a', '${hash(credential)}', ${Math.floor(Date.now() / 1000) + 3600})`).code, 0);
    const envelope = (eventId, amount, key = `key-${eventId}`) => {
      const payload_json = JSON.stringify({ event_id: eventId, event_type: "CASH_SALE", amount_vnd: amount, currency: "VND" });
      return { event_id: eventId, idempotency_key: key, payload_hash: hash(payload_json), payload_json, business_date: "2026-11-30" };
    };
    worker = await start(state, env);
    const send = (event, dropAck = false) => fetch(`${worker.base}/api/v1/sync/events`, {
      method: "POST",
      headers: { authorization: `Bearer ${credential}`, "content-type": "application/json", ...(dropAck ? { "x-brewpos-test-drop-ack": "1" } : {}) },
      body: JSON.stringify({ events: [event] }),
    });
    const one = envelope("event-1", 30000);
    const first = await send(one);
    assert.equal(first.status, 200);
    assert.equal((await first.json()).results[0].status, "ACK_NEW");
    for (let n = 0; n < 2; n += 1) {
      const repeated = await send(one);
      assert.equal(repeated.status, 200);
      assert.equal((await repeated.json()).results[0].status, "ACK_DUPLICATE");
    }
    console.log("BP18_DUPLICATE send_count=3 first=ACK_NEW retry=ACK_DUPLICATE");

    const two = envelope("event-2", 40000);
    const lost = await send(two, true);
    assert.equal(lost.status, 503);
    await stop(worker.child);
    worker = await start(state, env);
    const retry = await send(two);
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).results[0].status, "ACK_DUPLICATE");
    console.log("BP18_LOST_ACK after_commit_http=503 restarted_worker=true retry=ACK_DUPLICATE");

    const changed = await send(envelope("event-1", 35000));
    assert.equal(changed.status, 409);
    assert.equal((await changed.json()).results[0].status, "NEEDS_RECONCILIATION");
    const reusedKey = await send(envelope("event-3", 30000, "key-event-1"));
    assert.equal(reusedKey.status, 409);
    const invalidHash = { ...one, payload_hash: "0".repeat(64) };
    assert.equal((await send(invalidHash)).status, 400);
    const counts = execute("SELECT (SELECT COUNT(*) FROM processed_events) AS events, (SELECT COUNT(*) FROM financial_ledger_entries) AS ledger, (SELECT SUM(amount_vnd) FROM financial_ledger_entries) AS total_vnd, (SELECT COUNT(*) FROM sync_conflicts) AS conflicts");
    assert.equal(counts.code, 0, counts.output);
    assert.match(counts.output, /"events":\s*2/);
    assert.match(counts.output, /"ledger":\s*2/);
    assert.match(counts.output, /"total_vnd":\s*70000/);
    assert.match(counts.output, /"conflicts":\s*2/);
    console.log("BP18_CONFLICT changed_payload=409 reused_key=409 invalid_hash=400 events=2 ledger=2 total_vnd=70000 conflicts=2");
  } finally {
    if (worker) await stop(worker.child);
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
