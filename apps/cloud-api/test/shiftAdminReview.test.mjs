import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const wrangler = join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const hash = (value) => createHash('sha256').update(value).digest('hex');

async function getFreePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const value = server.address().port;
  await new Promise((done) => server.close(done));
  return value;
}

function shiftPayload(shiftId, overrides = {}) {
  return {
    shift_id: shiftId,
    shift_code: 'CA-0009',
    shift_type: 'SANG',
    planned_start_hm: '06:30',
    planned_end_hm: '14:00',
    crosses_midnight: false,
    status: 'SHIFT_CLOSED',
    opened_by_staff_id: 'admin01',
    opened_by_name_snapshot: 'Quản trị viên',
    current_staff_id: 'admin01',
    current_staff_name_snapshot: 'Quản trị viên',
    closed_by_staff_id: 'admin01',
    closed_by_name_snapshot: 'Quản trị viên',
    opening_float_vnd: 2_990_500,
    expected_cash_vnd: 2_990_500,
    counted_cash_vnd: 2_991_000,
    closing_variance_vnd: 500,
    closing_note: 'Thừa 500đ',
    confirmed_qr_vnd: 0,
    needs_admin_review: true,
    handovers: [],
    opened_at: '2026-12-16T00:00:00.000Z',
    closed_at: '2026-12-16T07:00:00.000Z',
    ...overrides,
  };
}

test('Admin approves a shift review remotely: 401/403/404, idempotency, pending count and POS re-sync keep APPROVED', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-shift-review-'));
  const env = {
    ...process.env,
    CI: '1',
    XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_LOG_PATH: join(temp, 'wrangler.log'),
  };
  const common = ['BREWPOS_DB', '--local', '--persist-to', join(temp, 'state')];
  const run = (args) => {
    const result = spawnSync(process.execPath, [wrangler, ...args], {
      cwd: process.cwd(),
      env,
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const query = (sql) =>
    JSON.parse(run(['d1', 'execute', ...common, '--command', sql, '--json']))[0].results;

  const adminToken = randomBytes(32).toString('base64url');
  const staffToken = randomBytes(32).toString('base64url');
  const deviceToken = randomBytes(32).toString('base64url');
  let worker;

  try {
    run(['d1', 'migrations', 'apply', ...common]);
    query("INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('staff-1','STAFF'),('device-1','DEVICE')");
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(
      `INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
       ('tok-a','admin','${hash(adminToken)}',${expiry}),
       ('tok-s','staff-1','${hash(staffToken)}',${expiry}),
       ('tok-d','device-1','${hash(deviceToken)}',${expiry})`,
    );

    const listenPort = await getFreePort();
    worker = spawn(
      process.execPath,
      [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(listenPort), '--persist-to', join(temp, 'state')],
      { cwd: process.cwd(), env, stdio: 'ignore' },
    );
    const base = `http://127.0.0.1:${listenPort}`;
    for (let i = 0; i < 100; i += 1) {
      try {
        if ((await fetch(`${base}/health`)).ok) break;
      } catch {
        // startup
      }
      if (i === 99) throw new Error('Wrangler did not start');
      await new Promise((done) => setTimeout(done, 100));
    }

    const call = (path, token, method = 'GET', body) =>
      fetch(base + path, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

    const shiftId = 'shift-review-ca-0009';
    const reviewPath = `/api/v1/admin/shifts/${shiftId}/review`;
    const key = randomUUID();
    const approve = { decision: 'APPROVED', note: 'Đã kiểm tra két, thừa 500đ do khách để lại', idempotency_key: key };

    // POS syncs a closed shift that needs review, plus one that does not.
    assert.equal((await call('/api/v1/devices/self/shifts', deviceToken, 'POST', shiftPayload(shiftId))).status, 200);
    assert.equal(
      (await call('/api/v1/devices/self/shifts', deviceToken, 'POST', shiftPayload('shift-review-clean', {
        shift_code: 'CA-0010', counted_cash_vnd: 2_990_500, closing_variance_vnd: 0, needs_admin_review: false,
        opened_at: '2026-12-16T07:00:00.000Z',
      }))).status,
      200,
    );

    const before = await (await call('/api/v1/admin/shifts', adminToken)).json();
    assert.equal(before.review_pending_count, 1);
    const pending = before.shifts.find((s) => s.shift_id === shiftId);
    assert.equal(pending.needs_admin_review, true);
    assert.equal(pending.review_status, 'PENDING');
    assert.equal(pending.reviewed_at_epoch, null);

    // Auth guards.
    assert.equal((await call(reviewPath, null, 'POST', approve)).status, 401);
    assert.equal((await call(reviewPath, staffToken, 'POST', approve)).status, 403);
    assert.equal((await call(reviewPath, deviceToken, 'POST', approve)).status, 403);
    assert.equal((await call(reviewPath, adminToken, 'GET')).status, 405);

    // Validation and not-found.
    const missing = await call('/api/v1/admin/shifts/shift-does-not-exist/review', adminToken, 'POST', {
      ...approve,
      idempotency_key: randomUUID(),
    });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error, 'SHIFT_NOT_FOUND');
    assert.equal(
      (await call(reviewPath, adminToken, 'POST', { ...approve, decision: 'REJECTED' })).status,
      400,
    );
    assert.equal(
      (await call(reviewPath, adminToken, 'POST', { ...approve, note: 'x'.repeat(301) })).status,
      400,
    );
    assert.equal(
      (await call(reviewPath, adminToken, 'POST', { decision: 'APPROVED' })).status,
      400,
    );
    const notRequired = await call('/api/v1/admin/shifts/shift-review-clean/review', adminToken, 'POST', {
      ...approve,
      idempotency_key: randomUUID(),
    });
    assert.equal(notRequired.status, 409);
    assert.equal((await notRequired.json()).error, 'SHIFT_REVIEW_NOT_REQUIRED');

    // Approve.
    const first = await call(reviewPath, adminToken, 'POST', approve);
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.shift_id, shiftId);
    assert.equal(firstBody.review_status, 'APPROVED');
    assert.equal(firstBody.review_note, approve.note);
    assert.equal(firstBody.reviewed_by, 'admin');
    assert.ok(Number.isInteger(firstBody.reviewed_at_epoch));

    // Same key again: same 200 answer, no duplicate rows.
    const replay = await call(reviewPath, adminToken, 'POST', approve);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), firstBody);
    // A new key for an already approved shift keeps the first decision.
    const second = await (await call(reviewPath, adminToken, 'POST', { ...approve, note: 'khác', idempotency_key: randomUUID() })).json();
    assert.equal(second.already_reviewed, true);
    assert.equal(second.review_note, approve.note);
    // The same key cannot be reused for another shift.
    assert.equal(
      (await call('/api/v1/admin/shifts/shift-review-clean/review', adminToken, 'POST', approve)).status,
      409,
    );
    assert.equal(query(`SELECT COUNT(*) AS n FROM shift_admin_reviews WHERE shift_id='${shiftId}'`)[0].n, 1);
    assert.equal(query(`SELECT COUNT(*) AS n FROM shift_review_audit WHERE shift_id='${shiftId}'`)[0].n, 1);

    const after = await (await call('/api/v1/admin/shifts', adminToken)).json();
    assert.equal(after.review_pending_count, 0);
    const approved = after.shifts.find((s) => s.shift_id === shiftId);
    assert.equal(approved.needs_admin_review, false);
    assert.equal(approved.review_status, 'APPROVED');
    assert.equal(approved.reviewed_by, 'admin');
    assert.equal(approved.review_note, approve.note);
    assert.equal(approved.reviewed_at_epoch, firstBody.reviewed_at_epoch);
    assert.equal(approved.closing_variance_vnd, 500);
    assert.equal(after.shifts.find((s) => s.shift_id === 'shift-review-clean').review_status, null);

    // POS re-syncs the same shift (still flagged locally): the Cloud approval is not lost.
    assert.equal((await call('/api/v1/devices/self/shifts', deviceToken, 'POST', shiftPayload(shiftId))).status, 200);
    const resynced = await (await call('/api/v1/admin/shifts', adminToken)).json();
    assert.equal(resynced.review_pending_count, 0);
    assert.equal(resynced.shifts.find((s) => s.shift_id === shiftId).review_status, 'APPROVED');

    // The decision is final in D1.
    assert.throws(() => query(`DELETE FROM shift_admin_reviews WHERE shift_id='${shiftId}'`));
  } finally {
    if (worker) {
      worker.kill();
      await new Promise((done) => setTimeout(done, 400));
    }
    await rm(temp, { recursive: true, force: true });
  }
});
