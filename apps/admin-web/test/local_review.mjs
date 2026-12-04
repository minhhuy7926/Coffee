import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const admin = resolve(import.meta.dirname, '..');
const cloud = resolve(import.meta.dirname, '..', '..', 'cloud-api');
const wrangler = join(cloud, 'node_modules', '.bin', 'wrangler');
const vite = join(admin, 'node_modules', '.bin', 'vite');
const temp = await mkdtemp(join(tmpdir(), 'brewpos-bp21-review-'));
const state = join(temp, 'state');
const credentials = { admin: randomBytes(32).toString('base64url'), staff: randomBytes(32).toString('base64url'),
  device: randomBytes(32).toString('base64url') };
const env = { ...process.env, CI: '1', XDG_CONFIG_HOME: join(temp, 'config'),
  WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(temp, 'wrangler.log') };

function run(args) {
  const result = spawnSync(wrangler, args, { cwd: cloud, env, encoding: 'utf8', timeout: 30000 });
  if (result.status !== 0) throw new Error(`${args.join(' ')}: ${result.stderr.slice(-1000)}`);
}
const hash = (token) => createHash('sha256').update(token).digest('hex');
let worker;
let web;
try {
  const common = ['BREWPOS_DB', '--local', '--persist-to', state];
  run(['d1', 'migrations', 'apply', ...common]);
  run(['d1', 'execute', ...common, '--command', "INSERT INTO principals (principal_id, role) VALUES ('admin','ADMIN'),('staff','STAFF'),('device','DEVICE')"]);
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  run(['d1', 'execute', ...common, '--command',
    `INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('admin-token','admin','${hash(credentials.admin)}',${expiry}),('staff-token','staff','${hash(credentials.staff)}',${expiry}),('device-token','device','${hash(credentials.device)}',${expiry})`]);
  worker = spawn(wrangler, ['dev', '--local', '--ip', '127.0.0.1', '--port', '8787', '--persist-to', state],
    { cwd: cloud, env, stdio: 'ignore' });
  web = spawn(vite, ['--host', '127.0.0.1', '--port', '5175', '--strictPort'], { cwd: admin, env, stdio: 'ignore' });
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const [api, page] = await Promise.all([
        fetch('http://127.0.0.1:8787/health'),
        fetch('http://127.0.0.1:5175/'),
      ]);
      if (api.ok && page.ok) break;
    } catch { /* Process startup. */ }
    if (attempt === 99) throw new Error('Local review servers did not start');
    await new Promise((done) => setTimeout(done, 100));
  }
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const events = [['cash90', 'CASH_SALE', 90000], ['refund10', 'CASH_REFUND', 10000],
    ['qr40', 'QR_SALE', 40000]].map(([eventId, eventType, amount]) => {
    const snapshot = eventId === 'cash90' ? { order_id: 'fixture_cash_order', order_code: 'ORD-0001',
      status: 'PAID', currency: 'VND', subtotal_vnd: 100000, discount_vnd: 10000, total_vnd: 90000,
      lines: [{ product_name_snapshot: 'Trà sữa trân châu', base_price_snapshot_vnd: 80000,
        size_label_snapshot: 'Lớn', size_adjustment_snapshot_vnd: 10000,
        modifier_total_snapshot_vnd: 10000, unit_price_snapshot_vnd: 100000, quantity: 1,
        line_total_vnd: 100000, modifiers: [{ name_snapshot: 'Trân châu đen', price_snapshot_vnd: 10000, quantity: 1 }] }] } : undefined;
    const payload = JSON.stringify({ event_id: eventId, event_type: eventType, amount_vnd: amount, currency: 'VND',
      ...(snapshot ? { order_id: 'fixture_cash_order', payment_id: 'fixture_payment_cash', order_snapshot: snapshot } : {}),
      ...(eventId === 'refund10' ? { order_id: 'fixture_cash_order', reference_event_id: 'cash90', actor_id: 'admin' } : {}) });
    return { event_id: eventId, idempotency_key: eventId, payload_hash: hash(payload), payload_json: payload,
      business_date: day };
  });
  const deviceHeaders = { authorization: `Bearer ${credentials.device}`, 'content-type': 'application/json' };
  const seeded = await fetch('http://127.0.0.1:8787/api/v1/sync/events', {
    method: 'POST', headers: deviceHeaders, body: JSON.stringify({ events }),
  });
  if (!seeded.ok) throw new Error(`Revenue fixture failed: ${await seeded.text()}`);
  const reported = await fetch('http://127.0.0.1:8787/api/v1/devices/self/sync-status', {
    method: 'POST', headers: deviceHeaders,
    body: JSON.stringify({ pending_count: 2, failed_count: 0, conflict_count: 0,
      backup_status: 'BACKUP_FAILED', backup_last_at_epoch: Math.floor(Date.now() / 1000) - 3 * 86400,
      backup_same_volume: true }),
  });
  if (!reported.ok) throw new Error(`Device status fixture failed: ${await reported.text()}`);
  await writeFile(join(temp, 'tokens.json'), JSON.stringify(credentials));
  console.log(`BP21_REVIEW_READY admin=http://127.0.0.1:5175/ credentials=${join(temp, 'tokens.json')}`);
  await new Promise((done) => {
    process.once('SIGINT', done);
    process.once('SIGTERM', done);
  });
} finally {
  worker?.kill('SIGTERM');
  web?.kill('SIGTERM');
  await rm(temp, { recursive: true, force: true });
}
