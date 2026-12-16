import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  pruneExpiredDeviceBackups,
  uploadDeviceBackup,
  validateBrewposEncV1Payload,
} from '../src/backups.ts';

const wrangler = join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

async function getFreePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const value = server.address().port;
  await new Promise((done) => server.close(done));
  return value;
}

async function waitForWorker(baseUrl) {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await fetch(`${baseUrl}/health`)).ok) return;
    } catch {
      // worker starting
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('Wrangler local worker did not become healthy in time');
}

function makeBrewposEncV1(plaintextSize = 256, plaintextSha256Hex = sha256(randomBytes(32))) {
  const chunkCount = Math.ceil(plaintextSize / (1024 * 1024));
  const totalCiphertextLen = 111 + plaintextSize + chunkCount * 16;
  const buf = Buffer.allocUnsafe(totalCiphertextLen);
  Buffer.from('BREWPOS-ENC-v1\0', 'ascii').copy(buf, 0);
  randomBytes(16).copy(buf, 15);
  randomBytes(8).copy(buf, 31);
  buf.writeBigUInt64LE(BigInt(plaintextSize), 39);
  Buffer.from(plaintextSha256Hex, 'ascii').copy(buf, 47);
  randomBytes(plaintextSize + chunkCount * 16).copy(buf, 111);
  return {
    bytes: buf,
    plaintextSize,
    plaintextSha256: plaintextSha256Hex,
  };
}

function makeBackupHeaders(ciphertextOrArtifact, overrides = {}) {
  const isArtifact =
    ciphertextOrArtifact &&
    typeof ciphertextOrArtifact === 'object' &&
    'bytes' in ciphertextOrArtifact;
  const ciphertextBytes = isArtifact ? ciphertextOrArtifact.bytes : ciphertextOrArtifact;
  const cipherHash = overrides.ciphertextSha256 ?? sha256(ciphertextBytes);
  const plainHash =
    overrides.plaintextSha256 ??
    (isArtifact
      ? ciphertextOrArtifact.plaintextSha256
      : sha256(Buffer.from('plaintext-sqlite-seed-bytes')));
  const plainBytes =
    overrides.plaintextBytes ??
    (isArtifact ? String(ciphertextOrArtifact.plaintextSize) : '256');
  return {
    'content-type': overrides.contentType ?? 'application/octet-stream',
    'x-brewpos-backup-format-version': overrides.formatVersion ?? '1',
    'x-brewpos-encryption': overrides.encryption ?? 'AES-256-GCM',
    'x-brewpos-kdf': overrides.kdf ?? 'ARGON2ID',
    'x-brewpos-ciphertext-sha256': cipherHash,
    'x-brewpos-plaintext-sha256': plainHash,
    'x-brewpos-plaintext-bytes': plainBytes,
    'x-brewpos-ledger-count': overrides.ledgerCount ?? '14',
    'x-brewpos-ledger-amount-vnd': overrides.ledgerAmountVnd ?? '560000',
    'x-brewpos-outbox-count': overrides.outboxCount ?? '2',
    'x-brewpos-created-at': overrides.createdAt ?? '2026-12-03T04:00:00.000Z',
  };
}

test('R2 backup endpoints stay honestly NOT_CONFIGURED without R2 binding', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'brewpos-r2-off-'));
  const env = {
    ...process.env,
    CI: '1',
    XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_LOG_PATH: join(temp, 'wrangler.log'),
  };
  const stateDir = join(temp, 'state');
  const common = ['BREWPOS_DB', '--local', '--persist-to', stateDir];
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
       ('tok-a','admin-1','${sha256(adminToken)}',${expiry}),
       ('tok-d','device-1','${sha256(deviceToken)}',${expiry}),
       ('tok-s','staff-1','${sha256(staffToken)}',${expiry})`,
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
        stateDir,
      ],
      { cwd: process.cwd(), env, stdio: 'ignore' },
    );
    const base = `http://127.0.0.1:${listenPort}`;
    await waitForWorker(base);

    // RBAC checks
    assert.equal(
      (
        await fetch(`${base}/api/v1/admin/backups`, {
          headers: { authorization: `Bearer ${deviceToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${base}/api/v1/admin/backups`, {
          headers: { authorization: `Bearer ${staffToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${base}/api/v1/admin/backups/bak_12345678`, {
          headers: { authorization: `Bearer ${deviceToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${base}/api/v1/admin/backups/bak_12345678/download`, {
          headers: { authorization: `Bearer ${staffToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${base}/api/v1/devices/self/backups/bak_12345678`, {
          method: 'PUT',
          headers: { authorization: `Bearer ${adminToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${base}/api/v1/devices/self/backups/bak_12345678`, {
          method: 'PUT',
          headers: { authorization: `Bearer ${staffToken}` },
        })
      ).status,
      403,
    );

    // Honest NOT_CONFIGURED reporting
    const listRes = await fetch(`${base}/api/v1/admin/backups`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.r2_status, 'NOT_CONFIGURED');
    assert.equal(listJson.configured, false);
    assert.deepEqual(listJson.backups, []);

    const revRes = await fetch(`${base}/api/v1/admin/revenue?period=day&anchor=2026-12-03`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(revRes.status, 200);
    const revJson = await revRes.json();
    assert.equal(revJson.freshness.r2_status, 'NOT_CONFIGURED');

    const payload = randomBytes(64);
    const uploadRes = await fetch(`${base}/api/v1/devices/self/backups/bak_12345678`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${deviceToken}`,
        ...makeBackupHeaders(payload),
      },
      body: payload,
    });
    assert.equal(uploadRes.status, 503);
    assert.equal((await uploadRes.json()).error.code, 'R2_NOT_CONFIGURED');

    const detailRes = await fetch(`${base}/api/v1/admin/backups/bak_12345678`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(detailRes.status, 503);
    assert.equal((await detailRes.json()).error.code, 'R2_NOT_CONFIGURED');

    const dlRes = await fetch(`${base}/api/v1/admin/backups/bak_12345678/download`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(dlRes.status, 503);
    assert.equal((await dlRes.json()).error.code, 'R2_NOT_CONFIGURED');
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((done) => worker.once('exit', done));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});

test('R2 backup validates encrypted uploads, rejects plaintext SQLite, enforces idempotency/limits, and serves ADMIN download', async () => {
  const temp = await mkdtemp(join(process.cwd(), 'test', '.brewpos-r2-on-'));
  const env = {
    ...process.env,
    CI: '1',
    XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_LOG_PATH: join(temp, 'wrangler.log'),
  };
  const stateDir = join(temp, 'state');
  const tempConfig = join(temp, 'wrangler.r2.test.jsonc');
  await writeFile(
    tempConfig,
    JSON.stringify(
      {
        name: 'brewpos-api-r2-test',
        main: join(process.cwd(), 'src', 'index.ts').replaceAll('\\', '/'),
        compatibility_date: '2026-11-30',
        workers_dev: false,
        vars: {
          BACKUP_MAX_BYTES: '4096',
        },
        d1_databases: [
          {
            binding: 'BREWPOS_DB',
            database_name: 'brewpos-development',
            database_id: '00000000-0000-0000-0000-000000000001',
            migrations_dir: join(process.cwd(), 'migrations').replaceAll('\\', '/'),
          },
        ],
        r2_buckets: [
          {
            binding: 'BREWPOS_BACKUPS',
            bucket_name: 'brewpos-backups-test',
          },
        ],
      },
      null,
      2,
    ),
  );

  const common = ['BREWPOS_DB', '--local', '--config', tempConfig, '--persist-to', stateDir];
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
  const device1Token = randomBytes(32).toString('base64url');
  const device2Token = randomBytes(32).toString('base64url');
  let worker;

  try {
    run(['d1', 'migrations', 'apply', ...common]);
    query(
      "INSERT INTO principals (principal_id,role) VALUES ('admin-1','ADMIN'),('staff-1','STAFF'),('device-1','DEVICE'),('device-2','DEVICE')",
    );
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(
      `INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
       ('tok-a','admin-1','${sha256(adminToken)}',${expiry}),
       ('tok-s','staff-1','${sha256(staffToken)}',${expiry}),
       ('tok-d1','device-1','${sha256(device1Token)}',${expiry}),
       ('tok-d2','device-2','${sha256(device2Token)}',${expiry})`,
    );

    const listenPort = await getFreePort();
    worker = spawn(
      process.execPath,
      [
        wrangler,
        'dev',
        '--local',
        '--config',
        tempConfig,
        '--ip',
        '127.0.0.1',
        '--port',
        String(listenPort),
        '--persist-to',
        stateDir,
      ],
      { cwd: process.cwd(), env, stdio: 'ignore' },
    );
    const base = `http://127.0.0.1:${listenPort}`;
    await waitForWorker(base);

    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).schema_version, 9);

    const revBefore = await fetch(`${base}/api/v1/admin/revenue?period=day&anchor=2026-12-03`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(revBefore.status, 200);
    assert.equal((await revBefore.json()).freshness.r2_status, 'CONFIGURED_NO_BACKUP');

    // 1. Plaintext SQLite header must be rejected
    const sqlitePlaintext = Buffer.concat([Buffer.from('SQLite format 3\0'), randomBytes(48)]);
    const sqliteRes = await fetch(`${base}/api/v1/devices/self/backups/bak_plain_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(sqlitePlaintext),
      },
      body: sqlitePlaintext,
    });
    assert.equal(sqliteRes.status, 400);
    assert.equal((await sqliteRes.json()).error.code, 'PLAINTEXT_SQLITE_REJECTED');

    // 2. Reject non-v1 / wrong magic / mismatched headers / invalid framing before checksum acceptance
    const encrypted1Artifact = makeBrewposEncV1(256);
    const encrypted1 = encrypted1Artifact.bytes;

    const wrongMagic = Buffer.concat([Buffer.from('BPENC01\0'), randomBytes(375)]);
    const wrongMagicRes = await fetch(`${base}/api/v1/devices/self/backups/bak_badmagic_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(wrongMagic, { plaintextBytes: '256' }),
      },
      body: wrongMagic,
    });
    assert.equal(wrongMagicRes.status, 400);
    assert.equal((await wrongMagicRes.json()).error.code, 'INVALID_ENCRYPTED_MAGIC');

    for (const badHeaders of [
      { formatVersion: '2' },
      { encryption: 'CHACHA20-POLY1305' },
      { kdf: 'PBKDF2-SHA256' },
    ]) {
      const badMetaRes = await fetch(`${base}/api/v1/devices/self/backups/bak_badmeta_01`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${device1Token}`,
          ...makeBackupHeaders(encrypted1Artifact, badHeaders),
        },
        body: encrypted1,
      });
      assert.equal(badMetaRes.status, 400);
      assert.equal((await badMetaRes.json()).error.code, 'INVALID_BACKUP_HEADERS');
    }

    const lenHeaderMismatchRes = await fetch(`${base}/api/v1/devices/self/backups/bak_badlenhdr_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(encrypted1Artifact, { plaintextBytes: '257' }),
      },
      body: encrypted1,
    });
    assert.equal(lenHeaderMismatchRes.status, 400);
    assert.equal((await lenHeaderMismatchRes.json()).error.code, 'ENCRYPTED_HEADER_MISMATCH');

    const hashHeaderMismatchRes = await fetch(`${base}/api/v1/devices/self/backups/bak_badhshhdr_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(encrypted1Artifact, { plaintextSha256: 'c'.repeat(64) }),
      },
      body: encrypted1,
    });
    assert.equal(hashHeaderMismatchRes.status, 400);
    assert.equal((await hashHeaderMismatchRes.json()).error.code, 'ENCRYPTED_HEADER_MISMATCH');

    const truncatedPayload = encrypted1.subarray(0, encrypted1.byteLength - 1);
    const truncatedRes = await fetch(`${base}/api/v1/devices/self/backups/bak_trunc_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(truncatedPayload, {
          plaintextBytes: String(encrypted1Artifact.plaintextSize),
          plaintextSha256: encrypted1Artifact.plaintextSha256,
        }),
      },
      body: truncatedPayload,
    });
    assert.equal(truncatedRes.status, 400);
    assert.equal((await truncatedRes.json()).error.code, 'INVALID_ENCRYPTED_LENGTH');

    const equalHash = sha256(encrypted1);
    const equalHashRes = await fetch(`${base}/api/v1/devices/self/backups/bak_equal_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(encrypted1Artifact, {
          ciphertextSha256: equalHash,
          plaintextSha256: equalHash,
        }),
      },
      body: encrypted1,
    });
    assert.equal(equalHashRes.status, 400);
    assert.equal((await equalHashRes.json()).error.code, 'PLAINTEXT_BACKUP_REJECTED');

    // 3. Ciphertext checksum mismatch must be rejected
    const mismatchRes = await fetch(`${base}/api/v1/devices/self/backups/bak_badsum_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(encrypted1Artifact, {
          ciphertextSha256: 'a'.repeat(64),
        }),
      },
      body: encrypted1,
    });
    assert.equal(mismatchRes.status, 400);
    assert.equal((await mismatchRes.json()).error.code, 'CHECKSUM_MISMATCH');

    // 4. Oversized payload > BACKUP_MAX_BYTES (4096) returns 413
    const oversized = makeBrewposEncV1(4500);
    const oversizedRes = await fetch(`${base}/api/v1/devices/self/backups/bak_large_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(oversized),
      },
      body: oversized.bytes,
    });
    assert.equal(oversizedRes.status, 413);
    assert.equal((await oversizedRes.json()).error.code, 'PAYLOAD_TOO_LARGE');

    // 5. Valid encrypted upload succeeds with 201
    const uploadRes = await fetch(`${base}/api/v1/devices/self/backups/bak_valid_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(encrypted1Artifact, {
          ledgerCount: '21',
          ledgerAmountVnd: '1450000',
          outboxCount: '0',
        }),
      },
      body: encrypted1,
    });
    assert.equal(uploadRes.status, 201);
    const uploadJson = await uploadRes.json();
    assert.equal(uploadJson.status, 'uploaded');
    assert.deepEqual(uploadJson.retention, {
      retention_days: 30,
      pruned_count: 0,
      failed_count: 0,
    });
    assert.equal(uploadJson.backup.backup_id, 'bak_valid_01');
    assert.equal(uploadJson.backup.device_id, 'device-1');
    assert.equal(uploadJson.backup.ciphertext_bytes, encrypted1.byteLength);

    // 6. Idempotent retry with identical backup_id and hashes returns 200 duplicate
    const retryRes = await fetch(`${base}/api/v1/devices/self/backups/bak_valid_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(encrypted1Artifact, {
          ledgerCount: '21',
          ledgerAmountVnd: '1450000',
          outboxCount: '0',
        }),
      },
      body: encrypted1,
    });
    assert.equal(retryRes.status, 200);
    assert.equal((await retryRes.json()).status, 'duplicate');

    // 7. Same backup_id with different ciphertext/hash returns 409 BACKUP_HASH_CONFLICT
    const encryptedOther = makeBrewposEncV1(256);
    const hashConflictRes = await fetch(`${base}/api/v1/devices/self/backups/bak_valid_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(encryptedOther),
      },
      body: encryptedOther.bytes,
    });
    assert.equal(hashConflictRes.status, 409);
    assert.equal((await hashConflictRes.json()).error.code, 'BACKUP_HASH_CONFLICT');

    // 8. Different device reusing same backup_id returns 409 BACKUP_ID_CONFLICT
    const deviceConflictRes = await fetch(`${base}/api/v1/devices/self/backups/bak_valid_01`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device2Token}`,
        ...makeBackupHeaders(encrypted1Artifact),
      },
      body: encrypted1,
    });
    assert.equal(deviceConflictRes.status, 409);
    assert.equal((await deviceConflictRes.json()).error.code, 'BACKUP_ID_CONFLICT');

    // 9. DEVICE & STAFF cannot list, inspect, or download admin backups
    for (const token of [device1Token, staffToken]) {
      assert.equal(
        (
          await fetch(`${base}/api/v1/admin/backups`, {
            headers: { authorization: `Bearer ${token}` },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${base}/api/v1/admin/backups/bak_valid_01`, {
            headers: { authorization: `Bearer ${token}` },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${base}/api/v1/admin/backups/bak_valid_01/download`, {
            headers: { authorization: `Bearer ${token}` },
          })
        ).status,
        403,
      );
    }

    // 10. ADMIN list, detail, download, and revenue freshness
    const listRes = await fetch(`${base}/api/v1/admin/backups?device_id=device-1&limit=10`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.r2_status, 'BACKUP_OK');
    assert.equal(listJson.configured, true);
    assert.equal(listJson.retention_days, 30);
    assert.equal(listJson.backup_count, 1);
    assert.equal(listJson.backups.length, 1);
    assert.equal(listJson.backups[0].backup_id, 'bak_valid_01');

    const detailRes = await fetch(`${base}/api/v1/admin/backups/bak_valid_01`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(detailRes.status, 200);
    const detailJson = await detailRes.json();
    assert.equal(detailJson.backup.ciphertext_sha256, sha256(encrypted1));
    assert.equal(detailJson.backup.ledger_amount_vnd, 1450000);

    const downloadRes = await fetch(`${base}/api/v1/admin/backups/bak_valid_01/download`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(downloadRes.status, 200);
    assert.equal(downloadRes.headers.get('content-type'), 'application/octet-stream');
    assert.equal(downloadRes.headers.get('x-brewpos-backup-id'), 'bak_valid_01');
    assert.equal(downloadRes.headers.get('x-brewpos-ciphertext-sha256'), sha256(encrypted1));
    const downloadedBytes = Buffer.from(await downloadRes.arrayBuffer());
    assert.deepEqual(downloadedBytes, encrypted1);

    const revAfter = await fetch(`${base}/api/v1/admin/revenue?period=day&anchor=2026-12-03`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(revAfter.status, 200);
    assert.equal((await revAfter.json()).freshness.r2_status, 'BACKUP_OK');
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((done) => worker.once('exit', done));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});

test('30-day R2 retention prunes expired backups only after verified upload and isolates per device', async () => {
  const temp = await mkdtemp(join(process.cwd(), 'test', '.brewpos-r2-ret-'));
  const env = {
    ...process.env,
    CI: '1',
    XDG_CONFIG_HOME: join(temp, 'config'),
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_LOG_PATH: join(temp, 'wrangler.log'),
  };
  const stateDir = join(temp, 'state');
  const tempConfig = join(temp, 'wrangler.r2.ret.jsonc');
  await writeFile(
    tempConfig,
    JSON.stringify(
      {
        name: 'brewpos-api-r2-ret-test',
        main: join(process.cwd(), 'src', 'index.ts').replaceAll('\\', '/'),
        compatibility_date: '2026-11-30',
        workers_dev: false,
        d1_databases: [
          {
            binding: 'BREWPOS_DB',
            database_name: 'brewpos-development',
            database_id: '00000000-0000-0000-0000-000000000001',
            migrations_dir: join(process.cwd(), 'migrations').replaceAll('\\', '/'),
          },
        ],
        r2_buckets: [
          {
            binding: 'BREWPOS_BACKUPS',
            bucket_name: 'brewpos-backups-ret-test',
          },
        ],
      },
      null,
      2,
    ),
  );

  const common = ['BREWPOS_DB', '--local', '--config', tempConfig, '--persist-to', stateDir];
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
  const device1Token = randomBytes(32).toString('base64url');
  const device2Token = randomBytes(32).toString('base64url');
  let worker;

  try {
    run(['d1', 'migrations', 'apply', ...common]);
    query(
      "INSERT INTO principals (principal_id,role) VALUES ('admin-1','ADMIN'),('device-1','DEVICE'),('device-2','DEVICE')",
    );
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    query(
      `INSERT INTO api_tokens (token_id,principal_id,token_hash,expires_at_epoch) VALUES
       ('tok-a','admin-1','${sha256(adminToken)}',${expiry}),
       ('tok-d1','device-1','${sha256(device1Token)}',${expiry}),
       ('tok-d2','device-2','${sha256(device2Token)}',${expiry})`,
    );

    const listenPort = await getFreePort();
    worker = spawn(
      process.execPath,
      [
        wrangler,
        'dev',
        '--local',
        '--config',
        tempConfig,
        '--ip',
        '127.0.0.1',
        '--port',
        String(listenPort),
        '--persist-to',
        stateDir,
      ],
      { cwd: process.cwd(), env, stdio: 'ignore' },
    );
    const base = `http://127.0.0.1:${listenPort}`;
    await waitForWorker(base);

    const upload = async (token, id, artifact) =>
      fetch(`${base}/api/v1/devices/self/backups/${id}`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${token}`,
          ...makeBackupHeaders(artifact),
        },
        body: artifact.bytes,
      });

    const d1OldArtifact = makeBrewposEncV1(256);
    const d1RecentArtifact = makeBrewposEncV1(256);
    const d2OldArtifact = makeBrewposEncV1(256);
    const d1NewArtifact = makeBrewposEncV1(256);
    const d1OldBytes = d1OldArtifact.bytes;
    const d1RecentBytes = d1RecentArtifact.bytes;
    const d2OldBytes = d2OldArtifact.bytes;
    const d1NewBytes = d1NewArtifact.bytes;

    assert.equal((await upload(device1Token, 'bak_d1_old_35d', d1OldArtifact)).status, 201);
    assert.equal((await upload(device1Token, 'bak_d1_recent_5d', d1RecentArtifact)).status, 201);
    assert.equal((await upload(device2Token, 'bak_d2_old_45d', d2OldArtifact)).status, 201);

    const nowEpoch = Math.floor(Date.now() / 1000);
    query(
      `UPDATE cloud_backups SET uploaded_at_epoch = ${nowEpoch - 35 * 86400} WHERE backup_id = 'bak_d1_old_35d';
       UPDATE cloud_backups SET uploaded_at_epoch = ${nowEpoch - 5 * 86400} WHERE backup_id = 'bak_d1_recent_5d';
       UPDATE cloud_backups SET uploaded_at_epoch = ${nowEpoch - 45 * 86400} WHERE backup_id = 'bak_d2_old_45d';`,
    );

    // Failed uploads must NOT trigger pruning of bak_d1_old_35d
    const badPlaintext = Buffer.concat([Buffer.from('SQLite format 3\0'), randomBytes(48)]);
    const failedPlainRes = await upload(device1Token, 'bak_d1_failed_plain', {
      bytes: badPlaintext,
      plaintextSize: 256,
      plaintextSha256: d1NewArtifact.plaintextSha256,
    });
    assert.equal(failedPlainRes.status, 400);

    const badSumRes = await fetch(`${base}/api/v1/devices/self/backups/bak_d1_failed_sum`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${device1Token}`,
        ...makeBackupHeaders(d1NewArtifact, { ciphertextSha256: 'b'.repeat(64) }),
      },
      body: d1NewBytes,
    });
    assert.equal(badSumRes.status, 400);

    const stillThereBeforeSuccess = await fetch(`${base}/api/v1/admin/backups/bak_d1_old_35d/download`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(stillThereBeforeSuccess.status, 200);
    assert.deepEqual(Buffer.from(await stillThereBeforeSuccess.arrayBuffer()), d1OldBytes);

    // Successful new upload for device-1 triggers retention only for expired device-1 backups
    const newUploadRes = await upload(device1Token, 'bak_d1_new_01', d1NewArtifact);
    assert.equal(newUploadRes.status, 201);
    const newUploadJson = await newUploadRes.json();
    assert.deepEqual(newUploadJson.retention, {
      retention_days: 30,
      pruned_count: 1,
      failed_count: 0,
    });

    // Expired device-1 backup was pruned from D1 and R2
    assert.equal(
      (
        await fetch(`${base}/api/v1/admin/backups/bak_d1_old_35d`, {
          headers: { authorization: `Bearer ${adminToken}` },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${base}/api/v1/admin/backups/bak_d1_old_35d/download`, {
          headers: { authorization: `Bearer ${adminToken}` },
        })
      ).status,
      404,
    );

    // Recent device-1 (<30d) and newest device-1 remain intact
    for (const [id, expected] of [
      ['bak_d1_recent_5d', d1RecentBytes],
      ['bak_d1_new_01', d1NewBytes],
      ['bak_d2_old_45d', d2OldBytes], // device-2 isolated even at 45 days old
    ]) {
      const dl = await fetch(`${base}/api/v1/admin/backups/${id}/download`, {
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(dl.status, 200);
      assert.deepEqual(Buffer.from(await dl.arrayBuffer()), expected);
    }
  } finally {
    if (worker && worker.exitCode === null) {
      worker.kill('SIGTERM');
      await new Promise((done) => worker.once('exit', done));
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
  }
});

test('R2 retention preserves latest backup and survives R2/D1 errors in simulated fault injection', async () => {
  class FakeR2Bucket {
    constructor() {
      this.objects = new Map();
      this.failDeleteKeys = new Set();
      this.hideHeadKeys = new Set();
    }
    async put(key, value) {
      const bytes =
        value instanceof Uint8Array
          ? new Uint8Array(value)
          : new Uint8Array(await new Response(value).arrayBuffer());
      this.objects.set(key, bytes);
      return { key, size: bytes.byteLength };
    }
    async head(key) {
      if (this.hideHeadKeys.has(key)) return null;
      const bytes = this.objects.get(key);
      return bytes ? { key, size: bytes.byteLength } : null;
    }
    async get(key) {
      const bytes = this.objects.get(key);
      if (!bytes) return null;
      return { key, size: bytes.byteLength, body: bytes };
    }
    async delete(key) {
      if (this.failDeleteKeys.has(key)) {
        throw new Error(`Simulated R2 delete error for ${key}`);
      }
      this.objects.delete(key);
    }
  }

  class FakeD1Database {
    constructor() {
      this.rows = new Map();
      this.nowEpoch = Math.floor(Date.now() / 1000);
      this.failNextDelete = false;
    }
    prepare(sql) {
      const db = this;
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() {
          if (sql.includes('WHERE backup_id = ?1 AND device_id = ?2')) {
            const row = db.rows.get(bound[0]);
            return row && row.device_id === bound[1] ? { ...row } : null;
          }
          if (sql.includes('WHERE backup_id = ?1')) {
            const row = db.rows.get(bound[0]);
            return row ? { ...row } : null;
          }
          return null;
        },
        async all() {
          if (sql.includes('WHERE device_id = ?1')) {
            const results = [...db.rows.values()]
              .filter((r) => r.device_id === bound[0])
              .sort(
                (a, b) =>
                  b.uploaded_at_epoch - a.uploaded_at_epoch ||
                  b.backup_id.localeCompare(a.backup_id),
              )
              .map((r) => ({ ...r }));
            return { results };
          }
          return { results: [] };
        },
        async run() {
          if (sql.startsWith('INSERT INTO cloud_backups')) {
            const [
              backup_id,
              device_id,
              r2_key,
              encryption_algorithm,
              kdf_algorithm,
              format_version,
              ciphertext_sha256,
              ciphertext_bytes,
              plaintext_sha256,
              plaintext_bytes,
              ledger_count,
              ledger_amount_vnd,
              outbox_count,
              backup_created_at,
            ] = bound;
            if (db.rows.has(backup_id)) {
              throw new Error('UNIQUE constraint failed: cloud_backups.backup_id');
            }
            db.rows.set(backup_id, {
              backup_id,
              device_id,
              r2_key,
              encryption_algorithm,
              kdf_algorithm,
              format_version,
              ciphertext_sha256,
              ciphertext_bytes,
              plaintext_sha256,
              plaintext_bytes,
              ledger_count,
              ledger_amount_vnd,
              outbox_count,
              backup_created_at,
              uploaded_at_epoch: db.nowEpoch,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith('DELETE FROM cloud_backups WHERE backup_id = ?1 AND device_id = ?2')) {
            if (db.failNextDelete) {
              db.failNextDelete = false;
              throw new Error('Simulated D1 DELETE error');
            }
            const existing = db.rows.get(bound[0]);
            const deleted = existing && existing.device_id === bound[1] ? db.rows.delete(bound[0]) : false;
            return { success: true, meta: { changes: deleted ? 1 : 0 } };
          }
          throw new Error(`Unsupported fake D1 SQL: ${sql}`);
        },
      };
      return stmt;
    }
  }

  const fakeBucket = new FakeR2Bucket();
  const fakeDb = new FakeD1Database();
  const env = { BREWPOS_BACKUPS: fakeBucket, BACKUP_RETENTION_DAYS: '30' };

  const putViaHandler = async (deviceId, backupId, artifact) => {
    const req = new Request(`https://example.invalid/api/v1/devices/self/backups/${backupId}`, {
      method: 'PUT',
      headers: makeBackupHeaders(artifact),
      body: artifact.bytes,
    });
    return uploadDeviceBackup(req, fakeDb, env, deviceId, backupId);
  };

  // 1. Only/latest backup is NEVER deleted even 60 days later
  const bOnly = makeBrewposEncV1(256);
  const resOnly = await putViaHandler('device-1', 'bak_only_01', bOnly);
  assert.equal(resOnly.status, 201);
  const onlyRes = await pruneExpiredDeviceBackups(fakeDb, fakeBucket, 'device-1', 'bak_only_01', {
    retentionDays: 30,
    nowEpoch: fakeDb.nowEpoch + 60 * 86400,
  });
  assert.deepEqual(onlyRes, { retention_days: 30, pruned_count: 0, failed_count: 0 });
  assert.ok(fakeDb.rows.has('bak_only_01'));
  assert.ok(fakeBucket.objects.has('backups/device-1/bak_only_01.sqlite.enc'));

  // 2. R2 delete failure keeps old D1 row intact and does not fail new upload
  fakeDb.rows.get('bak_only_01').uploaded_at_epoch = fakeDb.nowEpoch - 40 * 86400;
  fakeBucket.failDeleteKeys.add('backups/device-1/bak_only_01.sqlite.enc');
  const b2 = makeBrewposEncV1(256);
  const res2 = await putViaHandler('device-1', 'bak_second_02', b2);
  assert.equal(res2.status, 201);
  const json2 = await res2.json();
  assert.deepEqual(json2.retention, { retention_days: 30, pruned_count: 0, failed_count: 1 });
  assert.ok(fakeDb.rows.has('bak_only_01'), 'Old D1 row must stay when R2 delete fails');
  assert.ok(fakeBucket.objects.has('backups/device-1/bak_only_01.sqlite.enc'));
  assert.ok(fakeBucket.objects.has('backups/device-1/bak_second_02.sqlite.enc'));

  // 3. R2 delete succeeds on retry, D1 DELETE fails -> upload stays 201, retry finishes D1 cleanup
  fakeBucket.failDeleteKeys.clear();
  fakeDb.failNextDelete = true;
  fakeDb.nowEpoch += 10;
  const b3 = makeBrewposEncV1(256);
  const res3 = await putViaHandler('device-1', 'bak_third_03', b3);
  assert.equal(res3.status, 201);
  const json3 = await res3.json();
  assert.deepEqual(json3.retention, { retention_days: 30, pruned_count: 0, failed_count: 1 });
  assert.equal(fakeBucket.objects.has('backups/device-1/bak_only_01.sqlite.enc'), false);
  assert.ok(fakeDb.rows.has('bak_only_01'), 'D1 row waits for retry after D1 error');

  const retryCleanup = await pruneExpiredDeviceBackups(fakeDb, fakeBucket, 'device-1', 'bak_third_03', {
    retentionDays: 30,
    nowEpoch: fakeDb.nowEpoch,
  });
  assert.deepEqual(retryCleanup, { retention_days: 30, pruned_count: 1, failed_count: 0 });
  assert.equal(fakeDb.rows.has('bak_only_01'), false);

  // 4. If R2 head() cannot confirm preserved newest backup, abort pruning without touching old backups
  fakeDb.rows.get('bak_second_02').uploaded_at_epoch = fakeDb.nowEpoch - 40 * 86400;
  fakeBucket.hideHeadKeys.add('backups/device-1/bak_third_03.sqlite.enc');
  const aborted = await pruneExpiredDeviceBackups(fakeDb, fakeBucket, 'device-1', 'bak_third_03', {
    retentionDays: 30,
    nowEpoch: fakeDb.nowEpoch,
  });
  assert.deepEqual(aborted, { retention_days: 30, pruned_count: 0, failed_count: 1 });
  assert.ok(fakeDb.rows.has('bak_second_02'));
  assert.ok(fakeBucket.objects.has('backups/device-1/bak_second_02.sqlite.enc'));
});

test('BREWPOS-ENC-v1 framing validator checks 1 MiB chunk boundaries and exact GCM tag count', () => {
  const twoChunkArtifact = makeBrewposEncV1(1048577); // 1 MiB + 1 byte -> 2 chunks -> 2 tags (32 bytes)
  assert.equal(twoChunkArtifact.bytes.byteLength, 111 + 1048577 + 32);
  assert.deepEqual(
    validateBrewposEncV1Payload(
      twoChunkArtifact.bytes,
      twoChunkArtifact.plaintextSize,
      twoChunkArtifact.plaintextSha256,
    ),
    { ok: true },
  );

  const missingOneTag = twoChunkArtifact.bytes.subarray(0, twoChunkArtifact.bytes.byteLength - 16);
  const invalidMissingTag = validateBrewposEncV1Payload(
    missingOneTag,
    twoChunkArtifact.plaintextSize,
    twoChunkArtifact.plaintextSha256,
  );
  assert.equal(invalidMissingTag.ok, false);
  if (!invalidMissingTag.ok) {
    assert.equal(invalidMissingTag.code, 'INVALID_ENCRYPTED_LENGTH');
  }
});
