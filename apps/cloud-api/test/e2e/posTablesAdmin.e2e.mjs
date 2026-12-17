// POS "Quản trị → Quản lý bàn" → Worker → D1 end-to-end check (Claude, 2026-12-16).
// Local only: disposable D1 state, `wrangler dev --local`, generated tokens and a generated Admin Web account.
// The POS side runs apps/pos-desktop/src-tauri/tests/tables_admin_worker_e2e.rs (real cloud_admin_tables layer).
// Run from apps/cloud-api:
//   $env:CARGO_TARGET_DIR = "<writable build dir>"; node test/e2e/posTablesAdmin.e2e.mjs [results.json]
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
  const result = spawnSync('cargo', ['test', '--quiet', '--test', 'tables_admin_worker_e2e', '--', '--ignored', '--nocapture'],
    { cwd: tauriDir, encoding: 'utf8', timeout: 900_000,
      env: { ...process.env, BREWPOS_FIXTURE_PHONE: fixturePhone, BREWPOS_E2E_POINTS_PHONE: pointsPhone,
        BREWPOS_E2E_PHASE: name, BREWPOS_E2E_DIR: dir, BREWPOS_E2E_URL: base(), BREWPOS_E2E_DEVICE_TOKEN: device,
        BREWPOS_E2E_ADMIN_USER: adminUser, BREWPOS_E2E_ADMIN_PASS: adminPass } });
  const line = (result.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith('E2E_JSON:'));
  if (result.status !== 0 || !line) {
    throw new Error(`phase ${name} failed (${result.status})\n${(result.stdout ?? '').slice(-3000)}\n${(result.stderr ?? '').slice(-3000)}`);
  }
  commands.push(`cargo test --quiet --test tables_admin_worker_e2e -- --ignored --nocapture   (BREWPOS_E2E_PHASE=${name})`);
  return JSON.parse(line.slice('E2E_JSON:'.length));
}

const checks = [];
const check = (area, name, ok, actual) => { checks.push({ area, name, result: ok ? 'PASS' : 'FAIL', actual }); };
const results = { today, commands, phases: {}, d1: {}, revenue: {}, checks };

const fixturePhone = '09' + String(randomBytes(4).readUInt32BE() % 100000000).padStart(8, '0');
const pointsPhone = '08' + String(randomBytes(4).readUInt32BE() % 100000000).padStart(8, '0');
const adminUser = 'chuquan_e2e';
const adminPass = `Aa1!${randomBytes(12).toString('base64url')}`;

try {
  const migrate = run('d1', 'migrations', 'apply', 'BREWPOS_DB', '--local', '--persist-to', state);
  if (migrate.status !== 0) throw new Error(`migrations failed: ${migrate.stderr}`);
  d1(`INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('pos-e2e','DEVICE');
    INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
    ('t-admin','admin','${hash(admin)}',unixepoch()+86400),('t-device','pos-e2e','${hash(device)}',unixepoch()+86400);`);
  await startWorker();
  const setup = await api('POST', '/api/v1/admin/password', admin, { username: adminUser, password: adminPass });
  if (setup.status !== 200 && setup.status !== 201) throw new Error(`admin password setup: ${setup.status} ${JSON.stringify(setup.body)}`);

  const fixture = await api('POST', '/api/v1/devices/self/loyalty/sync', device, {
    customers: [
      { customer_id: 'member-e2e', display_name: 'Mẫu & A', phone: '+84' + fixturePhone.slice(1) },
      { customer_id: 'other-e2e', display_name: 'Mẫu B', phone: '+847' + fixturePhone.slice(2) },
    ], entries: [],
  });
  if (fixture.status !== 200 || d1('SELECT COUNT(*) AS n FROM loyalty_customers')[0].n !== 2)
    throw new Error('Local customer fixtures failed');

  const r = phase('manage', join(temp, 'pos'));
  results.phases.manage = r;
  const kind = (o) => o?.error?.kind;
  const m = r.members;
  check('customers', 'search by phone returns one masked customer', m.phone, m.phone);
  check('customers', 'encoded name with & selects the right customer', m.name, m.name);
  check('customers', 'audited reveal matches fixture', m.reveal, m.reveal);
  check('customers', 'credit 30', m.plus.value?.status === 'adjusted' && m.plus.value.balance === 30, m.plus);
  check('customers', 'retry kept balance at 30', m.retry.value?.status === 'duplicate' && m.retry.value.balance === 30, m.retry);
  check('customers', 'blank reason blocked', kind(m.missing) === 'INVALID_INPUT', m.missing);
  check('customers', 'debit 10 leaves 20', m.minus.value?.status === 'adjusted' && m.minus.value.balance === 20, m.minus);
  check('customers', 'negative balance blocked', m.overdraw.error?.message.includes('không đủ điểm'), m.overdraw);
  check('customers', 'detail shows both adjustments and reasons', m.history, m.history);
  check('customers', 'invalid local session refused', m.refused, m.refused);
  check('customers', 'Cloud sign-out blocks customer access', r.member_logout, r.member_logout);
  const counts = d1(`SELECT COUNT(*) AS n, SUM(points) AS balance,
    (SELECT COUNT(*) FROM loyalty_audit WHERE action='POINTS_ADJUSTED' AND customer_id='member-e2e') AS changes,
    (SELECT COUNT(*) FROM loyalty_audit WHERE action='PHONE_REVEALED' AND customer_id='member-e2e') AS reveals
    FROM loyalty_ledger WHERE customer_id='member-e2e'`)[0];
  check('d1', 'two ledger entries, two adjustment audits and one reveal', counts.n === 2 &&
    counts.balance === 20 && counts.changes === 2 && counts.reveals === 1, counts);
  const p = r.admin_points;
  check('admin-points', 'counter starts at 0, Admin adds 80, counter pulls authoritative 80',
    p.adjustment.value?.balance === 80 && p.balance_before_pull === 0 && p.balance_after_pull === 80 && p.cloud_confirmed,
    { adjustment: p.adjustment, before: p.balance_before_pull, after: p.balance_after_pull, cloud_confirmed: p.cloud_confirmed });
  check('admin-points', 'POS spends 60 Admin-added points on a confirmed 0 VND order and retains 20',
    p.redeem_points === 60 && p.order_total_vnd === 0 && p.payment_vnd === 0 && p.balance_after_spend === 20,
    { redeemed: p.redeem_points, order_total_vnd: p.order_total_vnd, balance_after_spend: p.balance_after_spend });
  const pointRows = d1(`SELECT kind,points FROM loyalty_ledger WHERE customer_id='${p.customer_id}' ORDER BY created_at_epoch,entry_id`);
  const pointOrder = d1(`SELECT status,total_vnd FROM synced_orders WHERE order_id='${p.order_id}'`);
  const pointMoney = d1(`SELECT COUNT(*) AS n FROM financial_ledger_entries l JOIN processed_events e ON e.event_id=l.event_id WHERE json_extract(e.payload_json,'$.order_id')='${p.order_id}'`)[0].n;
  check('admin-points', 'D1 has one ADJUST +80 and one REDEEM -60, one PAID 0 VND order, no money row',
    pointRows.length === 2 && pointRows.some((x) => x.kind === 'ADJUST' && x.points === 80)
      && pointRows.some((x) => x.kind === 'REDEEM' && x.points === -60)
      && pointOrder.length === 1 && pointOrder[0].status === 'PAID' && pointOrder[0].total_vnd === 0 && pointMoney === 0,
    { ledger: pointRows, order: pointOrder, money_rows: pointMoney });
  check('guard', 'POS not linked to the Cloud yet → clear message', kind(r.not_configured) === 'CLOUD_NOT_CONFIGURED', r.not_configured);
  check('guard', 'no POS admin session → refused before calling the Cloud', kind(r.not_local_admin) === 'LOCAL_ADMIN_REQUIRED', r.not_local_admin);
  check('guard', 'listing tables before Cloud sign-in asks to sign in', kind(r.list_before_login) === 'LOGIN_REQUIRED', r.list_before_login);
  check('login', 'wrong Admin Web password is refused', kind(r.wrong_password) === 'INVALID_CREDENTIALS', r.wrong_password);
  check('login', 'Admin Web account signs in from the POS', r.login.ok && r.login.value.signed_in && r.login.value.username === adminUser, r.login);
  check('tables', 'Cloud starts with 0 tables', r.empty_list.ok && r.empty_list.value.length === 0, r.empty_list);
  check('tables', 'creates B01 (code trimmed and upper-cased) and B02', r.b01.ok && r.b01.value.table_code === 'B01' && r.b01.value.name === 'Bàn 01' && r.b02.ok, { b01: r.b01, b02: r.b02 });
  check('tables', 'duplicate code shows the Cloud message', kind(r.duplicate) === 'DUPLICATE_CODE' && r.duplicate.error.message.includes('B01'), r.duplicate);
  check('tables', 'invalid code is refused before any Cloud call', kind(r.invalid) === 'INVALID_INPUT', r.invalid);
  check('tables', 'renames B02 and switches it off', r.renamed.ok && r.renamed.value.name === 'Bàn sân thượng' && r.renamed.value.is_active === false, r.renamed);
  check('tables', 'list shows B01 on, B02 off', r.list_after.ok && r.list_after.value.map((t) => `${t.table_code}:${t.is_active}`).join(',') === 'B01:true,B02:false', r.list_after);
  const d1Tables = d1('SELECT table_code,name,is_active FROM dining_tables ORDER BY sort_order');
  results.d1.tables = d1Tables;
  check('d1', 'D1 has exactly B01 (on) and B02 "Bàn sân thượng" (off)', JSON.stringify(d1Tables) === JSON.stringify([
    { table_code: 'B01', name: 'Bàn 01', is_active: 1 }, { table_code: 'B02', name: 'Bàn sân thượng', is_active: 0 }]), d1Tables);
  check('counter', 'counter screen pulls the tables', r.pulled === true && r.cache_tables.length === 2, r.cache_tables);
  check('counter', 'dine-in order opens on Bàn 01', r.order_b01.ok && r.order_b01.value.table_name_snapshot === 'Bàn 01', r.order_b01);
  check('counter', 'switched-off table cannot be chosen', r.order_b02_off.ok === false, r.order_b02_off);
  check('loyalty', 'Cloud starts with no loyalty rule', r.rule_before.ok && r.rule_before.value === null, r.rule_before);
  check('loyalty', 'out-of-range rule is refused before any Cloud call', kind(r.rule_bad) === 'INVALID_INPUT', r.rule_bad);
  check('loyalty', 'POS admin saves rule B (10.000 ₫/điểm, 1 điểm = 500 ₫, tối thiểu 20, tối đa 100%, 12 tháng)',
    r.rule_saved.ok && r.rule_saved.value.rule_version === 1 && r.rule_saved.value.earn_unit_vnd === 10000 && r.rule_saved.value.point_value_vnd === 500, r.rule_saved);
  check('loyalty', 'rule reads back from the Cloud', r.rule_after.ok && r.rule_after.value?.rule_version === 1, r.rule_after);
  results.phases.counter_rule = r.counter_rule;
  check('loyalty', 'counter screen now has the rule (tích điểm usable)', r.counter_rule.ok && JSON.stringify(r.counter_rule.value).includes('"point_value_vnd":500'), r.counter_rule);
  const d1Rules = d1('SELECT rule_version, earn_unit_vnd, point_value_vnd, min_redeem_points, max_redeem_percent, expiry_months FROM loyalty_rules');
  results.d1.loyalty_rules = d1Rules;
  check('d1', 'D1 has exactly one loyalty rule, version 1', d1Rules.length === 1 && d1Rules[0].rule_version === 1, d1Rules);
  check('session', 'status shows the signed-in Admin Web user', r.status_in.ok && r.status_in.value.signed_in && r.status_in.value.username === adminUser, r.status_in);
  check('session', 'after Cloud sign-out the POS must sign in again', r.logout.ok && kind(r.list_after_logout) === 'LOGIN_REQUIRED', r.list_after_logout);
  const tokens = d1(`SELECT COUNT(*) AS live FROM api_tokens WHERE principal_id='admin' AND token_id<>'t-admin' AND revoked_at_epoch IS NULL AND expires_at_epoch>unixepoch()`);
  results.d1.live_admin_sessions = tokens;
  check('session', 'Cloud revoked the POS admin session on sign-out (0 live sessions left)', tokens[0].live === 0, tokens);
  const audit = d1(`SELECT event_type, COUNT(*) AS n FROM admin_password_audit GROUP BY event_type ORDER BY event_type`);
  results.d1.audit = audit;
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
