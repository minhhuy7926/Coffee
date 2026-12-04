import { getSyncSummary } from './revenue';

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

/** Returns the full set of completed shifts intersecting one Vietnam calendar month. */
export async function getAdminTimekeeping(request: Request, db: D1Database): Promise<Response> {
  const month = new URL(request.url).searchParams.get('month') ?? '';
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
    return response({ error: 'INVALID_MONTH' }, 400);
  }
  const [year, monthNumber] = month.split('-').map(Number);
  const offset = 7 * 60 * 60 * 1000;
  const start = new Date(Date.UTC(year, monthNumber - 1, 1) - offset).toISOString();
  const end = new Date(Date.UTC(year, monthNumber, 1) - offset).toISOString();
  const [result, sync] = await Promise.all([
    db.prepare(
      `SELECT shift_id, device_id, shift_code, shift_type, status,
              opened_by_staff_id, opened_by_name_snapshot,
              current_staff_id, current_staff_name_snapshot,
              closed_by_staff_id, closed_by_name_snapshot,
              opened_at, closed_at, handovers_json
         FROM shift_summaries
        WHERE status = 'SHIFT_CLOSED'
          AND julianday(closed_at) > julianday(?1)
          AND julianday(opened_at) < julianday(?2)
        ORDER BY opened_at ASC LIMIT 1001`,
    ).bind(start, end).all<Record<string, unknown>>(),
    getSyncSummary(db),
  ]);
  if (result.results.length > 1000) {
    return response({ error: 'REPORT_TOO_LARGE', message: 'Quá 1.000 ca trong tháng; cần xuất theo trang.' }, 409);
  }
  const shifts: Record<string, unknown>[] = [];
  for (const row of result.results) {
    let handovers: unknown[];
    try {
      const parsed = JSON.parse(String(row.handovers_json ?? '[]'));
      if (!Array.isArray(parsed)) throw new Error('Invalid handover list');
      handovers = parsed;
    } catch {
      return response({ error: 'INVALID_HANDOVER_HISTORY', shift_id: row.shift_id }, 409);
    }
    const { handovers_json: _raw, ...fields } = row;
    void _raw;
    shifts.push({ ...fields, handovers });
  }
  return response({ month, shifts, sync, complete: true });
}
