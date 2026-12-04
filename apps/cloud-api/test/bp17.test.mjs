import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const wrangler = join(process.cwd(), "node_modules", "wrangler", "bin", "wrangler.js");
const token = () => randomBytes(32).toString("base64url");
const hash = (value) => createHash("sha256").update(value).digest("hex");

function run(args, env) {
  const result = spawnSync(process.execPath, [wrangler, ...args], { cwd: process.cwd(), encoding: "utf8", env, timeout: 30_000 });
  assert.equal(result.error, undefined, result.error?.message);
  return { code: result.status, output: `${result.stdout}\n${result.stderr}` };
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function ready(url, child) {
  for (let n = 0; n < 100; n += 1) {
    if (child.exitCode !== null) throw new Error(`Wrangler exited ${child.exitCode}`);
    try { return await fetch(url); } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  throw new Error("Worker did not start");
}

test("BP17 auth, roles, device isolation, rotation and revocation", async () => {
  const temp = await mkdtemp(join(tmpdir(), "brewpos-bp17-"));
  const state = join(temp, "state");
  const env = { ...process.env, CI: "1", XDG_CONFIG_HOME: join(temp, "config"), WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: join(temp, "wrangler.log") };
  const common = ["BREWPOS_DB", "--local", "--persist-to", state];
  const execute = (sql) => run(["d1", "execute", ...common, "--command", sql, "--json"], env);
  const credentials = Object.fromEntries(["admin", "staff", "device-a", "device-b", "expired", "revoked"].map((name) => [name, token()]));
  let child;
  try {
    const migration = run(["d1", "migrations", "apply", ...common], env);
    assert.equal(migration.code, 0, migration.output);
    const principals = "INSERT INTO principals (principal_id, role) VALUES ('admin','ADMIN'),('staff','STAFF'),('device-a','DEVICE'),('device-b','DEVICE')";
    assert.equal(execute(principals).code, 0);
    const future = Math.floor(Date.now() / 1000) + 3600;
    const past = Math.floor(Date.now() / 1000) - 60;
    const values = [
      ["admin", "admin", future, "NULL"],
      ["staff", "staff", future, "NULL"],
      ["device-a", "device-a", future, "NULL"],
      ["device-b", "device-b", future, "NULL"],
      ["expired", "device-b", past, "NULL"],
      ["revoked", "device-b", future, String(past)],
    ].map(([name, principal, expiry, revoked]) =>
      `('token-${name}', '${principal}', '${hash(credentials[name])}', ${expiry}, ${revoked})`,
    ).join(",");
    const seed = execute(`INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch, revoked_at_epoch) VALUES ${values}`);
    assert.equal(seed.code, 0, seed.output);

    const port = await freePort();
    let serverLog = "";
    child = spawn(process.execPath, [wrangler, "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", state], {
      cwd: process.cwd(), env, stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => { serverLog += chunk.toString(); });
    child.stderr.on("data", (chunk) => { serverLog += chunk.toString(); });
    const base = `http://127.0.0.1:${port}`;
    await ready(`${base}/health`, child);
    const call = (path, name, method = "GET") => fetch(`${base}${path}`, {
      method,
      headers: name ? { authorization: `Bearer ${credentials[name]}` } : {},
    });
    const config = "/api/v1/admin/config";
    for (const [name, expected] of [[null, 401], ["expired", 401], ["revoked", 401], ["staff", 403], ["device-a", 403]]) {
      const response = await call(config, name);
      assert.equal(response.status, expected, `${name}: ${serverLog}`);
      const body = await response.text();
      assert.doesNotMatch(body, /order_id|payment_id|token_hash/);
    }
    assert.equal((await call(config, "admin")).status, 200);
    assert.equal((await call("/api/v1/devices/device-a/ping", "device-a")).status, 200);
    assert.equal((await call("/api/v1/devices/device-b/ping", "device-a")).status, 403);
    assert.equal((await call("/api/v1/devices/device-b/ping", "device-b")).status, 200);
    console.log("BP17_AUTH missing=401 expired=401 revoked=401 staff_to_admin=403 device_to_admin=403 device_a_to_b=403");

    const concurrent = await Promise.all([
      call("/api/v1/auth/rotate", "device-b", "POST"),
      call("/api/v1/auth/rotate", "device-b", "POST"),
    ]);
    assert.equal(concurrent.filter((response) => response.status === 200).length, 1);
    assert.equal(concurrent.filter((response) => response.status !== 200).length, 1);
    const winningToken = (await concurrent.find((response) => response.status === 200).json()).token;
    assert.equal((await call("/api/v1/devices/device-b/ping", "device-b")).status, 401);
    credentials["device-b"] = winningToken;
    assert.equal((await call("/api/v1/devices/device-b/ping", "device-b")).status, 200);
    console.log("BP17_CONCURRENT_ROTATION one_success=true one_rejected=true old_token=401");

    const rotation = await call("/api/v1/auth/rotate", "device-a", "POST");
    assert.equal(rotation.status, 200, `${await rotation.clone().text()} ${serverLog}`);
    const rotated = await rotation.json();
    assert.equal(rotated.token_type, "Bearer");
    assert.equal(rotated.token.length, 43);
    assert.notEqual(rotated.token, credentials["device-a"]);
    assert.equal((await call("/api/v1/devices/device-a/ping", "device-a")).status, 401);
    credentials["device-a"] = rotated.token;
    assert.equal((await call("/api/v1/devices/device-a/ping", "device-a")).status, 200);
    assert.equal((await call("/api/v1/devices/device-b/ping", "device-a")).status, 403);
    const revoke = await call("/api/v1/admin/devices/device-a/revoke", "admin", "POST");
    assert.equal(revoke.status, 200, `${await revoke.clone().text()} ${serverLog}`);
    assert.equal((await call("/api/v1/devices/device-a/ping", "device-a")).status, 401);
    assert.equal((await call("/api/v1/devices/device-b/ping", "device-b")).status, 200);
    assert.equal((await call("/api/v1/admin/devices/device-b/revoke", "staff", "POST")).status, 403);
    console.log("BP17_LIFECYCLE rotated_new=200 old=401 revoked_new=401 other_device=200 staff_revoke=403");

    const audit = execute("SELECT action, COUNT(*) AS n FROM auth_audit GROUP BY action ORDER BY action");
    assert.equal(audit.code, 0, audit.output);
    assert.match(audit.output, /DEVICE_REVOKED/);
    assert.match(audit.output, /TOKEN_ROTATED/);
    assert.notEqual(execute("DELETE FROM auth_audit").code, 0);
    const stored = execute("SELECT COUNT(*) AS plaintext_count FROM api_tokens WHERE token_hash = '" + rotated.token + "'");
    assert.equal(stored.code, 0);
    assert.match(stored.output, /"plaintext_count":\s*0/);
    console.log("BP17_AUDIT rotation=recorded revocation=recorded immutable=true plaintext_token_stored=false");
  } finally {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
