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
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  return port;
}

test('BP22 Admin menu revision writes, Staff denial, and Device delta', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-bp22-'));
  const env = { ...process.env, CI: '1', XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: join(temp, 'wrangler.log') };
  const common = ['BREWPOS_DB', '--local', '--persist-to', join(temp, 'state')];
  const run = (args) => {
    const result = spawnSync(process.execPath, [wrangler, ...args], { cwd: process.cwd(), env, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const query = (sql) => JSON.parse(run(['d1', 'execute', ...common, '--command', sql, '--json']))[0].results;
  const tokens = Object.fromEntries(['admin', 'staff', 'device'].map((role) => [role, randomBytes(32).toString('base64url')]));
  let worker;
  try {
    run(['d1', 'migrations', 'apply', ...common]);
    query("INSERT INTO principals (principal_id, role) VALUES ('admin','ADMIN'),('staff','STAFF'),('device','DEVICE')");
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(`INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES
      ('a','admin','${hash(tokens.admin)}',${expiry}),('s','staff','${hash(tokens.staff)}',${expiry}),('d','device','${hash(tokens.device)}',${expiry})`);
    const port = await freePort();
    worker = spawn(process.execPath, [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', join(temp, 'state')],
      { cwd: process.cwd(), env, stdio: 'ignore' });
    const base = `http://127.0.0.1:${port}`;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* Startup. */ }
      if (attempt === 99) throw new Error('Worker did not start');
      await new Promise((done) => setTimeout(done, 100));
    }
    const call = (path, role, method = 'GET', body) => fetch(`${base}${path}`, { method,
      headers: { authorization: `Bearer ${tokens[role]}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const catalog = '/api/v1/admin/menu/catalog';
    const revisions = '/api/v1/admin/menu/revisions';
    assert.equal((await call(catalog, 'staff')).status, 403);
    assert.equal((await call(revisions, 'staff', 'POST', { expected_revision: 0, changes: { categories: [{ id: 'coffee', name: 'Cà phê', is_active: true, sort_order: 0 }] } })).status, 403);
    const rev1 = { expected_revision: 0, changes: {
      categories: [{ id: 'coffee', name: 'Cà phê', is_active: true, sort_order: 0 }],
      products: [{ id: 'coffee_01', category_id: 'coffee', name: 'Đen đá', base_price_vnd: 30000,
        image_path: 'images/coffee/den_da.jpg', is_active: true, is_available: true, sort_order: 0 }],
      variants: [{ id: 'coffee_01_large', product_id: 'coffee_01', name: 'Lớn', price_adjustment_vnd: 5000, is_active: true }],
    } };
    const created = await call(revisions, 'admin', 'POST', rev1);
    assert.equal(created.status, 201, await created.clone().text());
    assert.equal((await created.json()).revision, 1);
    assert.equal((await call(revisions, 'admin', 'POST', rev1)).status, 409);
    const initial = await (await call(catalog, 'admin')).json();
    assert.equal(initial.revision, 1);
    assert.equal(initial.products[0].base_price_vnd, 30000);
    assert.equal(initial.variants[0].price_adjustment_vnd, 5000);
    const rev2 = { expected_revision: 1, changes: { products: [{ ...rev1.changes.products[0], base_price_vnd: 35000 }] } };
    assert.equal((await call(revisions, 'admin', 'POST', rev2)).status, 201);
    const rev3 = { expected_revision: 2, changes: { products: [{ ...rev1.changes.products[0], base_price_vnd: 35000, is_active: false }] } };
    assert.equal((await call(revisions, 'admin', 'POST', rev3)).status, 201);
    const finalCatalog = await (await call(catalog, 'admin')).json();
    assert.equal(finalCatalog.revision, 3);
    assert.equal(finalCatalog.products[0].is_active, false);
    const pulled = await (await call('/api/v1/menu/revisions?after=0', 'device')).json();
    assert.deepEqual(pulled.revisions.map((item) => item.revision), [1, 2, 3]);
    assert.equal(pulled.latest_revision, 3);
    const aggregate = query('SELECT (SELECT COUNT(*) FROM menu_revisions) AS revisions, (SELECT COUNT(*) FROM menu_categories) AS categories, (SELECT COUNT(*) FROM menu_products) AS products, (SELECT COUNT(*) FROM menu_variants) AS variants')[0];
    assert.deepEqual(aggregate, { revisions: 3, categories: 1, products: 1, variants: 1 });
    console.log('BP22_MENU revisions=3 categories=1 products=1 variants=1 price_30000_to_35000=true hidden=true staff_403=true device_delta=[1,2,3]');
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((done) => worker.once('exit', done));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});
