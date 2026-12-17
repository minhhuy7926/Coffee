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

async function getFreePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const value = server.address().port;
  await new Promise((done) => server.close(done));
  return value;
}

test('D1 shift sync refuses stale SHIFT_OPEN overwrite of SHIFT_CLOSED and preserves handover staff/timestamps for timekeeping', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-shift-guard-'));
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
  const deviceToken = randomBytes(32).toString('base64url');
  const otherDeviceToken = randomBytes(32).toString('base64url');
  let worker;

  try {
    run(['d1', 'migrations', 'apply', ...common]);
    query("INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('device-1','DEVICE'),('device-2','DEVICE')");
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(
      `INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
       ('tok-a','admin','${hash(adminToken)}',${expiry}),
       ('tok-d','device-1','${hash(deviceToken)}',${expiry}),
       ('tok-d2','device-2','${hash(otherDeviceToken)}',${expiry})`,
    );

    const listenPort = await getFreePort();
    worker = spawn(
      process.execPath,
      [
        wrangler,
        'dev',
        '--local',
        '--ip',
        '127.0.0.1',
        '--port',
        String(listenPort),
        '--persist-to',
        join(temp, 'state'),
      ],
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
          authorization: `Bearer ${token}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

    const shiftId = 'shift-guard-2026-12-01';
    const handoverAt = '2026-12-02T03:00:00.000Z';

    // 1. Initial SHIFT_OPEN
    const openResp = await call('/api/v1/devices/self/shifts', deviceToken, 'POST', {
      shift_id: shiftId,
      shift_code: 'CA-0099',
      shift_type: 'SANG',
      planned_start_hm: '06:30',
      planned_end_hm: '14:00',
      crosses_midnight: false,
      status: 'SHIFT_OPEN',
      opened_by_staff_id: 'staff_a',
      opened_by_name_snapshot: 'Nhân viên A',
      current_staff_id: 'staff_a',
      current_staff_name_snapshot: 'Nhân viên A',
      opening_float_vnd: 500_000,
      expected_cash_vnd: 500_000,
      confirmed_qr_vnd: 0,
      needs_admin_review: false,
      handovers: [],
      opened_at: '2026-12-02T00:00:00.000Z',
      closed_at: null,
    });
    assert.equal(openResp.status, 200);
    const openBody = await openResp.json();
    assert.equal(openBody.status, 'recorded');
    assert.equal(openBody.ignored_stale_open, undefined);

    // 2. Newer SHIFT_CLOSED with handover (to_staff_id + handed_over_at) and closing variance
    const closeResp = await call('/api/v1/devices/self/shifts', deviceToken, 'POST', {
      shift_id: shiftId,
      shift_code: 'CA-0099',
      shift_type: 'SANG',
      planned_start_hm: '06:30',
      planned_end_hm: '14:00',
      crosses_midnight: false,
      status: 'SHIFT_CLOSED',
      opened_by_staff_id: 'staff_a',
      opened_by_name_snapshot: 'Nhân viên A',
      current_staff_id: 'staff_b',
      current_staff_name_snapshot: 'Nhân viên B',
      closed_by_staff_id: 'staff_b',
      closed_by_name_snapshot: 'Nhân viên B',
      opening_float_vnd: 500_000,
      expected_cash_vnd: 800_000,
      counted_cash_vnd: 795_000,
      closing_variance_vnd: -5_000,
      closing_note: 'Thiếu 5k tiền lẻ',
      confirmed_qr_vnd: 150_000,
      needs_admin_review: true,
      handovers: [
        {
          handover_id: 'ho-01',
          from_staff_id: 'staff_a',
          from_staff_name_snapshot: 'Nhân viên A',
          to_staff_id: 'staff_b',
          to_staff_name_snapshot: 'Nhân viên B',
          expected_cash_vnd: 650_000,
          counted_cash_vnd: 650_000,
          variance_vnd: 0,
          note: 'Bàn giao giữa ca',
          handed_over_at: handoverAt,
        },
      ],
      opened_at: '2026-12-02T00:00:00.000Z',
      closed_at: '2026-12-02T07:00:00.000Z',
    });
    assert.equal(closeResp.status, 200);

    // 3. Delayed/stale SHIFT_OPEN arrives AFTER SHIFT_CLOSED -> MUST NOT overwrite SHIFT_CLOSED
    const staleOpenResp = await call('/api/v1/devices/self/shifts', deviceToken, 'POST', {
      shift_id: shiftId,
      shift_code: 'CA-0099',
      shift_type: 'SANG',
      status: 'SHIFT_OPEN',
      opened_by_staff_id: 'staff_a',
      opened_by_name_snapshot: 'Nhân viên A',
      current_staff_id: 'staff_a',
      current_staff_name_snapshot: 'Nhân viên A',
      opening_float_vnd: 500_000,
      expected_cash_vnd: 520_000,
      counted_cash_vnd: null,
      closing_variance_vnd: null,
      closing_note: '',
      confirmed_qr_vnd: 0,
      needs_admin_review: false,
      handovers: [],
      opened_at: '2026-12-02T00:00:00.000Z',
      closed_at: null,
    });
    assert.equal(staleOpenResp.status, 200);
    const staleBody = await staleOpenResp.json();
    assert.equal(staleBody.status, 'recorded');
    assert.equal(staleBody.ignored_stale_open, true);

    // A second terminal cannot overwrite or take ownership of the first terminal's shift.
    const foreignShift = await call('/api/v1/devices/self/shifts', otherDeviceToken, 'POST', {
      shift_id: shiftId, shift_code: 'CA-0099', status: 'SHIFT_CLOSED',
      opening_float_vnd: 0, opened_at: '2026-12-02T00:00:00.000Z',
      closed_at: '2026-12-02T07:00:00.000Z', handovers: [],
    });
    assert.equal(foreignShift.status, 409);
    assert.equal((await foreignShift.json()).error, 'SHIFT_DEVICE_CONFLICT');

    // Verify /api/v1/admin/shifts still shows SHIFT_CLOSED with all closing & handover fields intact
    const adminShifts = await (await call('/api/v1/admin/shifts', adminToken)).json();
    assert.equal(adminShifts.open_shift, null);
    assert.equal(adminShifts.shifts.length, 1);
    const saved = adminShifts.shifts[0];
    assert.equal(saved.status, 'SHIFT_CLOSED');
    assert.equal(saved.handover_difference_vnd, null);
    assert.equal(saved.counted_cash_vnd, 795_000);
    assert.equal(saved.closing_variance_vnd, -5_000);
    assert.equal(saved.closing_note, 'Thiếu 5k tiền lẻ');
    assert.equal(saved.closed_by_staff_id, 'staff_b');
    assert.equal(saved.closed_at, '2026-12-02T07:00:00.000Z');
    assert.equal(saved.handovers.length, 1);
    assert.equal(saved.handovers[0].to_staff_id, 'staff_b');
    assert.equal(saved.handovers[0].handed_over_at, handoverAt);

    // Verify /api/v1/admin/timekeeping still includes the closed shift and intact handover data
    const tkResp = await call('/api/v1/admin/timekeeping?month=2026-12', adminToken);
    assert.equal(tkResp.status, 200);
    const tk = await tkResp.json();
    assert.equal(tk.shifts.length, 1);
    assert.equal(tk.shifts[0].shift_id, shiftId);
    assert.equal(tk.shifts[0].handovers[0].to_staff_id, 'staff_b');
    assert.equal(tk.shifts[0].handovers[0].handed_over_at, handoverAt);

    // 4. Shift with 25 handovers (>20) MUST store and return ALL 25 handovers intact (no silent truncation)
    const shift25Id = 'shift-25-handovers-2026-12-02';
    const handovers25 = Array.from({ length: 25 }, (_, i) => {
      const minute = String(i + 1).padStart(2, '0');
      const toStaff = i % 2 === 0 ? 'staff_b' : 'staff_a';
      const fromStaff = i % 2 === 0 ? 'staff_a' : 'staff_b';
      return {
        handover_id: `ho25-${minute}`,
        from_staff_id: fromStaff,
        from_staff_name_snapshot: fromStaff === 'staff_a' ? 'Nhân viên A' : 'Nhân viên B',
        to_staff_id: toStaff,
        to_staff_name_snapshot: toStaff === 'staff_a' ? 'Nhân viên A' : 'Nhân viên B',
        expected_cash_vnd: 500_000 + i * 10_000,
        counted_cash_vnd: 500_000 + i * 10_000,
        variance_vnd: 0,
        note: `Bàn giao lần #${minute}`,
        handed_over_at: `2026-12-03T01:${minute}:00.000Z`,
      };
    });
    const resp25 = await call('/api/v1/devices/self/shifts', deviceToken, 'POST', {
      shift_id: shift25Id,
      shift_code: 'CA-0100',
      shift_type: 'SANG',
      status: 'SHIFT_CLOSED',
      opened_by_staff_id: 'staff_a',
      opened_by_name_snapshot: 'Nhân viên A',
      current_staff_id: 'staff_b',
      current_staff_name_snapshot: 'Nhân viên B',
      closed_by_staff_id: 'staff_b',
      closed_by_name_snapshot: 'Nhân viên B',
      opening_float_vnd: 500_000,
      reference_shift_id: shiftId,
      reference_handover_vnd: 495_000,
      opening_variance_vnd: 5_000,
      expected_cash_vnd: 740_000,
      counted_cash_vnd: 740_000,
      closing_variance_vnd: 0,
      closing_note: '',
      confirmed_qr_vnd: 0,
      needs_admin_review: false,
      handovers: handovers25,
      opened_at: '2026-12-03T00:00:00.000Z',
      closed_at: '2026-12-03T08:00:00.000Z',
    });
    assert.equal(resp25.status, 200);
    const body25 = await resp25.json();
    assert.equal(body25.status, 'recorded');
    assert.equal(body25.handover_count, 25);

    const history = await (await call('/api/v1/admin/shifts', adminToken)).json();
    const previous = history.shifts.find(s => s.shift_id === shiftId);
    assert.equal(previous.handover_difference_vnd, 5_000);
    assert.equal(previous.handover_withdrawn_vnd, 300_000);
    assert.equal(previous.closing_variance_vnd, -5_000);
    assert.equal(previous.next_cashier, 'Nhân viên A');
    const tk25 = await (await call('/api/v1/admin/timekeeping?month=2026-12', adminToken)).json();
    const saved25 = tk25.shifts.find((s) => s.shift_id === shift25Id);
    assert.ok(saved25, '25-handover shift must appear in timekeeping');
    assert.equal(saved25.handovers.length, 25);
    assert.equal(saved25.handovers[0].handover_id, 'ho25-01');
    assert.equal(saved25.handovers[0].to_staff_id, 'staff_b');
    assert.equal(saved25.handovers[0].handed_over_at, '2026-12-03T01:01:00.000Z');
    assert.equal(saved25.handovers[24].handover_id, 'ho25-25');

    // 5. Invalid handover missing to_staff_id/handed_over_at MUST return 400 (never silently drop)
    const badHandoverResp = await call('/api/v1/devices/self/shifts', deviceToken, 'POST', {
      shift_id: 'shift-bad-handover',
      shift_code: 'CA-0101',
      shift_type: 'SANG',
      status: 'SHIFT_CLOSED',
      opening_float_vnd: 500_000,
      opened_at: '2026-12-04T00:00:00.000Z',
      closed_at: '2026-12-04T08:00:00.000Z',
      handovers: [{ handover_id: 'ho-missing-fields', note: 'Thiếu nhân viên nhận' }],
    });
    assert.equal(badHandoverResp.status, 400);
    assert.equal((await badHandoverResp.json()).error, 'INVALID_HANDOVERS');

    // 6. Oversized handovers (>96 KiB) and oversized body (>128 KiB) MUST return 413, NEVER truncate or ACK
    const oversizedHandovers = Array.from({ length: 260 }, (_, i) => ({
      handover_id: `ho-big-${String(i + 1).padStart(3, '0')}`,
      from_staff_id: 'staff_a',
      from_staff_name_snapshot: 'Nhân viên đầu ca dài tên mẫu kiểm thử',
      to_staff_id: 'staff_b',
      to_staff_name_snapshot: 'Nhân viên nhận ca dài tên mẫu kiểm thử',
      expected_cash_vnd: 500_000,
      counted_cash_vnd: 500_000,
      variance_vnd: 0,
      note: 'Ghi chú kiểm thử kích thước vượt ngưỡng an toàn JSON bàn giao '.repeat(3),
      handed_over_at: '2026-12-04T01:00:00.000Z',
    }));
    const resp413 = await call('/api/v1/devices/self/shifts', deviceToken, 'POST', {
      shift_id: 'shift-oversized-handovers',
      shift_code: 'CA-0102',
      shift_type: 'SANG',
      status: 'SHIFT_CLOSED',
      opening_float_vnd: 500_000,
      opened_at: '2026-12-04T00:00:00.000Z',
      closed_at: '2026-12-04T08:00:00.000Z',
      handovers: oversizedHandovers,
    });
    assert.equal(resp413.status, 413);
    const body413 = await resp413.json();
    assert.ok(
      body413.error === 'HANDOVERS_TOO_LARGE' || body413.error === 'BODY_TOO_LARGE',
      `Unexpected 413 error code: ${body413.error}`,
    );

    // Ensure rejected oversized/invalid shifts were NOT recorded in D1
    const afterShifts = await (await call('/api/v1/admin/shifts', adminToken)).json();
    assert.equal(
      afterShifts.shifts.some(
        (s) => s.shift_id === 'shift-oversized-handovers' || s.shift_id === 'shift-bad-handover',
      ),
      false,
    );
  } finally {
    if (worker) {
      worker.kill();
      await new Promise((done) => setTimeout(done, 400));
    }
    await rm(temp, { recursive: true, force: true });
  }
});
