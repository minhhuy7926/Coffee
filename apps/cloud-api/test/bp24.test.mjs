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

test('BP24 indexed Cloud order history, pagination, filters, and paid snapshots', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-bp24-'));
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
    const make = (i) => {
      const id = `order_${String(i).padStart(3, '0')}`;
      const day = i < 60 ? '2026-11-30' : '2026-12-01';
      const snapshot = { order_id: id, order_code: `ORD-${String(i).padStart(4, '0')}`,
        status: 'PAID', currency: 'VND', subtotal_vnd: 80000, discount_vnd: 10000, total_vnd: 70000,
        lines: [{ product_name_snapshot: 'Trà sữa trân châu', base_price_snapshot_vnd: 60000,
          size_label_snapshot: 'Lớn', size_adjustment_snapshot_vnd: 5000,
          modifier_total_snapshot_vnd: 5000, unit_price_snapshot_vnd: 70000, quantity: 1,
          line_total_vnd: 70000, modifiers: [{ name_snapshot: 'Trân châu', price_snapshot_vnd: 5000, quantity: 1 }] },
          { product_name_snapshot: 'Cà phê', base_price_snapshot_vnd: 10000,
            size_adjustment_snapshot_vnd: 0, modifier_total_snapshot_vnd: 0,
            unit_price_snapshot_vnd: 10000, quantity: 1, line_total_vnd: 10000, modifiers: [] }],
      };
      const payload = JSON.stringify({ event_id: id, order_id: id, payment_id: `pay_${i}`,
        event_type: 'CASH_SALE', amount_vnd: 70000, currency: 'VND', order_snapshot: snapshot });
      return { event_id: id, idempotency_key: id, payload_json: payload, payload_hash: hash(payload), business_date: day };
    };
    const events = Array.from({ length: 120 }, (_, i) => make(i));
    for (let start = 0; start < events.length; start += 20) {
      const response = await call('/api/v1/sync/events', 'device', 'POST', { events: events.slice(start, start + 20) });
      assert.equal(response.status, 200, await response.clone().text());
    }
    assert.equal((await call('/api/v1/admin/orders', 'staff')).status, 403);
    const list = async (params = '') => {
      const response = await call(`/api/v1/admin/orders?${params}`, 'admin');
      assert.equal(response.status, 200, await response.clone().text());
      return response.json();
    };
    const seen = [];
    for (const offset of [0, 25, 50, 75, 100]) {
      const page = await list(`limit=25&offset=${offset}`);
      assert.equal(page.total, 120);
      seen.push(...page.items.map((item) => item.order_id));
    }
    assert.equal(seen.length, 120);
    assert.equal(new Set(seen).size, 120);
    const asc = await list('limit=25&sort=oldest');
    assert.equal(asc.items[0].order_id, 'order_000');
    const found = await list('search=ORD-0117&limit=5');
    assert.deepEqual(found.items.map((item) => item.order_id), ['order_117']);
    assert.equal((await list('from=2026-12-01&to=2026-12-01')).total, 60);
    assert.equal((await list('status=PAID')).total, 120);
    const cancelled = await list('status=CANCELLED');
    assert.equal(cancelled.total, 0);
    assert.equal(cancelled.cancelled_sync_available, false);
    assert.equal((await call('/api/v1/admin/orders?from=2026-11-31', 'admin')).status, 400);
    const detail = await (await call('/api/v1/admin/orders/order_117', 'admin')).json();
    assert.equal(detail.order.total_vnd, 70000);
    assert.equal(detail.order.snapshot.discount_vnd, 10000);
    assert.equal(detail.order.snapshot.lines[0].size_label_snapshot, 'Lớn');
    assert.equal(detail.order.snapshot.lines[0].modifiers[0].name_snapshot, 'Trân châu');
    assert.equal(detail.events.length, 1);
    assert.equal(detail.events[0].amount_vnd, 70000);
    assert.equal((await call('/api/v1/admin/orders/order_missing', 'admin')).status, 404);
    const aggregate = query('SELECT (SELECT COUNT(*) FROM synced_orders) AS orders, (SELECT COUNT(*) FROM financial_ledger_entries) AS ledger')[0];
    assert.deepEqual(aggregate, { orders: 120, ledger: 120 });
    console.log('BP24_ORDERS count=120 pages=5 unique=120 search=order_117 december=60 staff=403 detail_snapshot=70000 discount=10000 size=L topping=Trân_châu');
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((done) => worker.once('exit', done));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
