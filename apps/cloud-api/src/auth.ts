export type Role = "ADMIN" | "STAFF" | "DEVICE";

export interface Principal {
  token_id: string;
  principal_id: string;
  role: Role;
}

interface StoredPrincipal extends Principal {
  token_revoked: number | null;
  principal_revoked: number | null;
  expires_at_epoch: number;
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function newBearerToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function authenticate(request: Request, db: D1Database): Promise<Principal | null> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header);
  if (!match) return null;
  const tokenHash = await hashToken(match[1]);
  const stored = await db.prepare(
    `SELECT t.token_id, p.principal_id, p.role, t.revoked_at_epoch AS token_revoked,
            p.revoked_at_epoch AS principal_revoked, t.expires_at_epoch
       FROM api_tokens t JOIN principals p ON p.principal_id = t.principal_id
      WHERE t.token_hash = ?1`,
  ).bind(tokenHash).first<StoredPrincipal>();
  if (!stored || stored.token_revoked !== null || stored.principal_revoked !== null
    || stored.expires_at_epoch <= Math.floor(Date.now() / 1000)) return null;
  return { token_id: stored.token_id, principal_id: stored.principal_id, role: stored.role };
}

export async function rotateToken(db: D1Database, principal: Principal): Promise<string | null> {
  const token = newBearerToken();
  const hash = await hashToken(token);
  const tokenId = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const expires = now + 7 * 24 * 60 * 60;
  try {
    const results = await db.batch([
      db.prepare(
        `INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch, rotated_from)
         SELECT ?1, t.principal_id, ?2, ?3, t.token_id
           FROM api_tokens t JOIN principals p ON p.principal_id = t.principal_id
          WHERE t.token_id = ?4 AND t.revoked_at_epoch IS NULL
            AND t.expires_at_epoch > ?5 AND p.revoked_at_epoch IS NULL`,
      ).bind(tokenId, hash, expires, principal.token_id, now),
      db.prepare(
        "UPDATE api_tokens SET revoked_at_epoch = ?1 WHERE token_id = ?2 AND revoked_at_epoch IS NULL",
      ).bind(now, principal.token_id),
      db.prepare(
        `INSERT INTO auth_audit (audit_id, actor_id, target_id, action)
         SELECT ?1, principal_id, principal_id, 'TOKEN_ROTATED'
           FROM api_tokens WHERE token_id = ?2 AND revoked_at_epoch = ?3`,
      ).bind(auditId, principal.token_id, now),
    ]);
    return results[0].meta.changes === 1 && results[1].meta.changes === 1 ? token : null;
  } catch {
    return null;
  }
}

export async function revokeDevice(db: D1Database, actorId: string, deviceId: string): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const results = await db.batch([
    db.prepare(
      "UPDATE principals SET revoked_at_epoch = ?1 WHERE principal_id = ?2 AND role = 'DEVICE' AND revoked_at_epoch IS NULL",
    ).bind(now, deviceId),
    db.prepare(
      "UPDATE api_tokens SET revoked_at_epoch = ?1 WHERE principal_id = ?2 AND revoked_at_epoch IS NULL",
    ).bind(now, deviceId),
    db.prepare(
      `INSERT INTO auth_audit (audit_id, actor_id, target_id, action)
       SELECT ?1, ?2, principal_id, 'DEVICE_REVOKED' FROM principals
        WHERE principal_id = ?3 AND role = 'DEVICE' AND revoked_at_epoch = ?4`,
    ).bind(crypto.randomUUID(), actorId, deviceId, now),
  ]);
  return results[0].meta.changes === 1;
}
