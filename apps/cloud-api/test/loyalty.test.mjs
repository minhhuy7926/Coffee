import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const wrangler = join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const token = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(value).digest('hex');

// Disposable local Worker + D1. Every token and phone number below is generated test data.
async function withWorker(seedSql, body) {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-loyalty-'));
  const state = join(temp, 'state');
  const env = { ...process.env, CI: '1', XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(temp, 'wrangler.log') };
  const run = (...args) => spawnSync(process.execPath, [wrangler, ...args],
    { cwd: process.cwd(), env, encoding: 'utf8', timeout: 40_000 });
  const query = (sql) => {
    const result = run('d1', 'execute', 'BREWPOS_DB', '--local', '--persist-to', state, '--command', sql, '--json');
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout)[0].results;
  };
  const server = createServer();
  let worker;
  try {
    const migration = run('d1', 'migrations', 'apply', 'BREWPOS_DB', '--local', '--persist-to', state);
    assert.equal(migration.status, 0, migration.stderr);
    query(seedSql);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    worker = spawn(process.execPath, [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', state],
      { cwd: process.cwd(), env, stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try { ready = (await fetch(`${base}/health`)).ok; if (ready) break; }
      catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    assert.ok(ready, 'Worker did not start');
    const api = async (method, route, bearer, payload) => {
      const response = await fetch(base + route, { method,
        headers: { ...(payload ? { 'content-type': 'application/json' } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: payload ? JSON.stringify(payload) : undefined });
      return { status: response.status, body: await response.json() };
    };
    await body({ api, query });
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((resolve) => worker.once('exit', resolve));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
}

function syncEvent(payload) {
  const payloadJson = JSON.stringify(payload);
  return { event_id: payload.event_id, idempotency_key: `idem-${payload.event_id}`, payload_hash: hash(payloadJson),
    payload_json: payloadJson, business_date: '2026-12-16' };
}
const sale = (orderId, amount, type = 'CASH_SALE') => syncEvent({ event_id: `sale-${orderId}`, order_id: orderId,
  event_type: type, amount_vnd: amount, currency: 'VND' });
const refund = (orderId, refundId, amount) => syncEvent({ event_id: refundId, order_id: orderId,
  reference_event_id: `sale-${orderId}`, event_type: 'CASH_REFUND', amount_vnd: amount, currency: 'VND' });

const now = () => Math.floor(Date.now() / 1000);
const earn = (customerId, orderId, points, ruleVersion = 1) => ({ entry_id: `earn-${orderId}`, customer_id: customerId,
  kind: 'EARN', points, order_id: orderId, idempotency_key: `EARN:${orderId}`, rule_version: ruleVersion, occurred_at_epoch: now() });
const reverse = (customerId, orderId, refundId, points) => ({ entry_id: `rev-${refundId}`, customer_id: customerId,
  kind: 'REVERSE', points, order_id: orderId, reference_id: refundId, idempotency_key: `REVERSE:${refundId}`, occurred_at_epoch: now() });
const redeem = (customerId, orderId, points) => ({ entry_id: `redeem-${orderId}`, customer_id: customerId,
  kind: 'REDEEM', points, order_id: orderId, idempotency_key: `REDEEM:${orderId}`, rule_version: 1, occurred_at_epoch: now() });

test('loyalty ledger: rules gate, exactly-once earn, refunds, redemption, permissions and masking', { timeout: 180_000 }, async () => {
  const admin = token();
  const staff = token();
  const device = token();
  const seed = `INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('staff','STAFF'),('pos-1','DEVICE');
    INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
    ('t-admin','admin','${hash(admin)}',unixepoch()+3600),
    ('t-staff','staff','${hash(staff)}',unixepoch()+3600),
    ('t-device','pos-1','${hash(device)}',unixepoch()+3600);`;

  await withWorker(seed, async ({ api, query }) => {
    const push = (bearer, payload) => api('POST', '/api/v1/devices/self/loyalty/sync', bearer, payload);
    const syncSales = (events) => api('POST', '/api/v1/sync/events', device, { events });
    const lan = { customer_id: 'cust-lan-0001', phone: '0912 345 123', display_name: 'Lan' };

    // Permissions: staff and anonymous cannot reach admin or device loyalty routes.
    assert.equal((await api('GET', '/api/v1/admin/loyalty/customers', staff)).status, 403);
    assert.equal((await api('GET', '/api/v1/admin/loyalty/customers')).status, 401);
    assert.equal((await api('GET', '/api/v1/admin/loyalty/customers', device)).status, 403);
    assert.equal((await push(staff, { customers: [lan] })).status, 403);
    assert.equal((await api('POST', '/api/v1/admin/loyalty/rules', staff, { earn_unit_vnd: 10000 })).status, 403);
    assert.equal((await api('DELETE', '/api/v1/admin/loyalty/rules', admin)).status, 405);

    // Invalid phone numbers are refused before anything is stored.
    for (const phone of ['091234512', '09123451234', '0212345678', '09a2345123', '']) {
      const bad = await push(device, { customers: [{ ...lan, phone }] });
      assert.equal(bad.status, 400, `phone ${phone}`);
    }
    assert.equal((await api('GET', '/api/v1/devices/self/loyalty/customers?phone=12345', device)).status, 400);
    assert.equal(query('SELECT COUNT(*) AS n FROM loyalty_customers')[0].n, 0);

    // A customer who said no: the order syncs normally and no loyalty row exists.
    assert.equal((await syncSales([sale('ord-no-loyalty', 55000)])).status, 200);

    // Register the customer (twice: resend is a duplicate, not a second profile).
    assert.equal((await push(device, { customers: [lan] })).body.customers[0].status, 'ACK_NEW');
    assert.equal((await push(device, { customers: [lan] })).body.customers[0].status, 'ACK_DUPLICATE');
    const samePhone = await push(device, { customers: [{ ...lan, customer_id: 'cust-other-0002' }] });
    assert.equal(samePhone.status, 409);
    assert.equal(samePhone.body.customers[0].code, 'PHONE_ALREADY_REGISTERED');
    assert.equal(samePhone.body.customers[0].existing_customer_id, 'cust-lan-0001');
    assert.deepEqual((await api('GET', '/api/v1/devices/self/loyalty/customers?phone=%2B84912345123', device)).body,
      { found: true, customer_id: 'cust-lan-0001', display_name: 'Lan', phone_masked: '09•• ••• 123', balance: 0 });

    // No rules yet: a paid order cannot earn.
    assert.equal((await syncSales([sale('ord-1', 87000)])).status, 200);
    const noRules = await push(device, { entries: [earn('cust-lan-0001', 'ord-1', 8)] });
    assert.equal(noRules.body.entries[0].code, 'RULES_NOT_CONFIGURED');

    // Owner-approved rule B: 1 point / 10.000 ₫, 1 point = 500 ₫, min 20, up to 100%, 12 months.
    const rules = await api('POST', '/api/v1/admin/loyalty/rules', admin,
      { earn_unit_vnd: 10000, point_value_vnd: 500, min_redeem_points: 20, max_redeem_percent: 100, expiry_months: 12 });
    assert.equal(rules.status, 200);
    assert.equal(rules.body.active.rule_version, 1);
    assert.equal((await api('POST', '/api/v1/admin/loyalty/rules', admin, { earn_unit_vnd: 5 })).status, 400);

    // Points are recomputed server-side: 87.000 ₫ → 8 points, not 9.
    assert.equal((await push(device, { entries: [earn('cust-lan-0001', 'ord-1', 9)] })).body.entries[0].code, 'POINTS_MISMATCH');
    const first = await push(device, { entries: [earn('cust-lan-0001', 'ord-1', 8)] });
    assert.equal(first.body.entries[0].status, 'ACK_NEW');
    assert.equal(first.body.entries[0].balance, 8);

    // Resent event (offline queue retry) never earns twice; a second key for the same order is refused too.
    assert.equal((await push(device, { entries: [earn('cust-lan-0001', 'ord-1', 8)] })).body.entries[0].status, 'ACK_DUPLICATE');
    const forged = await push(device, { entries: [{ ...earn('cust-lan-0001', 'ord-1', 8), entry_id: 'earn-ord-1-again' }] });
    assert.equal(forged.status, 409);
    const freeKey = await push(device, { entries: [{ ...earn('cust-lan-0001', 'ord-1', 8), idempotency_key: 'EARN:anything' }] });
    assert.equal(freeKey.status, 400);

    // QR not confirmed yet: the sale event does not exist in D1, so the earn waits.
    const pendingQr = await push(device, { entries: [earn('cust-lan-0001', 'ord-qr', 12)] });
    assert.equal(pendingQr.body.entries[0].status, 'PENDING_ORDER');
    // SePay confirmed → POS syncs QR_SALE → the same earn is accepted once.
    assert.equal((await syncSales([sale('ord-qr', 120000, 'QR_SALE')])).status, 200);
    assert.equal((await push(device, { entries: [earn('cust-lan-0001', 'ord-qr', 12)] })).body.entries[0].balance, 20);
    assert.equal((await push(device, { entries: [earn('cust-lan-0001', 'ord-qr', 12)] })).body.entries[0].status, 'ACK_DUPLICATE');

    // Several orders on one phone add up; a third order of 45.000 ₫ → 4 points.
    await syncSales([sale('ord-3', 45000)]);
    assert.equal((await push(device, { entries: [earn('cust-lan-0001', 'ord-3', 4)] })).body.entries[0].balance, 24);

    // Refund: reversal must follow a synced refund and cannot exceed it.
    assert.equal((await push(device, { entries: [reverse('cust-lan-0001', 'ord-1', 'refund-1', -8)] })).body.entries[0].status, 'PENDING_ORDER');
    assert.equal((await syncSales([refund('ord-1', 'refund-1', 40000)])).status, 200); // 47.000 ₫ kept → 4 points kept
    assert.equal((await push(device, { entries: [reverse('cust-lan-0001', 'ord-1', 'refund-1', -8)] })).body.entries[0].code, 'REVERSE_EXCEEDS_REFUND');
    assert.equal((await push(device, { entries: [reverse('cust-lan-0001', 'ord-1', 'refund-1', -4)] })).body.entries[0].balance, 20);
    assert.equal((await push(device, { entries: [reverse('cust-lan-0001', 'ord-1', 'refund-1', -4)] })).body.entries[0].status, 'ACK_DUPLICATE');

    // Redemption: minimum 20 points, never below zero.
    await syncSales([sale('ord-4', 30000)]);
    assert.equal((await push(device, { entries: [redeem('cust-lan-0001', 'ord-4', -10)] })).body.entries[0].code, 'BELOW_MIN_REDEEM');
    assert.equal((await push(device, { entries: [redeem('cust-lan-0001', 'ord-4', -25)] })).body.entries[0].code, 'INSUFFICIENT_BALANCE');
    assert.equal((await push(device, { entries: [redeem('cust-lan-0001', 'ord-4', -20)] })).body.entries[0].balance, 0);
    const giveBack = { entry_id: 'rr-ord-4', customer_id: 'cust-lan-0001', kind: 'REDEEM_REVERSE', points: 20, order_id: 'ord-4',
      reference_id: 'cancel-ord-4', idempotency_key: 'REDEEM_REVERSE:cancel-ord-4', occurred_at_epoch: now() };
    assert.equal((await push(device, { entries: [{ ...giveBack, points: 25 }] })).body.entries[0].code, 'POINTS_MISMATCH');
    assert.equal((await push(device, { entries: [giveBack] })).body.entries[0].balance, 20);

    // Admin adjustment: reason required, cannot go negative, audited.
    const adjust = (points, reason, key = randomUUID()) => api('POST', '/api/v1/admin/loyalty/adjustments', admin,
      { customer_id: 'cust-lan-0001', points, reason, idempotency_key: key });
    assert.equal((await adjust(5, '')).status, 400);
    assert.equal((await adjust(-50, 'Trừ điểm nhập nhầm')).status, 422);
    const key = randomUUID();
    assert.equal((await adjust(5, 'Bù điểm đơn ngày 15/12', key)).body.balance, 25);
    assert.equal((await adjust(5, 'Bù điểm đơn ngày 15/12', key)).body.status, 'duplicate');
    assert.equal((await api('POST', '/api/v1/admin/loyalty/adjustments', staff,
      { customer_id: 'cust-lan-0001', points: 5, reason: 'Thử quyền thu ngân', idempotency_key: randomUUID() })).status, 403);

    // Admin search shows masked numbers; full number only through the audited reveal.
    const list = await api('GET', '/api/v1/admin/loyalty/customers?q=0912', admin);
    assert.equal(list.body.customers.length, 1);
    assert.equal(list.body.customers[0].phone_masked, '09•• ••• 123');
    assert.equal(list.body.customers[0].balance, 25);
    assert.ok(!JSON.stringify(list.body).includes('345'), 'list must not leak the full number');
    assert.equal((await api('GET', '/api/v1/admin/loyalty/customers?q=Lan', admin)).body.customers.length, 1);
    const detail = await api('GET', '/api/v1/admin/loyalty/customers/cust-lan-0001', admin);
    assert.equal(detail.body.balance, 25);
    assert.equal(detail.body.earned, 24);
    assert.equal(detail.body.redeemed, 20);
    assert.equal(detail.body.balance_value_vnd, 12500);
    assert.equal(detail.body.ledger.length, 7); // 3 EARN, REVERSE, REDEEM, REDEEM_REVERSE, ADJUST
    assert.ok(!JSON.stringify(detail.body).includes('345'));
    assert.equal((await api('POST', '/api/v1/admin/loyalty/customers/cust-lan-0001/reveal', staff)).status, 403);
    assert.equal((await api('POST', '/api/v1/admin/loyalty/customers/cust-lan-0001/reveal', admin)).body.phone, '0912345123');
    const changed = await api('POST', '/api/v1/admin/loyalty/customers/cust-lan-0001', admin,
      { display_name: 'Lan sửa', phone: '0912345123' });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(changed.body.customer.display_name, 'Lan sửa');

    // Ledger and audit are append-only at the database level.
    assert.throws(() => query("UPDATE loyalty_ledger SET points = 999 WHERE entry_id = 'earn-ord-1'"));
    assert.throws(() => query("DELETE FROM loyalty_ledger WHERE entry_id = 'earn-ord-1'"));
    const audit = query('SELECT action, COUNT(*) AS n FROM loyalty_audit GROUP BY action ORDER BY action');
    assert.deepEqual(audit.map((row) => [row.action, row.n]),
      [['CUSTOMER_UPDATED', 1], ['PHONE_REVEALED', 1], ['POINTS_ADJUSTED', 1], ['RULES_CHANGED', 1]]);
    // Exactly one EARN per order, and the declined customer's order has no loyalty row.
    assert.equal(query("SELECT COUNT(*) AS n FROM loyalty_ledger WHERE kind='EARN'")[0].n, 3);
    assert.equal(query("SELECT COUNT(*) AS n FROM loyalty_ledger WHERE order_id='ord-no-loyalty'")[0].n, 0);
    assert.equal(query('SELECT COUNT(*) AS n FROM loyalty_customers WHERE marketing_consent = 1')[0].n, 0);
  });
});
