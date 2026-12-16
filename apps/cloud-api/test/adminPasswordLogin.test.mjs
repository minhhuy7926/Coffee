import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const wrangler = join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const token = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(value).digest('hex');

// Starts a disposable local Worker + D1. Every credential below is generated test data.
async function withWorker(seedSql, body) {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-admin-login-'));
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
    const call = (route, bearer, payload) => fetch(base + route, { method: 'POST',
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(payload ?? {}) });
    const config = (bearer) => fetch(`${base}/api/v1/admin/config`, { headers: { authorization: `Bearer ${bearer}` } })
      .then((response) => response.status);
    await body({ call, config, query });
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((resolve) => worker.once('exit', resolve));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
}

const seed = (adminToken, otherToken, otherRole) => `INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('other','${otherRole}');
  INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
  ('admin-token','admin','${hash(adminToken)}',unixepoch()+3600),
  ('other-token','other','${hash(otherToken)}',unixepoch()+3600);`;

const audits = (query, type) => query(`SELECT COUNT(*) AS n FROM admin_password_audit WHERE event_type='${type}'`)[0].n;

test('Admin password setup, login, role guard and lockout use a disposable D1', async () => {
  const adminToken = token();
  const staffToken = token();
  await withWorker(seed(adminToken, staffToken, 'STAFF'), async ({ call, config, query }) => {
    const credential = { username: 'admin123', password: 'Test@123' };
    assert.equal((await call('/api/v1/admin/password', staffToken, credential)).status, 403);
    assert.equal((await call('/api/v1/admin/password', adminToken, credential)).status, 200);
    assert.equal((await call('/api/v1/admin/password', adminToken, { ...credential, password: 'Other@123' })).status, 409);
    assert.equal((await call('/api/v1/auth/admin-login', null, { ...credential, password: 'Bad@123' })).status, 401);
    const login = await call('/api/v1/auth/admin-login', null, credential);
    assert.equal(login.status, 200);
    const session = await login.json();
    assert.match(session.token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(session.expires_in_seconds, 12 * 60 * 60);
    assert.equal(await config(session.token), 200);
    // A 12-hour password session must not be rotated into a 7-day token.
    assert.equal((await call('/api/v1/auth/rotate', session.token, {})).status, 403);
    const stored = query("SELECT password_hash, password_salt FROM admin_password_accounts WHERE username='admin123'");
    assert.doesNotMatch(JSON.stringify(stored), /Test@123/);

    // The successful login above reset the counter, so of 8 parallel wrong guesses
    // exactly 5 may reach PBKDF2; the rest must be refused by the lock without hashing.
    const deniedBefore = audits(query, 'LOGIN_DENIED');
    const concurrentWrong = await Promise.all(Array.from({ length: 8 }, () =>
      call('/api/v1/auth/admin-login', null, { ...credential, password: 'Bad@123' })));
    assert.ok(concurrentWrong.every((response) => response.status === 401));
    assert.equal(audits(query, 'LOGIN_DENIED') - deniedBefore, 5, 'attempts evaluated beyond the lock threshold');
    const [row] = query("SELECT failed_attempts, locked_until_epoch FROM admin_password_accounts WHERE username='admin123'");
    assert.equal(row.failed_attempts, 5);
    assert.ok(row.locked_until_epoch > Math.floor(Date.now() / 1000));
    // The right password is refused while the account is locked.
    assert.equal((await call('/api/v1/auth/admin-login', null, credential)).status, 401);

    // An expired lock opens a fresh window: the right password works again.
    query("UPDATE admin_password_accounts SET locked_until_epoch = unixepoch() - 1 WHERE username='admin123'");
    assert.equal((await call('/api/v1/auth/admin-login', null, credential)).status, 200);
    const [reset] = query("SELECT failed_attempts, locked_until_epoch FROM admin_password_accounts WHERE username='admin123'");
    assert.deepEqual(reset, { failed_attempts: 0, locked_until_epoch: 0 });

    // A revoked Admin principal cannot sign in with a correct password.
    query("UPDATE principals SET revoked_at_epoch = unixepoch() WHERE principal_id='admin'");
    assert.equal((await call('/api/v1/auth/admin-login', null, credential)).status, 401);
  });
});

test('Password change and logout revoke sessions; the IP limit returns 429', async () => {
  const adminToken = token();
  const deviceToken = token();
  await withWorker(seed(adminToken, deviceToken, 'DEVICE'), async ({ call, config, query }) => {
    const oldPassword = 'Old#Pass1';
    const newPassword = 'New#Pass2';
    const username = 'owner01';
    assert.equal((await call('/api/v1/admin/password', adminToken, { username, password: oldPassword })).status, 200);
    const sessionA = (await (await call('/api/v1/auth/admin-login', null, { username, password: oldPassword })).json()).token;
    const sessionB = (await (await call('/api/v1/auth/admin-login', null, { username, password: oldPassword })).json()).token;

    // Logout revokes only the presenting token, and only Admin tokens may use it.
    assert.equal((await call('/api/v1/auth/logout', deviceToken)).status, 403);
    assert.equal(await config(deviceToken), 403);
    assert.equal((await call('/api/v1/auth/logout', sessionB)).status, 200);
    assert.equal(await config(sessionB), 401);
    assert.equal(await config(sessionA), 200);

    // Input and policy errors are rejected before any password is checked.
    const change = (bearer, current, next) => call('/api/v1/admin/password/change', bearer,
      { current_password: current, new_password: next });
    assert.equal((await change(deviceToken, oldPassword, newPassword)).status, 403);
    assert.equal((await change(sessionA, oldPassword, 'weakpass')).status, 400);
    assert.equal((await change(sessionA, oldPassword, oldPassword)).status, 400);
    assert.equal((await call('/api/v1/admin/password/change', sessionA, { new_password: newPassword })).status, 400);
    const wrong = await change(sessionA, 'Wrong#Pass9', newPassword);
    assert.equal(wrong.status, 422);
    assert.equal((await wrong.json()).error.code, 'CURRENT_PASSWORD_INVALID');
    assert.equal(await config(sessionA), 200, 'a wrong current password must not end the session');

    const changed = await change(sessionA, oldPassword, newPassword);
    assert.equal(changed.status, 200);
    const sessionC = (await changed.json()).token;
    assert.match(sessionC, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(await config(sessionA), 401, 'the session used to change the password is replaced');
    assert.equal(await config(adminToken), 401, 'the bootstrap access code is revoked');
    assert.equal(await config(sessionC), 200);
    assert.equal(await config(deviceToken), 403, 'device tokens of other principals are untouched');
    assert.equal(audits(query, 'PASSWORD_CHANGED'), 1);
    const stored = query("SELECT password_hash, failed_attempts FROM admin_password_accounts WHERE username='owner01'");
    assert.doesNotMatch(JSON.stringify(stored), /Pass/);
    assert.equal(stored[0].failed_attempts, 0);

    assert.equal((await call('/api/v1/auth/admin-login', null, { username, password: oldPassword })).status, 401);
    assert.equal((await call('/api/v1/auth/admin-login', null, { username, password: newPassword })).status, 200);

    // Parallel guesses of the current password are bounded by the same lock as login.
    const deniedBefore = audits(query, 'LOGIN_DENIED');
    const burst = await Promise.all(Array.from({ length: 8 }, () => change(sessionC, 'Wrong#Pass9', 'Next#Pass3')));
    assert.ok(burst.every((response) => response.status === 422 || response.status === 429));
    assert.equal(audits(query, 'LOGIN_DENIED') - deniedBefore, 5);
    assert.equal((await change(sessionC, newPassword, 'Next#Pass3')).status, 429);
    assert.equal(await config(sessionC), 200, 'a locked password does not end the current session');

    // Login attempts so far from this IP: 4. The 21st attempt in the window is refused.
    const results = [];
    for (let attempt = 0; attempt < 17; attempt += 1) {
      results.push((await call('/api/v1/auth/admin-login', null, { username: 'nobody', password: 'Wrong#Pass9' })).status);
    }
    assert.deepEqual(results.slice(0, 16), Array(16).fill(401));
    assert.equal(results[16], 429);
  });
});
