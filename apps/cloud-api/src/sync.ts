import { hashToken } from "./auth";

interface SyncEvent {
  event_id: string;
  idempotency_key: string;
  payload_hash: string;
  payload_json: string;
  business_date: string;
}

interface StoredEvent {
  event_id: string;
  idempotency_key: string;
  payload_hash: string;
  device_id: string;
}

interface ValidatedEvent extends SyncEvent {
  event_type: string;
  amount_vnd: number;
  order_id?: string;
  order_code?: string;
  snapshot_json?: string;
  service_mode?: string;
  table_id?: string | null;
  table_name_snapshot?: string;
  reference_event_id?: string;
}

const allowedTypes = new Set([
  "CASH_SALE", "QR_SALE", "CASH_REFUND", "QR_REFUND",
  "CASH_IN", "CASH_OUT", "RECONCILIATION_ADJUSTMENT",
]);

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

async function validateEvent(value: unknown, deviceId: string): Promise<ValidatedEvent | null> {
  if (typeof value !== "object" || value === null) return null;
  const event = value as Partial<SyncEvent>;
  if (typeof event.event_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(event.event_id)
    || typeof event.idempotency_key !== "string" || event.idempotency_key.length < 1 || event.idempotency_key.length > 128
    || typeof event.payload_hash !== "string" || !/^[0-9a-f]{64}$/.test(event.payload_hash)
    || typeof event.payload_json !== "string" || event.payload_json.length > 16384
    || typeof event.business_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(event.business_date)) return null;
  if (await hashToken(event.payload_json) !== event.payload_hash) return null;
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(event.payload_json) as Record<string, unknown>; }
  catch { return null; }
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)
    || payload.event_id !== event.event_id
    || (payload.device_id !== undefined && payload.device_id !== deviceId)
    || payload.currency !== "VND"
    || typeof payload.event_type !== "string" || !allowedTypes.has(payload.event_type)
    || typeof payload.amount_vnd !== "number" || !Number.isSafeInteger(payload.amount_vnd)
    || payload.amount_vnd < 0 || payload.amount_vnd > 1000000000) return null;
  // 0 ₫ is only a cash sale whose itemised snapshot is fully discounted (bill paid with loyalty points).
  // QR sales, refunds and cash movements must still carry money.
  const zeroTotal = payload.amount_vnd === 0;
  if (zeroTotal && (payload.event_type !== "CASH_SALE" || payload.order_snapshot === undefined)) return null;
  let orderId: string | undefined;
  let orderCode: string | undefined;
  let snapshotJson: string | undefined;
  let serviceMode = "UNKNOWN";
  let tableId: string | null = null;
  let tableNameSnapshot = "";
  let referenceEventId: string | undefined;
  if (payload.event_type === "CASH_SALE" || payload.event_type === "QR_SALE") {
    if (payload.order_id !== undefined) {
      if (typeof payload.order_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(payload.order_id)) return null;
      orderId = payload.order_id;
      orderCode = orderId;
    }
    if (payload.order_snapshot !== undefined) {
      const snapshot = payload.order_snapshot as Record<string, unknown>;
      if (!orderId || !snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)
        || snapshot.order_id !== orderId || snapshot.status !== "PAID"
        || typeof snapshot.order_code !== "string" || snapshot.order_code.length < 1 || snapshot.order_code.length > 128
        || snapshot.currency !== "VND" || snapshot.total_vnd !== payload.amount_vnd
        || !Number.isSafeInteger(snapshot.subtotal_vnd) || !Number.isSafeInteger(snapshot.discount_vnd)
        || Number(snapshot.subtotal_vnd) - Number(snapshot.discount_vnd) !== payload.amount_vnd
        || !Array.isArray(snapshot.lines) || snapshot.lines.length === 0) return null;
      let sum = 0;
      for (const rawLine of snapshot.lines) {
        const line = rawLine as Record<string, unknown>;
        if (!line || typeof line !== "object" || !Number.isSafeInteger(line.unit_price_snapshot_vnd)
          || !Number.isSafeInteger(line.quantity) || !Number.isSafeInteger(line.line_total_vnd)
          || !Number.isSafeInteger(line.base_price_snapshot_vnd)
          || !Number.isSafeInteger(line.size_adjustment_snapshot_vnd)
          || !Number.isSafeInteger(line.modifier_total_snapshot_vnd)
          || Number(line.quantity) <= 0 || Number(line.unit_price_snapshot_vnd) <= 0
          || Number(line.base_price_snapshot_vnd) + Number(line.size_adjustment_snapshot_vnd)
            + Number(line.modifier_total_snapshot_vnd) !== line.unit_price_snapshot_vnd
          || Number(line.unit_price_snapshot_vnd) * Number(line.quantity) !== line.line_total_vnd) return null;
        if (!Array.isArray(line.modifiers) || line.modifiers.some((item: unknown) => {
          const modifier = item as Record<string, unknown>;
          return !modifier || !Number.isSafeInteger(modifier.price_snapshot_vnd)
            || !Number.isSafeInteger(modifier.quantity) || Number(modifier.quantity) <= 0;
        }) || line.modifiers.reduce((total: number, item: Record<string, number>) =>
          total + item.price_snapshot_vnd * item.quantity, 0) !== line.modifier_total_snapshot_vnd) return null;
        sum += Number(line.line_total_vnd);
      }
      if (sum !== snapshot.subtotal_vnd) return null;
      // loyalty_redeem_vnd (owner decision 2026-12-16) is the part of discount_vnd paid with points.
      // Optional on paid orders (0 ≤ value ≤ discount); required on a 0 ₫ order, where points must pay
      // the whole bill: a promotion plus points reaching 0 ₫ is refused.
      if (snapshot.loyalty_redeem_vnd !== undefined
        && (!Number.isSafeInteger(snapshot.loyalty_redeem_vnd) || Number(snapshot.loyalty_redeem_vnd) < 0
          || Number(snapshot.loyalty_redeem_vnd) > Number(snapshot.discount_vnd))) return null;
      if (zeroTotal && (Number(snapshot.subtotal_vnd) <= 0 || snapshot.discount_vnd !== snapshot.subtotal_vnd
        || snapshot.loyalty_redeem_vnd !== snapshot.subtotal_vnd)) return null;
      if (snapshot.service_mode !== undefined) {
        if (snapshot.service_mode !== "DINE_IN" && snapshot.service_mode !== "TAKEAWAY" && snapshot.service_mode !== "UNKNOWN") return null;
        serviceMode = snapshot.service_mode;
      }
      if (snapshot.table_id !== undefined && snapshot.table_id !== null) {
        if (typeof snapshot.table_id !== "string" || snapshot.table_id.length > 64) return null;
        tableId = snapshot.table_id.trim() || null;
      }
      if (snapshot.table_name_snapshot !== undefined && snapshot.table_name_snapshot !== null) {
        if (typeof snapshot.table_name_snapshot !== "string" || snapshot.table_name_snapshot.length > 80) return null;
        tableNameSnapshot = snapshot.table_name_snapshot.trim();
      }
      if (serviceMode === "DINE_IN" && !tableNameSnapshot) return null;
      if (serviceMode !== "DINE_IN") {
        tableId = null;
        tableNameSnapshot = "";
      }
      orderCode = snapshot.order_code;
      snapshotJson = JSON.stringify(snapshot);
    } else if (payload.service_mode !== undefined) {
      if (payload.service_mode === "DINE_IN" || payload.service_mode === "TAKEAWAY" || payload.service_mode === "UNKNOWN") {
        serviceMode = payload.service_mode;
      }
      if (serviceMode === "DINE_IN") {
        if (typeof payload.table_id === "string" && payload.table_id.trim()) {
          tableId = payload.table_id.trim().slice(0, 64);
        }
        if (typeof payload.table_name_snapshot === "string") {
          tableNameSnapshot = payload.table_name_snapshot.trim().slice(0, 80);
        }
      }
    }
  }
  if ((payload.event_type === "CASH_REFUND" || payload.event_type === "QR_REFUND")
    && payload.order_id !== undefined) {
    if (typeof payload.order_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(payload.order_id)
      || typeof payload.reference_event_id !== "string"
      || !/^[A-Za-z0-9_-]{1,128}$/.test(payload.reference_event_id)) return null;
    orderId = payload.order_id;
    referenceEventId = payload.reference_event_id;
  }
  return { ...event as SyncEvent, event_type: payload.event_type, amount_vnd: payload.amount_vnd,
    order_id: orderId, order_code: orderCode, snapshot_json: snapshotJson,
    service_mode: serviceMode, table_id: tableId, table_name_snapshot: tableNameSnapshot,
    reference_event_id: referenceEventId };
}

async function storeOne(db: D1Database, event: ValidatedEvent, deviceId: string): Promise<{ event_id: string; status: string; payload_hash?: string }> {
  const existing = await db.prepare(
    "SELECT event_id, idempotency_key, payload_hash, device_id FROM processed_events WHERE event_id = ?1 OR idempotency_key = ?2 LIMIT 1",
  ).bind(event.event_id, event.idempotency_key).first<StoredEvent>();
  if (existing) return compareExisting(db, event, deviceId, existing);
  const isRefund = event.event_type === "CASH_REFUND" || event.event_type === "QR_REFUND";
  if (isRefund && event.order_id) {
    const order = await db.prepare("SELECT event_id,total_vnd,refunded_vnd,payment_method FROM synced_orders WHERE order_id=?1")
      .bind(event.order_id).first<{ event_id: string; total_vnd: number; refunded_vnd: number; payment_method: string }>();
    const expectedMethod = event.event_type === "CASH_REFUND" ? "CASH" : "BANK_TRANSFER_QR";
    if (!order || order.event_id !== event.reference_event_id || order.payment_method !== expectedMethod
      || order.refunded_vnd + event.amount_vnd > order.total_vnd) {
      return { event_id: event.event_id, status: "NEEDS_RECONCILIATION" };
    }
  }
  try {
    const statements = [
      db.prepare(
        `INSERT INTO processed_events (event_id, device_id, idempotency_key, payload_hash, payload_json, event_type, amount_vnd, business_date)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      ).bind(event.event_id, deviceId, event.idempotency_key, event.payload_hash, event.payload_json,
        event.event_type, event.amount_vnd, event.business_date),
    ];
    // A 0 ₫ order moves no money: it is recorded as an order, never as a ledger (revenue) entry.
    if (event.amount_vnd > 0) {
      statements.push(db.prepare(
        "INSERT INTO financial_ledger_entries (event_id, event_type, amount_vnd) VALUES (?1, ?2, ?3)",
      ).bind(event.event_id, event.event_type, event.amount_vnd));
    }
    if (event.order_id && !isRefund) {
      statements.push(db.prepare(
        `INSERT INTO synced_orders (order_id, order_code, event_id, device_id, business_date, status,
          payment_method, total_vnd, snapshot_json, service_mode, table_id, table_name_snapshot)
         VALUES (?1,?2,?3,?4,?5,'PAID',?6,?7,?8,?9,?10,?11)`,
      ).bind(event.order_id, event.order_code ?? event.order_id, event.event_id, deviceId,
        event.business_date, event.event_type === "CASH_SALE" ? "CASH" : "BANK_TRANSFER_QR",
        event.amount_vnd, event.snapshot_json ?? null,
        event.service_mode ?? "UNKNOWN", event.table_id ?? null, event.table_name_snapshot ?? ""));
    }
    if (event.order_id && isRefund) {
      statements.push(db.prepare(
        `UPDATE synced_orders SET refunded_vnd=refunded_vnd+?1,
          status=CASE WHEN refunded_vnd+?1=total_vnd THEN 'REFUNDED' ELSE 'PAID' END
         WHERE order_id=?2 AND event_id=?3`,
      ).bind(event.amount_vnd, event.order_id, event.reference_event_id));
    }
    await db.batch(statements);
    return { event_id: event.event_id, status: "ACK_NEW", payload_hash: event.payload_hash };
  } catch {
    // A concurrent request may have won the unique-key race. Read the winner.
    const winner = await db.prepare(
      "SELECT event_id, idempotency_key, payload_hash, device_id FROM processed_events WHERE event_id = ?1 OR idempotency_key = ?2 LIMIT 1",
    ).bind(event.event_id, event.idempotency_key).first<StoredEvent>();
    if (winner) return compareExisting(db, event, deviceId, winner);
    throw new Error("D1_WRITE_FAILED");
  }
}

async function compareExisting(db: D1Database, event: ValidatedEvent, deviceId: string, existing: StoredEvent) {
  if (existing.event_id === event.event_id && existing.idempotency_key === event.idempotency_key
    && existing.payload_hash === event.payload_hash && existing.device_id === deviceId) {
    return { event_id: event.event_id, status: "ACK_DUPLICATE", payload_hash: event.payload_hash };
  }
  const reason = existing.device_id !== deviceId ? "DEVICE_CONFLICT"
    : existing.event_id !== event.event_id ? "IDEMPOTENCY_KEY_CONFLICT" : "EVENT_ID_CONFLICT";
  await db.prepare(
    `INSERT OR IGNORE INTO sync_conflicts
      (conflict_id, incoming_event_id, existing_event_id, device_id, incoming_hash, existing_hash, reason)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  ).bind(crypto.randomUUID(), event.event_id, existing.event_id, deviceId,
    event.payload_hash, existing.payload_hash, reason).run();
  return { event_id: event.event_id, status: "NEEDS_RECONCILIATION" };
}

export async function pushEvents(request: Request, db: D1Database, deviceId: string, faultEnabled: boolean): Promise<Response> {
  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 262144) return reply({ error: "BATCH_TOO_LARGE" }, 413);
    body = JSON.parse(raw);
  } catch { return reply({ error: "INVALID_JSON" }, 400); }
  const events = (body as { events?: unknown })?.events;
  if (!Array.isArray(events) || events.length < 1 || events.length > 20) {
    return reply({ error: "INVALID_BATCH_SIZE" }, 400);
  }
  const validated = await Promise.all(events.map((event) => validateEvent(event, deviceId)));
  if (validated.some((event) => event === null)) return reply({ error: "INVALID_EVENT" }, 400);
  const results = [];
  try {
    for (const event of validated as ValidatedEvent[]) results.push(await storeOne(db, event, deviceId));
  } catch { return reply({ error: "SYNC_UNAVAILABLE", results }, 503); }
  if (faultEnabled && request.headers.get("x-brewpos-test-drop-ack") === "1") {
    return reply({ error: "INJECTED_ACK_LOSS" }, 503);
  }
  return reply({ results }, results.some((result) => result.status === "NEEDS_RECONCILIATION") ? 409 : 200);
}
