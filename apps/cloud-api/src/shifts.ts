import { getSyncSummary } from "./revenue";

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

const MAX_SHIFT_BODY_BYTES = 131_072;
const MAX_HANDOVERS_JSON_BYTES = 98_304;
const utf8Encoder = new TextEncoder();

function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength;
}

type ValidatedHandovers =
  | { ok: true; json: string; count: number }
  | { ok: false; status: number; body: Record<string, unknown> };

function validateAndSerializeHandovers(rawHandovers: unknown): ValidatedHandovers {
  if (rawHandovers === undefined || rawHandovers === null) {
    return { ok: true, json: "[]", count: 0 };
  }
  if (!Array.isArray(rawHandovers)) {
    return {
      ok: false,
      status: 400,
      body: { error: "INVALID_HANDOVERS", message: "handovers phải là mảng JSON hợp lệ." },
    };
  }

  const normalized: Record<string, unknown>[] = [];
  for (let idx = 0; idx < rawHandovers.length; idx += 1) {
    const item = rawHandovers[idx];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return {
        ok: false,
        status: 400,
        body: {
          error: "INVALID_HANDOVERS",
          message: `Bản ghi bàn giao thứ ${idx + 1} không hợp lệ.`,
        },
      };
    }
    const h = item as Record<string, unknown>;
    const toStaffId = typeof h.to_staff_id === "string" ? h.to_staff_id.trim() : "";
    const handedOverAt =
      typeof h.handed_over_at === "string" && h.handed_over_at.trim()
        ? h.handed_over_at.trim()
        : typeof h.created_at === "string" && h.created_at.trim()
          ? h.created_at.trim()
          : "";
    if (!toStaffId || toStaffId.length > 160 || !handedOverAt || handedOverAt.length > 64) {
      return {
        ok: false,
        status: 400,
        body: {
          error: "INVALID_HANDOVERS",
          message: `Bản ghi bàn giao thứ ${idx + 1} thiếu to_staff_id hoặc handed_over_at.`,
        },
      };
    }

    normalized.push({
      handover_id:
        typeof h.handover_id === "string" && h.handover_id.trim()
          ? h.handover_id.trim().slice(0, 128)
          : undefined,
      from_staff_id:
        typeof h.from_staff_id === "string" && h.from_staff_id.trim()
          ? h.from_staff_id.trim().slice(0, 160)
          : null,
      from_staff_name_snapshot:
        typeof h.from_staff_name_snapshot === "string"
          ? h.from_staff_name_snapshot.trim().slice(0, 160)
          : "",
      to_staff_id: toStaffId,
      to_staff_name_snapshot:
        typeof h.to_staff_name_snapshot === "string"
          ? h.to_staff_name_snapshot.trim().slice(0, 160)
          : "",
      expected_cash_vnd:
        typeof h.expected_cash_vnd === "number" && Number.isSafeInteger(h.expected_cash_vnd)
          ? h.expected_cash_vnd
          : undefined,
      counted_cash_vnd:
        typeof h.counted_cash_vnd === "number" && Number.isSafeInteger(h.counted_cash_vnd)
          ? h.counted_cash_vnd
          : undefined,
      variance_vnd:
        typeof h.variance_vnd === "number" && Number.isSafeInteger(h.variance_vnd)
          ? h.variance_vnd
          : undefined,
      note: typeof h.note === "string" ? h.note.trim().slice(0, 240) : "",
      needs_admin_review:
        typeof h.needs_admin_review === "boolean" ? h.needs_admin_review : undefined,
      handed_over_at: handedOverAt,
    });
  }

  // Never truncate/drop handovers silently: reject explicitly with 413 if serialized JSON exceeds limit.
  const encoded = JSON.stringify(normalized);
  const actualBytes = utf8ByteLength(encoded);
  if (actualBytes > MAX_HANDOVERS_JSON_BYTES) {
    return {
      ok: false,
      status: 413,
      body: {
        error: "HANDOVERS_TOO_LARGE",
        max_bytes: MAX_HANDOVERS_JSON_BYTES,
        actual_bytes: actualBytes,
      },
    };
  }
  return { ok: true, json: encoded, count: normalized.length };
}

export async function upsertDeviceShiftSummary(
  request: Request,
  db: D1Database,
  deviceId: string,
): Promise<Response> {
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return reply({ error: "INVALID_BODY" }, 400);
  }
  const rawBytes = utf8ByteLength(raw);
  if (rawBytes > MAX_SHIFT_BODY_BYTES) {
    return reply(
      { error: "BODY_TOO_LARGE", max_bytes: MAX_SHIFT_BODY_BYTES, actual_bytes: rawBytes },
      413,
    );
  }
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return reply({ error: "INVALID_SHIFT_PAYLOAD" }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: "INVALID_JSON" }, 400);
  }

  const shiftId = typeof body.shift_id === "string" ? body.shift_id.trim() : "";
  const status = body.status === "SHIFT_OPEN" || body.status === "SHIFT_CLOSED" ? body.status : "";
  const shiftType =
    body.shift_type === "SANG" ||
    body.shift_type === "CHIEU" ||
    body.shift_type === "TOI" ||
    body.shift_type === "KHAC"
      ? body.shift_type
      : "KHAC";
  const openingFloat = body.opening_float_vnd;
  const openedAt = typeof body.opened_at === "string" ? body.opened_at.trim() : "";
  if (
    !shiftId ||
    shiftId.length > 128 ||
    !status ||
    !openedAt ||
    typeof openingFloat !== "number" ||
    !Number.isSafeInteger(openingFloat) ||
    openingFloat < 0
  ) {
    return reply({ error: "INVALID_SHIFT_PAYLOAD" }, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  const intOr = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isSafeInteger(v) ? v : fallback;
  const intOrNull = (v: unknown) =>
    typeof v === "number" && Number.isSafeInteger(v) ? v : null;
  const strOrNull = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 160) : null);
  const strOrEmpty = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 240) : "");
  const validatedHandovers = validateAndSerializeHandovers(body.handovers);
  if (!validatedHandovers.ok) {
    return reply(validatedHandovers.body, validatedHandovers.status);
  }
  const handoversJson = validatedHandovers.json;

  const runResult = await db
    .prepare(
      `INSERT INTO shift_summaries (
        shift_id, device_id, shift_code, shift_type, planned_start_hm, planned_end_hm,
        crosses_midnight, status, opened_by_staff_id, opened_by_name_snapshot,
        current_staff_id, current_staff_name_snapshot, closed_by_staff_id, closed_by_name_snapshot,
        opening_float_vnd, reference_handover_vnd, opening_variance_vnd, opening_note,
        expected_cash_vnd, counted_cash_vnd, closing_variance_vnd, closing_note,
        confirmed_qr_vnd, needs_admin_review, handovers_json, opened_at, closed_at, synced_at_epoch
      ) VALUES (
        ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
        ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28
      )
      ON CONFLICT(shift_id) DO UPDATE SET
        status = excluded.status,
        current_staff_id = excluded.current_staff_id,
        current_staff_name_snapshot = excluded.current_staff_name_snapshot,
        closed_by_staff_id = excluded.closed_by_staff_id,
        closed_by_name_snapshot = excluded.closed_by_name_snapshot,
        expected_cash_vnd = excluded.expected_cash_vnd,
        counted_cash_vnd = excluded.counted_cash_vnd,
        closing_variance_vnd = excluded.closing_variance_vnd,
        closing_note = excluded.closing_note,
        confirmed_qr_vnd = excluded.confirmed_qr_vnd,
        needs_admin_review = excluded.needs_admin_review,
        handovers_json = excluded.handovers_json,
        closed_at = excluded.closed_at,
        synced_at_epoch = excluded.synced_at_epoch
      WHERE shift_summaries.device_id = excluded.device_id
        AND NOT (shift_summaries.status = 'SHIFT_CLOSED' AND excluded.status = 'SHIFT_OPEN')`,
    )
    .bind(
      shiftId,
      deviceId,
      strOrEmpty(body.shift_code),
      shiftType,
      strOrNull(body.planned_start_hm),
      strOrNull(body.planned_end_hm),
      body.crosses_midnight ? 1 : 0,
      status,
      strOrNull(body.opened_by_staff_id),
      strOrNull(body.opened_by_name_snapshot),
      strOrNull(body.current_staff_id),
      strOrNull(body.current_staff_name_snapshot),
      strOrNull(body.closed_by_staff_id),
      strOrNull(body.closed_by_name_snapshot),
      openingFloat,
      intOrNull(body.reference_handover_vnd),
      intOr(body.opening_variance_vnd, 0),
      strOrEmpty(body.opening_note),
      intOr(body.expected_cash_vnd, openingFloat),
      intOrNull(body.counted_cash_vnd),
      intOrNull(body.closing_variance_vnd),
      strOrEmpty(body.closing_note),
      Math.max(0, intOr(body.confirmed_qr_vnd, 0)),
      body.needs_admin_review ? 1 : 0,
      handoversJson,
      openedAt,
      strOrNull(body.closed_at),
      now,
    )
    .run();

  if (Number(runResult.meta?.changes ?? 0) === 0) {
    const existing = await db.prepare(
      'SELECT device_id, status FROM shift_summaries WHERE shift_id = ?1',
    ).bind(shiftId).first<{ device_id: string; status: string }>();
    if (existing?.device_id && existing.device_id !== deviceId) {
      return reply({ error: 'SHIFT_DEVICE_CONFLICT', shift_id: shiftId }, 409);
    }
  }
  const ignoredStaleOpen = status === "SHIFT_OPEN" && Number(runResult.meta?.changes ?? 0) === 0;
  return reply({
    status: "recorded",
    shift_id: shiftId,
    handover_count: validatedHandovers.count,
    synced_at_epoch: now,
    ...(ignoredStaleOpen ? { ignored_stale_open: true } : {}),
  });
}

export async function getAdminShifts(db: D1Database): Promise<Response> {
  const [shiftsResult, sync] = await Promise.all([
    db
      .prepare(
        `SELECT shift_id, device_id, shift_code, shift_type, planned_start_hm, planned_end_hm,
                crosses_midnight, status, opened_by_staff_id, opened_by_name_snapshot,
                current_staff_id, current_staff_name_snapshot, closed_by_staff_id, closed_by_name_snapshot,
                opening_float_vnd, reference_handover_vnd, opening_variance_vnd, opening_note,
                expected_cash_vnd, counted_cash_vnd, closing_variance_vnd, closing_note,
                confirmed_qr_vnd, needs_admin_review, handovers_json, opened_at, closed_at, synced_at_epoch
           FROM shift_summaries
          ORDER BY opened_at DESC
          LIMIT 100`,
      )
      .all<Record<string, unknown>>(),
    getSyncSummary(db),
  ]);

  const shifts = shiftsResult.results.map((row) => {
    let handovers: unknown[] = [];
    try {
      handovers = JSON.parse(String(row.handovers_json ?? "[]")) as unknown[];
    } catch {
      handovers = [];
    }
    return {
      ...row,
      status: String(row.status ?? ""),
      crosses_midnight: row.crosses_midnight === 1,
      needs_admin_review: row.needs_admin_review === 1,
      handovers,
    };
  });

  const openShift = shifts.find((s) => s.status === "SHIFT_OPEN") ?? null;
  const reviewPendingCount = shifts.filter((s) => s.needs_admin_review).length;

  return reply({
    open_shift: openShift,
    review_pending_count: reviewPendingCount,
    shifts,
    sync,
    role_boundary_note:
      "Tài khoản Quản trị Web Admin dùng Bearer Token quản trị riêng của Cloud API để xem toàn bộ cửa hàng; tài khoản Nhân viên tại quầy POS chỉ lưu cục bộ trong SQLite và không được phép xem lương của nhân viên khác.",
  });
}
