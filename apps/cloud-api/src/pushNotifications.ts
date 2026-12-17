export interface PushNotificationEnv {
  APNS_TEAM_ID?: string;
  APNS_KEY_ID?: string;
  APNS_PRIVATE_KEY?: string;
  APNS_BUNDLE_ID?: string;
}

export interface PushAlertPayload {
  title: string;
  body: string;
  collapseId: string;
  kind: "shift_review" | "low_stock" | "test";
  target: "shifts" | "inventory";
  entityId?: string;
  badge?: number;
}

export interface PushDispatchResult {
  ok: boolean;
  apns_configured: boolean;
  sent: number;
  failed: number;
  error?: string;
}

interface PushDeviceRow {
  device_token: string;
  apns_environment: "sandbox" | "production";
  bundle_id: string;
}

const DEFAULT_BUNDLE_ID = "com.gianghuy.brewpos.admin";
const DEVICE_TOKEN_PATTERN = /^[0-9a-fA-F]{64,256}$/;
const BUNDLE_ID_PATTERN = /^[A-Za-z0-9.-]{3,160}$/;
const MAX_ACTIVE_DEVICES = 20;
const APNS_JWT_TTL_SECONDS = 3000;

const utf8Encoder = new TextEncoder();

let cachedJwt: { cacheKey: string; token: string; expiresAtEpoch: number } | null = null;

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let idx = 0; idx < bytes.length; idx += 1) {
    binary += String.fromCharCode(bytes[idx]!);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function stringToBase64Url(value: string): string {
  return bytesToBase64Url(utf8Encoder.encode(value));
}

function parsePkcs8Pem(pemRaw: string): Uint8Array<ArrayBuffer> {
  const normalized = pemRaw.replace(/\\n/g, "\n").trim();
  const base64Body = normalized
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");
  if (!base64Body) {
    throw new Error("INVALID_APNS_PRIVATE_KEY");
  }
  const binary = atob(base64Body);
  const der = new Uint8Array(new ArrayBuffer(binary.length));
  for (let idx = 0; idx < binary.length; idx += 1) {
    der[idx] = binary.charCodeAt(idx);
  }
  return der;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", utf8Encoder.encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function isApnsConfigured(env?: PushNotificationEnv): boolean {
  if (!env) return false;
  return Boolean(
    env.APNS_TEAM_ID?.trim() &&
      env.APNS_KEY_ID?.trim() &&
      env.APNS_PRIVATE_KEY?.trim(),
  );
}

/**
 * Generates an ES256 JWT signed with the Apple Push Notification .p8 Auth Key.
 */
export async function buildApnsJwt(
  env: PushNotificationEnv,
  nowEpochSeconds?: number,
): Promise<string> {
  const teamId = env.APNS_TEAM_ID?.trim() ?? "";
  const keyId = env.APNS_KEY_ID?.trim() ?? "";
  const privateKeyPem = env.APNS_PRIVATE_KEY?.trim() ?? "";
  if (!teamId || !keyId || !privateKeyPem) {
    throw new Error("APNS_NOT_CONFIGURED");
  }

  const now = nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const cacheKey = `${teamId}:${keyId}:${await sha256Hex(privateKeyPem)}`;
  if (
    nowEpochSeconds === undefined &&
    cachedJwt &&
    cachedJwt.cacheKey === cacheKey &&
    now < cachedJwt.expiresAtEpoch
  ) {
    return cachedJwt.token;
  }

  const der = parsePkcs8Pem(privateKeyPem);
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  const headerPart = stringToBase64Url(JSON.stringify({ alg: "ES256", kid: keyId }));
  const payloadPart = stringToBase64Url(JSON.stringify({ iss: teamId, iat: now }));
  const signingInput = `${headerPart}.${payloadPart}`;
  const signatureBuffer = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    cryptoKey,
    utf8Encoder.encode(signingInput),
  );
  const signaturePart = bytesToBase64Url(new Uint8Array(signatureBuffer));
  const token = `${signingInput}.${signaturePart}`;

  if (nowEpochSeconds === undefined) {
    cachedJwt = {
      cacheKey,
      token,
      expiresAtEpoch: now + APNS_JWT_TTL_SECONDS,
    };
  }
  return token;
}

export async function computeAdminAlertBadgeCount(db: D1Database): Promise<number> {
  try {
    const [shiftRow, stockRow] = await Promise.all([
      db
        .prepare(
          `SELECT COUNT(*) AS c
             FROM shift_summaries AS s
             LEFT JOIN shift_admin_reviews AS r ON r.shift_id = s.shift_id
            WHERE s.needs_admin_review = 1
              AND COALESCE(r.decision, '') != 'APPROVED'`,
        )
        .first<{ c: number }>(),
      db
        .prepare(
          `SELECT COUNT(*) AS c
             FROM inventory_stock_items
            WHERE max_stock > 0
              AND ROUND(current_stock * 1000) * 5 < ROUND(max_stock * 1000)`,
        )
        .first<{ c: number }>(),
    ]);
    return Number(shiftRow?.c ?? 0) + Number(stockRow?.c ?? 0);
  } catch {
    return 1;
  }
}

export function schedulePushWork(
  ctx: ExecutionContext | undefined,
  work: () => Promise<unknown>,
): void {
  const safe = work().catch(() => {});
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(safe);
  }
}

async function parseApnsErrorReason(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { reason?: unknown };
    return typeof body?.reason === "string" && body.reason.trim()
      ? body.reason.trim()
      : response.statusText || "UnknownError";
  } catch {
    return response.statusText || "UnknownError";
  }
}

function isPermanentTokenFailure(status: number, reason: string): boolean {
  if (status === 410) return true;
  if (status === 400) {
    return (
      reason === "BadDeviceToken" ||
      reason === "Unregistered" ||
      reason === "DeviceTokenNotForTopic"
    );
  }
  return false;
}

export async function sendApnsAlertToAdminDevices(
  db: D1Database,
  env: PushNotificationEnv,
  alert: PushAlertPayload,
  fetcher: typeof fetch = fetch,
): Promise<PushDispatchResult> {
  if (!isApnsConfigured(env)) {
    return {
      ok: false,
      apns_configured: false,
      sent: 0,
      failed: 0,
      error: "APNS_NOT_CONFIGURED",
    };
  }

  let devices: PushDeviceRow[] = [];
  try {
    const rows = await db
      .prepare(
        `SELECT device_token, apns_environment, bundle_id
           FROM admin_push_devices
          WHERE alerts_enabled = 1
          ORDER BY updated_at_epoch DESC
          LIMIT ?1`,
      )
      .bind(MAX_ACTIVE_DEVICES)
      .all<PushDeviceRow>();
    devices = rows.results ?? [];
  } catch {
    return {
      ok: false,
      apns_configured: true,
      sent: 0,
      failed: 0,
      error: "PUSH_TABLE_UNAVAILABLE",
    };
  }

  if (devices.length === 0) {
    return {
      ok: false,
      apns_configured: true,
      sent: 0,
      failed: 0,
      error: "NO_REGISTERED_DEVICES",
    };
  }

  let jwt: string;
  try {
    jwt = await buildApnsJwt(env);
  } catch (err) {
    return {
      ok: false,
      apns_configured: false,
      sent: 0,
      failed: devices.length,
      error: err instanceof Error ? err.message : "APNS_KEY_INVALID",
    };
  }

  const badge =
    typeof alert.badge === "number" && Number.isSafeInteger(alert.badge) && alert.badge >= 0
      ? alert.badge
      : await computeAdminAlertBadgeCount(db);

  const payloadJson = JSON.stringify({
    aps: {
      alert: {
        title: alert.title,
        body: alert.body,
      },
      sound: "default",
      badge,
    },
    brewpos: {
      kind: alert.kind,
      target: alert.target,
      ...(alert.entityId ? { entity_id: alert.entityId } : {}),
    },
  });

  const now = Math.floor(Date.now() / 1000);
  let sent = 0;
  let failed = 0;
  let firstError: string | undefined;

  for (const device of devices) {
    const host =
      device.apns_environment === "sandbox"
        ? "https://api.sandbox.push.apple.com"
        : "https://api.push.apple.com";
    const topic = device.bundle_id || env.APNS_BUNDLE_ID?.trim() || DEFAULT_BUNDLE_ID;

    try {
      const response = await fetcher(`${host}/3/device/${device.device_token}`, {
        method: "POST",
        headers: {
          authorization: `bearer ${jwt}`,
          "apns-topic": topic,
          "apns-push-type": "alert",
          "apns-priority": "10",
          "apns-collapse-id": alert.collapseId.slice(0, 64),
          "content-type": "application/json",
        },
        body: payloadJson,
      });

      if (response.status === 200) {
        sent += 1;
        await db
          .prepare(
            `UPDATE admin_push_devices
                SET last_push_at_epoch = ?2,
                    last_push_error = NULL
              WHERE device_token = ?1`,
          )
          .bind(device.device_token, now)
          .run()
          .catch(() => {});
        continue;
      }

      failed += 1;
      const reason = await parseApnsErrorReason(response);
      const errMsg = `HTTP ${response.status}: ${reason}`.slice(0, 200);
      if (!firstError) firstError = errMsg;

      if (isPermanentTokenFailure(response.status, reason)) {
        await db
          .prepare("DELETE FROM admin_push_devices WHERE device_token = ?1")
          .bind(device.device_token)
          .run()
          .catch(() => {});
      } else {
        await db
          .prepare(
            `UPDATE admin_push_devices
                SET last_push_error = ?2
              WHERE device_token = ?1`,
          )
          .bind(device.device_token, errMsg)
          .run()
          .catch(() => {});
      }
    } catch (err) {
      failed += 1;
      const errMsg = (err instanceof Error ? err.message : "APNS_FETCH_FAILED").slice(0, 200);
      if (!firstError) firstError = errMsg;
      await db
        .prepare(
          `UPDATE admin_push_devices
              SET last_push_error = ?2
            WHERE device_token = ?1`,
        )
        .bind(device.device_token, errMsg)
        .run()
        .catch(() => {});
    }
  }

  return {
    ok: sent > 0,
    apns_configured: true,
    sent,
    failed,
    ...(firstError ? { error: firstError } : {}),
  };
}

async function countActivePushDevices(db: D1Database): Promise<number> {
  try {
    const row = await db
      .prepare("SELECT COUNT(*) AS c FROM admin_push_devices WHERE alerts_enabled = 1")
      .first<{ c: number }>();
    return Number(row?.c ?? 0);
  } catch {
    return 0;
  }
}

export async function getAdminPushStatus(
  db: D1Database,
  env: PushNotificationEnv,
): Promise<Response> {
  return reply({
    apns_configured: isApnsConfigured(env),
    active_devices: await countActivePushDevices(db),
    bundle_id: env.APNS_BUNDLE_ID?.trim() || DEFAULT_BUNDLE_ID,
  });
}

export async function registerAdminPushDevice(
  request: Request,
  db: D1Database,
  env: PushNotificationEnv,
  principalId: string,
): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) throw new Error();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: { code: "INVALID_INPUT", message: "Dữ liệu thiết bị không hợp lệ." } }, 400);
  }

  const rawToken = typeof body.device_token === "string" ? body.device_token.trim() : "";
  if (!DEVICE_TOKEN_PATTERN.test(rawToken)) {
    return reply({ error: { code: "INVALID_DEVICE_TOKEN", message: "Mã APNs không hợp lệ." } }, 400);
  }
  const deviceToken = rawToken.toLowerCase();

  const environment =
    body.apns_environment === "sandbox"
      ? "sandbox"
      : body.apns_environment === "production" || body.apns_environment === undefined
        ? "production"
        : null;
  if (!environment) {
    return reply({ error: { code: "INVALID_ENVIRONMENT", message: "Môi trường APNs không hợp lệ." } }, 400);
  }

  const bundleId =
    typeof body.bundle_id === "string" && body.bundle_id.trim()
      ? body.bundle_id.trim()
      : env.APNS_BUNDLE_ID?.trim() || DEFAULT_BUNDLE_ID;
  if (!BUNDLE_ID_PATTERN.test(bundleId)) {
    return reply({ error: { code: "INVALID_BUNDLE_ID", message: "Bundle ID không hợp lệ." } }, 400);
  }

  if (body.alerts_enabled !== undefined && typeof body.alerts_enabled !== "boolean") {
    return reply({ error: { code: "INVALID_INPUT", message: "alerts_enabled phải là boolean." } }, 400);
  }
  const alertsEnabled = body.alerts_enabled === false ? 0 : 1;
  const now = Math.floor(Date.now() / 1000);

  await db
    .prepare(
      `INSERT INTO admin_push_devices (
        device_token, principal_id, platform, apns_environment, bundle_id, alerts_enabled, updated_at_epoch
      ) VALUES (?1, ?2, 'ios', ?3, ?4, ?5, ?6)
      ON CONFLICT(device_token) DO UPDATE SET
        principal_id = excluded.principal_id,
        apns_environment = excluded.apns_environment,
        bundle_id = excluded.bundle_id,
        alerts_enabled = excluded.alerts_enabled,
        updated_at_epoch = excluded.updated_at_epoch`,
    )
    .bind(deviceToken, principalId, environment, bundleId, alertsEnabled, now)
    .run();

  return reply({
    status: "registered",
    apns_configured: isApnsConfigured(env),
    active_devices: await countActivePushDevices(db),
  });
}

export async function unregisterAdminPushDevice(
  request: Request,
  db: D1Database,
): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 4096) throw new Error();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: { code: "INVALID_INPUT", message: "Dữ liệu thiết bị không hợp lệ." } }, 400);
  }

  const rawToken = typeof body.device_token === "string" ? body.device_token.trim() : "";
  if (!DEVICE_TOKEN_PATTERN.test(rawToken)) {
    return reply({ error: { code: "INVALID_DEVICE_TOKEN", message: "Mã APNs không hợp lệ." } }, 400);
  }

  await db
    .prepare("DELETE FROM admin_push_devices WHERE device_token = ?1")
    .bind(rawToken.toLowerCase())
    .run();

  return reply({ status: "unregistered" });
}

export async function sendAdminTestPush(
  request: Request,
  db: D1Database,
  env: PushNotificationEnv,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  let delaySeconds = 0;
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const parsed = JSON.parse(raw) as { delay_seconds?: unknown };
      if (typeof parsed?.delay_seconds === "number" && Number.isFinite(parsed.delay_seconds)) {
        delaySeconds = Math.max(0, Math.min(10, Math.floor(parsed.delay_seconds)));
      }
    }
  } catch {
    return reply({ error: { code: "INVALID_INPUT", message: "Dữ liệu yêu cầu không hợp lệ." } }, 400);
  }

  if (delaySeconds > 0) {
    await new Promise((resolve) => setTimeout(resolve, delaySeconds * 1000));
  }

  const result = await sendApnsAlertToAdminDevices(
    db,
    env,
    {
      title: "BrewPOS · Thông báo thử",
      body: "Màn hình khóa và âm thanh thông báo hoạt động bình thường.",
      collapseId: "brewpos-test",
      kind: "test",
      target: "shifts",
    },
    fetcher,
  );

  if (result.sent > 0) {
    return reply(result, 200);
  }
  if (!result.apns_configured) {
    return reply(result, 503);
  }
  if (result.error === "NO_REGISTERED_DEVICES") {
    return reply(result, 404);
  }
  return reply(result, 502);
}
