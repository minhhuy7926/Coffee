// POS → Worker → D1 end-to-end check for 0 ₫ orders paid with loyalty points (Claude, 2026-12-16).
//
// Local only: disposable D1 state, `wrangler dev --local`, generated tokens and phone numbers.
// The POS side runs the real Rust storage API via
//   apps/pos-desktop/src-tauri/tests/zero_total_worker_e2e.rs (one process per phase).
// Run from apps/cloud-api:
//   $env:CARGO_TARGET_DIR = "<writable build dir>"; node test/e2e/posZeroTotal.e2e.mjs [results.json]
// Not part of `npm test` (it needs a Rust build and takes several minutes).
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cloudDir = process.cwd();
const tauriDir = resolve(cloudDir, '..', 'pos-desktop', 'src-tauri');
const wrangler = join(cloudDir, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10); // Asia/Ho_Chi_Minh business date

const temp = await mkdtemp(join(tmpdir(), 'brewpos-e2e-'));
const state = join(temp, 'state');
const wenv = { ...process.env, CI: '1', XDG_CONFIG_HOME: join(temp, 'config'), WRANGLER_SEND_METRICS: 'false',
  WRANGLER_LOG_PATH: join(temp, 'wrangler.log') };
const commands = [];
const run = (...args) => {
  commands.push(`node node_modules/wrangler/bin/wrangler.js ${args.join(' ')}`.replace(state, '<state>'));
  return spawnSync(process.execPath, [wrangler, ...args], { cwd: cloudDir, env: wenv, encoding: 'utf8', timeout: 90_000 });
};
const d1 = (sql) => {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'BREWPOS_DB', '--local', '--persist-to', state, '--command', sql, '--json'],
      { cwd: cloudDir, env: wenv, encoding: 'utf8', timeout: 90_000 });
    if (result.status === 0) return JSON.parse(result.stdout).at(-1).results;
    if (attempt === 3) throw new Error(`d1 execute failed (${result.status}): ${result.stderr}`);
  }
};

const admin = randomBytes(32).toString('base64url');
const device = randomBytes(32).toString('base64url');
let port;
let worker;
const base = () => `http://127.0.0.1:${port}`;
async function startWorker() {
  if (!port) {
    const server = createServer();
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    port = server.address().port;
    await new Promise((done) => server.close(done));
  }
  commands.push(`node node_modules/wrangler/bin/wrangler.js dev --local --ip 127.0.0.1 --port ${port} --persist-to <state>`);
  worker = spawn(process.execPath, [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', state],
    { cwd: cloudDir, env: wenv, stdio: 'ignore' });
  for (let i = 0; i < 300; i += 1) {
    try { if ((await fetch(`${base()}/health`, { headers: { connection: 'close' } })).ok) return; } catch { /* starting */ }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('Worker did not start');
}
async function stopWorker() {
  if (worker && worker.exitCode === null) {
    worker.kill('SIGTERM');
    await new Promise((done) => worker.once('exit', done));
  }
  worker = undefined;
  for (let i = 0; i < 50; i += 1) {
    try { await fetch(`${base()}/health`, { headers: { connection: 'close' } }); } catch { return; }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('Worker still answering after stop');
}
const api = async (method, route, bearer, payload) => {
  const response = await fetch(base() + route, { method,
    headers: { connection: 'close', ...(payload ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${bearer}` },
    body: payload ? JSON.stringify(payload) : undefined });
  const text = await response.text();
  try { return { status: response.status, body: JSON.parse(text) }; } catch { return { status: response.status, body: text }; }
};
const revenue = async () => {
  const r = await api('GET', `/api/v1/admin/revenue?period=day&anchor=${today}`, admin);
  const m = r.body.metrics;
  return { gross_sales_vnd: m.gross_sales_vnd, paid_count: m.paid_count, refund_count: m.refund_count, refunds_vnd: m.refunds_vnd };
};
const ledgerReport = async () => (await api('GET', `/api/v1/admin/reports/ledger?from=${today}&to=${today}`, admin)).body.totals;

function phase(name, dir) {
  const result = spawnSync('cargo', ['test', '--quiet', '--test', 'zero_total_worker_e2e', '--', '--ignored', '--nocapture'],
    { cwd: tauriDir, encoding: 'utf8', timeout: 900_000,
      env: { ...process.env, BREWPOS_E2E_PHASE: name, BREWPOS_E2E_DIR: dir, BREWPOS_E2E_URL: base(), BREWPOS_E2E_DEVICE_TOKEN: device } });
  const line = (result.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith('E2E_JSON:'));
  if (result.status !== 0 || !line) {
    throw new Error(`phase ${name} failed (${result.status})\n${(result.stdout ?? '').slice(-3000)}\n${(result.stderr ?? '').slice(-3000)}`);
  }
  commands.push(`cargo test --quiet --test zero_total_worker_e2e -- --ignored --nocapture   (BREWPOS_E2E_PHASE=${name})`);
  return JSON.parse(line.slice('E2E_JSON:'.length));
}

const checks = [];
const check = (area, name, ok, actual) => { checks.push({ area, name, result: ok ? 'PASS' : 'FAIL', actual }); };
const results = { today, commands, phases: {}, d1: {}, revenue: {}, checks };
const balanceD1 = (customerId) => d1(`SELECT COALESCE(SUM(points),0) AS b FROM loyalty_ledger WHERE customer_id='${customerId}'`)[0].b;

try {
  const migrate = run('d1', 'migrations', 'apply', 'BREWPOS_DB', '--local', '--persist-to', state);
  if (migrate.status !== 0) throw new Error(`migrations failed: ${migrate.stderr}`);
  results.migrations = d1('SELECT name FROM d1_migrations ORDER BY id').map((r) => r.name);
  d1(`INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('pos-e2e','DEVICE');
    INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
    ('t-admin','admin','${hash(admin)}',unixepoch()+86400),('t-device','pos-e2e','${hash(device)}',unixepoch()+86400);`);
  await startWorker();
  const rule = await api('POST', '/api/v1/admin/loyalty/rules', admin,
    { earn_unit_vnd: 10000, point_value_vnd: 500, min_redeem_points: 20, max_redeem_percent: 100, expiry_months: 12 });
  if (rule.status !== 200) throw new Error(`rule: ${JSON.stringify(rule.body)}`);
  results.revenue.start = await revenue();

  // 1. Setup: customer earns 80 points through a real paid order; new shift with a 100.000 ₫ float.
  const posDir = join(temp, 'pos');
  const setup = phase('setup', posDir);
  results.phases.setup = setup;
  const { order_id: orderId, customer_id: customerId } = setup.state;
  results.d1.balance_before = balanceD1(customerId);
  results.revenue.before_zero = await revenue();
  results.ledger_before_zero = await ledgerReport();
  check('setup', 'customer has 80 points on POS and D1', setup.balance_before === 80 && results.d1.balance_before === 80,
    { pos: setup.balance_before, d1: results.d1.balance_before });
  check('setup', 'redeem 60 points on a 30.000 ₫ cup brings the total to 0', setup.redeem_selection.ok && setup.redeem_selection.total_vnd === 0
    && setup.redeem_selection.redeem_value_vnd === 30000, setup.redeem_selection);

  // 2. POS goes offline before closing the order, then restarts and reconnects.
  await stopWorker();
  const offline = phase('offline_pay', posDir);
  results.phases.offline_pay = offline;
  check('offline', 'POS closes the 0 ₫ order while offline', offline.pay.ok && offline.pay.amount_vnd === 0, offline.pay);
  check('offline', 'sync attempt keeps the event queued for retry', offline.sync.acknowledged === 0 && offline.sync.retry_scheduled >= 1
    && offline.zero_total_sales[0]?.status === 'FAILED_SYNC', { sync: offline.sync, queue: offline.zero_total_sales });
  check('offline', 'D1 has no row for the order while offline', d1(`SELECT COUNT(*) AS n FROM synced_orders WHERE order_id='${orderId}'`)[0].n === 0, null);
  await startWorker();
  const reconnect = phase('reconnect', posDir);
  results.phases.reconnect = reconnect;

  // 3. Reconcile SQLite, D1 and reports on the same order id.
  const zero = reconnect.zero_total_sales[0];
  const payload = JSON.parse(zero.payload_json);
  results.rust_payload = payload;
  check('payload', 'Rust payload: CASH_SALE, amount 0, snapshot subtotal = discount = loyalty_redeem_vnd = 30000, total 0, item lines',
    payload.event_type === 'CASH_SALE' && payload.amount_vnd === 0 && payload.order_snapshot?.subtotal_vnd === 30000
      && payload.order_snapshot?.discount_vnd === 30000 && payload.order_snapshot?.loyalty_redeem_vnd === 30000
      && payload.order_snapshot?.total_vnd === 0
      && Array.isArray(payload.order_snapshot?.lines) && payload.order_snapshot.lines.length >= 1 && payload.order_id === orderId,
    { event_type: payload.event_type, amount_vnd: payload.amount_vnd, subtotal: payload.order_snapshot?.subtotal_vnd,
      discount: payload.order_snapshot?.discount_vnd, loyalty_redeem_vnd: payload.order_snapshot?.loyalty_redeem_vnd, total: payload.order_snapshot?.total_vnd, lines: payload.order_snapshot?.lines?.length });
  check('sqlite', 'SQLite: zero sale acknowledged with the hash the Worker returned', zero.status === 'CLOUD_ACKNOWLEDGED' && zero.ack_payload_hash === zero.payload_hash, zero.status);
  check('sqlite', 'SQLite: order PAID with total 0', reconnect.order[0].status === 'PAID' && reconnect.order[0].total_vnd === 0, reconnect.order[0]);
  check('sqlite', 'SQLite: no confirmed payment, no money ledger row for the order',
    reconnect.confirmed_payments.length === 0 && reconnect.financial_ledger_entries.length === 0,
    { confirmed_payments: reconnect.confirmed_payments.length, financial_ledger_entries: reconnect.financial_ledger_entries.length });
  const posLedger = reconnect.loyalty_ledger;
  check('sqlite', 'SQLite: exactly one REDEEM:<order_id> of −60, no EARN, ACKed by Cloud',
    posLedger.length === 1 && posLedger[0].kind === 'REDEEM' && posLedger[0].points === -60
      && posLedger[0].idempotency_key === `REDEEM:${orderId}` && posLedger[0].outbox_status === 'ACKNOWLEDGED',
    posLedger.map(({ payload_json, ...rest }) => rest));
  check('sqlite', 'POS balance 20 after redeem', reconnect.balance_after === 20, reconnect.balance_after);
  check('sqlite', 'shift cash still 100.000 ₫', reconnect.shift_expected_cash_vnd === 100000, reconnect.shift_expected_cash_vnd);
  check('sqlite', 'POS refuses a refund on the 0 ₫ order', reconnect.refund_attempt.ok === false && reconnect.refund_actions[0].n === 0, reconnect.refund_attempt);
  check('sqlite', 'POS paid-order count and gross unchanged by the 0 ₫ order',
    reconnect.sales.today_order_count === setup.sales.today_order_count && reconnect.sales.today_gross_sales_vnd === setup.sales.today_gross_sales_vnd,
    { before: setup.sales, after: reconnect.sales });

  const d1Order = d1(`SELECT status,payment_method,total_vnd,refunded_vnd,json_extract(snapshot_json,'$.subtotal_vnd') AS subtotal,
    json_extract(snapshot_json,'$.discount_vnd') AS discount FROM synced_orders WHERE order_id='${orderId}'`);
  const d1Events = d1(`SELECT event_id,event_type,amount_vnd,idempotency_key FROM processed_events WHERE json_extract(payload_json,'$.order_id')='${orderId}'`);
  const d1Money = d1(`SELECT COUNT(*) AS n FROM financial_ledger_entries l JOIN processed_events e ON e.event_id=l.event_id WHERE json_extract(e.payload_json,'$.order_id')='${orderId}'`)[0].n;
  const d1Loyalty = d1(`SELECT kind,points,idempotency_key FROM loyalty_ledger WHERE order_id='${orderId}' ORDER BY created_at_epoch,entry_id`);
  results.d1.after_reconnect = { order: d1Order, events: d1Events, money_rows: d1Money, loyalty: d1Loyalty, balance: balanceD1(customerId) };
  check('d1', 'D1: exactly one PAID order, CASH, total 0, snapshot 30000/30000', d1Order.length === 1 && d1Order[0].status === 'PAID'
    && d1Order[0].payment_method === 'CASH' && d1Order[0].total_vnd === 0 && d1Order[0].subtotal === 30000 && d1Order[0].discount === 30000, d1Order);
  check('d1', 'D1: exactly one CASH_SALE 0 event with the POS event id and key, no QR', d1Events.length === 1 && d1Events[0].event_type === 'CASH_SALE'
    && d1Events[0].amount_vnd === 0 && d1Events[0].event_id === zero.event_id && d1Events[0].idempotency_key === zero.idempotency_key, d1Events);
  check('d1', 'D1: no money-ledger row for the order', d1Money === 0, d1Money);
  check('d1', 'D1: exactly one REDEEM:<order_id> of −60, no EARN', d1Loyalty.length === 1 && d1Loyalty[0].kind === 'REDEEM'
    && d1Loyalty[0].points === -60 && d1Loyalty[0].idempotency_key === `REDEEM:${orderId}`, d1Loyalty);
  check('d1', 'D1: balance 20', results.d1.after_reconnect.balance === 20, results.d1.after_reconnect.balance);
  results.revenue.after_zero = await revenue();
  results.ledger_after_zero = await ledgerReport();
  check('report', 'revenue and paid-order count unchanged by the 0 ₫ order',
    JSON.stringify(results.revenue.after_zero) === JSON.stringify(results.revenue.before_zero)
      && JSON.stringify(results.ledger_after_zero) === JSON.stringify(results.ledger_before_zero),
    { before: results.revenue.before_zero, after: results.revenue.after_zero });

  // Resend the very same Rust-generated event and the same loyalty item: nothing may change.
  const syncEvent = { event_id: zero.event_id, idempotency_key: zero.idempotency_key, payload_hash: zero.payload_hash,
    payload_json: zero.payload_json, business_date: zero.business_date };
  const replay = await api('POST', '/api/v1/sync/events', device, { events: [syncEvent] });
  const redeemReplay = await api('POST', '/api/v1/devices/self/loyalty/sync', device, { entries: [JSON.parse(posLedger[0].payload_json)] });
  results.replay = { sale: replay, redeem: redeemReplay };
  check('replay', 'same event + same key → ACK_DUPLICATE', replay.status === 200 && replay.body.results?.[0]?.status === 'ACK_DUPLICATE', replay.body);
  check('replay', 'same REDEEM item → ACK_DUPLICATE', redeemReplay.body.entries?.[0]?.status === 'ACK_DUPLICATE', redeemReplay.body);
  const afterReplay = { orders: d1(`SELECT COUNT(*) AS n FROM synced_orders WHERE order_id='${orderId}'`)[0].n,
    events: d1(`SELECT COUNT(*) AS n FROM processed_events WHERE json_extract(payload_json,'$.order_id')='${orderId}'`)[0].n,
    loyalty: d1(`SELECT COUNT(*) AS n FROM loyalty_ledger WHERE order_id='${orderId}'`)[0].n, balance: balanceD1(customerId),
    revenue: await revenue() };
  results.d1.after_replay = afterReplay;
  check('replay', 'counts, balance and revenue unchanged after replay', afterReplay.orders === 1 && afterReplay.events === 1
    && afterReplay.loyalty === 1 && afterReplay.balance === 20 && JSON.stringify(afterReplay.revenue) === JSON.stringify(results.revenue.before_zero), afterReplay);

  // 4. Worker refusals, each derived from the real Rust payload.
  const variant = (suffix, mutate) => {
    const p = JSON.parse(zero.payload_json);
    p.event_id = `${zero.event_id}-${suffix}`;
    mutate(p);
    const json = JSON.stringify(p);
    return { event_id: p.event_id, idempotency_key: `${zero.idempotency_key}-${suffix}`, payload_hash: hash(json), payload_json: json, business_date: zero.business_date };
  };
  const refusals = {
    qr_sale_zero: variant('qr', (p) => { p.event_type = 'QR_SALE'; }),
    cash_refund_zero: variant('refund', (p) => { p.event_type = 'CASH_REFUND'; p.reference_event_id = zero.event_id; delete p.order_snapshot; }),
    negative_amount: variant('neg', (p) => { p.amount_vnd = -1; p.order_snapshot.total_vnd = -1; }),
    cash_sale_zero_without_snapshot: variant('nosnap', (p) => { delete p.order_snapshot; }),
    // Same bill, but 10.000 ₫ promotion + 20.000 ₫ points: must be refused by the contract field.
    promotion_plus_points_zero: variant('promo', (p) => { p.order_snapshot.loyalty_redeem_vnd = 20000; }),
    zero_without_loyalty_redeem_vnd: variant('nofield', (p) => { delete p.order_snapshot.loyalty_redeem_vnd; }),
  };
  results.refusals = {};
  for (const [name, event] of Object.entries(refusals)) {
    const r = await api('POST', '/api/v1/sync/events', device, { events: [event] });
    results.refusals[name] = r;
    check('worker', `Worker refuses ${name} with 400 INVALID_EVENT`, r.status === 400 && r.body.error === 'INVALID_EVENT', r);
  }

  // Admin cancels after close: one REDEEM_REVERSE of +60, balance back to 80, no refund; cancelling again changes nothing.
  const cancel = phase('cancel', posDir);
  results.phases.cancel = cancel;
  check('cancel', 'second cancel returns the same cancellation id', typeof cancel.cancel_first === 'string' && cancel.cancel_first === cancel.cancel_second,
    { first: cancel.cancel_first, second: cancel.cancel_second });
  const posReverse = cancel.loyalty_ledger.filter((r) => r.kind === 'REDEEM_REVERSE');
  check('cancel', 'SQLite: one REDEEM_REVERSE +60, ACKed; balance 80; no refund or payment rows',
    posReverse.length === 1 && posReverse[0].points === 60 && posReverse[0].outbox_status === 'ACKNOWLEDGED' && cancel.balance_after_cancel === 80
      && cancel.refund_actions[0].n === 0 && cancel.confirmed_payments[0].n === 0, { posReverse, balance: cancel.balance_after_cancel });
  check('cancel', 'shift cash still 100.000 ₫ after cancel', cancel.shift_expected_cash_vnd === 100000, cancel.shift_expected_cash_vnd);
  const d1Cancel = { loyalty: d1(`SELECT kind,points,idempotency_key FROM loyalty_ledger WHERE order_id='${orderId}' ORDER BY created_at_epoch,entry_id`),
    refunds: d1(`SELECT COUNT(*) AS n FROM processed_events WHERE event_type IN ('CASH_REFUND','QR_REFUND') AND json_extract(payload_json,'$.order_id')='${orderId}'`)[0].n,
    order: d1(`SELECT status,total_vnd,refunded_vnd FROM synced_orders WHERE order_id='${orderId}'`), balance: balanceD1(customerId), revenue: await revenue() };
  results.d1.after_cancel = d1Cancel;
  check('cancel', 'D1: one REDEEM + one REDEEM_REVERSE (+60), balance 80, no refund event, revenue unchanged',
    d1Cancel.loyalty.filter((r) => r.kind === 'REDEEM_REVERSE').length === 1 && d1Cancel.loyalty.find((r) => r.kind === 'REDEEM_REVERSE')?.points === 60
      && d1Cancel.loyalty.length === 2 && d1Cancel.balance === 80 && d1Cancel.refunds === 0
      && JSON.stringify(d1Cancel.revenue) === JSON.stringify(results.revenue.before_zero), d1Cancel);

  // 5. Edge case: 10.000 ₫ promotion + 40 points also reaches 0 ₫, but points only pay 20.000 ₫.
  const comboDir = join(temp, 'pos-combo');
  const comboSetup = phase('combo_setup', comboDir);
  const comboPay = phase('combo_pay', comboDir);
  const comboSync = comboPay.pay.ok ? phase('combo_sync', comboDir) : null;
  const comboOrder = comboSetup.state.order_id;
  results.combo = { setup: comboSetup, pay: comboPay, sync: comboSync,
    d1_order: d1(`SELECT status,total_vnd,json_extract(snapshot_json,'$.subtotal_vnd') AS subtotal,json_extract(snapshot_json,'$.discount_vnd') AS discount FROM synced_orders WHERE order_id='${comboOrder}'`),
    d1_loyalty: d1(`SELECT kind,points FROM loyalty_ledger WHERE order_id='${comboOrder}'`) };
  check('edge', 'POS refuses the mixed redemption at selection',
    comboSetup.redeem_selection.ok === false && comboSetup.redeem_selection.error.includes('toàn bộ bằng điểm'), comboSetup.redeem_selection);
  const openOrder = comboPay.order[0];
  check('edge', 'Checkout with the current revision leaves the unpaid promotional order open',
    comboPay.pay.ok === false && openOrder?.status === 'OPEN' && openOrder.subtotal_vnd === 30000
      && openOrder.discount_vnd === 10000 && openOrder.total_vnd === 20000, openOrder);
  check('edge', 'Rejected redemption leaves the SQLite balance, outbox and D1 unchanged',
    comboPay.zero_total_sales.length === 0 && comboPay.loyalty_rows.length === 0 && comboPay.balance === 40
      && results.combo.d1_order.length === 0 && results.combo.d1_loyalty.length === 0
      && balanceD1(comboSetup.state.customer_id) === 40, { balance: comboPay.balance });
} catch (error) {
  results.fatal = String(error?.stack ?? error);
  console.error(results.fatal);
} finally {
  await stopWorker().catch(() => {});
  await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 }).catch(() => {});
}
const out = process.argv[2];
if (out) await writeFile(out, JSON.stringify(results, null, 2));
for (const c of checks) console.log(`${c.result}  [${c.area}] ${c.name}`);
console.log(`TOTAL ${checks.filter((c) => c.result === 'PASS').length} PASS / ${checks.filter((c) => c.result === 'FAIL').length} FAIL${results.fatal ? ' / FATAL' : ''}`);
process.exitCode = results.fatal || checks.some((c) => c.result === 'FAIL') ? 1 : 0;
