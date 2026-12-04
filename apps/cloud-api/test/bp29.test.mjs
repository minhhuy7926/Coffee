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
async function port() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const value = server.address().port;
  await new Promise((done) => server.close(done));
  return value;
}

test('BP29 optional R2 stays unconfigured and backup/sync warnings are honest', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-bp29-'));
  const env = { ...process.env, CI: '1', XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(temp, 'wrangler.log') };
  const common = ['BREWPOS_DB', '--local', '--persist-to', join(temp, 'state')];
  const run = (args) => {
    const result = spawnSync(process.execPath, [wrangler, ...args], { cwd: process.cwd(), env, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const query = (sql) => JSON.parse(run(['d1', 'execute', ...common, '--command', sql, '--json']))[0].results;
  const admin = randomBytes(32).toString('base64url');
  const staff = randomBytes(32).toString('base64url');
  const device = randomBytes(32).toString('base64url');
  let worker;
  try {
    run(['d1', 'migrations', 'apply', ...common]);
    query("INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('staff','STAFF'),('device','DEVICE')");
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(`INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
      ('a','admin','${hash(admin)}',${expiry}),('s','staff','${hash(staff)}',${expiry}),('d','device','${hash(device)}',${expiry})`);
    const listenPort = await port();
    worker = spawn(process.execPath, [wrangler, 'dev','--local','--ip','127.0.0.1','--port',String(listenPort),'--persist-to',join(temp,'state')],
      { cwd: process.cwd(), env, stdio: 'ignore' });
    const base = `http://127.0.0.1:${listenPort}`;
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* startup */ }
      if (i === 99) throw new Error('Worker did not start');
      await new Promise((done) => setTimeout(done, 100));
    }
    const call = (path, token, method='GET', body) => fetch(base + path, { method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type':'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const statusPath = '/api/v1/devices/self/sync-status';
    const reportPath = '/api/v1/admin/revenue?period=day&anchor=2026-11-30';
    assert.equal((await call(reportPath, staff)).status, 403);
    assert.equal((await call(statusPath, admin, 'POST', { pending_count:0, failed_count:0, conflict_count:0 })).status, 403);
    assert.equal((await call(statusPath, device, 'POST', { pending_count:0, failed_count:0, conflict_count:0,
      backup_status:'NOT_CONFIGURED', backup_last_at_epoch:null, backup_same_volume:null })).status, 200);
    let report = await (await call(reportPath, admin)).json();
    assert.equal(report.freshness.r2_status, 'NOT_CONFIGURED');
    assert.equal(report.freshness.backup_warning_count, 1);
    assert.equal(report.freshness.stale, false);
    const old = Math.floor(Date.now()/1000) - 3*86400;
    assert.equal((await call(statusPath, device, 'POST', { pending_count:2, failed_count:0, conflict_count:0,
      backup_status:'BACKUP_FAILED', backup_last_at_epoch:old, backup_same_volume:true })).status, 200);
    report = await (await call(reportPath, admin)).json();
    assert.equal(report.freshness.stale, true);
    assert.equal(report.freshness.pending_count, 2);
    assert.equal(report.freshness.devices[0].backup_status, 'BACKUP_FAILED');
    assert.equal(report.freshness.backup_warning_count, 1);
    assert.equal((await call(statusPath, device, 'POST', { pending_count:0, failed_count:0, conflict_count:0,
      backup_status:'BACKUP_OK_OTHER_VOLUME_PHYSICAL_UNVERIFIED', backup_last_at_epoch:Math.floor(Date.now()/1000), backup_same_volume:false })).status, 200);
    report = await (await call(reportPath, admin)).json();
    assert.equal(report.freshness.stale, false);
    assert.equal(report.freshness.backup_warning_count, 0);
    assert.equal(report.freshness.r2_status, 'NOT_CONFIGURED');
    assert.equal((await call(statusPath, device, 'POST', { pending_count:0, failed_count:0, conflict_count:0,
      backup_status:'BACKUP_OK_SAME_OR_UNKNOWN_VOLUME', backup_same_volume:'false' })).status, 400);
    console.log('BP29_HEALTH r2=NOT_CONFIGURED cloud_report_available=true backup_failed_warning=true sync_pending_warning=true stale_clears=true physical_drive_unverified=true');
  } finally {
    if (worker && worker.exitCode === null) { worker.kill('SIGTERM'); await new Promise((done) => worker.once('exit', done)); }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
