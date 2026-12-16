import { hashToken, newBearerToken, type Principal } from './auth';

const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const usernamePattern = /^[a-z0-9_-]{3,32}$/;
// Cloudflare Workers rejects a single PBKDF2 call above 100,000 iterations.
const iterations = 100_000;
const lockSeconds = 15 * 60;
const maxFailedAttempts = 5;
const sessionSeconds = 12 * 60 * 60;

function json(value: unknown, status: number): Response {
  return new Response(JSON.stringify(value), { status, headers });
}

function error(code: string, message: string, status: number): Response {
  return json({ error: { code, message } }, status);
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

async function passwordHash(password: string, salt: Uint8Array, rounds = iterations): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const saltBuffer = new Uint8Array(salt).buffer;
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBuffer, iterations: rounds }, key, 256);
  return hex(new Uint8Array(bits));
}

function sameHash(first: string, second: string): boolean {
  if (first.length !== second.length) return false;
  let difference = 0;
  for (let index = 0; index < first.length; index += 1) difference |= first.charCodeAt(index) ^ second.charCodeAt(index);
  return difference === 0;
}

function validPassword(password: string): boolean {
  return password.length >= 6 && password.length <= 64;
}

function strongPassword(password: string): boolean {
  return /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password)
    && /[^A-Za-z0-9\s]/.test(password) && !/\s/.test(password);
}

async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return null;
  if (Number(request.headers.get('content-length') ?? 0) > 1024) return null;
  const body = await request.text();
  if (body.length > 1024) return null;
  try {
    const value: unknown = JSON.parse(body);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

async function credentials(request: Request): Promise<{ username: string; password: string } | null> {
  const record = await jsonBody(request);
  if (!record || typeof record.username !== 'string' || typeof record.password !== 'string') return null;
  const username = record.username.trim().toLowerCase();
  const password = record.password.normalize('NFC');
  if (!usernamePattern.test(username) || !validPassword(password)) return null;
  return { username, password };
}

export async function configureAdminPassword(request: Request, db: D1Database, principal: Principal): Promise<Response> {
  const input = await credentials(request);
  if (!input) return error('INVALID_CREDENTIALS', 'Invalid username or password', 400);
  if (!strongPassword(input.password)) return error('WEAK_PASSWORD', 'Choose a stronger password', 400);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await passwordHash(input.password, salt);
  const exists = await db.prepare('SELECT principal_id FROM admin_password_accounts WHERE principal_id=?1 OR username=?2')
    .bind(principal.principal_id, input.username).first();
  if (exists) return error('ACCOUNT_ALREADY_CONFIGURED', 'Admin login already configured', 409);
  try {
    await db.batch([
      db.prepare(`INSERT INTO admin_password_accounts (principal_id, username, password_salt, password_hash, password_iterations)
        VALUES (?1, ?2, ?3, ?4, ?5)`).bind(principal.principal_id, input.username, hex(salt), hash, iterations),
      db.prepare(`INSERT INTO admin_password_audit (audit_id, principal_id, event_type) VALUES (?1, ?2, 'SETUP')`)
        .bind(crypto.randomUUID(), principal.principal_id),
    ]);
  } catch (failure) {
    if (String(failure).includes('UNIQUE constraint failed'))
      return error('ACCOUNT_ALREADY_CONFIGURED', 'Admin login already configured', 409);
    throw failure;
  }
  return json({ status: 'configured' }, 200);
}

interface ReservedAccount {
  principal_id: string;
  password_salt: string;
  password_hash: string;
  password_iterations: number;
}

/*
 * Every password check first reserves one attempt atomically. The reservation
 * counts the attempt before the slow PBKDF2 runs, so parallel requests cannot all
 * pass a stale "not locked" read: once the fifth attempt is reserved the account is
 * locked and later requests are refused without hashing. A correct password clears
 * the counter; a crash between reservation and result only leaves the attempt
 * counted, and an expired lock starts a fresh window.
 */
function reserveAttempt(db: D1Database, where: 'username' | 'principal_id', key: string, now: number) {
  return db.prepare(`UPDATE admin_password_accounts SET
      failed_attempts = CASE WHEN locked_until_epoch > 0 THEN 1 ELSE failed_attempts + 1 END,
      locked_until_epoch = CASE WHEN (CASE WHEN locked_until_epoch > 0 THEN 1 ELSE failed_attempts + 1 END) >= ?3
        THEN ?2 + ?4 ELSE 0 END
    WHERE ${where} = ?1 AND locked_until_epoch <= ?2
      AND principal_id IN (SELECT principal_id FROM principals WHERE role = 'ADMIN' AND revoked_at_epoch IS NULL)
    RETURNING principal_id, password_salt, password_hash, password_iterations`)
    .bind(key, now, maxFailedAttempts, lockSeconds).first<ReservedAccount>();
}

async function matches(account: ReservedAccount, password: string): Promise<boolean> {
  const salt = Uint8Array.from(account.password_salt.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  return sameHash(await passwordHash(password, salt, account.password_iterations), account.password_hash);
}

function deniedAudit(db: D1Database, principalId: string) {
  return db.prepare(`INSERT INTO admin_password_audit (audit_id, principal_id, event_type) VALUES (?1, ?2, 'LOGIN_DENIED')`)
    .bind(crypto.randomUUID(), principalId);
}

async function issueToken(db: D1Database, principalId: string, verifiedHash: string, now: number,
  extra: D1PreparedStatement[], eventType: 'LOGIN_OK' | 'PASSWORD_CHANGED'): Promise<string | null> {
  const token = newBearerToken();
  const tokenId = crypto.randomUUID();
  const results = await db.batch([
    ...extra,
    // The token is only issued while the hash that was just verified (or just written)
    // is still the stored one and the principal is still an active ADMIN.
    db.prepare(`INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch)
      SELECT ?1, a.principal_id, ?2, ?3 FROM admin_password_accounts a JOIN principals p ON p.principal_id = a.principal_id
      WHERE a.principal_id = ?4 AND a.password_hash = ?5 AND p.role = 'ADMIN' AND p.revoked_at_epoch IS NULL`)
      .bind(tokenId, await hashToken(token), now + sessionSeconds, principalId, verifiedHash),
    db.prepare(`INSERT INTO admin_password_audit (audit_id, principal_id, event_type)
      SELECT ?1, principal_id, ?3 FROM api_tokens WHERE token_id = ?2`)
      .bind(crypto.randomUUID(), tokenId, eventType),
  ]);
  return results[extra.length].meta.changes === 1 ? token : null;
}

export async function loginAdminPassword(request: Request, db: D1Database): Promise<Response> {
  const input = await credentials(request);
  if (!input) return error('INVALID_CREDENTIALS', 'Invalid username or password', 401);
  const now = Math.floor(Date.now() / 1000);
  const ipHash = await hashToken(request.headers.get('CF-Connecting-IP') ?? 'local');
  const limit = await db.prepare(`INSERT INTO admin_login_limits (ip_hash, window_started_epoch, attempts) VALUES (?1, ?2, 1)
    ON CONFLICT(ip_hash) DO UPDATE SET window_started_epoch=CASE WHEN window_started_epoch<=?2-900 THEN ?2 ELSE window_started_epoch END,
      attempts=CASE WHEN window_started_epoch<=?2-900 THEN 1 ELSE attempts+1 END
    RETURNING attempts`).bind(ipHash, now).first<{ attempts: number }>();
  if (limit && limit.attempts > 20) return error('TOO_MANY_ATTEMPTS', 'Try again later', 429);
  const account = await reserveAttempt(db, 'username', input.username, now);
  if (!account) {
    // Unknown, locked or revoked accounts cost the same hash as a real check.
    await passwordHash(input.password, new Uint8Array(16));
    return error('INVALID_CREDENTIALS', 'Invalid username or password', 401);
  }
  if (!await matches(account, input.password)) {
    await deniedAudit(db, account.principal_id).run();
    return error('INVALID_CREDENTIALS', 'Invalid username or password', 401);
  }
  const token = await issueToken(db, account.principal_id, account.password_hash, now, [
    db.prepare('UPDATE admin_password_accounts SET failed_attempts=0, locked_until_epoch=0 WHERE principal_id=?1 AND password_hash=?2')
      .bind(account.principal_id, account.password_hash),
  ], 'LOGIN_OK');
  if (!token) return error('INVALID_CREDENTIALS', 'Invalid username or password', 401);
  return json({ token, token_type: 'Bearer', expires_in_seconds: sessionSeconds }, 200);
}

export async function changeAdminPassword(request: Request, db: D1Database, principal: Principal): Promise<Response> {
  const record = await jsonBody(request);
  if (!record || typeof record.current_password !== 'string' || typeof record.new_password !== 'string')
    return error('INVALID_INPUT', 'Current and new password are required', 400);
  const current = record.current_password.normalize('NFC');
  const next = record.new_password.normalize('NFC');
  if (!validPassword(current) || !validPassword(next)) return error('INVALID_INPUT', 'Current and new password are required', 400);
  if (!strongPassword(next)) return error('WEAK_PASSWORD', 'Choose a stronger password', 400);
  if (next === current) return error('PASSWORD_REUSED', 'Choose a password different from the current one', 400);
  const now = Math.floor(Date.now() / 1000);
  const account = await reserveAttempt(db, 'principal_id', principal.principal_id, now);
  if (!account) {
    const configured = await db.prepare('SELECT locked_until_epoch FROM admin_password_accounts WHERE principal_id=?1')
      .bind(principal.principal_id).first<{ locked_until_epoch: number }>();
    return configured
      ? error('ACCOUNT_LOCKED', 'Too many wrong passwords. Try again later', 429)
      : error('ACCOUNT_NOT_CONFIGURED', 'Set up the Cloud login first', 409);
  }
  if (!await matches(account, current)) {
    await deniedAudit(db, account.principal_id).run();
    return error('CURRENT_PASSWORD_INVALID', 'Current password is incorrect', 422);
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await passwordHash(next, salt);
  const token = await issueToken(db, account.principal_id, hash, now, [
    db.prepare(`UPDATE admin_password_accounts SET password_salt=?2, password_hash=?3, password_iterations=?4,
        failed_attempts=0, locked_until_epoch=0, updated_at_epoch=?5
      WHERE principal_id=?1 AND password_hash=?6`)
      .bind(account.principal_id, hex(salt), hash, iterations, now, account.password_hash),
    // Every earlier session of this Admin, including the bootstrap access code, ends here.
    db.prepare(`UPDATE api_tokens SET revoked_at_epoch=?2 WHERE principal_id=?1 AND revoked_at_epoch IS NULL
        AND EXISTS (SELECT 1 FROM admin_password_accounts WHERE principal_id=?1 AND password_hash=?3)`)
      .bind(account.principal_id, now, hash),
  ], 'PASSWORD_CHANGED');
  if (!token) return error('PASSWORD_CHANGE_CONFLICT', 'The password changed in another session. Sign in again', 409);
  return json({ status: 'password_changed', token, token_type: 'Bearer', expires_in_seconds: sessionSeconds }, 200);
}

export async function logoutAdmin(db: D1Database, principal: Principal): Promise<Response> {
  const now = Math.floor(Date.now() / 1000);
  await db.prepare('UPDATE api_tokens SET revoked_at_epoch=?2 WHERE token_id=?1 AND revoked_at_epoch IS NULL')
    .bind(principal.token_id, now).run();
  return json({ status: 'logged_out' }, 200);
}
