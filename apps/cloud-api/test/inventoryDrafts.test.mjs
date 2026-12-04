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

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test('inventory, promotion and payroll drafts are Admin-only, persisted and never affect sales', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-inventory-draft-'));
  const env = { ...process.env, CI: '1', XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(temp, 'wrangler.log') };
  const common = ['BREWPOS_DB', '--local', '--persist-to', join(temp, 'state')];
  const run = (args) => {
    const result = spawnSync(process.execPath, [wrangler, ...args], {
      cwd: process.cwd(), env, encoding: 'utf8', timeout: 30_000,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const query = (sql) => JSON.parse(run(['d1', 'execute', ...common, '--command', sql, '--json']))[0].results;
  const adminToken = randomBytes(32).toString('base64url');
  const deviceToken = randomBytes(32).toString('base64url');
  let worker;
  try {
    run(['d1', 'migrations', 'apply', ...common]);
    query("INSERT INTO principals (principal_id,role) VALUES ('admin-draft','ADMIN'),('device-draft','DEVICE')");
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(`INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
      ('tok-admin-draft','admin-draft','${hash(adminToken)}',${expiry}),
      ('tok-device-draft','device-draft','${hash(deviceToken)}',${expiry})`);
    query("INSERT INTO menu_categories (category_id,name,is_active,sort_order) VALUES ('coffee','Cà phê',1,1)");
    query("INSERT INTO menu_products (product_id,category_id,name,base_price_vnd,image_path,is_active,is_available,sort_order) VALUES ('latte','coffee','Latte',35000,'images/latte.jpg',1,1,1)");
    query("INSERT INTO menu_variants (variant_id,product_id,name,price_adjustment_vnd,is_active) VALUES ('latte_m','latte','M',0,1)");

    const port = await freePort();
    worker = spawn(process.execPath, [wrangler, 'dev', '--local', '--ip', '127.0.0.1',
      '--port', String(port), '--persist-to', join(temp, 'state')],
    { cwd: process.cwd(), env, stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 100; i += 1) {
      try { ready = (await fetch(`${base}/health`)).ok; } catch { /* startup */ }
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'Wrangler started');
    const call = (path, token, method = 'GET', body) => fetch(base + path, {
      method, headers: { authorization: `Bearer ${token}`,
        ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const config = '/api/v1/admin/inventory/config';
    const ingredients = '/api/v1/admin/inventory/ingredients';
    assert.equal((await call(config, deviceToken)).status, 403);
    assert.equal((await call(ingredients, deviceToken, 'POST', { name: 'Sữa', unit: 'ml' })).status, 403);
    const empty = await (await call(config, adminToken)).json();
    assert.equal(empty.costing_status, 'NOT_READY');
    assert.equal(empty.stock_status, 'NOT_CONFIGURED');
    assert.equal(empty.ingredients.length, 0);

    const bad = await call(ingredients, adminToken, 'POST', { name: 'Sữa', unit: 'liter' });
    assert.equal(bad.status, 400);
    const created = await call(ingredients, adminToken, 'POST', {
      name: 'Sữa tươi', unit: 'ml', reorder_threshold_milli: 1500000,
    });
    assert.equal(created.status, 201);
    const id = (await created.json()).ingredient.ingredient_id;
    assert.equal((await call(ingredients, adminToken, 'POST', { name: 'sữa tươi', unit: 'ml' })).status, 409);
    const recipePath = '/api/v1/admin/inventory/recipes/latte';
    assert.equal((await call(recipePath, deviceToken, 'PUT', { variant_id: 'latte_m', lines: [] })).status, 403);
    assert.equal((await call(recipePath, adminToken, 'PUT', {
      variant_id: 'wrong', lines: [{ ingredient_id: id, quantity_milli: 160000 }],
    })).status, 404);
    const saved = await call(recipePath, adminToken, 'PUT', {
      variant_id: 'latte_m', lines: [{ ingredient_id: id, quantity_milli: 160000 }],
    });
    assert.equal(saved.status, 200);
    const reloaded = await (await call(config, adminToken)).json();
    assert.equal(reloaded.recipes.length, 1);
    assert.equal(reloaded.recipes[0].quantity_milli, 160000);
    assert.equal(reloaded.costing_status, 'NOT_READY');
    assert.equal((await call(`${ingredients}/${id}`, adminToken, 'PUT', {
      name: 'Sữa tươi', unit: 'g', reorder_threshold_milli: 1500000,
    })).status, 409);
    assert.equal(query('SELECT count(*) AS total FROM inventory_recipe_drafts')[0].total, 1);
    const promotions = '/api/v1/admin/promotions';
    assert.equal((await call(promotions, deviceToken)).status, 403);
    assert.equal((await call(promotions, deviceToken, 'POST', {
      code: 'MUA10', title: 'Mua 10 ly', discount_kind: 'PERCENT', discount_value: 1000,
    })).status, 403);
    assert.equal((await call(promotions, adminToken, 'POST', {
      code: 'TOO_BIG', title: 'Sai hạn mức', discount_kind: 'PERCENT', discount_value: 10001,
    })).status, 400);
    const promotion = await call(promotions, adminToken, 'POST', {
      code: 'GIAM10', title: 'Giảm 10 phần trăm', discount_kind: 'PERCENT', discount_value: 1000,
      max_discount_vnd: 20000,
    });
    assert.equal(promotion.status, 201);
    assert.equal((await promotion.json()).promotion.status, 'DRAFT');
    assert.equal((await call(promotions, adminToken, 'POST', {
      code: 'GIAM10', title: 'Trùng mã', discount_kind: 'FIXED', discount_value: 10000,
    })).status, 409);
    const savedPromotions = await (await call(promotions, adminToken)).json();
    assert.equal(savedPromotions.application_status, 'NOT_ENABLED');
    assert.equal(savedPromotions.loyalty_status, 'NOT_CONFIGURED');
    assert.equal(savedPromotions.promotions.length, 1);
    const payroll = '/api/v1/admin/payroll/drafts';
    assert.equal((await call(payroll, deviceToken)).status, 403);
    assert.equal((await call(`${payroll}/staff_demo`, deviceToken, 'PUT', {
      hourly_rate_vnd: 25000, effective_month: '2026-12',
    })).status, 403);
    assert.equal((await call(`${payroll}/staff_demo`, adminToken, 'PUT', {
      hourly_rate_vnd: 0, effective_month: '2026-12',
    })).status, 400);
    assert.equal((await call(`${payroll}/staff_demo`, adminToken, 'PUT', {
      hourly_rate_vnd: 25000, effective_month: '2026-12', note: 'Chưa duyệt',
    })).status, 200);
    const savedPayroll = await (await call(payroll, adminToken)).json();
    assert.equal(savedPayroll.payroll_status, 'NOT_ENABLED');
    assert.equal(savedPayroll.rates[0].status, 'DRAFT');
    assert.equal(savedPayroll.rates[0].hourly_rate_vnd, 25000);
    assert.equal((await call(`${payroll}/staff_demo`, adminToken, 'PUT', {
      hourly_rate_vnd: 30000, effective_month: '2027-01',
    })).status, 200);
    assert.equal((await (await call(payroll, adminToken)).json()).rates.length, 2);
    assert.equal(query('SELECT count(*) AS total FROM financial_ledger_entries')[0].total, 0);
  } finally {
    if (worker) {
      worker.kill();
      await new Promise((resolve) => {
        if (worker.exitCode !== null || worker.signalCode !== null) return resolve();
        worker.once('exit', resolve);
        setTimeout(resolve, 2000).unref();
      });
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
});
