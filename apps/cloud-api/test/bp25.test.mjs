import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const wrangler = join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const hash = (value) => createHash('sha256').update(value).digest('hex');
async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  return port;
}

test('BP25 device refund sync preserves sale, caps refund and updates report', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-bp25-'));
  const env = { ...process.env, CI: '1', XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(temp, 'wrangler.log') };
  const common = ['BREWPOS_DB', '--local', '--persist-to', join(temp, 'state')];
  const run = (args) => {
    const result = spawnSync(process.execPath, [wrangler, ...args], { cwd: process.cwd(), env, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const query = (sql) => JSON.parse(run(['d1', 'execute', ...common, '--command', sql, '--json']))[0].results;
  const tokens = Object.fromEntries(['admin', 'staff', 'device'].map((role) => [role, randomBytes(32).toString('base64url')]));
  let worker;
  try {
    run(['d1', 'migrations', 'apply', ...common]);
    query("INSERT INTO principals (principal_id, role) VALUES ('admin','ADMIN'),('staff','STAFF'),('device','DEVICE')");
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(`INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES
      ('a','admin','${hash(tokens.admin)}',${expiry}),('s','staff','${hash(tokens.staff)}',${expiry}),('d','device','${hash(tokens.device)}',${expiry})`);
    const port = await freePort();
    worker = spawn(process.execPath, [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', join(temp, 'state')],
      { cwd: process.cwd(), env, stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* Startup. */ }
      if (attempt === 99) throw new Error('Worker did not start');
      await new Promise((done) => setTimeout(done, 100));
    }
    const call = (path, role, method = 'GET', body) => fetch(`${base}${path}`, { method,
      headers: { authorization: `Bearer ${tokens[role]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const make = (id, type, amount, extra = {}) => {
      const payload = JSON.stringify({ event_id: id, order_id: 'order_refund', event_type: type,
        amount_vnd: amount, currency: 'VND', ...extra });
      return { event_id: id, idempotency_key: id, payload_hash: hash(payload),
        payload_json: payload, business_date: '2026-11-30' };
    };
    const send = (role, events) => call('/api/v1/sync/events', role, 'POST', { events });
    const sale = make('sale30', 'CASH_SALE', 30000, { payment_id: 'payment_refund' });
    assert.equal((await send('device', [sale])).status, 200);
    const partial = make('refund10', 'CASH_REFUND', 10000, { reference_event_id: 'sale30', actor_id: 'admin' });
    assert.equal((await send('staff', [partial])).status, 403);
    assert.equal((await send('device', [partial])).status, 200);
    const replay = await (await send('device', [partial])).json();
    assert.equal(replay.results[0].status, 'ACK_DUPLICATE');
    let order = await (await call('/api/v1/admin/orders/order_refund', 'admin')).json();
    assert.equal(order.order.refunded_vnd, 10000);
    assert.equal(order.order.status, 'PAID');
    assert.equal(order.events.length, 2);
    const over = make('refundOver', 'CASH_REFUND', 25000, { reference_event_id: 'sale30', actor_id: 'admin' });
    const rejected = await send('device', [over]);
    assert.equal(rejected.status, 409);
    assert.equal((await rejected.json()).results[0].status, 'NEEDS_RECONCILIATION');
    const full = make('refund20', 'CASH_REFUND', 20000, { reference_event_id: 'sale30', actor_id: 'admin' });
    assert.equal((await send('device', [full])).status, 200);
    order = await (await call('/api/v1/admin/orders/order_refund', 'admin')).json();
    assert.equal(order.order.refunded_vnd, 30000);
    assert.equal(order.order.status, 'REFUNDED');
    assert.equal(order.events.length, 3);
    const report = await (await call('/api/v1/admin/revenue?period=day&anchor=2026-11-30', 'admin')).json();
    assert.equal(report.metrics.cash_sales_vnd, 30000);
    assert.equal(report.metrics.cash_refunds_vnd, 30000);
    assert.equal(report.metrics.net_sales_vnd, 0);
    const ledger = query("SELECT event_type, SUM(amount_vnd) AS amount_vnd, COUNT(*) AS n FROM financial_ledger_entries GROUP BY event_type ORDER BY event_type");
    assert.deepEqual(ledger.map(({ event_type, amount_vnd, n }) => [event_type, amount_vnd, n]),
      [['CASH_REFUND', 30000, 2], ['CASH_SALE', 30000, 1]]);
    console.log('BP25_CLOUD sale=30000 partial=10000 replay_duplicate=true over=409 full=20000 refunded=30000 net=0 staff=403 ledger_immutable=true');
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((done) => worker.once('exit', done));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
