import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker from "../src/worker.ts";

// Counts the D1 rows each request reads on a copy of real data. Workers Free allows 5 million rows read per day for the
// whole account, so a page that open devices reload all day, or a query that scans a table's history, decides whether
// production fits. D1 reports `rows_read` in each result's meta; `first()` has none, so the wrapper reads it with `all()`.
//
//   CLOUDFLARE_READ_BENCH=/path/to/persist-dir pnpm exec vitest run apps/cloudflare/tests/read-budget.test.ts
//
// The directory is a Wrangler persistence root (it contains v3/d1) with every migration applied. Only GET requests run.
const persist = process.env.CLOUDFLARE_READ_BENCH;
type Env = Parameters<typeof worker.fetch>[1];

interface Counter {
  rows: number;
  queries: Map<string, number>;
}

/** Wraps a D1 binding so every statement adds its `rows_read` to the counter, in total and per query text. */
function countingDatabase(database: D1Database, counter: Counter): D1Database {
  const add = <T extends { meta?: { rows_read?: number } }>(sql: string, result: T) => {
    const rows = result.meta?.rows_read ?? 0;
    counter.rows += rows;
    const key = sql.replace(/\s+/g, " ").trim().slice(0, 140);
    counter.queries.set(key, (counter.queries.get(key) ?? 0) + rows);
    return result;
  };
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const counted = {
      inner: statement,
      sql,
      bind: (...values: unknown[]) => wrap(statement.bind(...values), sql),
      all: async () => add(sql, await statement.all()),
      run: async () => add(sql, await statement.run()),
      first: async (column?: string) => {
        const row = add(sql, await statement.all<Record<string, unknown>>()).results[0];
        return row === undefined ? null : column === undefined ? row : (row[column] ?? null);
      },
      raw: async (options?: { columnNames?: boolean }) => {
        const result = add(sql, await statement.all<Record<string, unknown>>());
        const columns = Object.keys(result.results[0] ?? {});
        const rows = result.results.map((row) => columns.map((column) => row[column]));
        return options?.columnNames ? [columns, ...rows] : rows;
      },
    };
    return counted as unknown as D1PreparedStatement;
  };
  return {
    prepare: (query: string) => wrap(database.prepare(query), query),
    batch: async (statements: D1PreparedStatement[]) => {
      const inner = statements as unknown as { inner: D1PreparedStatement; sql: string }[];
      const results = await database.batch(inner.map((statement) => statement.inner));
      results.forEach((result, index) => add(inner[index]!.sql, result));
      return results;
    },
    exec: (query: string) => database.exec(query),
    withSession: () => {
      throw new Error("Sessions are not measured");
    },
    dump: () => database.dump(),
  } as unknown as D1Database;
}

describe.skipIf(!persist)("D1 rows read per request on real data", () => {
  let base: D1Database;
  let dispose: () => Promise<void>;
  let storeId = "";
  let employeeMembership = "";
  let busyDate = "";
  let month = "";
  let ownerUid = "";
  const origin = "https://read-budget.test";

  beforeAll(async () => {
    const proxy = await getPlatformProxy<Pick<Env, "DB">>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
      persist: { path: `${persist}/v3` },
      envFiles: [],
      remoteBindings: false,
    });
    dispose = proxy.dispose;
    base = proxy.env.DB;
    const latest = await base
      .prepare(
        `SELECT store_id AS storeId, max(business_date) AS day FROM work_records WHERE deleted_at IS NULL
      GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`,
      )
      .first<{ storeId: string; day: string }>();
    if (!latest) throw new Error("The data copy has no work records");
    ({ storeId, day: busyDate } = latest);
    month = busyDate.slice(0, 7);
    const owner = await base
      .prepare(
        `SELECT u.firebase_uid AS uid FROM stores s JOIN store_memberships m ON m.id = s.owner_membership_id
      JOIN users u ON u.id = m.user_id WHERE s.id = ?`,
      )
      .bind(storeId)
      .first<{ uid: string }>();
    const employee = await base
      .prepare(
        `SELECT employee_membership_id AS id FROM work_records WHERE store_id = ? AND business_date = ?
      AND deleted_at IS NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`,
      )
      .bind(storeId, busyDate)
      .first<{ id: string }>();
    if (!owner || !employee) throw new Error("The data copy has no owner or employee");
    ownerUid = owner.uid;
    employeeMembership = employee.id;
  }, 120_000);
  afterAll(async () => {
    await dispose?.();
  });

  async function rowsRead(path: string) {
    const counter: Counter = { rows: 0, queries: new Map() };
    const env = {
      DB: countingDatabase(base, counter),
      WEB_ORIGIN: origin,
      RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
      AUTH_PROCESSOR: {
        getByName: () => ({ fetch: async () => Response.json({ uid: ownerUid }) }),
      },
    } as unknown as Env;
    const response = await worker.fetch(
      new Request(`${origin}/api/v1/stores/${storeId}${path}`, {
        headers: {
          Cookie: "massage_note_session=read-budget",
          "X-Device-Timezone": "America/New_York",
          "X-Device-Time": `${busyDate}T21:00:00.000Z`,
        },
      }),
      env,
    );
    await response.arrayBuffer();
    const heaviest = [...counter.queries]
      .filter(([, rows]) => rows >= 100)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([query, rows]) => `${rows} ${query}`);
    return { status: response.status, rows: counter.rows, heaviest };
  }

  // A report, not a gate: compare its numbers before and after a change to a read path.
  it("reports the rows each page and poll reads", async () => {
    const range = `dateFrom=${month}-01&dateTo=${busyDate}`;
    const paths = [
      `/boards/${busyDate}`,
      `/closings/${busyDate}/preview`,
      `/closings/${busyDate}/deliveries`,
      `/cash-settlements/${busyDate}`,
      `/finance/summary?${range}`,
      `/finance/analytics?dateTo=${busyDate}`,
      `/finance/my-balance`,
      `/employee-settlements/summary-deliveries`,
      `/audit-logs`,
      `/members`,
      `/catalog`,
      `/weekly-dispatch?businessDate=${busyDate}`,
    ];
    const results: Record<string, { status: number; rows: number; heaviest: string[] }> = {};
    for (const path of paths)
      results[path.replaceAll(employeeMembership, ":member")] = await rowsRead(path);
    console.table(
      Object.fromEntries(
        Object.entries(results).map(([path, { status, rows }]) => [path, { status, rows }]),
      ),
    );
    if (process.env.CLOUDFLARE_READ_REPORT)
      writeFileSync(process.env.CLOUDFLARE_READ_REPORT, `${JSON.stringify(results, null, 2)}\n`);
    for (const [path, result] of Object.entries(results))
      expect(result.status, path).toBeLessThan(500);
  }, 600_000);
});
