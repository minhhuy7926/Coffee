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

test('BP26 ledger report and formula-safe CSV reconcile by date, method and shift', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-bp26-'));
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
    const make = (id, type, amount, day, shift, orderId, name) => {
      const snapshot = type.endsWith('_SALE') ? { order_id: orderId, order_code: `ORD-${id}`,
        status: 'PAID', currency: 'VND', subtotal_vnd: amount, discount_vnd: 0, total_vnd: amount,
        lines: [{ product_name_snapshot: name, base_price_snapshot_vnd: amount,
          size_adjustment_snapshot_vnd: 0, modifier_total_snapshot_vnd: 0,
          unit_price_snapshot_vnd: amount, quantity: 1, line_total_vnd: amount, modifiers: [] }] } : undefined;
      const payload = JSON.stringify({ event_id: id, order_id: orderId, event_type: type,
        amount_vnd: amount, currency: 'VND', shift_id: shift,
        ...(snapshot ? { order_snapshot: snapshot } : { reference_event_id: 'cash90' }) });
      return { event_id: id, idempotency_key: id, payload_hash: hash(payload),
        payload_json: payload, business_date: day };
    };
    const events = [
      make('cash90', 'CASH_SALE', 90000, '2026-11-30', 'shift_a', 'order_cash90', '=SUM(1+1)'),
      make('refund10', 'CASH_REFUND', 10000, '2026-11-30', 'shift_a', 'order_cash90', ''),
      make('qr40', 'QR_SALE', 40000, '2026-11-30', 'shift_b', 'order_qr40', '+cmd'),
      make('cash20', 'CASH_SALE', 20000, '2026-12-01', 'shift_b', 'order_cash20', '-2+3'),
      make('cash30', 'CASH_SALE', 30000, '2026-12-01', 'shift_b', 'order_cash30', '@SUM(1)'),
    ];
    const seeded = await call('/api/v1/sync/events', 'device', 'POST', { events });
    assert.equal(seeded.status, 200, await seeded.clone().text());
    const params = 'from=2026-11-30&to=2026-12-01&method=ALL&shift=';
    const reportPath = `/api/v1/admin/reports/ledger?${params}`;
    assert.equal((await call(reportPath, 'staff')).status, 403);
    assert.equal((await call(`/api/v1/admin/reports/ledger.csv?${params}`, 'staff')).status, 403);
    const report = await (await call(reportPath, 'admin')).json();
    assert.deepEqual(report.totals, { sales_vnd: 180000, refunds_vnd: 10000,
      net_vnd: 170000, paid_count: 4, refund_count: 1 });
    assert.equal(report.rows.length, 3);
    assert.equal(report.freshness.stale, true);
    const cash = await (await call('/api/v1/admin/reports/ledger?from=2026-11-30&to=2026-12-01&method=CASH', 'admin')).json();
    assert.equal(cash.totals.net_vnd, 130000);
    const shift = await (await call('/api/v1/admin/reports/ledger?from=2026-11-30&to=2026-12-01&shift=shift_a', 'admin')).json();
    assert.equal(shift.totals.net_vnd, 80000);
    const nov = await (await call('/api/v1/admin/reports/ledger?from=2026-11-30&to=2026-11-30', 'admin')).json();
    assert.equal(nov.totals.net_vnd, 120000);
    assert.equal((await call('/api/v1/admin/reports/ledger?from=2026-12-02&to=2026-11-30', 'admin')).status, 400);
    const csvResponse = await call(`/api/v1/admin/reports/ledger.csv?${params}`, 'admin');
    assert.equal(csvResponse.status, 200);
    assert.match(csvResponse.headers.get('content-type'), /^text\/csv/);
    const rawCsv = new Uint8Array(await csvResponse.arrayBuffer());
    assert.deepEqual(Array.from(rawCsv.slice(0, 3)), [0xef, 0xbb, 0xbf]);
    const csv = new TextDecoder().decode(rawCsv);
    const lines = csv.trim().replace(/^\uFEFF/, '').split('\r\n');
    assert.equal(lines.length, 6);
    const netValues = lines.slice(1).map((line) => Number(line.match(/,(\d+),(-?\d+),/)?.[2]));
    assert.equal(netValues.reduce((sum, value) => sum + value, 0), 170000);
    for (const name of ['=SUM(1+1)', '+cmd', '-2+3', '@SUM(1)']) {
      assert.ok(csv.includes(`"'${name}"`), `unsafe CSV cell ${name}`);
    }
    const ledger = query("SELECT COALESCE(SUM(CASE WHEN event_type LIKE '%_SALE' THEN amount_vnd ELSE -amount_vnd END),0) AS net_vnd FROM financial_ledger_entries")[0];
    assert.equal(ledger.net_vnd, 170000);
    console.log('BP26_EXPORT rows=5 sales=180000 refunds=10000 net=170000 D1_match=true cash=130000 shift_a=80000 csv_formula_guard=4');
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((done) => worker.once('exit', done));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
