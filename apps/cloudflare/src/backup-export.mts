// Read-only export of the whole D1 database for the nightly NAS backup (docs/operations/CLOUDFLARE.md#backups).
//
//   GET /_mn-backup/schema                      JSON: the CREATE statements of every table and index
//   GET /_mn-backup/tables                      text: one "table<TAB>rows<TAB>column,column,..." line per table
//   GET /_mn-backup/rows?table=T&after=ROWID    NDJSON: up to 500 rows after ROWID, each [rowid, [values...]]
//
// Every request needs `Authorization: Bearer <BACKUP_EXPORT_TOKEN>`. Without that Worker secret the paths do not
// exist. Values come from SQLite's json_array, so integers keep every digit. Pages are small to stay within the Free
// plan's 10 ms CPU per request; the NAS job checks that the row counts match across pages.

const pageSize = 500;
// json_array is called with at most this many arguments; wider tables are split into several arrays.
const columnsPerArray = 30;
// Row counts read per query when listing tables.
const tablesPerCount = 30;

function constantTimeEqual(left: string, right: string) {
  const encoder = new TextEncoder();
  const a = encoder.encode(left),
    b = encoder.encode(right);
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1)
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  return difference === 0;
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

// D1's internal tables (_cf_KV) refuse even pragma_table_info with SQLITE_AUTH, so every query that touches table
// metadata must apply this filter first.
const userTableFilter = (column: string) =>
  `${column} NOT LIKE 'sqlite_%' AND ${column} NOT LIKE '_cf_%' AND ${column} <> 'd1_migrations'`;

async function userTables(database: D1Database) {
  const { results } = await database
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
    AND ${userTableFilter("name")} ORDER BY name`,
    )
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

async function columnsOf(database: D1Database, table: string) {
  const { results } = await database
    .prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid")
    .bind(table)
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

export async function handleBackupExport(
  request: Request,
  database: D1Database,
  token: string | undefined,
) {
  const notFound = () => new Response(null, { status: 404 });
  if (!token || token.length < 32) return notFound();
  const supplied = request.headers.get("Authorization") ?? "";
  if (!constantTimeEqual(supplied, `Bearer ${token}`)) return new Response(null, { status: 401 });
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

  if (url.pathname === "/_mn-backup/schema") {
    const { results } = await database
      .prepare(
        `SELECT type, name, tbl_name AS tableName, sql FROM sqlite_master
      WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type = 'table' DESC, name`,
      )
      .all();
    return Response.json(results, { headers });
  }
  if (url.pathname === "/_mn-backup/tables") {
    // A handful of queries in all: the Free plan allows 50 D1 queries per request, and there are more tables than that.
    const tables = await userTables(database);
    if (!tables.length) return new Response(null, { status: 500 });
    const { results: columnRows } = await database
      .prepare(
        `SELECT m.name AS tableName, p.name AS columnName
      FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' AND ${userTableFilter("m.name")} ORDER BY m.name, p.cid`,
      )
      .all<{ tableName: string; columnName: string }>();
    const columns = new Map<string, string[]>();
    for (const row of columnRows)
      columns.set(row.tableName, [...(columns.get(row.tableName) ?? []), row.columnName]);
    // One row of scalar subqueries per chunk: D1 rejects long UNION ALL chains.
    const counts = new Map<string, number>();
    for (let offset = 0; offset < tables.length; offset += tablesPerCount) {
      const chunk = tables.slice(offset, offset + tablesPerCount);
      const row = await database
        .prepare(
          `SELECT ${chunk.map((table, index) => `(SELECT count(*) FROM ${quote(table)}) AS c${index}`).join(", ")}`,
        )
        .first<Record<string, number>>();
      chunk.forEach((table, index) => counts.set(table, row?.[`c${index}`] ?? 0));
    }
    const lines = tables.map(
      (table) => `${table}\t${counts.get(table) ?? 0}\t${(columns.get(table) ?? []).join(",")}`,
    );
    return new Response(`${lines.join("\n")}\n`, {
      headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  if (url.pathname === "/_mn-backup/rows") {
    const table = url.searchParams.get("table") ?? "";
    const after = Number(url.searchParams.get("after") ?? "0");
    if (!Number.isSafeInteger(after) || after < 0 || !(await userTables(database)).includes(table))
      return new Response(null, { status: 400 });
    const columns = await columnsOf(database, table);
    const groups: string[] = [];
    for (let offset = 0; offset < columns.length; offset += columnsPerArray) {
      groups.push(
        `json_array(${columns
          .slice(offset, offset + columnsPerArray)
          .map(quote)
          .join(", ")})`,
      );
    }
    const { results } = await database
      .prepare(
        `SELECT rowid AS id, json_array(${groups.join(", ")}) AS row FROM ${quote(table)}
      WHERE rowid > ? ORDER BY rowid LIMIT ?`,
      )
      .bind(after, pageSize)
      .all<{ id: number; row: string }>();
    const body = results.map((row) => `[${row.id},${row.row}]`).join("\n");
    return new Response(body ? `${body}\n` : "", {
      headers: {
        ...headers,
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "X-Backup-Rows": String(results.length),
        "X-Backup-Last-Rowid": String(results.at(-1)?.id ?? after),
        "X-Backup-Page-Size": String(pageSize),
      },
    });
  }
  return notFound();
}
