import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker from "../src/worker.ts";

// Compares every read route of the Worker with the current NestJS API on the same real data. Skipped by default.
//
//   CLOUDFLARE_PARITY_PERSIST  Wrangler persistence root (contains v3/d1) loaded from a transfer snapshot
//   CLOUDFLARE_PARITY_NEST     base URL of a NestJS API (this checkout) whose PostgreSQL was restored from the same
//                              snapshot with `cloudflare_transfer.py restore-postgres`
//   CLOUDFLARE_PARITY_COOKIE   file holding a `massage_note_session=...` cookie of the store owner for that API
//   CLOUDFLARE_PARITY_ONLY     optional regular expression selecting routes
//   CLOUDFLARE_PARITY_REPORT   optional JSON report path
//
// Both sides read the same rows at the same time, so any difference is a porting defect.
const persist = process.env.CLOUDFLARE_PARITY_PERSIST;
const nest = process.env.CLOUDFLARE_PARITY_NEST;
const cookieFile = process.env.CLOUDFLARE_PARITY_COOKIE;
type Env = Parameters<typeof worker.fetch>[1];

const volatile = new Set(["timestamp", "requestId", "generatedAt"]);

function differences(left: unknown, right: unknown, path = "", out: string[] = []): string[] {
  if (out.length >= 8) return out;
  const kind = (value: unknown) =>
    value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (kind(left) !== kind(right)) {
    out.push(
      `${path}: ${JSON.stringify(left)?.slice(0, 100)} ≠ ${JSON.stringify(right)?.slice(0, 100)}`,
    );
  } else if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) out.push(`${path}: length ${left.length} ≠ ${right.length}`);
    for (let index = 0; index < Math.min(left.length, right.length); index += 1)
      differences(left[index], right[index], `${path}[${index}]`, out);
  } else if (left && typeof left === "object") {
    const a = left as Record<string, unknown>,
      b = right as Record<string, unknown>;
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!volatile.has(key)) differences(a[key], b[key], `${path}.${key}`, out);
    }
  } else if (left !== right) {
    out.push(
      `${path}: ${JSON.stringify(left)?.slice(0, 100)} ≠ ${JSON.stringify(right)?.slice(0, 100)}`,
    );
  }
  return out;
}

describe.skipIf(!persist || !nest || !cookieFile)("Worker and NestJS on the same real data", () => {
  let env: Env;
  let dispose: () => Promise<void>;
  let cookie = "";
  let paths: string[] = [];
  const origin = "https://real-data-parity.test";

  beforeAll(async () => {
    const proxy = await getPlatformProxy<Pick<Env, "DB">>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
      persist: { path: `${persist}/v3` },
      envFiles: [],
      remoteBindings: false,
    });
    dispose = proxy.dispose;
    const db = proxy.env.DB;
    cookie = readFileSync(cookieFile!, "utf8").trim();
    const store = await db
      .prepare(
        `SELECT store_id AS id FROM work_records WHERE deleted_at IS NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`,
      )
      .first<{ id: string }>();
    const owner = await db
      .prepare(
        `SELECT u.firebase_uid AS uid FROM stores s JOIN store_memberships m ON m.id = s.owner_membership_id
      JOIN users u ON u.id = m.user_id WHERE s.id = ?`,
      )
      .bind(store!.id)
      .first<{ uid: string }>();
    const days = (
      await db
        .prepare(
          `SELECT DISTINCT business_date AS day FROM work_records WHERE store_id = ? ORDER BY 1`,
        )
        .bind(store!.id)
        .all<{ day: string }>()
    ).results.map((row) => row.day);
    const members = (
      await db
        .prepare(
          "SELECT id FROM store_memberships WHERE store_id = ? AND deleted_at IS NULL ORDER BY id",
        )
        .bind(store!.id)
        .all<{ id: string }>()
    ).results.map((row) => row.id);
    const months = [...new Set(days.map((day) => day.slice(0, 7)))];
    const first = days[0]!,
      last = days.at(-1)!;
    const s = `/stores/${store!.id}`;
    paths = [
      "/me",
      "/stores",
      s,
      `${s}/members`,
      `${s}/catalog`,
      `${s}/join-requests`,
      `${s}/weekly-dispatch`,
      `${s}/work-bot`,
      `${s}/payroll-settlements`,
      `${s}/gift-card-sales`,
      `${s}/gift-card-sales/deleted`,
      `${s}/work-records/deleted`,
      `${s}/audit-logs`,
      `${s}/employee-settlements/summary-deliveries`,
      `${s}/closing-delivery-agent/status`,
      `${s}/dispatch-sms/status`,
      `${s}/ai/conversations`,
      `${s}/finance/my-balance`,
      `${s}/business-days/open-work-dates?dateFrom=${first}&dateTo=${last}`,
      ...days.flatMap((day) => [
        `${s}/boards/${day}`,
        `${s}/closings/${day}/preview`,
        `${s}/cash-settlements/${day}`,
        `${s}/closings/${day}/deliveries`,
      ]),
      ...months.flatMap((month) => {
        const from = `${month}-01`,
          to = days.filter((day) => day.startsWith(month)).at(-1)!;
        return [
          `${s}/finance/summary?dateFrom=${from}&dateTo=${to}`,
          `${s}/finance/details?dateFrom=${from}&dateTo=${to}`,
          `${s}/finance/export.csv?dateFrom=${from}&dateTo=${to}`,
          `${s}/finance/analytics?dateFrom=${from}&dateTo=${to}`,
          `${s}/expenses?month=${month}`,
          `${s}/lost-customers?dateFrom=${from}&dateTo=${to}`,
          ...members.map(
            (member) => `${s}/employee-settlements/calendar?membershipId=${member}&month=${month}`,
          ),
        ];
      }),
      `${s}/finance/summary?dateFrom=${first}&dateTo=${last}`,
      `${s}/finance/analytics?dateTo=${last}`,
      ...members.flatMap((member) => [
        `${s}/members/${member}/commissions`,
        `${s}/closings/${last}/members/${member}/preview`,
        `${s}/employee-settlements/preview?membershipId=${member}&dateFrom=${first}&dateTo=${last}`,
      ]),
    ];
    const only = process.env.CLOUDFLARE_PARITY_ONLY;
    if (only) paths = paths.filter((path) => new RegExp(only).test(path));
    env = {
      DB: db,
      WEB_ORIGIN: origin,
      RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
      AUTH_PROCESSOR: {
        getByName: () => ({ fetch: async () => Response.json({ uid: owner!.uid }) }),
      },
    } as unknown as Env;
  }, 120_000);
  afterAll(async () => {
    await dispose?.();
  });

  it("returns the same status and body for every read route", async () => {
    const report: { path: string; differences: string[] }[] = [];
    for (const path of paths) {
      const [expected, actual] = await Promise.all([
        fetch(`${nest}/api/v1${path}`, { headers: { Cookie: cookie } }),
        worker.fetch(
          new Request(`${origin}/api/v1${path}`, {
            headers: { Cookie: "massage_note_session=parity" },
          }),
          env,
        ),
      ]);
      const [left, right] = await Promise.all([expected.text(), actual.text()]);
      let found: string[];
      if (expected.status !== actual.status)
        found = [`status ${expected.status} ≠ ${actual.status}: ${right.slice(0, 160)}`];
      else {
        try {
          found = differences(JSON.parse(left), JSON.parse(right));
        } catch {
          found = left === right ? [] : ["text differs"];
        }
      }
      if (found.length) report.push({ path, differences: found });
    }
    if (process.env.CLOUDFLARE_PARITY_REPORT)
      writeFileSync(
        process.env.CLOUDFLARE_PARITY_REPORT,
        JSON.stringify({ compared: paths.length, report }, null, 1),
      );
    console.log(`compared ${paths.length} routes, ${report.length} differ`);
    expect(report).toEqual([]);
  }, 1_800_000);
});
