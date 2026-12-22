import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy, unstable_startWorker } from "wrangler";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import {
  callKey,
  recordedResult,
  runWarmupRequests,
  warmUp,
  warmupEnv,
  warmupMemberId,
  warmupStoreId,
  warmupUid,
  type RecordedCall,
  type WarmupRecording,
} from "../src/startup-warmup.mts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// The startup warm-up replays a recording of the busiest requests against a synthetic store. This rebuilds that recording
// from a fresh database at the clock the Workers global scope reads (0), and fails when the committed copy differs.
// After a change to those requests' SQL or answers, refresh it with UPDATE_STARTUP_WARMUP=1.

const configPath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
const dataPath = fileURLToPath(new URL("../src/startup-warmup-data.json", import.meta.url));
const epoch = "1970-01-01T00:00:00.000Z";
const ids = {
  owner: "00000000-0000-4000-8000-0000000000c1",
  user: "00000000-0000-4000-8000-0000000000d1",
  employeeUser: "00000000-0000-4000-8000-0000000000d2",
  second: "00000000-0000-4000-8000-0000000000b2",
};
type Fetch = Parameters<typeof runWarmupRequests>[0];
const fetchWorker: Fetch = (request, env) =>
  worker.fetch(request, env as never) as Promise<Response>;

let db: D1Database;
let dispose: () => Promise<void>;

async function seed(database: D1Database) {
  await applyD1Migrations(database);
  const payoutRules = JSON.stringify([
    {
      effectiveFrom: "1970-01-01",
      rules: {
        CASH_SERVICE: { cashTiming: "DAILY", checkBps: 0 },
        CASH_TIP: { cashTiming: "DIRECT", checkBps: 0 },
        NON_CASH_SERVICE: { cashTiming: "PERIOD", checkBps: 10000 },
        NON_CASH_TIP: { cashTiming: "PERIOD", checkBps: 10000 },
      },
    },
  ]);
  const membership = (
    id: string,
    user: string | null,
    role: string,
    name: string,
    type: string,
    bps: number | null,
  ) =>
    database
      .prepare(
        `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, employment_type,
      default_commission_bps, joined_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        warmupStoreId,
        user,
        role,
        name,
        name.toLowerCase(),
        type,
        bps,
        epoch,
        epoch,
        epoch,
      );
  await database.batch([
    database.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    database
      .prepare(
        `INSERT INTO users (id, firebase_uid, phone_e164, created_at, updated_at) VALUES (?, ?, '+12025550100', ?, ?), (?, ?,
      '+12025550101', ?, ?)`,
      )
      .bind(
        ids.user,
        warmupUid,
        epoch,
        epoch,
        ids.employeeUser,
        `${warmupUid}-employee`,
        epoch,
        epoch,
      ),
    database
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, created_at,
      updated_at, automatic_dispatch_enabled, dispatch_rule_id, payroll_payout_rules, cash_settlement_enabled, cash_settlement_cycle)
      VALUES (?, '000000', 'Warm-up', 'UTC', '04:00', 6000, 'ACTIVE', ?, ?, 1, ?, ?, 1, 'WEEKLY')`,
      )
      .bind(warmupStoreId, epoch, epoch, fullTimePartTimeDispatchRule, payoutRules),
    membership(ids.owner, ids.user, "OWNER", "Owner", "FULL_TIME", null),
    membership(warmupMemberId, ids.employeeUser, "EMPLOYEE", "Therapist", "FULL_TIME", 6500),
    membership(ids.second, null, "EMPLOYEE", "Second", "PART_TIME", null),
    database
      .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
      .bind(ids.owner, warmupStoreId),
  ]);
}

/** Wraps a D1 binding so every call the API makes is written down under the key the replay looks it up by. */
function recordingDatabase(database: D1Database, calls: RecordedCall[]) {
  const texts = new WeakMap<object, { sql: string; inner: D1PreparedStatement }>();
  const statement = (sql: string, inner: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = {
      bind: (...values: unknown[]) => statement(sql, inner.bind(...values)),
      first: async (column?: string) => {
        const value = column === undefined ? await inner.first() : await inner.first(column);
        calls.push([callKey(column === undefined ? "first" : `first:${column}`, sql), value]);
        return value;
      },
      all: async () => {
        const result = await inner.all();
        calls.push([callKey("all", sql), recordedResult(result)]);
        return result;
      },
      run: async () => {
        const result = await inner.run();
        calls.push([callKey("run", sql), recordedResult(result)]);
        return result;
      },
      raw: async (options?: { columnNames?: boolean }) => {
        const result = options?.columnNames
          ? await inner.raw({ columnNames: true })
          : await inner.raw();
        calls.push([callKey(options?.columnNames ? "raw:columns" : "raw", sql), result]);
        return result;
      },
    } as unknown as D1PreparedStatement;
    texts.set(wrapped, { sql, inner });
    return wrapped;
  };
  return {
    prepare: (sql: string) => statement(sql, database.prepare(sql)),
    batch: async (statements: D1PreparedStatement[]) => {
      const known = statements.map((item) => texts.get(item)!);
      const results = await database.batch(known.map((item) => item.inner));
      calls.push([
        callKey(
          "batch",
          known.map((item) => item.sql),
        ),
        results.map(recordedResult),
      ]);
      return results;
    },
  } as unknown as D1Database;
}

async function record(): Promise<WarmupRecording> {
  const calls: RecordedCall[] = [];
  vi.useFakeTimers({ toFake: ["Date"], now: 0 });
  try {
    const steps = await runWarmupRequests(fetchWorker, warmupEnv(recordingDatabase(db, calls)));
    return { steps, calls };
  } finally {
    vi.useRealTimers();
  }
}

describe("startup warm-up", () => {
  let recorded: WarmupRecording;

  beforeAll(async () => {
    const platform = await getPlatformProxy<{ DB: D1Database }>({
      configPath,
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    db = platform.env.DB;
    dispose = platform.dispose;
    await seed(db);
    recorded = await record();
    if (process.env.UPDATE_STARTUP_WARMUP)
      await writeFile(dataPath, `${JSON.stringify(recorded, null, 1)}\n`);
  }, 120_000);
  afterAll(async () => {
    await dispose?.();
  });

  it("records only successful requests, and the committed recording is current", async () => {
    expect(recorded.steps.map((step) => `${step.method} ${step.path} ${step.status}`)).toEqual(
      recorded.steps.map(
        (step) => `${step.method} ${step.path} ${step.status < 300 ? step.status : "a success"}`,
      ),
    );
    const committed = JSON.parse(await readFile(dataPath, "utf8")) as WarmupRecording;
    expect(
      committed,
      "run with UPDATE_STARTUP_WARMUP=1 to refresh src/startup-warmup-data.json",
    ).toEqual(recorded);
  });

  it("replays every recorded call and answers each request as it was recorded", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 0 });
    try {
      const report = await warmUp(fetchWorker, 2);
      expect(report.error).toBeUndefined();
      expect(report.logs).toEqual([]);
      expect(report.misses).toEqual([]);
      expect(report.statuses).toEqual(
        [...recorded.steps, ...recorded.steps].map((step) => step.status),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves crypto.randomUUID as it was", async () => {
    const before = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
    vi.useFakeTimers({ toFake: ["Date"], now: 0 });
    try {
      await warmUp(fetchWorker, 1);
    } finally {
      vi.useRealTimers();
    }
    expect(Object.getOwnPropertyDescriptor(crypto, "randomUUID")).toEqual(before);
    expect(crypto.randomUUID()).toMatch(/^[0-9a-f-]{36}$/);
    expect(crypto.randomUUID()).not.toBe("00000000-0000-4000-8000-000000000001");
  });

  it("runs while the Worker module loads in the Workers runtime, within the startup budget", async () => {
    const started = await unstable_startWorker({
      config: configPath,
      entrypoint: fileURLToPath(new URL("./fixtures/startup-warmup-entry.mts", import.meta.url)),
      dev: {
        server: { port: 0 },
        inspector: false,
        watch: false,
        logLevel: "none",
        persist: false,
      },
    });
    try {
      await started.ready;
      const text = await (await fetch(`${(await started.url).origin}/__startup-warmup`)).text();
      const report = JSON.parse(
        text.startsWith("{") ? text : JSON.stringify({ error: text }),
      ) as Awaited<ReturnType<typeof warmUp>>;
      expect(report.error).toBeUndefined();
      expect(report.logs).toEqual([]);
      expect(report.misses).toEqual([]);
      expect(report.statuses).toEqual(
        [...recorded.steps, ...recorded.steps].map((step) => step.status),
      );
    } finally {
      await started.dispose();
    }
  }, 120_000);
});
