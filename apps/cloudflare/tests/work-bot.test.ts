import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { workBotIntegrationActorId } from "../../api/src/work-bot/work-bot-values.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://work-bot-fixture.test";
const token = `mnw_${"w".repeat(48)}`;
const storeId = randomUUID(),
  serviceId = randomUUID();
const ownerUser = randomUUID(),
  staffUser = randomUUID(),
  ownerMember = randomUUID(),
  staffMember = randomUUID();
const storeCode = "481516";
const startAt = new Date("2026-12-16T17:00:00.000Z");
const group = { platform: "WECHATPAD", botId: "bot-fixture", groupId: "group-fixture" };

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
  const option = db.prepare(
    `INSERT INTO service_item_price_options (service_item_id, duration_minutes, price_cents, position) VALUES (?, ?, ?, ?)`,
  );
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    db
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, ?, '机器人测试店', 'America/New_York', '04:00', 5000, 'ACTIVE', ?)`,
      )
      .bind(storeId, storeCode, now),
    user.bind(ownerUser, "bot-owner", "+12025550181", now),
    user.bind(staffUser, "bot-staff", "+12025550182", now),
    member.bind(ownerMember, storeId, ownerUser, "OWNER", "店主", "店主", now, now),
    member.bind(staffMember, storeId, staffUser, "EMPLOYEE", "小王", "小王", now, now),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerMember, storeId),
    db
      .prepare(
        `INSERT INTO service_items (id, store_id, full_name, short_name, duration_minutes, price_cents, default_commission_bps, position, updated_at)
      VALUES (?, ?, 'Deep Tissue', '大力', 60, 10000, 5000, 0, ?)`,
      )
      .bind(serviceId, storeId, now),
    option.bind(serviceId, 60, 10000, 0),
    option.bind(serviceId, 90, 14000, 1),
  ]);
});
afterAll(async () => {
  await dispose?.();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(startAt);
});
afterEach(() => {
  vi.useRealTimers();
});

function environment(extra: Record<string, unknown> = {}, uid = "bot-owner") {
  return {
    DB: db,
    WEB_ORIGIN: origin,
    LANGBOT_WORK_TOKEN: token,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
    ...extra,
  } as unknown as Env;
}

function admin(uid: string, method: string, route = "", body?: object) {
  return worker.fetch(
    new Request(`${origin}/api/v1/stores/${storeId}/work-bot${route}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=work-bot",
        "Content-Type": "application/json",
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    environment({}, uid),
  );
}

function integration(
  path: string,
  body: object,
  options: { key?: string; authorization?: string; env?: Record<string, unknown> } = {},
) {
  return worker.fetch(
    new Request(`${origin}/api/v1/integrations/langbot/${path}`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Authorization: options.authorization ?? `Bearer ${token}`,
        ...(options.key && { "Idempotency-Key": options.key }),
      },
      body: JSON.stringify(body),
    }),
    environment(options.env),
  );
}

function message(
  senderId: string,
  messageId: string,
  rawText: string,
  occurredAt = new Date(),
  extra: object = {},
) {
  return { ...group, senderId, messageId, rawText, occurredAt: occurredAt.toISOString(), ...extra };
}

async function send(
  senderId: string,
  messageId: string,
  rawText: string,
  occurredAt?: Date,
  extra?: object,
) {
  const response = await integration(
    "work-events",
    message(senderId, messageId, rawText, occurredAt, extra),
    { key: `wechatpad:${group.botId}:${messageId}` },
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

it("manages aliases, instructions and versions only for store managers", async () => {
  expect(await (await admin("bot-staff", "GET")).json()).toMatchObject({
    code: "STORE_CAPABILITY_REQUIRED",
  });
  const initial = await admin("bot-owner", "GET");
  expect(initial.status).toBe(200);
  expect(await initial.json()).toEqual({
    groups: [],
    aliases: [],
    operations: [],
    instructions: "",
    instructionsVersion: 1,
  });

  expect(
    (
      await admin("bot-owner", "PATCH", "/instructions", {
        instructions: "大力默认 60 分钟",
        version: 1,
      })
    ).status,
  ).toBe(200);
  expect(
    await (
      await admin("bot-owner", "PATCH", "/instructions", { instructions: "stale", version: 1 })
    ).json(),
  ).toMatchObject({ code: "VERSION_CONFLICT", messageZh: "说明已被其他人修改，请刷新后重试" });
  expect(
    await (
      await admin("bot-staff", "PATCH", "/instructions", { instructions: "x", version: 2 })
    ).json(),
  ).toMatchObject({ code: "STORE_CAPABILITY_REQUIRED" });
  expect(
    await (await admin("bot-owner", "PATCH", "/instructions", { version: 2 })).json(),
  ).toMatchObject({ code: "VALIDATION_FAILED" });

  expect(
    await (
      await admin("bot-owner", "POST", "/aliases", {
        alias: "大力",
        serviceItemId: serviceId,
        durationMinutes: 45,
      })
    ).json(),
  ).toMatchObject({ code: "WORK_BOT_SERVICE_OPTION_INVALID" });
  expect(
    await (
      await admin("bot-owner", "POST", "/aliases", {
        alias: "  ",
        serviceItemId: serviceId,
        durationMinutes: 60,
      })
    ).json(),
  ).toMatchObject({ code: "VALIDATION_FAILED" });
  const created = await admin("bot-owner", "POST", "/aliases", {
    alias: " 大力 ",
    serviceItemId: serviceId,
    durationMinutes: 60,
  });
  expect(created.status).toBe(201);
  const alias = (await created.json()) as { id: string };
  expect(alias).toMatchObject({
    alias: "大力",
    aliasNormalized: "大力",
    durationMinutes: 60,
    isEnabled: true,
    version: 1,
    serviceItem: {
      id: serviceId,
      shortName: "大力",
      isEnabled: true,
      priceCents: 10000,
      priceOptions: [
        { durationMinutes: 60, priceCents: 10000 },
        { durationMinutes: 90, priceCents: 14000 },
      ],
    },
  });
  const extra = (await (
    await admin("bot-owner", "POST", "/aliases", {
      alias: "大力90",
      serviceItemId: serviceId,
      durationMinutes: 90,
    })
  ).json()) as { id: string };
  const update = {
    alias: "大力九十",
    serviceItemId: serviceId,
    durationMinutes: 90,
    isEnabled: false,
    version: 1,
  };
  expect(
    await (await admin("bot-owner", "PATCH", `/aliases/${extra.id}`, update)).json(),
  ).toMatchObject({ alias: "大力九十", isEnabled: false, version: 2 });
  expect(
    await (await admin("bot-owner", "PATCH", `/aliases/${extra.id}`, update)).json(),
  ).toMatchObject({ code: "WORK_BOT_VERSION_CONFLICT" });
  expect(
    await (await admin("bot-owner", "PATCH", `/aliases/${randomUUID()}`, update)).json(),
  ).toMatchObject({ code: "WORK_BOT_ALIAS_NOT_FOUND" });
  expect(
    await (await admin("bot-owner", "DELETE", `/aliases/${extra.id}`, { version: 1 })).json(),
  ).toMatchObject({ code: "WORK_BOT_VERSION_CONFLICT" });
  expect(
    await (await admin("bot-owner", "DELETE", `/aliases/${extra.id}`, { version: 2 })).json(),
  ).toEqual({ deleted: true });

  const settings = (await (await admin("bot-owner", "GET")).json()) as Record<string, unknown>;
  expect(settings).toMatchObject({
    instructions: "大力默认 60 分钟",
    instructionsVersion: 2,
    aliases: [
      {
        id: alias.id,
        serviceItem: {
          id: serviceId,
          fullName: "Deep Tissue",
          shortName: "大力",
          isEnabled: true,
          deletedAt: null,
        },
      },
    ],
  });
  const audits = await db
    .prepare(
      `SELECT a.action, a.source, a.actor_user_id, json_extract(a.actor_snapshot_json, '$.role') AS role,
    (SELECT COUNT(*) FROM domain_outbox o WHERE json_extract(o.payload_json, '$.auditLogId') = a.id) AS outbox
    FROM audit_logs a WHERE a.store_id = ? AND a.action LIKE 'work_bot.%' ORDER BY a.created_at, a.rowid`,
    )
    .bind(storeId)
    .all();
  expect(audits.results).toEqual(
    [
      "work_bot.instructions_updated",
      "work_bot.alias_created",
      "work_bot.alias_created",
      "work_bot.alias_updated",
      "work_bot.alias_deleted",
    ].map((action) => ({
      action,
      source: "api",
      actor_user_id: ownerUser,
      role: "OWNER",
      outbox: 1,
    })),
  );
});

it("rejects missing or wrong LangBot credentials and mismatched receipts", async () => {
  const context = { ...group, senderId: "wx-staff" };
  expect(
    await (
      await integration("work-context", context, { env: { LANGBOT_WORK_TOKEN: "short" } })
    ).json(),
  ).toMatchObject({ code: "WORK_BOT_NOT_CONFIGURED", messageZh: "记工机器人接口尚未配置" });
  const wrong = await integration("work-context", context, {
    authorization: `Bearer ${"x".repeat(52)}`,
  });
  expect(wrong.status).toBe(401);
  expect(await wrong.json()).toMatchObject({ code: "WORK_BOT_TOKEN_INVALID" });
  const unbound = await integration("work-context", context);
  expect(unbound.status).toBe(201);
  expect(await unbound.json()).toEqual({
    status: "UNBOUND",
    storeName: null,
    actorName: null,
    aliases: [],
    members: [],
  });
  const mismatch = await integration("work-events", message("wx-staff", "m-1", "帮助"), {
    key: `wechatpad:${group.botId}:other-message`,
  });
  expect(await mismatch.json()).toMatchObject({ code: "WORK_BOT_IDEMPOTENCY_MISMATCH" });
});

it("binds the group and member, starts and finishes work, then answers queries", async () => {
  expect((await send("wx-staff", "unbound-start", "上工 大力")).body).toMatchObject({
    outcome: "GROUP_NOT_BOUND",
  });
  expect((await send("wx-staff", "bind-store", `绑定店铺 ${storeCode}`)).body).toMatchObject({
    outcome: "STORE_BOUND",
  });
  expect((await send("wx-stranger", "stranger-start", "上工 大力")).body).toMatchObject({
    outcome: "MEMBER_NOT_BOUND",
  });
  expect((await send("wx-staff", "bind-member", "绑定 小王")).body).toMatchObject({
    outcome: "MEMBER_BOUND",
    reply: "✅ 绑定成功：这个微信现在代表 小王。",
  });
  const context = await (
    await integration("work-context", { ...group, senderId: "wx-staff" })
  ).json();
  expect(context).toMatchObject({
    status: "BOUND",
    protocolVersion: 2,
    storeId,
    today: "2026-12-16",
    timezone: "America/New_York",
    storeName: "机器人测试店",
    actorName: "小王",
    instructions: "大力默认 60 分钟",
    members: ["小王", "店主"],
    aliases: [
      {
        alias: serviceId,
        serviceShortName: "大力",
        availableDurationMinutes: [60, 90],
        priceOptions: [
          { durationMinutes: 60, priceCents: 10000, priceOptionLabel: null },
          { durationMinutes: 90, priceCents: 14000, priceOptionLabel: null },
        ],
      },
    ],
  });

  const started = await send("wx-staff", "start-1", "上工 大力");
  expect(started.status).toBe(201);
  expect(started.body).toMatchObject({ outcome: "WORK_STARTED", businessDate: "2026-12-16" });
  expect(started.body.reply).toBe(
    "✅ 小王 已上工：大力 60 分钟 · $100.00，开始 12:00，预计 13:00。\n全员上工｜最早下工：小王 13:00（预计）",
  );
  const recordId = started.body.recordId as string;
  expect(
    await db
      .prepare(
        `SELECT status, created_by, employee_membership_id, CAST(main_service_amount_cents AS TEXT) AS amount
    FROM work_records WHERE id = ?`,
      )
      .bind(recordId)
      .first(),
  ).toEqual({
    status: "PENDING_PAYMENT",
    created_by: workBotIntegrationActorId(token),
    employee_membership_id: staffMember,
    amount: "10000",
  });
  expect(
    await db
      .prepare(
        `SELECT a.source, a.actor_user_id, json_extract(a.actor_snapshot_json, '$.displayName') AS actor,
    (SELECT COUNT(*) FROM domain_outbox o WHERE json_extract(o.payload_json, '$.auditLogId') = a.id) AS outbox
    FROM audit_logs a WHERE a.entity_id = ? AND a.action = 'work_bot.work_started'`,
      )
      .bind(recordId)
      .first(),
  ).toEqual({ source: "langbot", actor_user_id: null, actor: "小王", outbox: 1 });
  expect(
    await db
      .prepare("SELECT COUNT(*) AS rows FROM daily_employee_rows WHERE membership_id = ?")
      .bind(staffMember)
      .first("rows"),
  ).toBe(1);

  expect(await send("wx-staff", "start-1", "上工 大力")).toEqual(started);
  expect(
    await db
      .prepare("SELECT COUNT(*) AS rows FROM work_records WHERE store_id = ?")
      .bind(storeId)
      .first("rows"),
  ).toBe(1);
  expect((await send("wx-staff", "start-1", "上工 大力90")).body).toMatchObject({
    code: "WORK_BOT_MESSAGE_ID_REUSED",
  });
  expect((await send("wx-staff", "start-2", "上工 大力")).body).toMatchObject({
    outcome: "WORK_ALREADY_ACTIVE",
    recordId,
  });

  const settings = (await (await admin("bot-owner", "GET")).json()) as {
    groups: { memberBindings: { id: string; version: number }[] }[];
  };
  const binding = settings.groups[0]!.memberBindings[0]!;
  expect(binding).toMatchObject({
    senderId: "wx-staff",
    membership: { displayName: "小王", status: "ACTIVE" },
    activeWorkRecord: { id: recordId },
  });
  expect(
    await (
      await admin("bot-owner", "DELETE", `/members/${binding.id}`, { version: binding.version })
    ).json(),
  ).toMatchObject({ code: "WORK_BOT_ACTIVE_RECORD" });

  const finishAt = new Date(startAt.getTime() + 60 * 60_000);
  vi.setSystemTime(finishAt);
  const finished = await send("wx-staff", "finish-1", "下工 100 5 现金", finishAt);
  expect(finished.body).toEqual({
    outcome: "WORK_FINISHED",
    recordId,
    businessDate: "2026-12-16",
    reply: "✅ 小王 已下工\n实收 $100.00；小费 $5.00",
  });
  expect(
    await db
      .prepare("SELECT status, total_tip_cents, updated_by FROM work_records WHERE id = ?")
      .bind(recordId)
      .first(),
  ).toEqual({ status: "CONFIRMED", total_tip_cents: 500, updated_by: staffMember }); // NAS passes the membership as the bot actor
  expect(
    await db
      .prepare("SELECT active_work_record_id FROM work_bot_member_bindings WHERE id = ?")
      .bind(binding.id)
      .first("active_work_record_id"),
  ).toBeNull();
  expect(await send("wx-staff", "finish-1", "下工 100 5 现金", finishAt)).toEqual(finished);

  const query = (id: string, sender = "wx-staff") =>
    send(sender, id, "最近 15 天的折后大费都是多少？给我列表", undefined, {
      parsedIntent: { kind: "QUERY", days: 15 },
    });
  expect((await query("query-unverified")).body).toMatchObject({
    outcome: "VERIFICATION_REQUIRED",
  });
  const current = ((await (await admin("bot-owner", "GET")).json()) as typeof settings).groups[0]!
    .memberBindings[0]!;
  expect(
    await (
      await admin("bot-staff", "PATCH", `/members/${binding.id}/verification`, {
        version: current.version,
        verified: true,
      })
    ).json(),
  ).toMatchObject({ code: "STORE_CAPABILITY_REQUIRED" });
  expect(
    await (
      await admin("bot-owner", "PATCH", `/members/${binding.id}/verification`, {
        version: current.version,
        verified: true,
      })
    ).json(),
  ).toEqual({ verified: true });
  const answered = await query("query-verified");
  expect(answered.body).toMatchObject({ outcome: "WORK_QUERY" });
  expect(answered.body.reply).toContain(
    "机器人测试店 · 小王\n营业日 2026-12-02 至 2026-12-16（America/New_York；CONFIRMED）",
  );
  expect(answered.body.reply).toContain(
    "全范围折后大费合计 $100.00；折扣 $0.00；实收 $100.00；小费 $5.00\n共 1 笔，第 1/1 页。",
  );
  expect(await query("query-verified")).toEqual(answered);
  expect(
    (
      await send("wx-staff", "board-1", "现在谁有空", undefined, {
        parsedIntent: { kind: "BOARD", view: "AVAILABILITY" },
      })
    ).body,
  ).toMatchObject({ outcome: "WORK_BOARD" });
});

it("previews sensitive management commands and executes them only once after confirmation", async () => {
  expect((await send("wx-owner", "bind-owner", "绑定 店主")).body).toMatchObject({
    outcome: "MEMBER_BOUND",
  });
  const settings = (await (await admin("bot-owner", "GET")).json()) as {
    groups: { memberBindings: { id: string; senderId: string; version: number }[] }[];
  };
  const owner = settings.groups[0]!.memberBindings.find(
    (binding) => binding.senderId === "wx-owner",
  )!;
  await admin("bot-owner", "PATCH", `/members/${owner.id}/verification`, {
    version: owner.version,
    verified: true,
  });
  const recordId = await db
    .prepare("SELECT id FROM work_records WHERE store_id = ?")
    .bind(storeId)
    .first<string>("id");
  const rawText = `删除 ${recordId}`;
  const preview = await send("wx-owner", "delete-preview", rawText, undefined, {
    parsedIntent: { kind: "MANAGE", operation: "DELETE", evidence: rawText, recordId },
  });
  expect(preview.body).toMatchObject({ outcome: "CONFIRMATION_REQUIRED" });
  const code = /确认 ([A-F0-9]{8})/u.exec(preview.body.reply as string)![1]!;
  expect((await send("wx-staff", "steal-confirm", `确认 ${code}`)).body).toMatchObject({
    outcome: "CONFIRMATION_UNAVAILABLE",
  });
  const confirmed = await send("wx-owner", "confirm-delete", `确认 ${code}`);
  expect(confirmed.body).toMatchObject({
    outcome: "WORK_MANAGED",
    recordId,
    businessDate: "2026-12-16",
  });
  expect(confirmed.body.reply).toMatch(/^✅ 记工已删除：/u);
  expect(
    await db
      .prepare("SELECT deleted_at IS NOT NULL AS deleted FROM work_records WHERE id = ?")
      .bind(recordId)
      .first("deleted"),
  ).toBe(1);
  expect((await send("wx-owner", "confirm-again", `确认 ${code}`)).body).toMatchObject({
    outcome: "CONFIRMATION_UNAVAILABLE",
  });
  expect(await send("wx-owner", "confirm-delete", `确认 ${code}`)).toEqual(confirmed);
  expect(
    await db
      .prepare("SELECT outcome, reply FROM work_bot_operations WHERE message_id = 'delete-preview'")
      .first(),
  ).toEqual({ outcome: "PREVIEW_CONFIRMED", reply: confirmed.body.reply });
  expect(
    await db
      .prepare("SELECT source FROM audit_logs WHERE action = 'work_bot.delete' AND entity_id = ?")
      .bind(recordId)
      .first("source"),
  ).toBe("langbot");
});

function countingDatabase(counter: { queries: number }) {
  const real = Symbol("statement");
  type Statement = ReturnType<Env["DB"]["prepare"]>;
  const wrap = (statement: Statement): Statement =>
    ({
      [real]: statement,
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
    }) as unknown as Statement;
  return {
    prepare: (sql: string) => wrap(db.prepare(sql)),
    batch: (statements: Statement[]) => {
      counter.queries++;
      return db.batch(
        statements.map(
          (statement) => (statement as unknown as Record<symbol, Statement>)[real] ?? statement,
        ),
      );
    },
  };
}

it("stays within the Workers Free D1 query budget and refuses edits for members without an account", async () => {
  const counter = { queries: 0 };
  const counted = (senderId: string, messageId: string, rawText: string, occurredAt: Date) =>
    worker
      .fetch(
        new Request(`${origin}/api/v1/integrations/langbot/work-events`, {
          method: "POST",
          headers: {
            Origin: origin,
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": `wechatpad:${group.botId}:${messageId}`,
          },
          body: JSON.stringify(message(senderId, messageId, rawText, occurredAt)),
        }),
        environment({ DB: countingDatabase(counter) }),
      )
      .then(async (response) => response.json() as Promise<Record<string, unknown>>);
  const start = new Date(startAt.getTime() + 2 * 60 * 60_000);
  vi.setSystemTime(start);
  expect(await counted("wx-staff", "budget-start", "上工 大力", start)).toMatchObject({
    outcome: "WORK_STARTED",
  });
  expect(counter.queries).toBeLessThanOrEqual(12);
  counter.queries = 0;
  const finish = new Date(start.getTime() + 60 * 60_000);
  vi.setSystemTime(finish);
  expect(await counted("wx-staff", "budget-finish", "下工 100 0 刷卡", finish)).toMatchObject({
    outcome: "WORK_FINISHED",
  });
  expect(counter.queries).toBeLessThanOrEqual(30);

  const unclaimed = randomUUID();
  await db
    .prepare(
      `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, joined_at, updated_at)
    VALUES (?, ?, NULL, 'EMPLOYEE', '阿明', '阿明', ?, ?)`,
    )
    .bind(unclaimed, storeId, finish.toISOString(), finish.toISOString())
    .run();
  expect((await send("wx-ming", "bind-ming", "绑定 阿明", finish)).body).toMatchObject({
    outcome: "MEMBER_BOUND",
  });
  expect((await send("wx-ming", "start-ming", "上工 大力", finish)).body).toMatchObject({
    outcome: "WORK_STARTED",
  });
  const later = new Date(finish.getTime() + 60 * 60_000);
  vi.setSystemTime(later);
  // NAS WorkBotAccess: a bound member without a login account still finishes work. The work-record route acts as the
  // membership, records source "langbot" with no user, and keys its receipt to the membership like NAS.
  expect((await send("wx-ming", "finish-ming", "下工 100 0 现金", later)).body).toMatchObject({
    outcome: "WORK_FINISHED",
  });
  const audits = await db
    .prepare(
      `SELECT source, actor_user_id AS userId, actor_membership_id AS memberId FROM audit_logs
    WHERE store_id = ? AND entity_type = 'work_record' AND action LIKE 'work_record.%' AND actor_membership_id = ?`,
    )
    .bind(storeId, unclaimed)
    .all();
  expect(audits.results.length).toBeGreaterThan(0);
  for (const audit of audits.results)
    expect(audit).toEqual({ source: "langbot", userId: null, memberId: unclaimed });
  const receipts = await db
    .prepare(
      "SELECT count(*) AS count FROM idempotency_requests WHERE store_id = ? AND user_id = ?",
    )
    .bind(storeId, unclaimed)
    .first<{ count: number }>();
  expect(receipts?.count).toBeGreaterThan(0);
  await db
    .prepare("UPDATE store_memberships SET status = 'INACTIVE' WHERE id = ?")
    .bind(unclaimed)
    .run();
  const blocked = new Date(later.getTime() + 60 * 60_000);
  vi.setSystemTime(blocked);
  expect((await send("wx-ming", "start-ming-2", "上工 大力", blocked)).body).not.toMatchObject({
    outcome: "WORK_STARTED",
  });
});

it("refuses a multi-employee batch with more than one work-record route child before writing anything", async () => {
  const at = new Date(startAt.getTime() + 6 * 60 * 60_000);
  vi.setSystemTime(at);
  const started = await send("wx-owner", "batch-start-two", "小王 店主 上工 大力", at, {
    parsedIntent: {
      kind: "BATCH",
      actions: [
        { kind: "START", serviceAlias: "大力", memberName: "小王", memberMention: "小王" },
        { kind: "START", serviceAlias: "大力", memberName: "店主", memberMention: "店主" },
      ],
    },
  });
  expect(started.body).toMatchObject({ outcome: "BATCH_COMPLETED" });
  const pending = () =>
    db
      .prepare(
        `SELECT id, version, status FROM work_records WHERE store_id = ? AND status = 'PENDING_PAYMENT'
    AND deleted_at IS NULL ORDER BY id`,
      )
      .bind(storeId)
      .all();
  const before = (await pending()).results;
  expect(before).toHaveLength(2);
  const finishAt = new Date(at.getTime() + 60 * 60_000);
  vi.setSystemTime(finishAt);
  // NAS rolls the whole batch back in one transaction; each D1 work-record route commits on its own, so the Worker
  // refuses the batch instead of risking a later child's business error after an earlier child committed.
  const finish = (name: string) => ({
    kind: "FINISH",
    memberName: name,
    memberMention: name,
    serviceAmount: "100",
    tipAmount: "5",
    paymentMethod: "CASH",
  });
  const refused = await send(
    "wx-owner",
    "batch-finish-two",
    "小王 店主 下了 各收 100 5 现金",
    finishAt,
    { parsedIntent: { kind: "BATCH", actions: [finish("小王"), finish("店主")] } },
  );
  expect(refused).toMatchObject({ status: 400, body: { code: "WORK_BOT_BATCH_SPLIT_REQUIRED" } });
  expect((await pending()).results).toEqual(before);
  expect(
    await db
      .prepare(
        "SELECT COUNT(*) AS rows FROM work_bot_operations WHERE message_id = 'batch-finish-two'",
      )
      .first("rows"),
  ).toBe(0);
});

it("keeps a confirmed preview claimed once its work-record route committed, and replays a create instead of duplicating it", async () => {
  const createdAt = new Date(startAt.getTime() - 3 * 60 * 60_000).toISOString();
  const rawText = `补录记工 小王 大力 60 分钟 ${createdAt}`;
  const create = {
    employeeMembershipId: staffMember,
    startAt: createdAt,
    serviceItemId: serviceId,
    serviceDurationMinutes: 60,
  };
  const preview = await send("wx-owner", "create-preview", rawText, undefined, {
    parsedIntent: { kind: "MANAGE", operation: "CREATE", evidence: rawText, create },
  });
  expect(preview.body).toMatchObject({ outcome: "CONFIRMATION_REQUIRED" });
  const code = /确认 ([A-F0-9]{8})/u.exec(preview.body.reply as string)![1]!;
  const created = () =>
    db
      .prepare("SELECT id FROM work_records WHERE store_id = ? AND start_at = ?")
      .bind(storeId, createdAt)
      .all<{ id: string }>();

  // The route commits the record, then the bot's own commit (receipt and preview reply) fails.
  const sql = new WeakMap<object, string>();
  type Statement = ReturnType<Env["DB"]["prepare"]>;
  const failing = {
    prepare: (query: string) => {
      const statement = db.prepare(query);
      const wrap = (inner: Statement): Statement => {
        const bound = {
          inner,
          bind: (...values: unknown[]) => wrap(inner.bind(...values)),
          first: (...args: [string?]) => inner.first(...(args as [])),
          all: () => inner.all(),
          run: () => inner.run(),
          raw: (...args: unknown[]) => (inner.raw as (...values: unknown[]) => unknown)(...args),
        } as unknown as Statement;
        sql.set(bound as object, query);
        return bound;
      };
      return wrap(statement);
    },
    batch: (statements: Statement[]) => {
      if (
        statements.some((statement) =>
          sql.get(statement as object)?.includes("UPDATE work_bot_operations SET reply = ?"),
        )
      ) {
        return Promise.reject(new Error("simulated D1 failure after the route committed"));
      }
      return db.batch(
        statements.map(
          (statement) => (statement as unknown as { inner?: Statement }).inner ?? statement,
        ),
      );
    },
  };
  const confirm = (messageId: string, env: Record<string, unknown> = {}) =>
    integration("work-events", message("wx-owner", messageId, `确认 ${code}`), {
      key: `wechatpad:${group.botId}:${messageId}`,
      env,
    }).then(async (response) => ({
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    }));
  expect((await confirm("create-confirm-fails", { DB: failing })).status).toBeGreaterThanOrEqual(
    500,
  );
  const first = (await created()).results;
  expect(first).toHaveLength(1);
  expect(
    await db
      .prepare("SELECT outcome FROM work_bot_operations WHERE message_id = 'create-preview'")
      .first("outcome"),
  ).toBe("PREVIEW_CONFIRMED");
  expect((await confirm("create-confirm-retry")).body).toMatchObject({
    outcome: "CONFIRMATION_UNAVAILABLE",
  });
  expect((await created()).results).toHaveLength(1);

  // Even if the preview were reopened, the create route key belongs to the preview, so the route replays its first result.
  await db
    .prepare(
      "UPDATE work_bot_operations SET outcome = 'CONFIRMATION_REQUIRED' WHERE message_id = 'create-preview'",
    )
    .run();
  const replayed = await confirm("create-confirm-replay");
  expect(replayed.body).toMatchObject({ outcome: "WORK_CREATED", recordId: first[0]!.id });
  expect((await created()).results).toHaveLength(1);
});
