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

test('Cloud API dining tables RBAC (ADMIN CRUD, DEVICE read-only) and synced order table snapshots', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-tables-1c-'));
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
  const staffToken = randomBytes(32).toString('base64url');
  let worker;

  try {
    run(['d1', 'migrations', 'apply', ...common]);
    query(
      "INSERT INTO principals (principal_id,role) VALUES ('admin-1','ADMIN'),('device-1','DEVICE'),('staff-1','STAFF')",
    );
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(
      `INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
       ('tok-a','admin-1','${hash(adminToken)}',${expiry}),
       ('tok-d','device-1','${hash(deviceToken)}',${expiry}),
       ('tok-s','staff-1','${hash(staffToken)}',${expiry})`,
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

    // 1. RBAC: DEVICE & STAFF cannot access ADMIN table management endpoints
    assert.equal((await call('/api/v1/admin/tables', deviceToken)).status, 403);
    assert.equal((await call('/api/v1/admin/tables', staffToken)).status, 403);
    assert.equal(
      (
        await call('/api/v1/admin/tables', deviceToken, 'POST', {
          table_code: 'B01',
          name: 'Bàn 01',
          sort_order: 1,
          is_active: true,
        })
      ).status,
      403,
    );
    assert.equal((await call('/api/v1/tables', staffToken)).status, 403);

    // 2. ADMIN creates two tables
    const create1 = await call('/api/v1/admin/tables', adminToken, 'POST', {
      table_code: 'b01',
      name: 'Bàn 01',
      sort_order: 1,
      is_active: true,
    });
    assert.equal(create1.status, 201);
    const body1 = await create1.json();
    assert.equal(body1.table.table_code, 'B01');
    assert.equal(body1.table.name, 'Bàn 01');
    assert.equal(body1.table.is_active, true);

    const create2 = await call('/api/v1/admin/tables', adminToken, 'POST', {
      table_code: 'B02',
      name: 'Bàn 02 - Sân vườn',
      sort_order: 2,
      is_active: true,
    });
    assert.equal(create2.status, 201);

    // Duplicate table_code MUST return 409
    const dup = await call('/api/v1/admin/tables', adminToken, 'POST', {
      table_code: 'B01',
      name: 'Bàn trùng mã',
      sort_order: 3,
      is_active: true,
    });
    assert.equal(dup.status, 409);

    // 3. DEVICE reads tables via GET /api/v1/tables (read-only)
    const deviceRead = await call('/api/v1/tables', deviceToken);
    assert.equal(deviceRead.status, 200);
    const deviceTables = await deviceRead.json();
    assert.equal(deviceTables.tables.length, 2);
    assert.equal(deviceTables.tables[0].table_code, 'B01');
    assert.equal(deviceTables.tables[1].table_code, 'B02');

    // 4. Sync a DINE_IN order using Bàn 01 and a TAKEAWAY order
    const dineInPayload = {
      event_id: 'evt-1c-dinein',
      order_id: 'ord-1c-dinein',
      payment_id: 'pay-1c-dinein',
      shift_id: 'shift-1c',
      event_type: 'CASH_SALE',
      amount_vnd: 35000,
      currency: 'VND',
      service_mode: 'DINE_IN',
      table_id: body1.table.table_id,
      table_name_snapshot: 'Bàn 01',
      order_snapshot: {
        order_id: 'ord-1c-dinein',
        order_code: 'ORD-0101',
        status: 'PAID',
        revision: 2,
        currency: 'VND',
        line_count: 1,
        total_quantity: 1,
        subtotal_vnd: 35000,
        discount_vnd: 0,
        total_vnd: 35000,
        note: '',
        service_mode: 'DINE_IN',
        table_id: body1.table.table_id,
        table_name_snapshot: 'Bàn 01',
        lines: [
          {
            product_id: 'coffee_01',
            product_name_snapshot: 'Đen đá',
            base_price_snapshot_vnd: 30000,
            size_label_snapshot: 'Size L',
            size_adjustment_snapshot_vnd: 5000,
            modifier_total_snapshot_vnd: 0,
            unit_price_snapshot_vnd: 35000,
            quantity: 1,
            line_total_vnd: 35000,
            modifiers: [],
          },
        ],
      },
    };
    const dineInPayloadJson = JSON.stringify(dineInPayload);
    const takeawayPayload = {
      event_id: 'evt-1c-takeaway',
      order_id: 'ord-1c-takeaway',
      payment_id: 'pay-1c-takeaway',
      shift_id: 'shift-1c',
      event_type: 'CASH_SALE',
      amount_vnd: 30000,
      currency: 'VND',
      service_mode: 'TAKEAWAY',
      table_name_snapshot: '',
    };
    const takeawayPayloadJson = JSON.stringify(takeawayPayload);
    const legacyNoModePayload = {
      event_id: 'evt-1c-legacy',
      order_id: 'ord-1c-legacy',
      payment_id: 'pay-1c-legacy',
      shift_id: 'shift-1c',
      event_type: 'CASH_SALE',
      amount_vnd: 25000,
      currency: 'VND',
    };
    const legacyNoModeJson = JSON.stringify(legacyNoModePayload);

    const syncResp = await call('/api/v1/sync/events', deviceToken, 'POST', {
      events: [
        {
          event_id: 'evt-1c-dinein',
          idempotency_key: 'idem-1c-dinein',
          payload_hash: hash(dineInPayloadJson),
          payload_json: dineInPayloadJson,
          business_date: '2026-12-03',
        },
        {
          event_id: 'evt-1c-takeaway',
          idempotency_key: 'idem-1c-takeaway',
          payload_hash: hash(takeawayPayloadJson),
          payload_json: takeawayPayloadJson,
          business_date: '2026-12-03',
        },
        {
          event_id: 'evt-1c-legacy',
          idempotency_key: 'idem-1c-legacy',
          payload_hash: hash(legacyNoModeJson),
          payload_json: legacyNoModeJson,
          business_date: '2026-12-03',
        },
      ],
    });
    assert.equal(syncResp.status, 200);
    const syncBody = await syncResp.json();
    assert.equal(syncBody.results.every((r) => r.status === 'ACK_NEW'), true);

    // 5. ADMIN disables & renames Bàn 01 -> DEVICE sees disabled state, old synced order keeps 'Bàn 01'
    const update1 = await call(
      `/api/v1/admin/tables/${encodeURIComponent(body1.table.table_id)}`,
      adminToken,
      'PUT',
      {
        table_code: 'B01',
        name: 'Bàn 01 (Đã sửa)',
        sort_order: 10,
        is_active: false,
      },
    );
    assert.equal(update1.status, 200);
    const updatedBody = await update1.json();
    assert.equal(updatedBody.table.is_active, false);
    assert.equal(updatedBody.table.name, 'Bàn 01 (Đã sửa)');

    const adminOrders = await (await call('/api/v1/admin/orders?limit=20', adminToken)).json();
    const dineInOrder = adminOrders.items.find((o) => o.order_id === 'ord-1c-dinein');
    const takeawayOrder = adminOrders.items.find((o) => o.order_id === 'ord-1c-takeaway');
    const legacyOrder = adminOrders.items.find((o) => o.order_id === 'ord-1c-legacy');
    assert.ok(dineInOrder);
    assert.equal(dineInOrder.service_mode, 'DINE_IN');
    assert.equal(dineInOrder.table_id, body1.table.table_id);
    assert.equal(dineInOrder.table_name_snapshot, 'Bàn 01');
    assert.ok(takeawayOrder);
    assert.equal(takeawayOrder.service_mode, 'TAKEAWAY');
    assert.equal(takeawayOrder.table_name_snapshot, '');
    assert.ok(legacyOrder);
    assert.equal(legacyOrder.service_mode, 'UNKNOWN');
    assert.equal(legacyOrder.table_id, null);
    assert.equal(legacyOrder.table_name_snapshot, '');

    const detail = await (await call('/api/v1/admin/orders/ord-1c-dinein', adminToken)).json();
    assert.equal(detail.order.service_mode, 'DINE_IN');
    assert.equal(detail.order.table_name_snapshot, 'Bàn 01');
  } finally {
    if (worker) {
      worker.kill();
      await new Promise((done) => setTimeout(done, 500));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  }
});
