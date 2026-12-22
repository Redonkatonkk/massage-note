import { randomUUID } from "node:crypto";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy, unstable_startWorker } from "wrangler";
import {
  openInspector,
  requestMilliseconds,
  type Profile,
  type StartedWorker,
  type Step,
} from "./fixtures/cpu-profile.ts";

// Measures Worker CPU per request the way production bills it, against a copy of real data. The Workers Free plan
// allows 10 ms of CPU per request; waiting for D1 does not count.
//
//   CLOUDFLARE_CPU_BENCH=/path/to/persist-dir pnpm exec vitest run --config vitest.cloudflare.config.ts apps/cloudflare/tests/cpu-budget.test.ts
//
// The directory is a Wrangler persistence root (it contains v3/d1), loaded with `wrangler d1 execute --local
// --persist-to`. The test works on a temporary copy, so its writes never reach it.
//
// Production starts isolates often and spreads requests over many of them, so most requests run code that is not yet
// compiled or optimized, and the first use of ICU (Intl, localeCompare) in an isolate costs several milliseconds. A
// warm loop in Node.js reported 2.4 ms for the board while `wrangler tail` showed 15–21 ms. This test therefore runs
// the bundled Worker in workerd, starts a fresh isolate for every round, and profiles the isolate itself over the V8
// inspector: the samples include D1 result decoding in workerd's own JavaScript, garbage collection and compilation,
// and leave out D1's SQLite work, which runs elsewhere. Requests are 0.5 s apart; each busy sample counts for the last
// request that started before it.
// Session checks and the rate limiter are Durable Object calls billed to those objects; the fixture answers them
// in-process. Measure on an otherwise idle machine: other load inflates the samples.
const source = process.env.CLOUDFLARE_CPU_BENCH;
const budgetMs = Number(process.env.CLOUDFLARE_CPU_BUDGET_MS ?? 10);
const rounds = Number(process.env.CLOUDFLARE_CPU_ROUNDS ?? 3);
const gapMs = 250;
const configPath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
const entrypoint = fileURLToPath(new URL("./fixtures/cpu-budget-entry.mts", import.meta.url));

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!source)("Workers Free CPU budget on real data", () => {
  let directory = "";
  let worker: StartedWorker;
  let origin = "";
  let isolate = 0;
  const data = { storeId: "", busyDate: "", month: "", member: "", uid: "" };

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "massage-note-cpu-budget-"));
    await cp(source!, directory, { recursive: true });
    const proxy = await getPlatformProxy<{ DB: D1Database }>({
      configPath,
      persist: { path: join(directory, "v3") },
      envFiles: [],
      remoteBindings: false,
    });
    try {
      const { DB: db } = proxy.env;
      // CLOUDFLARE_CPU_DATE measures a chosen business date (for example the day a production tail showed) instead.
      const busiest = await db
        .prepare(
          `SELECT store_id AS storeId, business_date AS day FROM work_records WHERE deleted_at IS NULL
        AND (?1 IS NULL OR business_date = ?1) GROUP BY 1, 2 ORDER BY count(*) DESC LIMIT 1`,
        )
        .bind(process.env.CLOUDFLARE_CPU_DATE ?? null)
        .first<{ storeId: string; day: string }>();
      if (!busiest) throw new Error("The data copy has no work records");
      const owner = await db
        .prepare(
          `SELECT u.firebase_uid AS uid FROM stores s JOIN store_memberships m ON m.id = s.owner_membership_id
        JOIN users u ON u.id = m.user_id WHERE s.id = ?`,
        )
        .bind(busiest.storeId)
        .first<{ uid: string }>();
      const employee = await db
        .prepare(
          `SELECT employee_membership_id AS id FROM work_records WHERE store_id = ? AND business_date = ?
        AND deleted_at IS NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`,
        )
        .bind(busiest.storeId, busiest.day)
        .first<{ id: string }>();
      if (!owner || !employee) throw new Error("The data copy has no owner or employee");
      Object.assign(data, {
        storeId: busiest.storeId,
        busyDate: busiest.day,
        month: busiest.day.slice(0, 7),
        member: employee.id,
        uid: owner.uid,
      });
    } finally {
      await proxy.dispose();
    }
    // CLOUDFLARE_CPU_ENTRY runs a prebuilt bundle unchanged (for example one edited by hand to try an idea) instead of
    // bundling the fixture.
    worker = await unstable_startWorker({
      config: configPath,
      entrypoint: process.env.CLOUDFLARE_CPU_ENTRY ?? entrypoint,
      ...(process.env.CLOUDFLARE_CPU_ENTRY && { build: { bundle: false } }),
      bindings: { CPU_BUDGET_UID: { type: "plain_text", value: data.uid } },
      dev: {
        persist: directory,
        server: { port: 0 },
        inspector: { port: 0 },
        watch: false,
        logLevel: "none",
      },
    });
    await worker.ready;
    origin = (await worker.url).origin;
  }, 180_000);
  afterAll(async () => {
    await worker?.dispose();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  function call(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("Cookie", "massage_note_session=cpu-budget");
    headers.set("X-Device-Timezone", "America/New_York");
    headers.set("X-Device-Time", new Date().toISOString());
    if (init.method && init.method !== "GET") {
      headers.set("Origin", origin);
      headers.set("Content-Type", "application/json");
      headers.set("Idempotency-Key", randomUUID());
    }
    return fetch(`${origin}/api/v1/stores/${data.storeId}${path}`, { ...init, headers });
  }

  /** A new work record for today, as the work page creates one. */
  function createRequest() {
    return {
      path: "/work-records",
      init: {
        method: "POST",
        body: JSON.stringify({
          employeeMembershipId: data.member,
          startAt: new Date().toISOString(),
          customService: {
            name: "CPU budget",
            shortName: "CPU",
            amountCents: 5000,
            durationMinutes: 60,
          },
        }),
      },
    };
  }

  async function record() {
    const { path, init } = createRequest();
    const response = await call(path, init);
    if (!response.ok)
      throw new Error(`Creating a work record failed: ${response.status} ${await response.text()}`);
    return (await response.json()) as { id: string; version: number };
  }

  /** The work page's save: details and payment in one request. */
  function saveRequest({ id, version }: { id: string; version: number }) {
    return {
      path: `/work-records/${id}/save`,
      init: {
        method: "POST",
        body: JSON.stringify({
          details: { version, isHighlighted: true },
          payment: { version, cashServiceCents: 5000, cashTipCents: 0 },
        }),
      },
    };
  }

  /** Runs the steps in a fresh isolate, after an optional unmeasured setup, and returns each step's CPU milliseconds. */
  async function measure(
    steps: Step[],
    label = "run",
  ): Promise<{ statuses: number[]; ms: number[] }> {
    const requests = [];
    for (const step of steps) requests.push(await step.request());
    // A changed binding reloads the Worker, which starts a new isolate: module state and compiled code start empty.
    await worker.patchConfig({
      bindings: {
        CPU_BUDGET_UID: { type: "plain_text", value: data.uid },
        CPU_BUDGET_ISOLATE: { type: "plain_text", value: String(++isolate) },
      },
    });
    await worker.ready;
    for (
      let attempt = 0;
      (await fetch(`${origin}/__cpu-budget/isolate`).then((response) => response.text())) !==
      String(isolate);
      attempt += 1
    ) {
      if (attempt > 100) throw new Error("The Worker did not reload");
      await pause(100);
    }
    const inspector = await openInspector((await worker.inspectorUrl)!);
    try {
      await inspector.send("Profiler.enable");
      await inspector.send("Profiler.setSamplingInterval", { interval: 50 });
      await inspector.send("Profiler.start");
      const started = performance.now();
      await pause(gapMs * 2);
      const statuses: number[] = [];
      const starts: number[] = [];
      for (const { path, init } of requests) {
        starts.push(performance.now() - started);
        const response = await call(path, init);
        await response.arrayBuffer();
        statuses.push(response.status);
        await pause(gapMs * 2);
      }
      const { profile } = await inspector.send<{ profile: Profile }>("Profiler.stop");
      // CLOUDFLARE_CPU_PROFILE_DIR keeps each round's profile, which Chrome DevTools opens, with the request start times.
      if (process.env.CLOUDFLARE_CPU_PROFILE_DIR) {
        await writeFile(
          join(
            process.env.CLOUDFLARE_CPU_PROFILE_DIR,
            `${label.replace(/[^\w-]+/g, "_")}-${isolate}.cpuprofile`,
          ),
          JSON.stringify({ ...profile, starts }),
        );
      }
      return { statuses, ms: requestMilliseconds(profile, starts, gapMs) };
    } finally {
      inspector.close();
    }
  }

  it("keeps cold and warming requests within the per-request CPU budget", async () => {
    const [year, monthNumber] = data.month.split("-").map(Number) as [number, number];
    const monthEnd = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
    const range = `dateFrom=${data.month}-01&dateTo=${monthEnd}`;
    const reads = [
      `/boards/${data.busyDate}`,
      `/closings/${data.busyDate}/preview`,
      `/closings/${data.busyDate}/members/${data.member}/preview`,
      `/cash-settlements/${data.busyDate}`,
      `/business-days/current`,
      `/business-days/open-work-dates?${range}`,
      `/weekly-dispatch`,
      `/closings/${data.busyDate}/deliveries`,
      `/lost-customers?businessDate=${data.busyDate}`,
      `/finance/summary?${range}`,
      `/finance/details?${range}&view=compact`,
      `/finance/analytics?dateTo=${data.busyDate}`,
      `/finance/my-balance`,
      `/employee-settlements/preview?membershipId=${data.member}&dateFrom=${data.month}-01&dateTo=${data.busyDate}`,
      `/employee-settlements/calendar?membershipId=${data.member}&month=${data.month}`,
      `/payroll-settlements`,
      `/gift-card-sales`,
      `/expenses?month=${data.month}`,
      `/audit-logs`,
      `/members`,
      `/catalog`,
      ``,
    ];
    const scenarios: Record<string, Step[]> = {};
    for (const path of reads) {
      const step = {
        name: `GET ${path.replaceAll(data.member, ":member") || "/"}`,
        request: async () => ({ path }),
      };
      scenarios[step.name] = [step, step, step];
    }
    // Writes are prepared (records created) in the previous isolate, so only the measured request runs in the new one.
    const save = { name: "save", request: async () => saveRequest(await record()) };
    const create = { name: "create", request: async () => createRequest() };
    const patch = {
      name: "patch",
      request: async () => {
        const { id, version } = await record();
        return {
          path: `/work-records/${id}`,
          init: { method: "PATCH", body: JSON.stringify({ version, isHighlighted: true }) },
        };
      },
    };
    scenarios["POST /work-records/:id/save"] = [save, save, save];
    scenarios["POST /work-records"] = [create, create, create];
    scenarios["PATCH /work-records/:id"] = [patch, patch, patch];

    const results: Record<string, { statuses: number[]; runs: number[][] }> = {};
    // CLOUDFLARE_CPU_ONLY keeps the scenarios whose name contains it.
    for (const [name, steps] of Object.entries(scenarios).filter(([name]) =>
      name.includes(process.env.CLOUDFLARE_CPU_ONLY ?? ""),
    )) {
      const result = (results[name] = {
        statuses: [] as number[],
        runs: steps.map(() => [] as number[]),
      });
      for (let round = 0; round < rounds; round += 1) {
        let measured;
        try {
          measured = await measure(steps, name);
        } catch (error) {
          if (process.env.CPU_DEBUG) console.log(name, "retry after", error);
          measured = await measure(steps, name);
        }
        if (process.env.CPU_DEBUG)
          console.log(
            name,
            measured.statuses.join(","),
            measured.ms.map((ms) => ms.toFixed(2)).join(" "),
          );
        result.statuses.push(...measured.statuses);
        measured.ms.forEach((ms, index) => result.runs[index]!.push(ms));
      }
    }
    const median = (values: number[]) =>
      [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
    console.table(
      Object.fromEntries(
        Object.entries(results).map(([name, result]) => [
          name,
          {
            status: [...new Set(result.statuses)].join(","),
            ...Object.fromEntries(
              result.runs.map((runs, index) => [
                `#${index + 1} ms`,
                `${median(runs).toFixed(1)} (${Math.min(...runs).toFixed(1)}–${Math.max(...runs).toFixed(1)})`,
              ]),
            ),
          },
        ]),
      ),
    );
    for (const [name, result] of Object.entries(results)) {
      for (const status of result.statuses) expect(status, name).toBeLessThan(400);
      result.runs.forEach((runs, index) =>
        expect(median(runs), `${name} request #${index + 1}`).toBeLessThan(budgetMs),
      );
    }
  }, 1_800_000);
});
