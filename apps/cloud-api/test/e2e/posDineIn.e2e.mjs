// POS → Worker → D1 end-to-end check for dine-in orders on tables created in Admin Web (Claude, 2026-12-16).
//
// Local only: disposable D1 state, `wrangler dev --local`, generated tokens. The POS side runs the real Rust
// storage API via apps/pos-desktop/src-tauri/tests/dine_in_worker_e2e.rs (one process per phase).
// Run from apps/cloud-api:
//   $env:CARGO_TARGET_DIR = "<writable build dir>"; node test/e2e/posDineIn.e2e.mjs [results.json]
// Not part of `npm test` (it needs a Rust build).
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
  const result = spawnSync('cargo', ['test', '--quiet', '--test', 'dine_in_worker_e2e', '--', '--ignored', '--nocapture'],
    { cwd: tauriDir, encoding: 'utf8', timeout: 900_000,
      env: { ...process.env, BREWPOS_E2E_PHASE: name, BREWPOS_E2E_DIR: dir, BREWPOS_E2E_URL: base(), BREWPOS_E2E_DEVICE_TOKEN: device } });
  const line = (result.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith('E2E_JSON:'));
  if (result.status !== 0 || !line) {
    throw new Error(`phase ${name} failed (${result.status})\n${(result.stdout ?? '').slice(-3000)}\n${(result.stderr ?? '').slice(-3000)}`);
  }
  commands.push(`cargo test --quiet --test dine_in_worker_e2e -- --ignored --nocapture   (BREWPOS_E2E_PHASE=${name})`);
  return JSON.parse(line.slice('E2E_JSON:'.length));
}

const checks = [];
const check = (area, name, ok, actual) => { checks.push({ area, name, result: ok ? 'PASS' : 'FAIL', actual }); };
const results = { today, commands, phases: {}, d1: {}, revenue: {}, checks };


try {
  const migrate = run('d1', 'migrations', 'apply', 'BREWPOS_DB', '--local', '--persist-to', state);
  if (migrate.status !== 0) throw new Error(`migrations failed: ${migrate.stderr}`);
  results.migrations = d1('SELECT name FROM d1_migrations ORDER BY id').map((r) => r.name);
  d1(`INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('pos-e2e','DEVICE');
    INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
    ('t-admin','admin','${hash(admin)}',unixepoch()+86400),('t-device','pos-e2e','${hash(device)}',unixepoch()+86400);`);
  await startWorker();
  results.revenue.start = await revenue();
  const posDir = join(temp, 'pos');

  // 1. No table created in Admin Web yet: the POS gets an empty list and cannot open a dine-in order.
  const empty = phase('empty', posDir);
  results.phases.empty = empty;
  check('empty', 'POS pulls the table list from the Cloud: 0 tables, no error',
    empty.tables.status.tables.length === 0 && empty.tables.status.last_error === '' && empty.tables.status.last_checked_at !== null, empty.tables);
  check('empty', 'dine-in without a table is refused with a clear message',
    empty.dine_in_without_table.ok === false && empty.dine_in_without_table.error.includes('chọn một bàn'), empty.dine_in_without_table);

  // 2. Owner creates tables in Admin Web (same Admin API the Tables page calls). B03 is switched off.
  const created = [];
  for (const [code, name, order] of [['B01', 'Bàn 01', 1], ['B02', 'Bàn 02', 2], ['B03', 'Bàn sân thượng', 3]]) {
    created.push(await api('POST', '/api/v1/admin/tables', admin, { table_code: code, name, sort_order: order, is_active: true }));
  }
  const b03 = created[2].body.table?.table_id;
  const off = await api('PUT', `/api/v1/admin/tables/${b03}`, admin, { table_code: 'B03', name: 'Bàn sân thượng', sort_order: 3, is_active: false });
  results.admin_tables = { created: created.map((c) => c.status), switched_off: off.status };
  check('admin', 'Admin API creates 3 tables and switches B03 off', created.every((c) => c.status === 200 || c.status === 201) && off.status === 200, results.admin_tables);

  // 3. POS pulls the tables and opens a dine-in order on B01; refusals for B03, unknown table, takeaway + table.
  const opened = phase('open', posDir);
  results.phases.open = opened;
  const pulled = opened.tables.status.tables;
  const active = pulled.filter((t) => t.is_active).map((t) => t.table_code).sort();
  check('open', 'POS pulls the tables: B01 and B02 active, B03 off', active.join(',') === 'B01,B02'
    && pulled.some((t) => t.table_code === 'B03' && !t.is_active) === (pulled.length === 3), pulled.map((t) => [t.table_code, t.is_active]));
  check('open', 'POS opens and holds a dine-in order on Bàn 01', opened.opened.ok === true, opened.opened);
  check('open', 'POS refuses a table switched off in Admin Web',
    opened.disabled_table === null || (opened.disabled_table.ok === false && opened.disabled_table.error.includes('đã bị tắt')), opened.disabled_table);
  check('open', 'POS refuses a table that is not in the Cloud list', opened.unknown_table.ok === false, opened.unknown_table);
  check('open', 'POS refuses a takeaway order with a table', opened.takeaway_with_table.ok === false, opened.takeaway_with_table);

  // 4. POS restarts, the held order is still on Bàn 01, the guest pays 30.000 ₫ with 50.000 ₫, POS syncs.
  const paid = phase('pay', posDir);
  results.phases.pay = paid;
  check('pay', 'after restart the held order is still OPEN on Bàn 01',
    paid.held.status === 'OPEN' && paid.held.service_mode === 'DINE_IN' && paid.held.table_name_snapshot === 'Bàn 01', paid.held);
  check('pay', 'cash payment 30.000 ₫, change 20.000 ₫', paid.pay.ok && paid.pay.amount_vnd === 30000 && paid.pay.change_vnd === 20000, paid.pay);
  check('pay', 'sync ACKs the sale, a second sync sends nothing',
    paid.sync_first.acknowledged >= 1 && paid.sync_first.http_status === 200 && paid.sync_second.attempted === 0, { first: paid.sync_first, second: paid.sync_second });
  check('pay', 'POS order PAID, still DINE_IN on Bàn 01', paid.after.status === 'PAID' && paid.after.service_mode === 'DINE_IN'
    && paid.after.table_name_snapshot === 'Bàn 01', paid.after);

  // 5. D1 and the Admin reports show the table.
  const orderId = opened.opened.order_id;
  const d1Order = d1(`SELECT status,payment_method,total_vnd,service_mode,table_id,table_name_snapshot FROM synced_orders WHERE order_id='${orderId}'`);
  results.d1.order = d1Order;
  const b01 = pulled.find((t) => t.table_code === 'B01')?.table_id;
  check('d1', 'D1: one PAID cash order 30.000 ₫, DINE_IN, table id of B01 and name Bàn 01', d1Order.length === 1
    && d1Order[0].status === 'PAID' && d1Order[0].payment_method === 'CASH' && d1Order[0].total_vnd === 30000
    && d1Order[0].service_mode === 'DINE_IN' && d1Order[0].table_id === b01 && d1Order[0].table_name_snapshot === 'Bàn 01', d1Order);
  results.revenue.end = await revenue();
  check('report', 'Admin revenue: +30.000 ₫ and +1 paid order', results.revenue.end.gross_sales_vnd - results.revenue.start.gross_sales_vnd === 30000
    && results.revenue.end.paid_count - results.revenue.start.paid_count === 1, results.revenue);
  const listed = await api('GET', '/api/v1/admin/orders?limit=20', admin);
  const row = (listed.body.orders ?? listed.body.items ?? []).find((o) => o.order_id === orderId);
  results.admin_order = row ?? listed.body;
  check('report', 'Admin order list shows the order with its table', Boolean(row) && JSON.stringify(row).includes('Bàn 01'), results.admin_order);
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
