import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy, unstable_dev, type Unstable_DevWorker } from "wrangler";
import { nextDispatchDate, upcomingDispatchDates } from "../../api/src/common/dispatch-sms-time.ts";
import { hashDeliveryAgentToken } from "../../api/src/finance/delivery-agent-token.ts";
import { firstToLastDispatchRule } from "../../../packages/contracts/src/store.ts";
import {
  DispatchScheduler,
  dispatchJobsForWindow,
  prepareUpcomingDispatch,
  type DispatchSchedule,
} from "../src/dispatch-scheduler.mts";
import type { commitCommand } from "../src/command-transaction.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

describe("dispatch alarm windows", () => {
  const eastern = {
    storeId: "east",
    timezone: "America/New_York",
    rule: firstToLastDispatchRule,
    startOn: "2025-01-01",
    sendTime: "21:00",
  };
  const forTime = (date: string, config: DispatchSchedule = eastern) =>
    dispatchJobsForWindow([config], Date.parse(date));
  it("schedules local evenings and stops targeting yesterday at midnight", () => {
    expect(forTime("2025-01-18T01:55:00Z")).toMatchObject([
      {
        sendingDate: "2025-01-17",
        targetDate: "2025-01-18",
        startsAt: Date.parse("2025-01-18T02:00:00Z"),
        expiresAt: Date.parse("2025-01-18T05:00:00Z"),
      },
    ]);
    expect(forTime("2025-07-18T00:55:00Z")).toMatchObject([
      {
        sendingDate: "2025-07-17",
        targetDate: "2025-07-18",
        startsAt: Date.parse("2025-07-18T01:00:00Z"),
        expiresAt: Date.parse("2025-07-18T04:00:00Z"),
      },
    ]);
    expect(forTime("2025-07-18T02:00:00Z")).toMatchObject([
      { startsAt: Date.parse("2025-07-18T02:00:00Z") },
    ]);
    expect(forTime("2025-07-18T04:00:00Z")).toEqual([]);
    expect(forTime("2025-07-18T02:00:00Z", { ...eastern, startOn: "2025-07-18" })).toEqual([]);
  });
  it("handles the missing spring hour and uses one target during the repeated autumn hour", () => {
    expect(forTime("2025-03-09T06:57:00Z", { ...eastern, sendTime: "02:30" })).toMatchObject([
      {
        startsAt: Date.parse("2025-03-09T07:00:00Z"),
        targetDate: "2025-03-10",
      },
    ]);
    const autumn = { ...eastern, sendTime: "01:30" };
    expect(forTime("2025-11-02T05:25:00Z", autumn)).toMatchObject([
      { targetDate: "2025-11-03", startsAt: Date.parse("2025-11-02T05:30:00Z") },
    ]);
    expect(forTime("2025-11-02T06:25:00Z", autumn)).toMatchObject([
      { targetDate: "2025-11-03", startsAt: Date.parse("2025-11-02T06:30:00Z") },
    ]);
  });
});

let runtime: Unstable_DevWorker | undefined;
let directory: string | undefined;
const agentToken = "mna_525abbc4c1_dispatch-scheduler-fixture";
const runtimeEntry = fileURLToPath(
  new URL("./fixtures/dispatch-scheduler-runtime.mts", import.meta.url),
);
type Database = Parameters<typeof commitCommand>[0];
const now = new Date();
const today = now.toISOString().slice(0, 10);
const target = nextDispatchDate(today);
const dateOfSettlement = now.toISOString();

async function seed(database: Database) {
  const stores = [
    { code: "431001", kind: "queue" },
    { code: "431002", kind: "rest" },
    { code: "431003", kind: "pending" },
    { code: "431004", kind: "config-future" },
    { code: "431005", kind: "expire" },
    { code: "431006", kind: "owner-disabled" },
    { code: "431007", kind: "manual" },
    { code: "431008", kind: "fault" },
  ];
  for (const store of stores) {
    const storeId = randomUUID(),
      ownerId = randomUUID(),
      ownerMembership = randomUUID(),
      staff = randomUUID();
    const roster = [staff, ownerMembership];
    const weekly = Object.fromEntries(
      ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => [
        day,
        store.kind === "rest" ? [] : roster,
      ]),
    );
    const addUser = database.prepare(
      "INSERT INTO users (id, firebase_uid, phone_e164, status, updated_at) VALUES (?, ?, ?, ?, ?)",
    );
    const addStore =
      database.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps,
      status, automatic_dispatch_enabled, dispatch_rule_id, weekly_dispatch_json, weekly_dispatch_effective_from, updated_at)
      VALUES (?, ?, 'Scheduled dispatch fixture', 'UTC', '22:00', 6000, 'ACTIVE', 1, ?, ?, ?, ?)`);
    const addMember =
      database.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const setup = [
      addUser.bind(
        ownerId,
        `dispatch-${store.code}`,
        `+1202555${store.code.slice(2)}`,
        store.kind === "owner-disabled" ? "DISABLED" : "ACTIVE",
        dateOfSettlement,
      ),
      addStore.bind(
        storeId,
        store.code,
        firstToLastDispatchRule,
        JSON.stringify(weekly),
        today,
        dateOfSettlement,
      ),
      addMember.bind(
        ownerMembership,
        storeId,
        ownerId,
        "OWNER",
        "Manager",
        "manager",
        dateOfSettlement,
      ),
      addMember.bind(
        staff,
        storeId,
        null,
        "EMPLOYEE",
        "Test\nStaff",
        "test staff",
        dateOfSettlement,
      ),
      database
        .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
        .bind(ownerMembership, storeId),
      database
        .prepare(
          `INSERT INTO dispatch_sms_settings (store_id, enabled, send_time_local, phone_e164, start_on_date)
        VALUES (?, 1, '00:00', '+12025550199', ?)`,
        )
        .bind(storeId, store.kind === "config-future" ? target : today),
    ];
    if (store.kind === "queue")
      setup.push(
        database
          .prepare(
            `INSERT INTO closing_delivery_agents (id, store_id, token_hash, token_prefix, created_by, updated_at)
      VALUES (?, ?, ?, '525abbc4c1', ?, ?)`,
          )
          .bind(
            randomUUID(),
            storeId,
            hashDeliveryAgentToken(agentToken),
            ownerId,
            dateOfSettlement,
          ),
      );
    if (store.kind === "pending" || store.kind === "manual") {
      const boardId = randomUUID();
      setup.push(
        database
          .prepare(
            `INSERT INTO daily_boards (id, store_id, business_date, ranking_pending, updated_at)
        VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(boardId, storeId, target, Number(store.kind === "pending"), dateOfSettlement),
      );
      setup.push(
        ...[ownerMembership, staff].map((member, index) =>
          database
            .prepare(
              `INSERT INTO daily_employee_rows
        (id, board_id, store_id, membership_id, position, is_hidden, added_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              randomUUID(),
              boardId,
              storeId,
              member,
              index === 0 ? "100000000010000000000" : "100000000020000000000",
              Number(store.kind === "manual" && index === 1),
              ownerId,
              dateOfSettlement,
            ),
        ),
      );
      if (store.kind === "manual")
        setup.push(
          database
            .prepare(
              `INSERT INTO audit_logs (id, store_id, source, action, entity_type,
        entity_id, business_date, after_json, request_id) VALUES (?, ?, 'api', 'board.rows_reordered', 'daily_board', ?, ?, '{"version":1}', 'fixture')`,
            )
            .bind(randomUUID(), storeId, boardId, target),
        );
    }
    if (store.kind === "expire") {
      const before = nextDispatchDate(
        new Date(now.getTime() - 48 * 3_600_000).toISOString().slice(0, 10),
      );
      const addJob =
        database.prepare(`INSERT INTO dispatch_sms_deliveries (id, store_id, target_date, recipient_phone_e164,
        status, body, lease_token, lease_expires_at, dispatch_started_at, updated_at) VALUES (?, ?, ?, '+12025550199', ?, 'Test', ?, ?, ?, ?)`);
      setup.push(
        addJob.bind(randomUUID(), storeId, today, "QUEUED", null, null, null, dateOfSettlement),
      );
      setup.push(
        addJob.bind(
          randomUUID(),
          storeId,
          before,
          "CLAIMED",
          "started-lease",
          dateOfSettlement,
          dateOfSettlement,
          dateOfSettlement,
        ),
      );
    }
    await database.batch(setup);
  }
  await database
    .prepare(
      `CREATE TRIGGER fixture_reject_dispatch_insert BEFORE INSERT ON dispatch_sms_deliveries
    WHEN EXISTS (SELECT 1 FROM stores WHERE id = NEW.store_id AND store_code = '431008')
    BEGIN SELECT RAISE(ABORT, 'injected dispatch insert failure'); END`,
    )
    .run();
}

describe("dispatch alarms and Mac agent handoff in workerd", () => {
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "massage-note-dispatch-runtime-"));
    const configPath = join(directory, "wrangler.json");
    const persist = join(directory, "storage");
    await writeFile(
      configPath,
      JSON.stringify({
        name: "massage-note-dispatch-fixture",
        main: runtimeEntry,
        compatibility_date: "2026-12-15",
        send_metrics: false,
        d1_databases: [
          {
            binding: "DB",
            database_name: "dispatch-fixture",
            database_id: "00000000-0000-4000-8000-000000000045",
          },
        ],
        durable_objects: {
          bindings: [{ name: "DISPATCH_SCHEDULER", class_name: "DispatchScheduler" }],
        },
        migrations: [{ tag: "v1", new_sqlite_classes: ["DispatchScheduler"] }],
      }),
    );
    const platform = await getPlatformProxy<{ DB: Database }>({
      configPath,
      persist: { path: join(persist, "v3") },
      envFiles: [],
      remoteBindings: false,
    });
    try {
      await applyD1Migrations(platform.env.DB);
      await seed(platform.env.DB);
    } finally {
      await platform.dispose();
    }
    runtime = await unstable_dev(runtimeEntry, {
      config: configPath,
      persist: true,
      persistTo: persist,
      local: true,
      envFiles: [],
      ip: "127.0.0.1",
      logLevel: "error",
      experimental: {
        disableExperimentalWarning: true,
        disableDevRegistry: true,
        watch: false,
        showInteractiveDevSession: false,
        forceLocal: true,
      },
    });
  }, 20_000);

  afterAll(async () => {
    await runtime?.stop();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("persists eligible tasks once, preserves a send checkpoint, and returns the prepared text to the agent", async () => {
    const plan = () => runtime!.fetch("/plan", { method: "POST" });
    expect((await plan()).status).toBe(204);
    const fenced = await (
      await runtime!.fetch("/result")
    ).json<{ queued: { target_date: string }[] }>();
    expect(fenced.queued.some((job) => job.target_date === target)).toBe(false);
    expect((await runtime!.fetch("/writes?enabled=1", { method: "POST" })).status).toBe(204);
    const scheduled = await Promise.all([plan(), plan()]);
    expect(scheduled.map((response) => response.status)).toEqual([204, 204]);
    type Job = {
      store_code: string;
      id: string;
      target_date: string;
      status: string;
      body: string | null;
      last_error_code: string | null;
    };
    const result = await vi.waitFor(
      async () => {
        const data = await (
          await runtime!.fetch("/result")
        ).json<{ queued: Job[]; weekly: object[]; audit: object[] }>();
        expect(data.queued.filter((job) => job.target_date === target)).toHaveLength(6);
        return data;
      },
      { timeout: 6000, interval: 50 },
    );

    const each = new Map(
      result.queued.filter((job) => job.target_date === target).map((job) => [job.store_code, job]),
    );
    expect(each.get("431001")).toMatchObject({
      status: "QUEUED",
      recipient_phone_e164: "+12025550199",
      body: `${target}排工顺序\n第一：Test Staff\n第二：Manager`,
    });
    expect(each.get("431002")).toMatchObject({
      status: "QUEUED",
      body: `${target}排工顺序\n明日暂无排工`,
    });
    expect(each.get("431003")).toMatchObject({
      status: "CANCELLED",
      last_error_code: "RANKING_NOT_READY",
      body: null,
    });
    expect(each.has("431004")).toBe(false);
    expect(each.get("431006")).toMatchObject({
      status: "CANCELLED",
      last_error_code: "RANKING_NOT_READY",
    });
    expect(each.get("431007")).toMatchObject({
      status: "QUEUED",
      body: `${target}排工顺序\n第一：Manager`,
    });
    expect(
      result.queued.find((job) => job.store_code === "431005" && job.target_date === today),
    ).toMatchObject({
      status: "CANCELLED",
      last_error_code: "EXPIRED",
      lease_token: null,
    });
    expect(
      result.queued.find((job) => job.store_code === "431005" && job.target_date < today),
    ).toMatchObject({
      status: "CLAIMED",
      dispatch_started_at: dateOfSettlement,
      lease_token: "started-lease",
    });
    expect(result.audit).toContainEqual({
      store_code: "431001",
      source: "scheduler",
      actor_user_id: null,
      actor_membership_id: null,
      action: "board.weekly_dispatch_applied",
    });
    expect((await plan()).status).toBe(204);
    expect(await (await runtime!.fetch("/result")).json()).toEqual(result);
    expect(result.weekly).not.toContainEqual(expect.objectContaining({ store_code: "431008" }));
    expect((await runtime!.fetch("/fault", { method: "DELETE" })).status).toBe(204);

    const agent = (path: string, body?: object) =>
      runtime!.fetch(`/api/v1/dispatch-sms-agent/jobs${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${agentToken}`, "Content-Type": "application/json" },
        ...(body && { body: JSON.stringify(body) }),
      });
    const claimed = await agent("/claim");
    expect(claimed.status).toBe(201);
    const receipt = await claimed.json<{
      id: string;
      leaseToken: string;
      dispatchStarted: boolean;
    }>();
    expect(receipt).toMatchObject({ id: each.get("431001")!.id, dispatchStarted: false });
    const prepared = await agent(`/${receipt.id}/prepare-text`, { leaseToken: receipt.leaseToken });
    expect(await prepared.json()).toEqual({ authorized: true, text: each.get("431001")!.body });
    const authorized = await agent(`/${receipt.id}/authorize`, {
      leaseToken: receipt.leaseToken,
      startDispatch: true,
    });
    expect(await authorized.json()).toEqual({ authorized: true, dispatchRecorded: true });
    const again = await agent(`/${receipt.id}/authorize`, {
      leaseToken: receipt.leaseToken,
      startDispatch: true,
    });
    expect(await again.json()).toEqual({ authorized: false });

    const recovered = await vi.waitFor(
      async () => {
        const data = await (
          await runtime!.fetch("/result")
        ).json<{ queued: Job[]; weekly: object[] }>();
        expect(
          data.queued.filter((job) => job.store_code === "431008" && job.target_date === target),
        ).toHaveLength(1);
        return data;
      },
      { timeout: 19_000, interval: 250 },
    );
    expect(
      recovered.weekly.filter((entry) => "store_code" in entry && entry.store_code === "431008"),
    ).toHaveLength(1);
  }, 23_000);
});

describe("dispatch jobs skipped while writes are fenced or the store is ineligible", () => {
  let db: Database;
  let dispose: (() => Promise<void>) | undefined;
  const storeId = randomUUID();
  const jobs = new Map<string, unknown>();
  let alarm: number | null = null;
  const storage = {
    async list(options: { prefix: string }) {
      return new Map(
        [...jobs]
          .filter(([key]) => key.startsWith(options.prefix))
          .map(([key, value]) => [key, structuredClone(value)]),
      );
    },
    async put(key: string, value: unknown) {
      jobs.set(key, structuredClone(value));
    },
    async delete(key: string) {
      return jobs.delete(key);
    },
    async getAlarm() {
      return alarm;
    },
    async setAlarm(time: number) {
      alarm = time;
    },
    async deleteAlarm() {
      alarm = null;
    },
    async transaction<T>(run: (transaction: unknown) => Promise<T>) {
      return run(storage);
    },
  };
  const scheduler = () =>
    new DispatchScheduler({ storage } as unknown as DurableObjectState, {
      DB: db as unknown as D1Database,
    });
  const plan = async () =>
    expect(
      (
        await scheduler().fetch(
          new Request("https://dispatch-scheduler.internal/plan", { method: "POST" }),
        )
      ).status,
    ).toBe(204);
  const deliveries = async () =>
    (
      await db
        .prepare(
          "SELECT status FROM dispatch_sms_deliveries WHERE store_id = ? AND target_date = ?",
        )
        .bind(storeId, target)
        .all()
    ).results;

  beforeAll(async () => {
    const platform = await getPlatformProxy<{ DB: Database }>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    db = platform.env.DB;
    dispose = platform.dispose;
    await applyD1Migrations(db);
    const ownerId = randomUUID(),
      ownerMembership = randomUUID();
    await db.batch([
      db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
      db
        .prepare(
          "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, 'dispatch-drop', '+12025550177', ?)",
        )
        .bind(ownerId, dateOfSettlement),
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status,
        automatic_dispatch_enabled, dispatch_rule_id, weekly_dispatch_json, weekly_dispatch_effective_from, updated_at)
        VALUES (?, '431101', 'Dropped dispatch fixture', 'UTC', '22:00', 6000, 'ACTIVE', 1, ?, NULL, NULL, ?)`,
        )
        .bind(storeId, firstToLastDispatchRule, dateOfSettlement),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'OWNER', 'Manager', 'manager', ?)`,
        )
        .bind(ownerMembership, storeId, ownerId, dateOfSettlement),
      db
        .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
        .bind(ownerMembership, storeId),
      db
        .prepare(
          `INSERT INTO dispatch_sms_settings (store_id, enabled, send_time_local, phone_e164, start_on_date)
        VALUES (?, 1, '00:00', '+12025550199', ?)`,
        )
        .bind(storeId, today),
    ]);
  });
  afterAll(async () => {
    await dispose?.();
  });

  it("forgets fenced or ineligible jobs so the next plan recreates them once the store can send", async () => {
    await plan();
    expect(jobs.size).toBe(1);
    await db.prepare("UPDATE application_write_control SET enabled = 0 WHERE id = 1").run();
    await scheduler().alarm();
    expect(jobs.size).toBe(0);
    expect(await deliveries()).toEqual([]);
    await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
    await plan();
    expect(jobs.size).toBe(1);

    await db
      .prepare("UPDATE dispatch_sms_settings SET enabled = 0 WHERE store_id = ?")
      .bind(storeId)
      .run();
    await scheduler().alarm();
    expect(jobs.size).toBe(0);
    expect(await deliveries()).toEqual([]);
    await db
      .prepare("UPDATE dispatch_sms_settings SET enabled = 1 WHERE store_id = ?")
      .bind(storeId)
      .run();
    await plan();
    await scheduler().alarm();
    expect(await deliveries()).toHaveLength(1);
    expect([...jobs.values()]).toMatchObject([{ retryAt: null }]);
  });
});

describe("upcoming dispatch days", () => {
  let db: Database;
  let dispose: (() => Promise<void>) | undefined;
  const storeId = randomUUID(),
    ownerId = randomUUID(),
    todayBoard = randomUUID();
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
  const names = new Map([
    [a, "A"],
    [b, "B"],
    [c, "C"],
  ]);
  const dates = upcomingDispatchDates(now, "UTC");
  const stored = new Map<string, unknown>();
  const requests: string[] = [];
  const storage = {
    async list({ prefix }: { prefix: string }) {
      return new Map([...stored].filter(([key]) => key.startsWith(prefix)));
    },
    async put(key: string, value: unknown) {
      stored.set(key, value);
    },
  };
  class FixedClock extends DispatchScheduler {
    protected override now() {
      return now.getTime();
    }
  }
  const namespace = {
    getByName: () => ({
      fetch: (url: string, init: RequestInit) => {
        requests.push(new URL(url).pathname);
        return new FixedClock({ storage } as unknown as DurableObjectState, {
          DB: db as unknown as D1Database,
        }).fetch(new Request(url, init));
      },
    }),
  } as unknown as DurableObjectNamespace;
  const prepare = async () => {
    requests.length = 0;
    await prepareUpcomingDispatch(namespace);
    return requests.length;
  };
  const orders = async () => {
    const { results } = await db
      .prepare(
        `SELECT b.business_date AS date, r.membership_id AS member FROM daily_boards b
      JOIN daily_employee_rows r ON r.board_id = b.id WHERE b.store_id = ? AND b.business_date > ? ORDER BY b.business_date, r.position`,
      )
      .bind(storeId, today)
      .all<{ date: string; member: string }>();
    return dates.map((date) =>
      results
        .filter((row) => row.date === date)
        .map((row) => names.get(row.member))
        .join(""),
    );
  };
  const setToday = (order: string[]) =>
    db.batch([
      ...order.map((member, index) =>
        db
          .prepare(
            "UPDATE daily_employee_rows SET position = ? WHERE board_id = ? AND membership_id = ?",
          )
          .bind(`1000000000${index}0000000000`, todayBoard, member),
      ),
      db.prepare("UPDATE daily_boards SET version = version + 1 WHERE id = ?").bind(todayBoard),
    ]);

  beforeAll(async () => {
    const platform = await getPlatformProxy<{ DB: Database }>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    db = platform.env.DB;
    dispose = platform.dispose;
    await applyD1Migrations(db);
    const weekly = Object.fromEntries(
      ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((day) => [
        day,
        [a, b, c],
      ]),
    );
    await db.batch([
      db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
      db
        .prepare(
          "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, 'dispatch-upcoming', '+12025550178', ?)",
        )
        .bind(ownerId, dateOfSettlement),
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status,
        automatic_dispatch_enabled, dispatch_rule_id, weekly_dispatch_json, weekly_dispatch_effective_from, updated_at)
        VALUES (?, '431201', 'Upcoming dispatch fixture', 'UTC', '22:00', 6000, 'ACTIVE', 1, ?, ?, ?, ?)`,
        )
        .bind(storeId, firstToLastDispatchRule, JSON.stringify(weekly), today, dateOfSettlement),
      ...[a, b, c].map((id) =>
        db
          .prepare(
            `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            storeId,
            id === a ? ownerId : null,
            id === a ? "OWNER" : "EMPLOYEE",
            names.get(id)!,
            names.get(id)!.toLowerCase(),
            dateOfSettlement,
          ),
      ),
      db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(a, storeId),
      db
        .prepare(
          "INSERT INTO daily_boards (id, store_id, business_date, weekly_dispatch_applied_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(todayBoard, storeId, today, dateOfSettlement, dateOfSettlement),
      ...[a, b, c].map((id, index) =>
        db
          .prepare(
            `INSERT INTO daily_employee_rows (id, board_id, store_id, membership_id, position, added_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            randomUUID(),
            todayBoard,
            storeId,
            id,
            `1000000000${index}0000000000`,
            ownerId,
            dateOfSettlement,
          ),
      ),
    ]);
  });
  afterAll(async () => {
    await dispose?.();
  });

  it("keeps three ranked days ahead without the SMS, follows today's changes and stops once nothing changed", async () => {
    await prepare();
    expect(await orders()).toEqual(["BCA", "CAB", "ABC"]);
    // Our own writes moved the ranking revision: one confirming pass, then only the listing request.
    expect(await prepare()).toBe(5);
    expect(await prepare()).toBe(1);

    await setToday([b, a, c]);
    await prepare();
    expect(await orders()).toEqual(["ACB", "CBA", "BAC"]);
  });

  it("keeps a manual future order and ranks the later day from it", async () => {
    const board = await db
      .prepare("SELECT id, version FROM daily_boards WHERE store_id = ? AND business_date = ?")
      .bind(storeId, dates[1]!)
      .first<{ id: string; version: number }>();
    await db.batch([
      ...[b, c, a].map((member, index) =>
        db
          .prepare(
            "UPDATE daily_employee_rows SET position = ? WHERE board_id = ? AND membership_id = ?",
          )
          .bind(`1000000000${index}0000000000`, board!.id, member),
      ),
      db.prepare("UPDATE daily_boards SET version = version + 1 WHERE id = ?").bind(board!.id),
      db
        .prepare(
          `INSERT INTO audit_logs (id, store_id, source, action, entity_type, entity_id, business_date, after_json, request_id)
        VALUES (?, ?, 'api', 'board.rows_reordered', 'daily_board', ?, ?, ?, 'fixture')`,
        )
        .bind(
          randomUUID(),
          storeId,
          board!.id,
          dates[1]!,
          JSON.stringify({ version: board!.version + 1 }),
        ),
    ]);
    await prepare();
    expect(await orders()).toEqual(["ACB", "BCA", "CAB"]);
  });

  it("retries after writes were fenced and skips a store that turned ranking off", async () => {
    await db.prepare("UPDATE application_write_control SET enabled = 0 WHERE id = 1").run();
    expect(await prepare()).toBe(1);
    await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
    await setToday([c, a, b]);
    await prepare();
    expect((await orders())[0]).toBe("ABC");
    await db
      .prepare(
        "UPDATE stores SET automatic_dispatch_enabled = 0, version = version + 1 WHERE id = ?",
      )
      .bind(storeId)
      .run();
    expect(await prepare()).toBe(1);
  });
});
