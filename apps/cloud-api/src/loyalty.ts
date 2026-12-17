import { authenticate, type Principal } from "./auth";

/**
 * Loyalty by phone number. Points live in an append-only ledger (migration 0017).
 *
 * Invariants enforced here, not trusted from the POS:
 * - EARN needs a synced PAID order and its points are recomputed from the order total and the rule version.
 * - One EARN / REDEEM / REDEEM_REVERSE per order (unique indexes) and one row per idempotency key.
 * - REVERSE needs a synced refund event for the same order and cannot exceed what the refunds justify.
 * - REDEEM and negative ADJUST never take a balance below zero (checked in the same INSERT statement).
 * - With no rule configured, nothing can be earned or redeemed.
 * - Admin sees masked phone numbers; revealing a full number is audited.
 */

const headers = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });
}

function error(code: string, message: string, status: number, extra: Record<string, string> = {}): Response {
  return json({ error: { code, message } }, status, extra);
}

const ENTITY_ID = /^[A-Za-z0-9_-]{8,128}$/;
const ORDER_ID = /^[A-Za-z0-9_-]{1,128}$/;
const DEVICE_KINDS = new Set(["EARN", "REVERSE", "REDEEM", "REDEEM_REVERSE"]);
const MAX_BATCH = 50;

export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 20) return null;
  const compact = raw.replace(/[\s.()-]/g, "");
  let local: string;
  if (/^\+84\d{9}$/.test(compact)) local = `0${compact.slice(3)}`;
  else if (/^84\d{9}$/.test(compact)) local = `0${compact.slice(2)}`;
  else if (/^0\d{9}$/.test(compact)) local = compact;
  else return null;
  if (!/^0[35789]\d{8}$/.test(local)) return null;
  return `+84${local.slice(1)}`;
}

export function maskPhone(e164: string): string {
  const local = `0${e164.slice(3)}`;
  return `${local.slice(0, 2)}•• ••• ${local.slice(-3)}`;
}

interface Rule {
  rule_version: number;
  earn_unit_vnd: number;
  point_value_vnd: number;
  min_redeem_points: number;
  max_redeem_percent: number;
  expiry_months: number;
  created_at_epoch: number;
}

const RULE_COLUMNS = "rule_version, earn_unit_vnd, point_value_vnd, min_redeem_points, max_redeem_percent, expiry_months, created_at_epoch";

async function readBody(request: Request, maxBytes: number): Promise<Record<string, unknown> | null> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return null;
  const raw = await request.text();
  if (raw.length > maxBytes) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function intIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

async function activeRule(db: D1Database): Promise<Rule | null> {
  return db.prepare(`SELECT ${RULE_COLUMNS} FROM loyalty_rules ORDER BY rule_version DESC LIMIT 1`).first<Rule>();
}

async function ruleByVersion(db: D1Database, version: number): Promise<Rule | null> {
  return db.prepare(`SELECT ${RULE_COLUMNS} FROM loyalty_rules WHERE rule_version = ?1`).bind(version).first<Rule>();
}

async function balanceOf(db: D1Database, customerId: string): Promise<number> {
  const row = await db.prepare("SELECT COALESCE(SUM(points), 0) AS balance FROM loyalty_ledger WHERE customer_id = ?1")
    .bind(customerId).first<{ balance: number }>();
  return row?.balance ?? 0;
}

// ---------- Routing ----------

type Handler = (request: Request, db: D1Database, principal: Principal, param?: string) => Promise<Response>;

interface Route { method: "GET" | "POST"; pattern: RegExp; role: "ADMIN" | "DEVICE"; handler: Handler }

const routes: Route[] = [
  { method: "GET", pattern: /^\/api\/v1\/admin\/loyalty\/rules$/, role: "ADMIN", handler: (_r, db) => getRules(db) },
  { method: "POST", pattern: /^\/api\/v1\/admin\/loyalty\/rules$/, role: "ADMIN", handler: postRules },
  { method: "GET", pattern: /^\/api\/v1\/admin\/loyalty\/customers$/, role: "ADMIN", handler: listCustomers },
  { method: "GET", pattern: /^\/api\/v1\/admin\/loyalty\/customers\/([A-Za-z0-9_-]{8,64})$/, role: "ADMIN", handler: customerDetail },
  { method: "POST", pattern: /^\/api\/v1\/admin\/loyalty\/customers\/([A-Za-z0-9_-]{8,64})$/, role: "ADMIN", handler: updateCustomer },
  { method: "POST", pattern: /^\/api\/v1\/admin\/loyalty\/customers\/([A-Za-z0-9_-]{8,64})\/reveal$/, role: "ADMIN", handler: revealPhone },
  { method: "POST", pattern: /^\/api\/v1\/admin\/loyalty\/adjustments$/, role: "ADMIN", handler: adjustPoints },
  { method: "GET", pattern: /^\/api\/v1\/devices\/self\/loyalty\/rules$/, role: "DEVICE", handler: (_r, db) => getRules(db) },
  { method: "GET", pattern: /^\/api\/v1\/devices\/self\/loyalty\/customers$/, role: "DEVICE", handler: deviceLookup },
  { method: "POST", pattern: /^\/api\/v1\/devices\/self\/loyalty\/sync$/, role: "DEVICE", handler: deviceSync },
];

export function isLoyaltyRoute(pathname: string): boolean {
  return pathname.startsWith("/api/v1/admin/loyalty/") || pathname.startsWith("/api/v1/devices/self/loyalty/");
}

export async function handleLoyalty(request: Request, url: URL, db: D1Database): Promise<Response> {
  const matching = routes.filter((route) => route.pattern.test(url.pathname));
  if (matching.length === 0) return error("NOT_FOUND", "Route not found", 404);
  const route = matching.find((candidate) => candidate.method === request.method);
  if (!route) {
    const allow = matching.map((candidate) => candidate.method).join(", ");
    return error("METHOD_NOT_ALLOWED", `Use ${allow}`, 405, { allow });
  }
  try {
    const principal = await authenticate(request, db);
    if (!principal) return error("UNAUTHORIZED", "Authentication required", 401);
    if (principal.role !== route.role) return error("FORBIDDEN", "Access denied", 403);
    const param = route.pattern.exec(url.pathname)?.[1];
    return await route.handler(request, db, principal, param);
  } catch {
    return error("SERVICE_UNAVAILABLE", "Loyalty service unavailable", 503);
  }
}

// ---------- Rules ----------

async function getRules(db: D1Database): Promise<Response> {
  const history = await db.prepare(`SELECT ${RULE_COLUMNS} FROM loyalty_rules ORDER BY rule_version DESC LIMIT 20`).all<Rule>();
  const rows = history.results ?? [];
  return json({ active: rows[0] ?? null, history: rows });
}

async function postRules(request: Request, db: D1Database, principal: Principal): Promise<Response> {
  const body = await readBody(request, 2048);
  if (!body
    || !intIn(body.earn_unit_vnd, 1000, 1_000_000)
    || !intIn(body.point_value_vnd, 1, 100_000)
    || !intIn(body.min_redeem_points, 1, 100_000)
    || !intIn(body.max_redeem_percent, 0, 100)
    || !intIn(body.expiry_months, 0, 60)) {
    return error("INVALID_INPUT", "Rule values are missing or out of range", 400);
  }
  const current = await activeRule(db);
  const version = (current?.rule_version ?? 0) + 1;
  try {
    await db.batch([
      db.prepare(`INSERT INTO loyalty_rules (rule_version, earn_unit_vnd, point_value_vnd, min_redeem_points,
          max_redeem_percent, expiry_months, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
        .bind(version, body.earn_unit_vnd, body.point_value_vnd, body.min_redeem_points,
          body.max_redeem_percent, body.expiry_months, principal.principal_id),
      db.prepare("INSERT INTO loyalty_audit (audit_id, actor_principal, action) VALUES (?1, ?2, 'RULES_CHANGED')")
        .bind(crypto.randomUUID(), principal.principal_id),
    ]);
  } catch {
    return error("RULES_CHANGED_CONCURRENTLY", "Rules were changed at the same time; reload and try again", 409);
  }
  return json({ status: "rules_saved", active: await ruleByVersion(db, version) });
}

// ---------- Admin: customers ----------

async function listCustomers(request: Request, db: D1Database): Promise<Response> {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (q.length > 60) return error("INVALID_INPUT", "Search text is too long", 400);
  const digits = q.replace(/[\s.()-]/g, "");
  let where = "";
  const binds: unknown[] = [];
  if (/^\+?\d{3,12}$/.test(digits)) {
    // "0912…" → "+84912…" prefix; anything else matches inside the number (e.g. last digits).
    const pattern = digits.startsWith("0") ? `+84${digits.slice(1)}%`
      : digits.startsWith("+") ? `${digits}%` : `%${digits}%`;
    where = "WHERE c.phone_e164 LIKE ?1";
    binds.push(pattern);
  } else if (q.length > 0) {
    where = "WHERE c.display_name LIKE ?1 ESCAPE '\\'";
    binds.push(`%${q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
  }
  const rows = await db.prepare(
    `SELECT c.customer_id, c.phone_e164, c.display_name, c.created_at_epoch,
        COALESCE(SUM(l.points), 0) AS balance, MAX(l.created_at_epoch) AS last_activity_epoch,
        COUNT(l.entry_id) AS entry_count
     FROM loyalty_customers c LEFT JOIN loyalty_ledger l ON l.customer_id = c.customer_id
     ${where}
     GROUP BY c.customer_id
     ORDER BY COALESCE(MAX(l.created_at_epoch), c.created_at_epoch) DESC
     LIMIT 50`,
  ).bind(...binds).all<{ customer_id: string; phone_e164: string; display_name: string | null; created_at_epoch: number;
    balance: number; last_activity_epoch: number | null; entry_count: number }>();
  const rule = await activeRule(db);
  return json({
    rules_configured: rule !== null,
    customers: (rows.results ?? []).map((row) => ({
      customer_id: row.customer_id,
      phone_masked: maskPhone(row.phone_e164),
      display_name: row.display_name,
      balance: row.balance,
      entry_count: row.entry_count,
      last_activity_epoch: row.last_activity_epoch ?? row.created_at_epoch,
    })),
  });
}

async function customerDetail(_request: Request, db: D1Database, _principal: Principal, customerId?: string): Promise<Response> {
  const customer = await db.prepare(
    "SELECT customer_id, phone_e164, display_name, marketing_consent, created_at_epoch FROM loyalty_customers WHERE customer_id = ?1",
  ).bind(customerId).first<{ customer_id: string; phone_e164: string; display_name: string | null; marketing_consent: number; created_at_epoch: number }>();
  if (!customer) return error("NOT_FOUND", "Customer not found", 404);
  const totals = await db.prepare(
    `SELECT COALESCE(SUM(points), 0) AS balance,
        COALESCE(SUM(CASE WHEN kind = 'EARN' THEN points END), 0) AS earned,
        COALESCE(-SUM(CASE WHEN kind = 'REDEEM' THEN points END), 0) AS redeemed
     FROM loyalty_ledger WHERE customer_id = ?1`,
  ).bind(customerId).first<{ balance: number; earned: number; redeemed: number }>();
  const ledger = await db.prepare(
    `SELECT entry_id, kind, points, order_id, reason, occurred_at_epoch, created_at_epoch
     FROM loyalty_ledger WHERE customer_id = ?1 ORDER BY created_at_epoch DESC, entry_id DESC LIMIT 100`,
  ).bind(customerId).all();
  const rule = await activeRule(db);
  return json({
    customer: {
      customer_id: customer.customer_id,
      phone_masked: maskPhone(customer.phone_e164),
      display_name: customer.display_name,
      marketing_consent: customer.marketing_consent === 1,
      created_at_epoch: customer.created_at_epoch,
    },
    balance: totals?.balance ?? 0,
    earned: totals?.earned ?? 0,
    redeemed: totals?.redeemed ?? 0,
    balance_value_vnd: rule ? Math.max(0, totals?.balance ?? 0) * rule.point_value_vnd : null,
    ledger: ledger.results ?? [],
  });
}

async function revealPhone(_request: Request, db: D1Database, principal: Principal, customerId?: string): Promise<Response> {
  const customer = await db.prepare("SELECT phone_e164 FROM loyalty_customers WHERE customer_id = ?1")
    .bind(customerId).first<{ phone_e164: string }>();
  if (!customer) return error("NOT_FOUND", "Customer not found", 404);
  await db.prepare("INSERT INTO loyalty_audit (audit_id, actor_principal, action, customer_id) VALUES (?1, ?2, 'PHONE_REVEALED', ?3)")
    .bind(crypto.randomUUID(), principal.principal_id, customerId).run();
  return json({ phone: `0${customer.phone_e164.slice(3)}` });
}

async function updateCustomer(request: Request, db: D1Database, principal: Principal, customerId?: string): Promise<Response> {
  const body = await readBody(request, 1024);
  const name = typeof body?.display_name === "string" ? body.display_name.normalize("NFC").trim() : "";
  const phone = normalizePhone(body?.phone);
  if (!customerId || !body || name.length > 60 || !phone) {
    return error("INVALID_INPUT", "Enter a valid name and phone number", 400);
  }
  const existing = await db.prepare("SELECT customer_id FROM loyalty_customers WHERE customer_id = ?1")
    .bind(customerId).first();
  if (!existing) return error("NOT_FOUND", "Customer not found", 404);
  const duplicate = await db.prepare("SELECT customer_id FROM loyalty_customers WHERE phone_e164 = ?1 AND customer_id != ?2")
    .bind(phone, customerId).first();
  if (duplicate) return error("PHONE_IN_USE", "Phone belongs to another customer", 409);
  const result = await db.prepare("UPDATE loyalty_customers SET display_name = ?2, phone_e164 = ?3 WHERE customer_id = ?1")
    .bind(customerId, name || null, phone).run();
  if ((result.meta.changes ?? 0) !== 1) return error("NOT_FOUND", "Customer not found", 404);
  await db.prepare("INSERT INTO loyalty_audit (audit_id, actor_principal, action, customer_id) VALUES (?1, ?2, 'CUSTOMER_UPDATED', ?3)")
    .bind(crypto.randomUUID(), principal.principal_id, customerId).run();
  return json({ customer: { customer_id: customerId, display_name: name || null, phone_masked: maskPhone(phone) } });
}

async function adjustPoints(request: Request, db: D1Database, principal: Principal): Promise<Response> {
  const body = await readBody(request, 2048);
  const reason = typeof body?.reason === "string" ? body.reason.normalize("NFC").trim() : "";
  if (!body || typeof body.customer_id !== "string" || !ENTITY_ID.test(body.customer_id)
    || !intIn(body.points, -100_000, 100_000) || body.points === 0
    || typeof body.idempotency_key !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(body.idempotency_key)) {
    return error("INVALID_INPUT", "customer_id, non-zero points and idempotency_key are required", 400);
  }
  if (reason.length < 5 || reason.length > 200) return error("REASON_REQUIRED", "A reason of 5–200 characters is required", 400);
  const exists = await db.prepare("SELECT 1 AS ok FROM loyalty_customers WHERE customer_id = ?1").bind(body.customer_id).first();
  if (!exists) return error("NOT_FOUND", "Customer not found", 404);
  const key = `ADJUST:${body.idempotency_key}`;
  const entryId = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  let inserted = 0;
  try {
    const results = await db.batch([
      db.prepare(
        `INSERT INTO loyalty_ledger (entry_id, customer_id, kind, points, idempotency_key, reason, actor_principal, occurred_at_epoch)
         SELECT ?1, ?2, 'ADJUST', ?3, ?4, ?5, ?6, ?7
         WHERE ?3 > 0 OR (SELECT COALESCE(SUM(points), 0) FROM loyalty_ledger WHERE customer_id = ?2) + ?3 >= 0`,
      ).bind(entryId, body.customer_id, body.points, key, reason, principal.principal_id, now),
      db.prepare(
        `INSERT INTO loyalty_audit (audit_id, actor_principal, action, customer_id)
         SELECT ?1, ?2, 'POINTS_ADJUSTED', ?3 WHERE EXISTS (SELECT 1 FROM loyalty_ledger WHERE entry_id = ?4)`,
      ).bind(crypto.randomUUID(), principal.principal_id, body.customer_id, entryId),
    ]);
    inserted = results[0].meta.changes ?? 0;
  } catch {
    const prior = await db.prepare("SELECT customer_id, points FROM loyalty_ledger WHERE idempotency_key = ?1")
      .bind(key).first<{ customer_id: string; points: number }>();
    if (prior && prior.customer_id === body.customer_id && prior.points === body.points) {
      return json({ status: "duplicate", balance: await balanceOf(db, body.customer_id) });
    }
    return error("IDEMPOTENCY_KEY_CONFLICT", "This adjustment key was already used for a different change", 409);
  }
  if (inserted !== 1) return error("INSUFFICIENT_BALANCE", "The adjustment would make the balance negative", 422);
  return json({ status: "adjusted", balance: await balanceOf(db, body.customer_id) });
}

// ---------- Device (POS) ----------

async function deviceLookup(request: Request, db: D1Database): Promise<Response> {
  const phone = normalizePhone(new URL(request.url).searchParams.get("phone"));
  if (!phone) return error("INVALID_PHONE", "Enter a Vietnamese mobile number (10 digits)", 400);
  const customer = await db.prepare("SELECT customer_id, display_name FROM loyalty_customers WHERE phone_e164 = ?1")
    .bind(phone).first<{ customer_id: string; display_name: string | null }>();
  if (!customer) return json({ found: false });
  return json({
    found: true,
    customer_id: customer.customer_id,
    display_name: customer.display_name,
    phone_masked: maskPhone(phone),
    balance: await balanceOf(db, customer.customer_id),
  });
}

interface CustomerInput { customer_id: string; phone_e164: string; display_name: string | null }
interface EntryInput {
  entry_id: string; customer_id: string; kind: string; points: number; order_id: string;
  reference_id: string | null; idempotency_key: string; rule_version: number | null; occurred_at_epoch: number;
}
type Result = { id: string; status: string; code?: string; existing_customer_id?: string; balance?: number };

function parseCustomer(raw: unknown): CustomerInput | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const phone = normalizePhone(value.phone);
  if (typeof value.customer_id !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(value.customer_id) || !phone) return null;
  let name: string | null = null;
  if (value.display_name !== undefined && value.display_name !== null) {
    if (typeof value.display_name !== "string") return null;
    const trimmed = value.display_name.normalize("NFC").trim();
    if (trimmed.length > 60) return null;
    name = trimmed || null;
  }
  return { customer_id: value.customer_id, phone_e164: phone, display_name: name };
}

function parseEntry(raw: unknown): EntryInput | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.entry_id !== "string" || !ENTITY_ID.test(v.entry_id)
    || typeof v.customer_id !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(v.customer_id)
    || typeof v.kind !== "string" || !DEVICE_KINDS.has(v.kind)
    || !intIn(v.points, -1_000_000, 1_000_000) || v.points === 0
    || typeof v.order_id !== "string" || !ORDER_ID.test(v.order_id)
    || typeof v.idempotency_key !== "string"
    || !intIn(v.occurred_at_epoch, 1_600_000_000, 4_000_000_000)) return null;
  const needsReference = v.kind === "REVERSE" || v.kind === "REDEEM_REVERSE";
  const reference = typeof v.reference_id === "string" && ORDER_ID.test(v.reference_id) ? v.reference_id : null;
  if (needsReference !== (reference !== null)) return null;
  const ruleVersion = v.rule_version === undefined || v.rule_version === null ? null
    : intIn(v.rule_version, 1, 1_000_000) ? v.rule_version : undefined;
  if (ruleVersion === undefined) return null;
  // The key is derived, never free-form: a resent event can only ever map to the same ledger row.
  const expectedKey = `${v.kind}:${needsReference ? reference : v.order_id}`;
  if (v.idempotency_key !== expectedKey) return null;
  return { entry_id: v.entry_id, customer_id: v.customer_id, kind: v.kind, points: v.points, order_id: v.order_id,
    reference_id: reference, idempotency_key: v.idempotency_key, rule_version: ruleVersion, occurred_at_epoch: v.occurred_at_epoch };
}

async function storeCustomer(db: D1Database, input: CustomerInput, deviceId: string): Promise<Result> {
  const read = () => db.prepare(
    "SELECT customer_id, phone_e164 FROM loyalty_customers WHERE customer_id = ?1 OR phone_e164 = ?2",
  ).bind(input.customer_id, input.phone_e164).all<{ customer_id: string; phone_e164: string }>();
  const classify = (rows: { customer_id: string; phone_e164: string }[]): Result | null => {
    const same = rows.find((row) => row.customer_id === input.customer_id);
    if (same) {
      return same.phone_e164 === input.phone_e164
        ? { id: input.customer_id, status: "ACK_DUPLICATE" }
        : { id: input.customer_id, status: "NEEDS_RECONCILIATION", code: "CUSTOMER_ID_CONFLICT" };
    }
    const byPhone = rows.find((row) => row.phone_e164 === input.phone_e164);
    if (byPhone) {
      return { id: input.customer_id, status: "NEEDS_RECONCILIATION", code: "PHONE_ALREADY_REGISTERED",
        existing_customer_id: byPhone.customer_id };
    }
    return null;
  };
  const before = classify((await read()).results ?? []);
  if (before) return before;
  try {
    await db.prepare("INSERT INTO loyalty_customers (customer_id, phone_e164, display_name, created_by) VALUES (?1, ?2, ?3, ?4)")
      .bind(input.customer_id, input.phone_e164, input.display_name, deviceId).run();
    return { id: input.customer_id, status: "ACK_NEW" };
  } catch {
    return classify((await read()).results ?? []) ?? { id: input.customer_id, status: "REJECTED", code: "CUSTOMER_WRITE_FAILED" };
  }
}

async function compareExistingEntry(db: D1Database, entry: EntryInput): Promise<Result | null> {
  const prior = await db.prepare(
    "SELECT entry_id, customer_id, kind, points, order_id FROM loyalty_ledger WHERE idempotency_key = ?1 OR entry_id = ?2 LIMIT 1",
  ).bind(entry.idempotency_key, entry.entry_id).first<{ entry_id: string; customer_id: string; kind: string; points: number; order_id: string }>();
  if (!prior) return null;
  if (prior.entry_id === entry.entry_id && prior.customer_id === entry.customer_id && prior.kind === entry.kind
    && prior.points === entry.points && prior.order_id === entry.order_id) {
    return { id: entry.entry_id, status: "ACK_DUPLICATE" };
  }
  return { id: entry.entry_id, status: "NEEDS_RECONCILIATION", code: "ENTRY_CONFLICT" };
}

async function validateAgainstFacts(db: D1Database, entry: EntryInput): Promise<Result | null> {
  const reject = (code: string, status = "REJECTED"): Result => ({ id: entry.entry_id, status, code });
  const customer = await db.prepare("SELECT 1 AS ok FROM loyalty_customers WHERE customer_id = ?1").bind(entry.customer_id).first();
  if (!customer) return reject("UNKNOWN_CUSTOMER");

  if (entry.kind === "EARN" || entry.kind === "REDEEM") {
    if (entry.rule_version === null) return reject("RULE_VERSION_REQUIRED");
    const rule = await ruleByVersion(db, entry.rule_version);
    if (!rule) return reject((await activeRule(db)) ? "UNKNOWN_RULE_VERSION" : "RULES_NOT_CONFIGURED");
    if (entry.kind === "EARN") {
      const order = await db.prepare("SELECT total_vnd FROM synced_orders WHERE order_id = ?1 AND status IN ('PAID', 'REFUNDED')")
        .bind(entry.order_id).first<{ total_vnd: number }>();
      // A pending QR, failed or cancelled order never reaches synced_orders, so it can never earn.
      if (!order) return reject("ORDER_NOT_SYNCED", "PENDING_ORDER");
      const expected = Math.floor(order.total_vnd / rule.earn_unit_vnd);
      if (expected <= 0) return reject("NOTHING_TO_EARN");
      if (entry.points !== expected) return reject("POINTS_MISMATCH");
    } else {
      if (-entry.points < rule.min_redeem_points) return reject("BELOW_MIN_REDEEM");
      // When the synced bill states how much was paid with points, the redemption must match it exactly
      // (a 0 ₫ order always states it). Bills without the field (older POS builds) keep the previous rules.
      const order = await db.prepare(
        `SELECT total_vnd, json_extract(snapshot_json, '$.loyalty_redeem_vnd') AS redeem_vnd
         FROM synced_orders WHERE order_id = ?1`,
      ).bind(entry.order_id).first<{ total_vnd: number; redeem_vnd: number | null }>();
      if (!order) return reject("ORDER_NOT_SYNCED", "PENDING_ORDER");
      if (order.redeem_vnd !== null && -entry.points * rule.point_value_vnd !== order.redeem_vnd) {
        return reject("REDEEM_VALUE_MISMATCH");
      }
    }
    return null;
  }

  if (entry.kind === "REVERSE") {
    if (entry.points >= 0) return reject("POINTS_SIGN");
    const refund = await db.prepare(
      `SELECT 1 AS ok FROM processed_events WHERE event_id = ?1 AND event_type IN ('CASH_REFUND', 'QR_REFUND')
         AND json_extract(payload_json, '$.order_id') = ?2`,
    ).bind(entry.reference_id, entry.order_id).first();
    const order = await db.prepare("SELECT total_vnd, refunded_vnd FROM synced_orders WHERE order_id = ?1")
      .bind(entry.order_id).first<{ total_vnd: number; refunded_vnd: number }>();
    if (!refund || !order) return reject("REFUND_NOT_SYNCED", "PENDING_ORDER");
    const earned = await db.prepare(
      `SELECT e.points AS earned, e.rule_version AS rule_version,
          COALESCE((SELECT -SUM(r.points) FROM loyalty_ledger r WHERE r.order_id = ?1 AND r.kind = 'REVERSE'), 0) AS reversed
       FROM loyalty_ledger e WHERE e.order_id = ?1 AND e.kind = 'EARN' AND e.customer_id = ?2`,
    ).bind(entry.order_id, entry.customer_id).first<{ earned: number; rule_version: number; reversed: number }>();
    if (!earned) return reject("NO_EARN_FOR_ORDER");
    const rule = await ruleByVersion(db, earned.rule_version);
    if (!rule) return reject("UNKNOWN_RULE_VERSION");
    const keep = Math.floor((order.total_vnd - order.refunded_vnd) / rule.earn_unit_vnd);
    const allowedTotal = Math.max(0, earned.earned - keep);
    if (earned.reversed - entry.points > allowedTotal) return reject("REVERSE_EXCEEDS_REFUND");
    return null;
  }

  // REDEEM_REVERSE: give back exactly the points spent on this order, once.
  const redeem = await db.prepare(
    "SELECT points FROM loyalty_ledger WHERE order_id = ?1 AND kind = 'REDEEM' AND customer_id = ?2",
  ).bind(entry.order_id, entry.customer_id).first<{ points: number }>();
  if (!redeem) return reject("NO_REDEEM_FOR_ORDER");
  if (entry.points !== -redeem.points) return reject("POINTS_MISMATCH");
  return null;
}

async function storeEntry(db: D1Database, entry: EntryInput, deviceId: string): Promise<Result> {
  const existing = await compareExistingEntry(db, entry);
  if (existing) return existing;
  const invalid = await validateAgainstFacts(db, entry);
  if (invalid) return invalid;
  const guardBalance = entry.kind === "REDEEM" ? 1 : 0;
  try {
    const result = await db.prepare(
      `INSERT INTO loyalty_ledger (entry_id, customer_id, kind, points, order_id, reference_id, idempotency_key,
          rule_version, actor_principal, occurred_at_epoch)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
       WHERE ?11 = 0 OR (SELECT COALESCE(SUM(points), 0) FROM loyalty_ledger WHERE customer_id = ?2) + ?4 >= 0`,
    ).bind(entry.entry_id, entry.customer_id, entry.kind, entry.points, entry.order_id, entry.reference_id,
      entry.idempotency_key, entry.rule_version, deviceId, entry.occurred_at_epoch, guardBalance).run();
    if ((result.meta.changes ?? 0) !== 1) {
      return { id: entry.entry_id, status: "NEEDS_RECONCILIATION", code: "INSUFFICIENT_BALANCE" };
    }
    return { id: entry.entry_id, status: "ACK_NEW", balance: await balanceOf(db, entry.customer_id) };
  } catch {
    // Lost a race on a unique key (same key, or a second EARN/REDEEM for the order).
    return (await compareExistingEntry(db, entry))
      ?? { id: entry.entry_id, status: "NEEDS_RECONCILIATION", code: "ORDER_ALREADY_HAS_ENTRY" };
  }
}

async function deviceSync(request: Request, db: D1Database, principal: Principal): Promise<Response> {
  const body = await readBody(request, 65_536);
  if (!body) return error("INVALID_JSON", "Body must be a JSON object", 400);
  if (body.balance_customer_ids !== undefined) {
    const ids = body.balance_customer_ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_BATCH
      || ids.some((id) => typeof id !== "string" || !ENTITY_ID.test(id))
      || body.customers !== undefined || body.entries !== undefined) {
      return error("INVALID_BATCH_SIZE", "Expected 1–50 customer IDs for balance sync", 400);
    }
    const placeholders = ids.map(() => "?").join(",");
    const rows = await db.prepare(
      `SELECT c.customer_id, c.phone_e164, c.display_name, COALESCE(SUM(l.points), 0) AS balance
       FROM loyalty_customers c LEFT JOIN loyalty_ledger l ON l.customer_id = c.customer_id
       WHERE c.customer_id IN (${placeholders}) GROUP BY c.customer_id`,
    ).bind(...ids).all();
    return json({ balances: rows.results });
  }
  const rawCustomers = body.customers ?? [];
  const rawEntries = body.entries ?? [];
  if (!Array.isArray(rawCustomers) || !Array.isArray(rawEntries)
    || rawCustomers.length + rawEntries.length < 1 || rawCustomers.length + rawEntries.length > MAX_BATCH) {
    return error("INVALID_BATCH_SIZE", `Send 1–${MAX_BATCH} items`, 400);
  }
  const customers = rawCustomers.map(parseCustomer);
  const entries = rawEntries.map(parseEntry);
  if (customers.some((item) => item === null) || entries.some((item) => item === null)) {
    return error("INVALID_ITEM", "One or more items are malformed", 400);
  }
  const customerResults: Result[] = [];
  for (const customer of customers as CustomerInput[]) customerResults.push(await storeCustomer(db, customer, principal.principal_id));
  const entryResults: Result[] = [];
  for (const entry of entries as EntryInput[]) entryResults.push(await storeEntry(db, entry, principal.principal_id));
  const conflict = [...customerResults, ...entryResults].some((result) => result.status === "NEEDS_RECONCILIATION");
  return json({ customers: customerResults, entries: entryResults }, conflict ? 409 : 200);
}
