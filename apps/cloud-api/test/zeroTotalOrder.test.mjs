import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// 0 ₫ orders (bill paid 100% with loyalty points), approved by the owner on 2026-12-16.
// All tokens, orders and phone numbers below are generated test data.
const wrangler = join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const token = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const BUSINESS_DATE = '2026-12-16';

function wranglerRunner(temp, config) {
  const env = { ...process.env, CI: '1', XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(temp, 'wrangler.log') };
  const state = join(temp, 'state');
  const configArgs = config ? ['--config', config] : [];
  const run = (...args) => spawnSync(process.execPath, [wrangler, ...args, ...configArgs],
    { cwd: process.cwd(), env, encoding: 'utf8', timeout: 60_000 });
  const query = (sql) => {
    const result = run('d1', 'execute', 'BREWPOS_DB', '--local', '--persist-to', state, '--command', sql, '--json');
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).at(-1).results;
  };
  const tryQuery = (sql) => run('d1', 'execute', 'BREWPOS_DB', '--local', '--persist-to', state, '--command', sql, '--json');
  const migrate = () => {
    const result = run('d1', 'migrations', 'apply', 'BREWPOS_DB', '--local', '--persist-to', state);
    assert.equal(result.status, 0, result.stderr + result.stdout);
  };
  return { env, state, run, query, tryQuery, migrate };
}

const lineFor = (price, quantity = 1) => ({ product_id: 'coffee_01', product_name_snapshot: 'Đen đá',
  base_price_snapshot_vnd: price, size_label_snapshot: 'Size M', size_adjustment_snapshot_vnd: 0,
  modifier_total_snapshot_vnd: 0, unit_price_snapshot_vnd: price, quantity, line_total_vnd: price * quantity, modifiers: [] });

// redeem = snapshot.loyalty_redeem_vnd (part of the discount paid with points); null omits the field.
function saleEvent(orderId, { amount, subtotal = amount, type = 'CASH_SALE', snapshot = true, redeem = amount === 0 ? subtotal : null,
  displayCode = null }) {
  const payload = { event_id: `sale-${orderId}`, order_id: orderId, event_type: type, amount_vnd: amount, currency: 'VND' };
  if (snapshot) {
    payload.order_snapshot = { order_id: orderId, order_code: orderId.toUpperCase(),
      ...(displayCode ? { display_code: displayCode, order_day: BUSINESS_DATE } : {}),
      status: 'PAID', currency: 'VND',
      subtotal_vnd: subtotal, discount_vnd: subtotal - amount, total_vnd: amount, note: '', service_mode: 'TAKEAWAY',
      lines: [lineFor(subtotal)] };
    if (redeem !== null) payload.order_snapshot.loyalty_redeem_vnd = redeem;
  }
  const payloadJson = JSON.stringify(payload);
  return { event_id: payload.event_id, idempotency_key: `idem-${payload.event_id}`, payload_hash: hash(payloadJson),
    payload_json: payloadJson, business_date: BUSINESS_DATE };
}
function refundEvent(orderId, refundId, amount) {
  const payloadJson = JSON.stringify({ event_id: refundId, order_id: orderId, reference_event_id: `sale-${orderId}`,
    event_type: 'CASH_REFUND', amount_vnd: amount, currency: 'VND' });
  return { event_id: refundId, idempotency_key: `idem-${refundId}`, payload_hash: hash(payloadJson),
    payload_json: payloadJson, business_date: BUSINESS_DATE };
}

test('migration 0018 keeps every existing order, event and ledger row and only relaxes 0 ₫ cash sales', { timeout: 240_000 }, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-0018-'));
  try {
    const migrations = join(temp, 'migrations');
    await mkdir(migrations);
    const files = (await readdir('migrations')).filter((name) => name.endsWith('.sql')).sort();
    assert.ok(files.includes('0018_zero_total_orders.sql'));
    for (const name of files.filter((file) => file < '0018')) await copyFile(join('migrations', name), join(migrations, name));
    const config = join(temp, 'wrangler.jsonc');
    await writeFile(config, JSON.stringify({ name: 'brewpos-migration-test', main: join(process.cwd(), 'src', 'index.ts'),
      compatibility_date: '2026-11-30', d1_databases: [{ binding: 'BREWPOS_DB', database_name: 'brewpos-migration-test',
        database_id: '00000000-0000-0000-0000-000000000018', migrations_dir: 'migrations' }] }));
    const db = wranglerRunner(temp, config);
    db.migrate();

    // Production-shaped rows before 0018: a paid cash order, a QR order refunded in part, and a cash-in.
    db.query(`INSERT INTO processed_events (event_id,device_id,idempotency_key,payload_hash,payload_json,event_type,amount_vnd,business_date,created_at) VALUES
      ('e-cash','pos-1','k-cash','${hash('a')}','{"order_id":"o-cash"}','CASH_SALE',45000,'2026-12-10','2026-12-10T01:00:00.000Z'),
      ('e-qr','pos-1','k-qr','${hash('b')}','{"order_id":"o-qr"}','QR_SALE',90000,'2026-12-11','2026-12-11T02:00:00.000Z'),
      ('e-ref','pos-1','k-ref','${hash('c')}','{"order_id":"o-qr"}','QR_REFUND',30000,'2026-12-11','2026-12-11T03:00:00.000Z'),
      ('e-in','pos-1','k-in','${hash('d')}','{}','CASH_IN',200000,'2026-12-11','2026-12-11T00:00:00.000Z');
      INSERT INTO financial_ledger_entries (event_id,event_type,amount_vnd,created_at) VALUES
      ('e-cash','CASH_SALE',45000,'2026-12-10T01:00:00.000Z'),('e-qr','QR_SALE',90000,'2026-12-11T02:00:00.000Z'),
      ('e-ref','QR_REFUND',30000,'2026-12-11T03:00:00.000Z'),('e-in','CASH_IN',200000,'2026-12-11T00:00:00.000Z');
      INSERT INTO synced_orders (order_id,order_code,event_id,device_id,business_date,status,payment_method,total_vnd,snapshot_json,created_at_epoch,refunded_vnd,service_mode,table_id,table_name_snapshot) VALUES
      ('o-cash','A-001','e-cash','pos-1','2026-12-10','PAID','CASH',45000,NULL,1765328400,0,'TAKEAWAY',NULL,''),
      ('o-qr','A-002','e-qr','pos-1','2026-12-11','PAID','BANK_TRANSFER_QR',90000,'{"lines":[]}',1765418400,30000,'DINE_IN','t-1','Bàn 01');`);
    const dump = () => ({
      events: db.query('SELECT * FROM processed_events ORDER BY event_id'),
      ledger: db.query('SELECT * FROM financial_ledger_entries ORDER BY event_id'),
      orders: db.query('SELECT * FROM synced_orders ORDER BY order_id'),
    });
    const before = dump();

    await copyFile(join('migrations', '0018_zero_total_orders.sql'), join(migrations, '0018_zero_total_orders.sql'));
    db.migrate();

    assert.deepEqual(dump(), before, 'every row and column must survive the table rebuild unchanged');
    assert.deepEqual(db.query('PRAGMA foreign_key_check'), []);
    assert.deepEqual(db.query("SELECT name FROM sqlite_master WHERE name LIKE 'migration_0018_%'"), []);
    const indexes = db.query("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' AND tbl_name IN ('synced_orders','processed_events') ORDER BY name")
      .map((row) => row.name);
    assert.deepEqual(indexes, ['idx_processed_events_business_date', 'idx_synced_orders_code',
      'idx_synced_orders_date_id', 'idx_synced_orders_status_date']);
    assert.equal(db.query('SELECT schema_version FROM app_schema')[0].schema_version, 9, 'health check expects 9');

    // New rules: only a cash sale whose bill is fully discounted may be 0 ₫; QR, refunds and the money ledger still require money.
    const bill = (subtotal, discount, redeem = discount) => JSON.stringify({ order_snapshot: { subtotal_vnd: subtotal, discount_vnd: discount,
      total_vnd: subtotal - discount, ...(redeem === null ? {} : { loyalty_redeem_vnd: redeem }) } });
    const insertEvent = (id, type, amount, payload = '{}') => db.tryQuery(`INSERT INTO processed_events (event_id,device_id,idempotency_key,payload_hash,payload_json,event_type,amount_vnd,business_date)
      VALUES ('${id}','pos-1','k-${id}','${hash(id)}','${payload}','${type}',${amount},'2026-12-16')`);
    assert.notEqual(insertEvent('z-bare', 'CASH_SALE', 0).status, 0, 'a bare 0 ₫ cash sale is still refused (BP16)');
    assert.notEqual(insertEvent('z-partial', 'CASH_SALE', 0, bill(45000, 40000)).status, 0, 'bill must be discounted to exactly 0');
    assert.notEqual(insertEvent('z-empty', 'CASH_SALE', 0, bill(0, 0)).status, 0, 'an empty bill cannot be 0 ₫');
    assert.notEqual(insertEvent('z-promo', 'CASH_SALE', 0, bill(45000, 45000, 35000)).status, 0, 'promotion + points reaching 0 ₫ is refused');
    assert.notEqual(insertEvent('z-nofield', 'CASH_SALE', 0, bill(45000, 45000, null)).status, 0, 'a 0 ₫ bill must state the points paid');
    assert.equal(insertEvent('z-cash', 'CASH_SALE', 0, bill(45000, 45000)).status, 0);
    for (const type of ['QR_SALE', 'CASH_REFUND', 'QR_REFUND', 'CASH_IN', 'CASH_OUT']) {
      assert.notEqual(insertEvent(`z-${type}`, type, 0, bill(45000, 45000)).status, 0, `${type} 0 ₫ must be refused`);
    }
    assert.notEqual(insertEvent('z-neg', 'CASH_SALE', -1).status, 0);
    assert.notEqual(db.tryQuery("INSERT INTO financial_ledger_entries (event_id,event_type,amount_vnd) VALUES ('z-cash','CASH_SALE',0)").status, 0,
      'the money ledger still refuses 0 ₫ rows');
    const snapshot = JSON.stringify({ subtotal_vnd: 45000, discount_vnd: 45000, total_vnd: 0, loyalty_redeem_vnd: 45000 });
    const promoSnapshot = JSON.stringify({ subtotal_vnd: 45000, discount_vnd: 45000, total_vnd: 0, loyalty_redeem_vnd: 35000 });
    const noFieldSnapshot = JSON.stringify({ subtotal_vnd: 45000, discount_vnd: 45000, total_vnd: 0 });
    const insertOrder = (id, method, total, snapshotJson = null) => db.tryQuery(`INSERT INTO synced_orders (order_id,order_code,event_id,device_id,business_date,status,payment_method,total_vnd,snapshot_json)
      VALUES ('${id}','${id}','z-cash','pos-1','2026-12-16','PAID','${method}',${total},${snapshotJson ? `'${snapshotJson}'` : 'NULL'})`);
    assert.notEqual(insertOrder('o-zero-qr', 'BANK_TRANSFER_QR', 0, snapshot).status, 0);
    assert.notEqual(insertOrder('o-zero-bare', 'CASH', 0).status, 0, 'a 0 ₫ order needs its fully discounted bill');
    assert.notEqual(insertOrder('o-zero-promo', 'CASH', 0, promoSnapshot).status, 0, 'promotion + points reaching 0 ₫ is refused');
    assert.notEqual(insertOrder('o-zero-nofield', 'CASH', 0, noFieldSnapshot).status, 0, 'a 0 ₫ order must state the points paid');
    assert.equal(insertOrder('o-zero-cash', 'CASH', 0, snapshot).status, 0);
    assert.notEqual(db.tryQuery("UPDATE synced_orders SET refunded_vnd=1 WHERE order_id='o-zero-cash'").status, 0,
      'a 0 ₫ order can never record a refund');
    assert.notEqual(db.tryQuery("UPDATE financial_ledger_entries SET amount_vnd=1 WHERE event_id='e-cash'").status, 0,
      'ledger stays append-only');
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});

test('0 ₫ cash sale syncs as an order but never as revenue; QR and refunds still need money', { timeout: 240_000 }, async () => {
  const admin = token();
  const device = token();
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-zero-'));
  const db = wranglerRunner(temp);
  const server = createServer();
  let worker;
  try {
    db.migrate();
    db.query(`INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('pos-1','DEVICE');
      INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
      ('t-admin','admin','${hash(admin)}',unixepoch()+3600),('t-device','pos-1','${hash(device)}',unixepoch()+3600);`);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    worker = spawn(process.execPath, [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', db.state],
      { cwd: process.cwd(), env: db.env, stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 150 && !ready; attempt += 1) {
      try { ready = (await fetch(`${base}/health`)).ok; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    assert.ok(ready, 'Worker did not start');
    const api = async (method, route, bearer, payload) => {
      const response = await fetch(base + route, { method,
        headers: { ...(payload ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${bearer}` },
        body: payload ? JSON.stringify(payload) : undefined });
      const text = await response.text();
      let body = text;
      try { body = JSON.parse(text); } catch { /* CSV */ }
      return { status: response.status, body };
    };
    const sync = (events) => api('POST', '/api/v1/sync/events', device, { events });
    const revenue = async () => (await api('GET', `/api/v1/admin/revenue?period=day&anchor=${BUSINESS_DATE}`, admin)).body.metrics;

    assert.equal((await sync([saleEvent('ord-paid', { amount: 60000, displayCode: 'OR001' })])).status, 200);
    const revenueBefore = await revenue();
    assert.equal(revenueBefore.gross_sales_vnd, 60000);

    // Refused: a 0 ₫ QR sale, a 0 ₫ sale without its itemised bill, a 0 ₫ refund, a negative amount.
    for (const bad of [
      saleEvent('ord-zero-qr', { amount: 0, subtotal: 45000, type: 'QR_SALE' }),
      // 10.000 ₫ promotion + 35.000 ₫ of points also reaches 0 ₫, but points did not pay 100%.
      saleEvent('ord-zero-promo', { amount: 0, subtotal: 45000, redeem: 35000 }),
      saleEvent('ord-zero-nofield', { amount: 0, subtotal: 45000, redeem: null }),
      saleEvent('ord-redeem-too-big', { amount: 30000, subtotal: 45000, redeem: 20000 }),
      saleEvent('ord-zero-nobill', { amount: 0, snapshot: false }),
      refundEvent('ord-paid', 'ref-zero', 0),
      saleEvent('ord-negative', { amount: -1, subtotal: 45000 }),
    ]) {
      const response = await sync([bad]);
      assert.equal(response.status, 400, bad.event_id);
      assert.equal(response.body.error, 'INVALID_EVENT');
    }

    // Accepted: a 45.000 ₫ bill fully discounted by points. Resending it is a duplicate, not a second order.
    const zero = saleEvent('ord-zero', { amount: 0, subtotal: 45000 });
    const first = await sync([zero]);
    assert.equal(first.status, 200);
    assert.equal(first.body.results[0].status, 'ACK_NEW');
    assert.equal((await sync([zero])).body.results[0].status, 'ACK_DUPLICATE');

    assert.deepEqual(db.query("SELECT status,payment_method,total_vnd,refunded_vnd FROM synced_orders WHERE order_id='ord-zero'"),
      [{ status: 'PAID', payment_method: 'CASH', total_vnd: 0, refunded_vnd: 0 }]);
    assert.equal(db.query("SELECT COUNT(*) AS n FROM financial_ledger_entries WHERE event_id='sale-ord-zero'")[0].n, 0,
      'no money moved, so no ledger row');
    assert.deepEqual(await revenue(), revenueBefore, 'revenue and paid-order counts are unchanged');

    // The owner still sees the order and its 0 ₫ total; the ledger report and CSV keep working.
    const orders = await api('GET', '/api/v1/admin/orders?limit=20', admin);
    assert.equal(orders.status, 200);
    const listed = JSON.stringify(orders.body);
    assert.ok(listed.includes('ord-zero') && listed.includes('ord-paid'));
    const paidRow = orders.body.items.find((row) => row.order_id === 'ord-paid');
    assert.equal(paidRow.display_code, 'OR001');
    assert.equal(paidRow.order_day, BUSINESS_DATE);
    const zeroRow = orders.body.items.find((row) => row.order_id === 'ord-zero');
    assert.equal(zeroRow.display_code, 'ORD-ZERO', 'legacy snapshots keep their internal code');
    const byDisplayCode = await api('GET', '/api/v1/admin/orders?search=OR001', admin);
    assert.equal(byDisplayCode.status, 200);
    assert.deepEqual(byDisplayCode.body.items.map((row) => row.order_id), ['ord-paid']);
    const paidDetail = await api('GET', '/api/v1/admin/orders/ord-paid', admin);
    assert.equal(paidDetail.body.order.display_code, 'OR001');
    const detail = await api('GET', '/api/v1/admin/orders/ord-zero', admin);
    assert.equal(detail.status, 200);
    assert.ok(JSON.stringify(detail.body).includes('"total_vnd":0'));
    const report = await api('GET', `/api/v1/admin/reports/ledger?from=${BUSINESS_DATE}&to=${BUSINESS_DATE}`, admin);
    assert.equal(report.status, 200);
    assert.equal(report.body.totals.sales_vnd, 60000);
    const csv = await api('GET', `/api/v1/admin/reports/ledger.csv?from=${BUSINESS_DATE}&to=${BUSINESS_DATE}`, admin);
    assert.equal(csv.status, 200);

    // A 0 ₫ order took no money, so it cannot be refunded.
    const refund = await sync([refundEvent('ord-zero', 'ref-on-zero', 1000)]);
    assert.equal(refund.status, 409);
    assert.equal(refund.body.results[0].status, 'NEEDS_RECONCILIATION');

    // Loyalty: the points spent on the 0 ₫ order are recorded; nothing is earned on 0 ₫; void gives the points back.
    const rules = await api('POST', '/api/v1/admin/loyalty/rules', admin,
      { earn_unit_vnd: 10000, point_value_vnd: 500, min_redeem_points: 20, max_redeem_percent: 100, expiry_months: 12 });
    assert.equal(rules.status, 200);
    const loyalty = (payload) => api('POST', '/api/v1/devices/self/loyalty/sync', device, payload);
    assert.equal((await loyalty({ customers: [{ customer_id: 'cust-zero-0001', phone: '0912 000 456' }] })).body.customers[0].status, 'ACK_NEW');
    const at = Math.floor(Date.now() / 1000);
    assert.equal((await loyalty({ entries: [{ entry_id: 'adj-seed', customer_id: 'cust-zero-0001', kind: 'EARN', points: 6,
      order_id: 'ord-paid', idempotency_key: 'EARN:ord-paid', rule_version: 1, occurred_at_epoch: at }] })).body.entries[0].status, 'ACK_NEW');
    const earnZero = await loyalty({ entries: [{ entry_id: 'earn-zero', customer_id: 'cust-zero-0001', kind: 'EARN', points: 1,
      order_id: 'ord-zero', idempotency_key: 'EARN:ord-zero', rule_version: 1, occurred_at_epoch: at }] });
    assert.equal(earnZero.body.entries[0].code, 'NOTHING_TO_EARN');
    // 6 points are below the 20-point minimum: the balance guard and minimum still apply to 0 ₫ orders.
    const tooFew = await loyalty({ entries: [{ entry_id: 'redeem-zero', customer_id: 'cust-zero-0001', kind: 'REDEEM', points: -90,
      order_id: 'ord-zero', idempotency_key: 'REDEEM:ord-zero', rule_version: 1, occurred_at_epoch: at }] });
    assert.notEqual(tooFew.body.entries[0].status, 'ACK_NEW');
    assert.equal(db.query("SELECT COUNT(*) AS n FROM loyalty_ledger WHERE order_id='ord-zero'")[0].n, 0);
    // With enough points (84 bonus + 6 earned = 90 = 45.000 ₫), the redemption is recorded once and can be given back once.
    const bonus = await api('POST', '/api/v1/admin/loyalty/adjustments', admin,
      { customer_id: 'cust-zero-0001', points: 84, reason: 'Điểm thử nghiệm', idempotency_key: 'test-bonus-0001' });
    assert.equal(bonus.body.balance, 90);
    // The bill says points paid 45.000 ₫ = 90 points: a REDEEM of 80 points does not match it.
    const mismatch = await loyalty({ entries: [{ entry_id: 'redeem-zero-80', customer_id: 'cust-zero-0001', kind: 'REDEEM', points: -80,
      order_id: 'ord-zero', idempotency_key: 'REDEEM:ord-zero', rule_version: 1, occurred_at_epoch: at }] });
    assert.equal(mismatch.body.entries[0].code, 'REDEEM_VALUE_MISMATCH');
    const spend = { entry_id: 'redeem-zero', customer_id: 'cust-zero-0001', kind: 'REDEEM', points: -90,
      order_id: 'ord-zero', idempotency_key: 'REDEEM:ord-zero', rule_version: 1, occurred_at_epoch: at };
    assert.equal((await loyalty({ entries: [spend] })).body.entries[0].status, 'ACK_NEW');
    assert.equal((await loyalty({ entries: [spend] })).body.entries[0].status, 'ACK_DUPLICATE');
    const giveBack = { entry_id: 'rr-ord-zero', customer_id: 'cust-zero-0001', kind: 'REDEEM_REVERSE', points: 90, order_id: 'ord-zero',
      reference_id: 'void-ord-zero', idempotency_key: 'REDEEM_REVERSE:void-ord-zero', occurred_at_epoch: at };
    assert.equal((await loyalty({ entries: [giveBack] })).body.entries[0].status, 'ACK_NEW');
    assert.equal(db.query("SELECT SUM(points) AS balance FROM loyalty_ledger WHERE customer_id='cust-zero-0001'")[0].balance, 90);
    assert.deepEqual(await revenue(), revenueBefore, 'loyalty entries never touch revenue');
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((resolve) => worker.once('exit', resolve));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
