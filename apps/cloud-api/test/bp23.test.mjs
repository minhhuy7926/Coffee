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

test('BP23 ledger totals, Ho Chi Minh dates, and stale status', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-bp23-'));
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
    const reportPath = '/api/v1/admin/revenue?period=day&anchor=2026-11-30';
    assert.equal((await call(reportPath, 'staff')).status, 403);
    assert.equal((await call('/api/v1/devices/self/sync-status', 'admin', 'POST',
      { pending_count: 0, failed_count: 0, conflict_count: 0 })).status, 403);
    const initial = await (await call(reportPath, 'admin')).json();
    assert.equal(initial.freshness.stale, true);
    assert.equal(initial.freshness.unknown_device_count, 1);
    const makeEvent = (id, type, amount, utcInstant) => {
      const businessDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(utcInstant));
      const payload = JSON.stringify({ event_id: id, event_type: type, amount_vnd: amount, currency: 'VND', utc_instant: utcInstant });
      return { event_id: id, idempotency_key: id, payload_hash: hash(payload),
        payload_json: payload, business_date: businessDate };
    };
    const fixture = [
      makeEvent('cash90', 'CASH_SALE', 90000, '2026-11-30T10:00:00Z'),
      makeEvent('refund10', 'CASH_REFUND', 10000, '2026-11-30T10:01:00Z'),
      makeEvent('qr40', 'QR_SALE', 40000, '2026-11-30T10:02:00Z'),
    ];
    assert.equal((await call('/api/v1/sync/events', 'device', 'POST', { events: fixture })).status, 200);
    assert.equal((await call('/api/v1/sync/events', 'device', 'POST', { events: fixture })).status, 200);
    const totals = await (await call(reportPath, 'admin')).json();
    assert.deepEqual({ cash: totals.metrics.cash_sales_vnd, transfer: totals.metrics.transfer_sales_vnd,
      refund: totals.metrics.refunds_vnd, net: totals.metrics.net_sales_vnd,
      paid: totals.metrics.paid_count, refunded: totals.metrics.refund_count },
    { cash: 90000, transfer: 40000, refund: 10000, net: 120000, paid: 2, refunded: 1 });
    const ledger = query("SELECT event_type, SUM(amount_vnd) AS amount_vnd, COUNT(*) AS n FROM financial_ledger_entries GROUP BY event_type ORDER BY event_type");
    assert.deepEqual(ledger.map(({ event_type, amount_vnd, n }) => [event_type, amount_vnd, n]),
      [['CASH_REFUND', 10000, 1], ['CASH_SALE', 90000, 1], ['QR_SALE', 40000, 1]]);
    const statusPath = '/api/v1/devices/self/sync-status';
    assert.equal((await call(statusPath, 'device', 'POST', { pending_count: 2, failed_count: 1, conflict_count: 0 })).status, 200);
    const stale = await (await call(reportPath, 'admin')).json();
    assert.equal(stale.freshness.stale, true);
    assert.equal(stale.freshness.pending_count, 2);
    assert.ok(stale.freshness.last_reported_at_epoch);
    assert.equal((await call(statusPath, 'device', 'POST', { pending_count: 0, failed_count: 0, conflict_count: 0 })).status, 200);
    const current = await (await call(reportPath, 'admin')).json();
    assert.equal(current.freshness.stale, false);
    assert.equal(current.metrics.net_sales_vnd, 120000);
    const edge = [
      makeEvent('beforeMidnight', 'CASH_SALE', 1000, '2026-11-30T16:59:00Z'),
      makeEvent('afterMidnight', 'CASH_SALE', 2000, '2026-11-30T17:01:00Z'),
    ];
    assert.deepEqual(edge.map((item) => item.business_date), ['2026-11-30', '2026-12-01']);
    assert.equal((await call('/api/v1/sync/events', 'device', 'POST', { events: edge })).status, 200);
    const nov = await (await call(reportPath, 'admin')).json();
    const dec = await (await call('/api/v1/admin/revenue?period=day&anchor=2026-12-01', 'admin')).json();
    const week = await (await call('/api/v1/admin/revenue?period=week&anchor=2026-12-01', 'admin')).json();
    const month = await (await call('/api/v1/admin/revenue?period=month&anchor=2026-11-30', 'admin')).json();
    assert.equal(nov.metrics.net_sales_vnd, 121000);
    assert.equal(dec.metrics.net_sales_vnd, 2000);
    assert.equal(week.metrics.net_sales_vnd, 123000);
    assert.equal(month.metrics.net_sales_vnd, 121000);
    assert.equal((await call('/api/v1/admin/revenue?period=year&anchor=2026-11-30', 'admin')).status, 400);
    console.log('BP23_REPORT ledger_cash=90000 qr=40000 refund=10000 net=120000 paid=2 duplicate_ignored=true stale_before=true stale_after=false');
    console.log('BP23_HCM 2026-11-30T16:59Z=Nov30 17:01Z=Dec1 day_nov=121000 day_dec=2000 week=123000 month_nov=121000');
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((done) => worker.once('exit', done));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
