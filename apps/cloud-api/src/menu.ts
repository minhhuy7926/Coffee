interface MenuRevisionRow {
  revision: number;
  previous_revision: number;
  changes_json: string;
  payload_hash: string;
}

export async function getMenuRevisions(request: Request, db: D1Database): Promise<Response> {
  const url = new URL(request.url);
  const afterText = url.searchParams.get("after") ?? "0";
  if (!/^\d{1,9}$/.test(afterText)) {
    return new Response(JSON.stringify({ error: "INVALID_REVISION" }), {
      status: 400, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
  const after = Number(afterText);
  const rows = await db.prepare(
    "SELECT revision, previous_revision, changes_json, payload_hash FROM menu_revisions WHERE revision > ?1 ORDER BY revision LIMIT 10",
  ).bind(after).all<MenuRevisionRow>();
  const latest = await db.prepare("SELECT COALESCE(MAX(revision), 0) AS latest_revision FROM menu_revisions")
    .first<{ latest_revision: number }>();
  return new Response(JSON.stringify({ revisions: rows.results, latest_revision: latest?.latest_revision ?? 0 }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
