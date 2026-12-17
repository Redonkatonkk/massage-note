import { Session } from "node:inspector/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker from "../src/worker.ts";

// Measures the Worker's own JavaScript CPU per request against a copy of real data. The Workers Free plan allows
// 10 ms of CPU per request; waiting for D1 does not count. Locally, D1 runs behind Miniflare's proxy, whose
// serialization and synchronous waits run in this process, so the V8 profiler attributes each sample by stack and
// counts only frames in this repository and the libraries they call, never the proxy.
//
//   CLOUDFLARE_CPU_BENCH=/path/to/persist-dir pnpm exec vitest run apps/cloudflare/tests/cpu-budget.test.ts
//
// The directory is a Wrangler persistence root (it contains v3/d1), loaded with
// `wrangler d1 execute --local --persist-to`. Only GET requests run, so the copy never changes.
const persist = process.env.CLOUDFLARE_CPU_BENCH;
const budgetMs = Number(process.env.CLOUDFLARE_CPU_BUDGET_MS ?? 10);
const runs = 10;
type Env = Parameters<typeof worker.fetch>[1];

interface ProfileNode { id: number; callFrame: { url: string; functionName: string }; children?: number[] }
interface Profile { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] }

const ownCode = (url: string) => /Massage(%20| )Note\/(apps|packages)\//.test(url);
const proxyCode = (url: string) => /miniflare|wrangler|node:inspector/.test(url);

/** Milliseconds of samples whose stack reaches this repository's code without passing through the D1 proxy. */
function workerMilliseconds(profile: Profile) {
  const nodes = new Map(profile.nodes.map(node => [node.id, node]));
  const parents = new Map<number, number>();
  for (const node of profile.nodes) for (const child of node.children ?? []) parents.set(child, node.id);
  const verdict = new Map<number, boolean>();
  const classify = (id: number): boolean => {
    const known = verdict.get(id);
    if (known !== undefined) return known;
    let own = false;
    for (let current: number | undefined = id; current !== undefined; current = parents.get(current)) {
      const { url } = nodes.get(current)!.callFrame;
      if (proxyCode(url)) { own = false; break; }
      if (ownCode(url)) own = true;
    }
    verdict.set(id, own);
    return own;
  };
  let micros = 0;
  profile.samples.forEach((sample, index) => { if (classify(sample)) micros += profile.timeDeltas[index] ?? 0; });
  return micros / 1000;
}

describe.skipIf(!persist)("Workers Free CPU budget on real data", () => {
  let env: Env;
  let dispose: () => Promise<void>;
  let session: Session;
  let storeId = "";
  let employeeMembership = "";
  let busyDate = "";
  let month = "";
  const origin = "https://cpu-budget.test";

  beforeAll(async () => {
    const proxy = await getPlatformProxy<Pick<Env, "DB">>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)), persist: { path: `${persist}/v3` }, envFiles: [], remoteBindings: false,
    });
    dispose = proxy.dispose;
    const busiest = await proxy.env.DB.prepare(`SELECT store_id AS storeId, business_date AS day FROM work_records WHERE deleted_at IS NULL
      GROUP BY 1, 2 ORDER BY count(*) DESC LIMIT 1`).first<{ storeId: string; day: string }>();
    if (!busiest) throw new Error("The data copy has no work records");
    ({ storeId, day: busyDate } = busiest);
    month = busyDate.slice(0, 7);
    const owner = await proxy.env.DB.prepare(`SELECT u.firebase_uid AS uid FROM stores s JOIN store_memberships m ON m.id = s.owner_membership_id
      JOIN users u ON u.id = m.user_id WHERE s.id = ?`).bind(storeId).first<{ uid: string }>();
    const employee = await proxy.env.DB.prepare(`SELECT employee_membership_id AS id FROM work_records WHERE store_id = ? AND business_date = ?
      AND deleted_at IS NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`).bind(storeId, busyDate).first<{ id: string }>();
    if (!owner || !employee) throw new Error("The data copy has no owner or employee");
    employeeMembership = employee.id;
    env = {
      DB: proxy.env.DB, WEB_ORIGIN: origin,
      RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
      AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid: owner.uid }) }) },
    } as unknown as Env;
    session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.setSamplingInterval", { interval: 50 });
  }, 120_000);
  afterAll(async () => {
    session?.disconnect();
    await dispose?.();
  });

  async function measure(path: string) {
    let status = 0;
    const call = async () => {
      const response = await worker.fetch(new Request(`${origin}/api/v1/stores/${storeId}${path}`, {
        headers: { Cookie: "massage_note_session=cpu-budget", "X-Device-Timezone": "America/New_York", "X-Device-Time": `${busyDate}T21:00:00.000Z` },
      }), env);
      await response.arrayBuffer();
      status = response.status;
    };
    await call();
    await call();
    await session.post("Profiler.start");
    for (let attempt = 0; attempt < runs; attempt += 1) await call();
    const { profile } = await session.post("Profiler.stop");
    return { status, ms: workerMilliseconds(profile as unknown as Profile) / runs };
  }

  it("keeps warm requests within the per-request CPU budget", async () => {
    const [year, monthNumber] = month.split("-").map(Number) as [number, number];
    const monthEnd = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
    const range = `dateFrom=${month}-01&dateTo=${monthEnd}`;
    const paths = [
      `/boards/${busyDate}`,
      `/closings/${busyDate}/preview`,
      `/closings/${busyDate}/members/${employeeMembership}/preview`,
      `/cash-settlements/${busyDate}`,
      `/business-days/open-work-dates?${range}`,
      `/finance/summary?${range}`,
      `/finance/details?${range}`,
      `/finance/analytics?dateTo=${busyDate}`,
      `/finance/export.csv?${range}`,
      `/finance/my-balance`,
      `/employee-settlements/preview?membershipId=${employeeMembership}&dateFrom=${month}-01&dateTo=${busyDate}`,
      `/employee-settlements/calendar?membershipId=${employeeMembership}&month=${month}`,
      `/payroll-settlements`,
      `/gift-card-sales`,
      `/expenses?month=${month}`,
      `/audit-logs`,
      `/members`,
      `/catalog`,
      `/work-bot`,
      `/ai/conversations`,
    ];
    const results: Record<string, { status: number; ms: number }> = {};
    for (const path of paths) results[path.replaceAll(employeeMembership, ":member")] = await measure(path);
    console.table(Object.fromEntries(Object.entries(results).map(([path, result]) => [path, { status: result.status, "Worker CPU ms": result.ms.toFixed(2) }])));
    for (const [path, result] of Object.entries(results)) {
      expect(result.status, path).toBeLessThan(500);
      expect(result.ms, path).toBeLessThan(budgetMs);
    }
  }, 600_000);
});
