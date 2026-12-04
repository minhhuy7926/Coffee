import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const wrangler = join(process.cwd(), "node_modules", "wrangler", "bin", "wrangler.js");

function run(args, env) {
  const result = spawnSync(process.execPath, [wrangler, ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    env,
    timeout: 30_000,
  });
  assert.equal(result.error, undefined, result.error?.message);
  return { code: result.status, output: `${result.stdout}\n${result.stderr}` };
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

async function waitForHealth(url, child) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Wrangler exited ${child.exitCode}`);
    try {
      return await fetch(url);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Wrangler did not start within 10 seconds");
}

test("BP16 local D1 migration, constraints, and versioned health", async () => {
  const temp = await mkdtemp(join(tmpdir(), "brewpos-bp16-"));
  const state = join(temp, "state");
  const env = {
    ...process.env,
    CI: "1",
    XDG_CONFIG_HOME: join(temp, "config"),
    WRANGLER_SEND_METRICS: "false",
    WRANGLER_LOG_PATH: join(temp, "wrangler.log"),
  };
  const common = ["BREWPOS_DB", "--local", "--persist-to", state];
  const execute = (sql) => run(["d1", "execute", ...common, "--command", sql, "--json"], env);
  let child;
  try {
    const migration = run(["d1", "migrations", "apply", ...common], env);
    assert.equal(migration.code, 0, migration.output);
    assert.match(migration.output, /0001_initial\.sql/);
    assert.equal(run(["d1", "migrations", "apply", ...common], env).code, 0);
    const schema = execute("SELECT schema_version FROM app_schema WHERE singleton_id = 1");
    assert.equal(schema.code, 0, schema.output);
    assert.match(schema.output, /"schema_version":\s*9/);

    const event = "('event-1', 'device-1', 'key-1', '" + "a".repeat(64) + "', '{}', 'CASH_SALE', 30000, '2026-11-30')";
    const insert = `INSERT INTO processed_events (event_id, device_id, idempotency_key, payload_hash, payload_json, event_type, amount_vnd, business_date) VALUES ${event}`;
    assert.equal(execute(insert).code, 0);
    const duplicate = execute(insert);
    assert.notEqual(duplicate.code, 0, "duplicate event must be rejected");
    const sameKey = execute(insert.replace("event-1", "event-2"));
    assert.notEqual(sameKey.code, 0, "duplicate idempotency key must be rejected");
    const invalidAmount = execute(insert.replace("event-1", "event-3").replace("key-1", "key-3").replace("30000", "0"));
    assert.notEqual(invalidAmount.code, 0, "zero VND must be rejected");
    const count = execute("SELECT COUNT(*) AS event_count FROM processed_events");
    assert.equal(count.code, 0, count.output);
    assert.match(count.output, /"event_count":\s*1/);
    assert.equal(execute("INSERT INTO financial_ledger_entries (event_id, event_type, amount_vnd) VALUES ('event-1', 'CASH_SALE', 30000)").code, 0);
    assert.notEqual(execute("UPDATE financial_ledger_entries SET amount_vnd = 1 WHERE event_id = 'event-1'").code, 0);
    assert.notEqual(execute("DELETE FROM financial_ledger_entries WHERE event_id = 'event-1'").code, 0);
    console.log("BP16_D1 migrations=9 schema_version=9 event_count=1 duplicate_event=rejected duplicate_key=rejected invalid_amount=rejected ledger_mutation=rejected");

    const fixtureRows = Array.from({ length: 100 }, (_, index) =>
      `('fixture-${index}', 'device-1', 'fixture-key-${index}', '${"b".repeat(64)}', '{}', 'CASH_SALE', 30000, '2026-11-30')`,
    ).join(",");
    const fixture = execute(`INSERT INTO processed_events (event_id, device_id, idempotency_key, payload_hash, payload_json, event_type, amount_vnd, business_date) VALUES ${fixtureRows}`);
    assert.equal(fixture.code, 0, fixture.output);
    const fixtureCount = execute("SELECT COUNT(*) AS event_count FROM processed_events WHERE business_date = '2026-11-30'");
    assert.equal(fixtureCount.code, 0, fixtureCount.output);
    assert.match(fixtureCount.output, /"event_count":\s*101/);
    const queryPlan = execute("EXPLAIN QUERY PLAN SELECT event_id FROM processed_events WHERE business_date = '2026-11-30' ORDER BY event_id LIMIT 50");
    assert.equal(queryPlan.code, 0, queryPlan.output);
    assert.match(queryPlan.output, /idx_processed_events_business_date/);
    console.log("BP16_FREE_FIXTURE inserted=100 events business_date_count=101 indexed_query=true page_limit=50");

    const port = await availablePort();
    let serverLog = "";
    child = spawn(process.execPath, [wrangler, "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", state], {
      cwd: process.cwd(),
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (data) => { serverLog += data.toString(); });
    child.stderr.on("data", (data) => { serverLog += data.toString(); });
    const url = `http://127.0.0.1:${port}`;
    const health = await waitForHealth(`${url}/health`, child);
    assert.equal(health.status, 200, serverLog);
    assert.deepEqual(await health.json(), {
      status: "ok", service: "brewpos-api", api_version: "v1", schema_version: 9,
    });
    const versioned = await fetch(`${url}/api/v1/health`);
    assert.equal(versioned.status, 200);
    const rejectedMethod = await fetch(`${url}/health`, { method: "POST" });
    assert.equal(rejectedMethod.status, 405);
    assert.equal((await fetch(`${url}/api/v1/missing`)).status, 404);
    console.log("BP16_HEALTH GET /health=200 GET /api/v1/health=200 POST /health=405 unknown=404");
  } finally {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
