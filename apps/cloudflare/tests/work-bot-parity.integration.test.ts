import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { toJsonSafe } from "../../api/src/common/json-safe.interceptor.js";
import { PrismaService } from "../../api/src/database/prisma.service.js";
import { StoreAccessService } from "../../api/src/stores/store-access.service.js";
import { WorkBotService } from "../../api/src/work-bot/work-bot.service.js";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const token = `mnw_${"p".repeat(48)}`;
const previousToken = process.env.LANGBOT_WORK_TOKEN;
const storeId = randomUUID(),
  ownerId = randomUUID(),
  staffId = randomUUID();
const ownerMember = randomUUID(),
  staffMember = randomUUID(),
  helperMember = randomUUID();
const serviceId = randomUUID(),
  groupId = randomUUID(),
  boardId = randomUUID();
const storeCode = String(randomInt(100000, 999999));
const botId = `parity-bot-${randomUUID()}`;
const group = { platform: "WECHATPAD" as const, botId, groupId: "parity-group" };

describe.skipIf(!enabled)("PostgreSQL and D1 work bot parity", () => {
  afterAll(async () => {
    if (previousToken === undefined) delete process.env.LANGBOT_WORK_TOKEN;
    else process.env.LANGBOT_WORK_TOKEN = previousToken;
    await prisma.workBotOperation.deleteMany({ where: { botId } });
    await prisma.workBotGroupBinding.deleteMany({ where: { storeId } });
    await prisma.workBotAlias.deleteMany({ where: { storeId } });
    await prisma.workRecordServiceSnapshot.deleteMany({ where: { workRecord: { storeId } } });
    await prisma.workRecord.deleteMany({ where: { storeId } });
    await prisma.auditLog.deleteMany({ where: { storeId } });
    await prisma.domainOutbox.deleteMany({ where: { storeId } });
    await prisma.discountItem.deleteMany({ where: { storeId } });
    await prisma.addonItem.deleteMany({ where: { storeId } });
    await prisma.serviceItem.deleteMany({ where: { storeId } });
    await prisma.dailyEmployeeRow.deleteMany({ where: { storeId } });
    await prisma.dailyBoard.deleteMany({ where: { storeId } });
    await prisma.store.updateMany({ where: { id: storeId }, data: { ownerMembershipId: null } });
    await prisma.storeMembership.deleteMany({ where: { storeId } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, staffId] } } });
    await prisma.$disconnect();
  });

  it("returns the same settings, context, query and board replies from both ledgers", async () => {
    process.env.LANGBOT_WORK_TOKEN = token;
    const now = new Date();
    const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    const timezone = "America/New_York";
    const today = businessDateFor({ startAt: now, timezone });
    const yesterday = businessDateFor({ startAt: at(-24 * 60), timezone });
    const created = at(-3 * 24 * 60);
    const users = [
      {
        id: ownerId,
        firebaseUid: `parity-${ownerId}`,
        phoneE164: `+1557${randomInt(1000000, 9999999)}`,
        createdAt: created,
        updatedAt: created,
      },
      {
        id: staffId,
        firebaseUid: `parity-${staffId}`,
        phoneE164: `+1558${randomInt(1000000, 9999999)}`,
        createdAt: created,
        updatedAt: created,
      },
    ];
    const store = {
      id: storeId,
      storeCode,
      name: "Parity bot store",
      timezone,
      businessCutoffLocal: "04:00",
      globalCommissionBps: 5000,
      status: "ACTIVE" as const,
      workBotInstructions: "Deep defaults to 60 minutes",
      workBotInstructionsVersion: 3,
      createdAt: created,
      updatedAt: created,
    };
    const member = (
      id: string,
      userId: string | null,
      role: "OWNER" | "EMPLOYEE",
      displayName: string,
    ) => ({
      id,
      storeId,
      userId,
      role,
      displayName,
      displayNameNormalized: displayName.toLowerCase(),
      isServiceProvider: true,
      joinedAt: created,
      createdAt: created,
      updatedAt: created,
    });
    const memberships = [
      member(ownerMember, ownerId, "OWNER", "Amy"),
      member(staffMember, staffId, "EMPLOYEE", "Ben"),
      member(helperMember, null, "EMPLOYEE", "Cara"),
    ];
    const service = {
      id: serviceId,
      storeId,
      fullName: "Deep Tissue",
      shortName: "Deep",
      durationMinutes: 60,
      priceCents: 10000n,
      defaultCommissionBps: 5000,
      position: 0,
      createdAt: created,
      updatedAt: created,
    };
    const options = [
      {
        id: randomUUID(),
        serviceItemId: serviceId,
        durationMinutes: 60,
        priceCents: 10000n,
        position: 0,
        priceOptionLabel: null,
        createdAt: created,
        updatedAt: created,
      },
      {
        id: randomUUID(),
        serviceItemId: serviceId,
        durationMinutes: 90,
        priceCents: 14000n,
        position: 1,
        priceOptionLabel: "Weekend",
        createdAt: created,
        updatedAt: created,
      },
    ];
    const discount = {
      id: randomUUID(),
      storeId,
      name: "Review",
      shortName: "Rev",
      amountCents: 500n,
      position: 0,
      createdAt: created,
      updatedAt: created,
    };
    const addon = {
      id: randomUUID(),
      storeId,
      name: "Hot stone",
      shortName: "Stone",
      amountCents: 1000n,
      position: 0,
      createdAt: created,
      updatedAt: created,
    };
    const alias = {
      id: randomUUID(),
      storeId,
      alias: "Deep",
      aliasNormalized: "deep",
      serviceItemId: serviceId,
      durationMinutes: 60,
      isEnabled: true,
      version: 2,
      createdAt: created,
      updatedAt: at(-60),
    };
    const record = (
      employeeMembershipId: string,
      day: string,
      startAt: Date,
      status: "CONFIRMED" | "PENDING_PAYMENT",
      tip: bigint,
    ) => ({
      id: randomUUID(),
      storeId,
      employeeMembershipId,
      businessDate: new Date(`${day}T00:00:00.000Z`),
      storeTimezoneSnapshot: timezone,
      businessCutoffSnapshot: "04:00",
      startAt,
      endAt: new Date(startAt.getTime() + 60 * 60_000),
      actualDurationMinutes: 60,
      status,
      mainServiceAmountCents: 10000n,
      grossFeeBaseCents: 10000n,
      discountTotalCents: 500n,
      discountedFeePerformanceCents: 9500n,
      mainServiceWageCents: 5000n,
      totalLargeFeeWageCents: 5000n,
      ...(status === "CONFIRMED"
        ? {
            cashServiceCents: 9500n,
            cardServiceCents: 0n,
            giftCardServiceCents: 0n,
            cashTipCents: tip,
            cardTipCents: 0n,
            giftCardTipCents: 0n,
            totalTipCents: tip,
            actualServiceCollectedCents: 9500n,
            customerTotalPaidCents: 9500n + tip,
            employeeTotalIncomeCents: 5000n + tip,
            cashAllocatedServiceWageCents: 5000n,
            cashAcquiredServiceWageCents: 5000n,
            cashWageShortfallCents: 0n,
          }
        : {}),
      isHighlighted: tip > 0n,
      createdBy: ownerId,
      updatedBy: ownerId,
      createdAt: startAt,
      updatedAt: startAt,
    });
    const records = [
      record(staffMember, yesterday, at(-24 * 60), "CONFIRMED", 300n),
      record(ownerMember, today, at(-50), "CONFIRMED", 0n),
      record(helperMember, today, at(-20), "PENDING_PAYMENT", 0n),
    ];
    const snapshots = records.map((row) => ({
      id: randomUUID(),
      workRecordId: row.id,
      sourceServiceItemId: serviceId,
      isCustom: false,
      name: "Deep Tissue",
      shortName: "Deep",
      amountCents: 10000n,
      durationMinutes: 60,
      commissionBps: 5000,
      commissionSource: "ITEM_DEFAULT",
      wageCents: 5000n,
    }));
    const groupBinding = {
      id: groupId,
      ...group,
      storeId,
      version: 1,
      createdAt: created,
      updatedAt: at(-10),
    };
    const binding = (
      senderId: string,
      membershipId: string,
      minutes: number,
      extra: object = {},
    ) => ({
      id: randomUUID(),
      groupBindingId: groupId,
      senderId,
      membershipId,
      version: 2,
      createdAt: created,
      updatedAt: at(minutes),
      ...extra,
    });
    const bindings = [
      binding("wx-amy", ownerMember, -30, { verifiedAt: at(-30) }),
      binding("wx-ben", staffMember, -40),
      binding(`__massage_note_delegated__:${helperMember}`, helperMember, -20, {
        activeWorkRecordId: records[2]!.id,
      }),
    ];
    const operations = [0, 1].map((index) => ({
      id: randomUUID(),
      ...group,
      senderId: "wx-ben",
      messageId: `history-${index}`,
      groupBindingId: groupId,
      storeId,
      workRecordId: index ? records[0]!.id : null,
      intent: index ? "FINISH" : "HELP",
      outcome: index ? "WORK_FINISHED" : "HELP",
      rawText: index ? "下工 95 3 现金" : "帮助",
      parsedJson: index ? { kind: "HELP" } : null,
      reply: `reply ${index}`,
      occurredAt: at(-50 + index),
      createdAt: at(-50 + index),
    }));
    const board = {
      id: boardId,
      storeId,
      businessDate: new Date(`${today}T00:00:00.000Z`),
      createdAt: created,
      updatedAt: created,
    };
    const rows = [helperMember, staffMember, ownerMember].map((membershipId, index) => ({
      id: randomUUID(),
      boardId,
      storeId,
      membershipId,
      position: index + 1,
      addedBy: ownerId,
      createdAt: created,
      updatedAt: created,
    }));

    await prisma.user.createMany({ data: users });
    await prisma.store.create({ data: store });
    await prisma.storeMembership.createMany({ data: memberships });
    await prisma.store.update({
      where: { id: storeId },
      data: { ownerMembershipId: ownerMember, updatedAt: created },
    });
    await prisma.serviceItem.create({ data: service });
    await prisma.serviceItemPriceOption.createMany({ data: options });
    await prisma.discountItem.create({ data: discount });
    await prisma.addonItem.create({ data: addon });
    await prisma.workBotAlias.create({ data: alias });
    await prisma.workRecord.createMany({ data: records });
    await prisma.workRecordServiceSnapshot.createMany({ data: snapshots });
    await prisma.workBotGroupBinding.create({ data: groupBinding });
    await prisma.workBotMemberBinding.createMany({ data: bindings });
    await prisma.workBotOperation.createMany({
      data: operations.map(({ parsedJson, ...row }) => ({
        ...row,
        ...(parsedJson ? { parsedJson } : {}),
      })),
    });
    await prisma.dailyBoard.create({ data: board });
    await prisma.dailyEmployeeRow.createMany({ data: rows });
    // Prisma `@updatedAt` overrides explicit values on update; restore the fixture times read by the settings page.
    await prisma.$executeRawUnsafe(
      "UPDATE work_bot_aliases SET updated_at = $1 WHERE id = $2::uuid",
      alias.updatedAt,
      alias.id,
    );

    type Environment = Parameters<typeof worker.fetch>[1];
    const configPath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
    const platform = await getPlatformProxy<Pick<Environment, "DB">>({
      configPath,
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    try {
      const { DB: db } = platform.env;
      await applyD1Migrations(db);
      const insert = (
        table: string,
        row: Record<string, unknown>,
        dates: string[] = [],
        json: string[] = [],
      ) => {
        const columns = Object.keys(row).map((key) =>
          key.replace(/[A-Z]/g, (value) => `_${value.toLowerCase()}`),
        );
        const values = Object.entries(row).map(([key, value]) =>
          json.includes(key)
            ? value === null || value === undefined
              ? null
              : JSON.stringify(value)
            : value instanceof Date
              ? dates.includes(key)
                ? value.toISOString().slice(0, 10)
                : value.toISOString()
              : typeof value === "bigint"
                ? value.toString()
                : typeof value === "boolean"
                  ? Number(value)
                  : (value ?? null),
        );
        return db
          .prepare(
            `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          )
          .bind(...values);
      };
      await db.batch([
        db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
        ...users.map((row) => insert("users", row)),
        insert("stores", store),
        ...memberships.map((row) => insert("store_memberships", row)),
        db
          .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
          .bind(ownerMember, storeId),
        insert("service_items", service),
        ...options.map((row) => insert("service_item_price_options", row)),
        insert("discount_items", discount),
        insert("addon_items", addon),
        insert("work_bot_aliases", alias),
        ...records.map((row) => insert("work_records", row, ["businessDate"])),
        ...snapshots.map((row) => insert("work_record_service_snapshots", row)),
        insert("work_bot_group_bindings", groupBinding),
        ...bindings.map((row) => insert("work_bot_member_bindings", row)),
        ...operations.map((row) => insert("work_bot_operations", row, [], ["parsedJson"])),
        insert("daily_boards", board, ["businessDate"]),
        ...rows.map((row) =>
          insert("daily_employee_rows", {
            ...row,
            position: `1000000000${row.position}0000000000`,
          }),
        ),
      ]);
      const env = {
        DB: db,
        LANGBOT_WORK_TOKEN: token,
        RATE_LIMIT: {
          getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
        },
        AUTH_PROCESSOR: {
          getByName: () => ({ fetch: async () => Response.json({ uid: users[0]!.firebaseUid }) }),
        },
      } as unknown as Environment;
      const origin = "https://parity.test";
      const call = (path: string, init: RequestInit = {}) =>
        worker.fetch(
          new Request(`${origin}/api/v1${path}`, {
            ...init,
            headers: {
              Origin: origin,
              Cookie: "massage_note_session=parity",
              "Content-Type": "application/json",
              ...init.headers,
            },
          }),
          env,
        );
      const workBot = new WorkBotService(prisma, new StoreAccessService(prisma));

      const settings = await call(`/stores/${storeId}/work-bot`);
      expect(settings.status).toBe(200);
      expect(await settings.json()).toEqual(
        toJsonSafe(await workBot.getSettings({ id: ownerId } as never, storeId)),
      );

      for (const senderId of ["wx-ben", "wx-unknown"]) {
        const context = await call("/integrations/langbot/work-context", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify({ ...group, senderId }),
        });
        expect(context.status).toBe(201);
        expect(await context.json()).toEqual(
          toJsonSafe(
            await workBot.getIntegrationContext(`Bearer ${token}`, { ...group, senderId }),
          ),
        );
      }

      const events = [
        ["wx-amy", "最近 15 天的折后大费都是多少？给我列表", { kind: "QUERY", days: 15 }],
        ["wx-amy", "按天汇总最近 3 天的记录", { kind: "QUERY", days: 3, groupBy: "DAY" }],
        [
          "wx-amy",
          "按员工汇总最近 3 天的记录",
          { kind: "QUERY", days: 3, groupBy: "EMPLOYEE", status: "ALL" },
        ],
        [
          "wx-amy",
          "查 Ben 最近 3 天高亮记录",
          { kind: "QUERY", days: 3, memberName: "Ben", highlightedOnly: true },
        ],
        ["wx-ben", "最近 15 天的折后大费都是多少？给我列表", { kind: "QUERY", days: 15 }],
        ["wx-amy", "现在谁有空", { kind: "BOARD", view: "AVAILABILITY" }],
        ["wx-ben", "谁先下工", { kind: "BOARD", view: "END_TIME" }],
        ["wx-amy", "帮助", undefined],
      ] as const;
      const replies: string[] = [];
      for (const [index, [senderId, rawText, parsedIntent]] of events.entries()) {
        const input = {
          ...group,
          senderId,
          rawText,
          messageId: `parity-${index}`,
          occurredAt: now.toISOString(),
          ...(parsedIntent ? { parsedIntent } : {}),
        };
        const expected = toJsonSafe(
          await workBot.handleEvent(
            `Bearer ${token}`,
            `wechatpad:${botId}:parity-${index}`,
            input as never,
            `parity-${index}`,
          ),
        );
        await prisma.workBotOperation.deleteMany({ where: { botId, messageId: input.messageId } });
        const response = await call("/integrations/langbot/work-events", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": `wechatpad:${botId}:parity-${index}`,
          },
          body: JSON.stringify(input),
        });
        expect(response.status, rawText).toBe(201);
        expect(await response.json(), rawText).toEqual(expected);
        replies.push((expected as { reply: string }).reply);
      }
      expect(replies[0]).toContain("共 2 笔，第 1/1 页。");
      expect(replies[2]).toContain("Ben｜1 笔");
      expect(replies[4]).toContain("核实此微信身份");
      expect(replies[5]).toBe("空闲：Ben");
      expect(replies[6]).toContain("最早下工：Amy");
    } finally {
      await platform.dispose();
    }
  }, 60_000);
});
