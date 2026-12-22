import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { ApiContext } from "../src/api-http.mts";
import { invokeApiRoute } from "../src/internal-invoke.mts";
import { workBotRouteQueries } from "../src/work-bot-work.mts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
type Statement = ReturnType<Env["DB"]["prepare"]>;
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://work-bot-budget.test";
const token = `mnw_${"b".repeat(48)}`;
const storeId = randomUUID(),
  serviceId = randomUUID();
const startAt = new Date("2026-12-16T17:00:00.000Z");
const group = { platform: "WECHATPAD", botId: "bot-budget", groupId: "group-budget" };
const names = ["Ann", "Bob", "Cid", "Dee", "Eve", "Fay", "Gus", "Hal", "Ivy", "Jon"];
const members = new Map(names.map((name) => [name, randomUUID()]));
const counter = { queries: 0 };

beforeAll(async () => {
  const proxy = await getPlatformProxy<Pick<Env, "DB">>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  db = proxy.env.DB;
  dispose = proxy.dispose;
  await applyD1Migrations(db);
  const now = startAt.toISOString();
  const user = db.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
  );
  const member =
    db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, joined_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    db
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, '271828', '预算测试店', 'America/New_York', '04:00', 5000, 'ACTIVE', ?)`,
      )
      .bind(storeId, now),
    ...names.flatMap((name, index) => {
      const userId = randomUUID();
      return [
        user.bind(userId, `budget-${name}`, `+12025550${String(index).padStart(3, "0")}`, now),
        member.bind(
          members.get(name)!,
          storeId,
          userId,
          index ? "EMPLOYEE" : "OWNER",
          name,
          name.toLowerCase(),
          now,
          now,
        ),
      ];
    }),
    db
      .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
      .bind(members.get("Ann")!, storeId),
    db
      .prepare(
        `INSERT INTO service_items (id, store_id, full_name, short_name, duration_minutes, price_cents, default_commission_bps, position, updated_at)
      VALUES (?, ?, 'Deep Tissue', 'Deep', 60, 10000, 5000, 0, ?)`,
      )
      .bind(serviceId, storeId, now),
    db
      .prepare(
        "INSERT INTO service_item_price_options (service_item_id, duration_minutes, price_cents, position) VALUES (?, 60, 10000, 0)",
      )
      .bind(serviceId),
    db
      .prepare(
        `INSERT INTO work_bot_aliases (id, store_id, alias, alias_normalized, service_item_id, duration_minutes, created_at, updated_at)
      VALUES (?, ?, 'Deep', 'deep', ?, 60, ?, ?)`,
      )
      .bind(randomUUID(), storeId, serviceId, now, now),
  ]);
});
afterAll(async () => {
  await dispose?.();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(startAt.getTime() + 60 * 60_000));
});
afterEach(() => {
  vi.useRealTimers();
});

/** Counts D1 calls the way the Workers Free plan does: each statement run and each batch is one query. */
function countingDatabase() {
  const real = new WeakMap<object, Statement>();
  const wrap = (statement: Statement): Statement => {
    const wrapped = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      first: (...args: [string?]) => {
        counter.queries++;
        return statement.first(...(args as []));
      },
      all: () => {
        counter.queries++;
        return statement.all();
      },
      run: () => {
        counter.queries++;
        return statement.run();
      },
      raw: (...args: unknown[]) => {
        counter.queries++;
        return (statement.raw as (...values: unknown[]) => unknown)(...args);
      },
    } as unknown as Statement;
    real.set(wrapped as object, statement);
    return wrapped;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql)),
    batch: (statements: Statement[]) => {
      counter.queries++;
      return db.batch(statements.map((statement) => real.get(statement as object) ?? statement));
    },
  };
}

function environment() {
  return {
    DB: countingDatabase(),
    LANGBOT_WORK_TOKEN: token,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: {
      getByName: () => ({ fetch: async () => Response.json({ uid: "budget-Ann" }) }),
    },
  } as unknown as Env;
}

async function send(senderId: string, messageId: string, rawText: string, parsedIntent?: object) {
  counter.queries = 0;
  const response = await worker.fetch(
    new Request(`${origin}/api/v1/integrations/langbot/work-events`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "Idempotency-Key": `wechatpad:${group.botId}:${messageId}`,
      },
      body: JSON.stringify({
        ...group,
        senderId,
        messageId,
        rawText,
        occurredAt: new Date().toISOString(),
        ...(parsedIntent && { parsedIntent }),
      }),
    }),
    environment(),
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
    queries: counter.queries,
  };
}

/** Runs a work-record route the way the bot does: `invokeApiRoute` acting as Ann's verified binding. */
async function route(method: "POST" | "PATCH" | "DELETE", path: string, body: object, key: string) {
  const bindingId = await db
    .prepare("SELECT id FROM work_bot_member_bindings WHERE membership_id = ?")
    .bind(members.get("Ann")!)
    .first<string>("id");
  counter.queries = 0;
  const context = {
    request: new Request(`${origin}/api/v1/integrations/langbot/work-events`, { method: "POST" }),
    requestId: randomUUID(),
    params: {},
    database: environment().DB as unknown as D1Database,
    sessionCookieName: "massage_note_session",
  } satisfies ApiContext;
  try {
    const result = await invokeApiRoute(context, {
      method,
      path: `/stores/${storeId}${path}`,
      body,
      idempotencyKey: `budget-${key}-0123456789abcdef`,
      actingWorkBot: { bindingId: bindingId!, membershipId: members.get("Ann")!, storeId },
    });
    return {
      status: result.status,
      queries: counter.queries,
      body: result.body as Record<string, unknown>,
    };
  } catch (error) {
    return {
      status: (error as { status?: number }).status ?? 500,
      queries: counter.queries,
      body: { error: String(error) },
    };
  }
}

const pending = () =>
  db
    .prepare(
      "SELECT COUNT(*) AS rows FROM work_records WHERE store_id = ? AND status = 'PENDING_PAYMENT'",
    )
    .bind(storeId)
    .first<number>("rows");
const finishAll = (people: string[]) => ({
  kind: "BATCH",
  actions: people.map((name) => ({
    kind: "FINISH",
    memberName: name,
    memberMention: name,
    serviceAmount: "100",
    tipAmount: "5",
    paymentMethod: "CASH",
  })),
});

it("keeps the largest accepted batches within 50 D1 queries and refuses larger ones before writing", async () => {
  vi.setSystemTime(startAt);
  expect((await send("wx-Ann", "bind-store", "绑定店铺 271828")).body).toMatchObject({
    outcome: "STORE_BOUND",
  });
  for (const name of names)
    expect((await send(`wx-${name}`, `bind-${name}`, `绑定 ${name}`)).body).toMatchObject({
      outcome: "MEMBER_BOUND",
    });

  // Ten is the largest batch LangBot may send.
  const started = await send("wx-Ann", "start-ten", `${names.join(" ")} 上工 Deep`, {
    kind: "BATCH",
    actions: names.map((name) => ({
      kind: "START",
      serviceAlias: "Deep",
      memberName: name,
      memberMention: name,
    })),
  });
  expect(started.body).toMatchObject({ outcome: "BATCH_COMPLETED" });
  expect(started.queries).toBeLessThanOrEqual(30);
  expect(await pending()).toBe(10);

  vi.setSystemTime(new Date(startAt.getTime() + 60 * 60_000));
  // Work-record routes commit one by one, so a batch may hold only one FINISH/ADJUST child (see planChange).
  const three = await send(
    "wx-Ann",
    "finish-three",
    "Ann Bob Cid 下了 各收 100 5 现金",
    finishAll(["Ann", "Bob", "Cid"]),
  );
  expect(three).toMatchObject({ status: 400, body: { code: "WORK_BOT_BATCH_SPLIT_REQUIRED" } });
  expect(three.queries).toBeLessThan(50);
  expect(await pending()).toBe(10);
  expect(
    await db
      .prepare("SELECT COUNT(*) AS rows FROM work_bot_operations WHERE message_id = 'finish-three'")
      .first("rows"),
  ).toBe(0);

  // The largest accepted batch with a route child: one finish next to starts.
  expect(
    (
      await send("wx-Ann", "finish-ann", "Ann 下了 100 5 现金", {
        kind: "FINISH",
        memberName: "Ann",
        memberMention: "Ann",
        serviceAmount: "100",
        tipAmount: "5",
        paymentMethod: "CASH",
      })
    ).body,
  ).toMatchObject({ outcome: "WORK_FINISHED" });
  const mixed = await send("wx-Ann", "finish-start", "Ann 上工 Deep，Bob 下了 100 5 现金", {
    kind: "BATCH",
    actions: [
      { kind: "START", serviceAlias: "Deep", memberName: "Ann", memberMention: "Ann" },
      {
        kind: "FINISH",
        memberName: "Bob",
        memberMention: "Bob",
        serviceAmount: "100",
        tipAmount: "5",
        paymentMethod: "CASH",
      },
    ],
  });
  expect(mixed.body).toMatchObject({ outcome: "BATCH_COMPLETED" });
  expect(mixed.queries).toBeLessThanOrEqual(50);
  expect(await pending()).toBe(9);
});

it("budgets each work-record route at no less than the queries it uses", async () => {
  // Ann's binding acts with her own role (OWNER) once a manager verified it.
  await db
    .prepare("UPDATE work_bot_member_bindings SET verified_at = ? WHERE membership_id = ?")
    .bind(startAt.toISOString(), members.get("Ann")!)
    .run();
  const records = (
    await db
      .prepare(
        `SELECT r.id, r.version FROM work_records r WHERE r.store_id = ? AND r.status = 'PENDING_PAYMENT'`,
      )
      .bind(storeId)
      .all<Record<string, unknown>>()
  ).results;
  const [first, second] = records;
  const patch = await route(
    "PATCH",
    `/work-records/${first!.id as string}`,
    { version: first!.version, isHighlighted: true },
    "patch",
  );
  const confirm = await route(
    "POST",
    `/work-records/${first!.id as string}/confirm-payment`,
    {
      version: patch.body.version,
      cashServiceCents: 0,
      cardServiceCents: 0,
      cashTipCents: 0,
      cardTipCents: 0,
    },
    "confirm",
  );
  const save = await route(
    "POST",
    `/work-records/${second!.id as string}/save`,
    {
      details: { version: second!.version, isHighlighted: true },
      payment: {
        version: second!.version,
        cashServiceCents: 10000,
        cardServiceCents: 0,
        cashTipCents: 500,
        cardTipCents: 0,
      },
    },
    "save",
  );
  const removed = await route(
    "DELETE",
    `/work-records/${second!.id as string}`,
    { version: save.body.version },
    "delete",
  );
  const restored = await route(
    "POST",
    `/work-records/${second!.id as string}/restore`,
    { version: removed.body.version },
    "restore",
  );
  const created = await route(
    "POST",
    "/work-records",
    {
      employeeMembershipId: members.get("Jon"),
      startAt: new Date().toISOString(),
      serviceItemId: serviceId,
    },
    "create",
  );
  for (const [name, result] of Object.entries({ patch, confirm, save, removed, restored, created }))
    expect(result.status, name).toBeLessThan(300);
  const used = {
    save: save.queries,
    patch: patch.queries,
    confirmPayment: confirm.queries,
    visibility: Math.max(removed.queries, restored.queries),
    create: created.queries,
  };
  // Each budget is at least the measured use; a much larger budget would refuse batches that fit.
  for (const [name, queries] of Object.entries(used)) {
    const budget = workBotRouteQueries[name as keyof typeof used];
    expect(queries, name).toBeLessThanOrEqual(budget);
    expect(budget - queries, `${name}: ${JSON.stringify(used)}`).toBeLessThanOrEqual(
      name === "create" ? 5 : 2,
    );
  }
});
