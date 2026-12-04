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
async function freePort() { const server=createServer(); await new Promise((done)=>server.listen(0,'127.0.0.1',done));
  const p=server.address().port; await new Promise((done)=>server.close(done)); return p; }

test('BP30 direct Admin APIs reject Staff, Device, revoked token and cross-device ID', async () => {
  const temp=await mkdtemp(join(tmpdir(),'brewpos-bp30-'));
  const env={...process.env,CI:'1',XDG_CONFIG_HOME:join(temp,'config'),WRANGLER_SEND_METRICS:'false',WRANGLER_LOG_PATH:join(temp,'wrangler.log')};
  const common=['BREWPOS_DB','--local','--persist-to',join(temp,'state')];
  const run=(args)=>{const r=spawnSync(process.execPath, [wrangler, ...args],{cwd:process.cwd(),env,encoding:'utf8',timeout:30000});assert.equal(r.status,0,r.stderr);return r.stdout;};
  const query=(sql)=>JSON.parse(run(['d1','execute',...common,'--command',sql,'--json']))[0].results;
  const tokens=Object.fromEntries(['admin','staff','device_a','device_b'].map((role)=>[role,randomBytes(32).toString('base64url')]));
  let worker;
  try {
    run(['d1','migrations','apply',...common]);
    query("INSERT INTO principals (principal_id,role) VALUES ('admin','ADMIN'),('staff','STAFF'),('device_a','DEVICE'),('device_b','DEVICE')");
    const expiry=Math.floor(Date.now()/1000)+3600;
    for (const [id,token] of Object.entries(tokens)) query(`INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES ('${id}','${id}','${hash(token)}',${expiry})`);
    query("INSERT INTO processed_events (event_id,device_id,idempotency_key,payload_hash,payload_json,event_type,amount_vnd,business_date) VALUES ('sale1','device_a','sale1','"+'a'.repeat(64)+"','{}','CASH_SALE',30000,'2026-11-30')");
    query("INSERT INTO synced_orders (order_id,order_code,event_id,device_id,business_date,status,payment_method,total_vnd,snapshot_json) VALUES ('order1','ORD-1','sale1','device_a','2026-11-30','PAID','CASH',30000,'{\"test\":true}')");
    const p=await freePort();
    worker=spawn(process.execPath, [wrangler, 'dev','--local','--ip','127.0.0.1','--port',String(p),'--persist-to',join(temp,'state')],{cwd:process.cwd(),env,stdio:'ignore'});
    const base=`http://127.0.0.1:${p}`;
    for(let i=0;i<100;i++){try{if((await fetch(base+'/health')).ok)break;}catch{/* startup */}if(i===99)throw new Error('Worker startup failed');await new Promise((done)=>setTimeout(done,100));}
    const call=(path,role,method='GET',body)=>fetch(base+path,{method,headers:{...(role?{authorization:`Bearer ${tokens[role]}`}:{}) ,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const adminPaths=['/api/v1/admin/orders','/api/v1/admin/orders/order1','/api/v1/admin/revenue?period=day&anchor=2026-11-30',
      '/api/v1/admin/reports/ledger?from=2026-11-30&to=2026-11-30','/api/v1/admin/menu/catalog'];
    for (const path of adminPaths) {
      assert.equal((await call(path,'staff')).status,403,path);
      assert.equal((await call(path,'device_a')).status,403,path);
      assert.equal((await call(path,null)).status,401,path);
    }
    assert.equal((await call('/api/v1/admin/orders/order1','admin')).status,200);
    assert.equal((await call('/api/v1/devices/device_b/ping','device_a')).status,403);
    assert.equal((await call('/api/v1/devices/device_a/ping','device_a')).status,200);
    assert.equal((await call('/api/v1/admin/menu/revisions','staff','POST',{base_revision:0,changes:[]})).status,403);
    query("UPDATE api_tokens SET revoked_at_epoch=unixepoch() WHERE token_id='staff'");
    assert.equal((await call('/api/v1/admin/orders/order1','staff')).status,401);
    assert.equal((await call('/api/v1/admin/orders/order1','admin')).status,200);
    console.log('BP30_RBAC admin_order=200 staff_admin=403 device_admin=403 missing=401 revoked=401 cross_device=403 direct_write=403 paths=5');
  } finally {
    if(worker&&worker.exitCode===null){worker.kill('SIGTERM');await new Promise((done)=>worker.once('exit',done));}
    await rm(temp,{recursive:true,force:true,maxRetries:50,retryDelay:200});
  }
});
