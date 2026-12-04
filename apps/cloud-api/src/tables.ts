export interface DiningTableRow {
  table_id: string;
  table_code: string;
  name: string;
  sort_order: number;
  is_active: number;
  updated_at_epoch: number;
}

export interface DiningTableDto {
  table_id: string;
  table_code: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  updated_at_epoch: number;
}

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

function toDto(row: DiningTableRow): DiningTableDto {
  return {
    table_id: row.table_id,
    table_code: row.table_code,
    name: row.name,
    sort_order: row.sort_order,
    is_active: row.is_active === 1,
    updated_at_epoch: row.updated_at_epoch,
  };
}

async function listAllTables(db: D1Database): Promise<{ tables: DiningTableDto[]; updated_at_epoch: number }> {
  const result = await db
    .prepare(
      `SELECT table_id, table_code, name, sort_order, is_active, updated_at_epoch
         FROM dining_tables
        ORDER BY sort_order ASC, table_code ASC`,
    )
    .all<DiningTableRow>();
  const tables = result.results.map(toDto);
  const updatedAtEpoch = tables.reduce((max, t) => Math.max(max, t.updated_at_epoch), 0);
  return { tables, updated_at_epoch: updatedAtEpoch };
}

export async function getAdminTables(db: D1Database): Promise<Response> {
  return reply(await listAllTables(db));
}

export async function getDeviceTables(db: D1Database): Promise<Response> {
  return reply(await listAllTables(db));
}

export async function upsertAdminTable(
  request: Request,
  db: D1Database,
  existingTableId?: string,
): Promise<Response> {
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return reply({ error: "INVALID_BODY" }, 400);
  }
  if (raw.length > 4096) {
    return reply({ error: "BODY_TOO_LARGE" }, 413);
  }
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return reply({ error: "INVALID_TABLE_PAYLOAD" }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return reply({ error: "INVALID_JSON" }, 400);
  }

  const rawCode = typeof body.table_code === "string" ? body.table_code.trim().toUpperCase() : "";
  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  const sortOrder = body.sort_order === undefined ? 0 : body.sort_order;
  const isActive = body.is_active === undefined ? true : body.is_active;

  if (
    !/^[A-Z0-9_-]{1,32}$/.test(rawCode) ||
    rawName.length < 1 ||
    rawName.length > 60 ||
    typeof sortOrder !== "number" ||
    !Number.isSafeInteger(sortOrder) ||
    sortOrder < 0 ||
    sortOrder > 10_000 ||
    typeof isActive !== "boolean"
  ) {
    return reply(
      {
        error: "INVALID_TABLE_PAYLOAD",
        message: "Mã bàn (A-Z, 0-9, '-', '_'), tên bàn (1–60 ký tự), thứ tự (>= 0) và trạng thái bật/tắt phải hợp lệ.",
      },
      400,
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const activeInt = isActive ? 1 : 0;

  if (existingTableId) {
    const found = await db
      .prepare("SELECT table_id FROM dining_tables WHERE table_id = ?1")
      .bind(existingTableId)
      .first<{ table_id: string }>();
    if (!found) {
      return reply({ error: "TABLE_NOT_FOUND" }, 404);
    }
    const conflict = await db
      .prepare("SELECT table_id FROM dining_tables WHERE table_code = ?1 AND table_id != ?2")
      .bind(rawCode, existingTableId)
      .first<{ table_id: string }>();
    if (conflict) {
      return reply({ error: "DUPLICATE_TABLE_CODE", message: `Mã bàn "${rawCode}" đã tồn tại.` }, 409);
    }
    await db
      .prepare(
        `UPDATE dining_tables
            SET table_code = ?2, name = ?3, sort_order = ?4, is_active = ?5, updated_at_epoch = ?6
          WHERE table_id = ?1`,
      )
      .bind(existingTableId, rawCode, rawName, sortOrder, activeInt, now)
      .run();
    return reply({
      table: {
        table_id: existingTableId,
        table_code: rawCode,
        name: rawName,
        sort_order: sortOrder,
        is_active: isActive,
        updated_at_epoch: now,
      },
    });
  }

  const conflict = await db
    .prepare("SELECT table_id FROM dining_tables WHERE table_code = ?1")
    .bind(rawCode)
    .first<{ table_id: string }>();
  if (conflict) {
    return reply({ error: "DUPLICATE_TABLE_CODE", message: `Mã bàn "${rawCode}" đã tồn tại.` }, 409);
  }
  const tableId = `tbl_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  await db
    .prepare(
      `INSERT INTO dining_tables (table_id, table_code, name, sort_order, is_active, updated_at_epoch)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
    .bind(tableId, rawCode, rawName, sortOrder, activeInt, now)
    .run();

  return reply(
    {
      table: {
        table_id: tableId,
        table_code: rawCode,
        name: rawName,
        sort_order: sortOrder,
        is_active: isActive,
        updated_at_epoch: now,
      },
    },
    201,
  );
}
