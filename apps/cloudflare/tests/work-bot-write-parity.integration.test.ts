import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { apiErrorFromException } from "../../api/src/common/api-exception.filter.js";
import { toJsonSafe } from "../../api/src/common/json-safe.interceptor.js";
import { PrismaService } from "../../api/src/database/prisma.service.js";
import { StoreAccessService } from "../../api/src/stores/store-access.service.js";
import { WorkBotService } from "../../api/src/work-bot/work-bot.service.js";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const token = `mnw_${"q".repeat(48)}`;
const previousToken = process.env.LANGBOT_WORK_TOKEN;
const storeId = randomUUID(),
  amyUser = randomUUID(),
  benUser = randomUUID(),
  caraUser = randomUUID();
const amy = randomUUID(),
  ben = randomUUID(),
  cara = randomUUID();
const serviceId = randomUUID();
const storeCode = String(randomInt(100000, 999999));
const botId = `write-parity-${randomUUID()}`;
const group = { platform: "WECHATPAD" as const, botId, groupId: "write-parity-group" };
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu;

/** Record IDs and confirmation codes are random on each ledger; everything else must match exactly. */
function normalized(value: unknown) {
  return JSON.parse(
    JSON.stringify(value)
      .replace(uuid, "<id>")
      .replace(/(确认|取消) [0-9A-F]{8}/gu, "$1 <code>"),
  ) as unknown;
}

interface Ledger {
  send: (
    input: Record<string, unknown>,
  ) => Promise<{ status: number; body: Record<string, unknown> }>;
  records: string[];
  codes: string[];
}

describe.skipIf(!enabled)("PostgreSQL and D1 work bot write parity", () => {
  afterAll(async () => {
    if (previousToken === undefined) delete process.env.LANGBOT_WORK_TOKEN;
    else process.env.LANGBOT_WORK_TOKEN = previousToken;
    await prisma.workBotOperation.deleteMany({ where: { botId } });
    await prisma.workBotGroupBinding.deleteMany({ where: { storeId } });
    await prisma.workBotAlias.deleteMany({ where: { storeId } });
    await prisma.paymentBreakdown.deleteMany({ where: { workRecord: { storeId } } });
    await prisma.workRecordServiceSnapshot.deleteMany({ where: { workRecord: { storeId } } });
    await prisma.workRecordDiscountSnapshot.deleteMany({ where: { workRecord: { storeId } } });
    await prisma.workRecordAddonSnapshot.deleteMany({ where: { workRecord: { storeId } } });
    await prisma.workRecord.deleteMany({ where: { storeId } });
    await prisma.idempotencyRequest.deleteMany({ where: { storeId } });
    await prisma.auditLog.deleteMany({ where: { storeId } });
    await prisma.domainOutbox.deleteMany({ where: { storeId } });
    await prisma.dailyCashSettlement.deleteMany({ where: { storeId } });
    await prisma.dailyEmployeeRow.deleteMany({ where: { storeId } });
    await prisma.dailyBoard.deleteMany({ where: { storeId } });
    await prisma.discountItem.deleteMany({ where: { storeId } });
    await prisma.addonItem.deleteMany({ where: { storeId } });
    await prisma.serviceItem.deleteMany({ where: { storeId } });
    await prisma.employeeItemCommission.deleteMany({ where: { storeId } });
    await prisma.store.updateMany({ where: { id: storeId }, data: { ownerMembershipId: null } });
    await prisma.storeMembership.deleteMany({ where: { storeId } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.user.deleteMany({ where: { id: { in: [amyUser, benUser, caraUser] } } });
    await prisma.$disconnect();
  });

  it("starts, adjusts, finishes, batches and manages work with the same replies and ledger rows", async () => {
    process.env.LANGBOT_WORK_TOKEN = token;
    const timezone = "America/New_York";
    // Messages sent 30 minutes ago belong to yesterday's business day just after local midnight, where both systems reject
    // employee writes. Keep the messages on today's date, at least two minutes in the past.
    const localMinutes = () => {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        hour: "numeric",
        minute: "numeric",
        hourCycle: "h23",
      }).formatToParts(new Date());
      return (
        Number(parts.find((part) => part.type === "hour")!.value) * 60 +
        Number(parts.find((part) => part.type === "minute")!.value)
      );
    };
    if (localMinutes() < 3) await new Promise((resolve) => setTimeout(resolve, 3 * 60_000));
    const base = new Date(
      Math.floor((Date.now() - Math.min(30, localMinutes() - 2) * 60_000) / 60_000) * 60_000,
    );
    const created = new Date(base.getTime() - 3 * 86_400_000);
    const users = [amyUser, benUser, caraUser].map((id, index) => ({
      id,
      firebaseUid: `write-parity-${id}`,
      phoneE164: `+155${7 + index}${randomInt(1000000, 9999999)}`,
      createdAt: created,
      updatedAt: created,
    }));
    const store = {
      id: storeId,
      storeCode,
      name: "Write parity store",
      timezone,
      businessCutoffLocal: "04:00",
      globalCommissionBps: 4000,
      status: "ACTIVE" as const,
      workBotInstructions: "Deep defaults to 60 minutes",
      mondayThursdayAutoDiscountEnabled: true,
      mondayThursdayAutoDiscountThresholdCents: 9000n,
      mondayThursdayAutoDiscountAmountCents: 700n,
      createdAt: created,
      updatedAt: created,
    };
    const member = (
      id: string,
      userId: string,
      role: "OWNER" | "EMPLOYEE",
      displayName: string,
      defaultCommissionBps: number | null,
    ) => ({
      id,
      storeId,
      userId,
      role,
      displayName,
      displayNameNormalized: displayName.toLowerCase(),
      isServiceProvider: true,
      defaultCommissionBps,
      joinedAt: created,
      createdAt: created,
      updatedAt: created,
    });
    const memberships = [
      member(amy, amyUser, "OWNER", "Amy", null),
      member(ben, benUser, "EMPLOYEE", "Ben", 5500),
      member(cara, caraUser, "EMPLOYEE", "Cara", null),
    ];
    const service = {
      id: serviceId,
      storeId,
      fullName: "Deep Tissue",
      shortName: "Deep",
      durationMinutes: 60,
      priceCents: 10000n,
      defaultCommissionBps: null,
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
        automaticDiscountAmountCents: null,
        automaticDiscountRateBps: null,
        createdAt: created,
        updatedAt: created,
      },
      {
        id: randomUUID(),
        serviceItemId: serviceId,
        durationMinutes: 90,
        priceCents: 14550n,
        position: 1,
        priceOptionLabel: "Long",
        automaticDiscountAmountCents: 1050n,
        automaticDiscountRateBps: null,
        createdAt: created,
        updatedAt: created,
      },
    ];
    const discount = {
      id: randomUUID(),
      storeId,
      name: "Review",
      shortName: "Rev",
      amountCents: 333n,
      rateBps: null,
      position: 0,
      createdAt: created,
      updatedAt: created,
    };
    const addon = {
      id: randomUUID(),
      storeId,
      name: "Hot stone",
      shortName: "Stone",
      amountCents: 1275n,
      durationMinutes: null,
      defaultCommissionBps: 3000,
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
      version: 1,
      createdAt: created,
      updatedAt: created,
    };
    const itemCommission = {
      id: randomUUID(),
      storeId,
      membershipId: cara,
      itemType: "SERVICE" as const,
      itemId: serviceId,
      commissionBps: 6200,
      effectiveFrom: created,
      createdBy: amyUser,
      createdAt: created,
    };

    await prisma.user.createMany({ data: users });
    await prisma.store.create({ data: store });
    await prisma.storeMembership.createMany({ data: memberships });
    await prisma.store.update({
      where: { id: storeId },
      data: { ownerMembershipId: amy, updatedAt: created },
    });
    await prisma.serviceItem.create({ data: service });
    await prisma.serviceItemPriceOption.createMany({ data: options });
    await prisma.discountItem.create({ data: discount });
    await prisma.addonItem.create({ data: addon });
    await prisma.workBotAlias.create({ data: alias });
    await prisma.employeeItemCommission.create({ data: itemCommission });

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
      const insert = (table: string, row: Record<string, unknown>) => {
        const columns = Object.keys(row).map((key) =>
          key.replace(/[A-Z]/g, (value) => `_${value.toLowerCase()}`),
        );
        const values = Object.values(row).map((value) =>
          value instanceof Date
            ? value.toISOString()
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
        db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(amy, storeId),
        insert("service_items", service),
        ...options.map((row) => insert("service_item_price_options", row)),
        insert("discount_items", discount),
        insert("addon_items", addon),
        insert("work_bot_aliases", alias),
        insert("employee_item_commissions", itemCommission),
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
      const workBot = new WorkBotService(prisma, new StoreAccessService(prisma));
      const nas: Ledger = {
        records: [],
        codes: [],
        send: async (input) => {
          try {
            const body = await workBot.handleEvent(
              `Bearer ${token}`,
              `wechatpad:${botId}:${input.messageId as string}`,
              input as never,
              `nas-${input.messageId as string}`,
            );
            return { status: 201, body: toJsonSafe(body) as Record<string, unknown> };
          } catch (error) {
            const { status, payload } = apiErrorFromException(error, "request");
            return { status, body: { code: payload.code, messageZh: payload.messageZh } };
          }
        },
      };
      const d1: Ledger = {
        records: [],
        codes: [],
        send: async (input) => {
          const response = await worker.fetch(
            new Request("https://write-parity.test/api/v1/integrations/langbot/work-events", {
              method: "POST",
              headers: {
                Origin: "https://write-parity.test",
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
                "Idempotency-Key": `wechatpad:${botId}:${input.messageId as string}`,
              },
              body: JSON.stringify(input),
            }),
            env,
          );
          const body = (await response.json()) as Record<string, unknown>;
          return {
            status: response.status,
            body: response.ok ? body : { code: body.code, messageZh: body.messageZh },
          };
        },
      };

      let second = 0;
      const step = async (
        senderId: string,
        messageId: string,
        text: (ledger: Ledger) => string,
        parsedIntent?: (ledger: Ledger, rawText: string) => object,
        extra: object = {},
      ) => {
        const occurredAt = new Date(base.getTime() + ++second * 1000).toISOString();
        const results = [];
        for (const ledger of [nas, d1]) {
          const rawText = text(ledger);
          const result = await ledger.send({
            ...group,
            senderId,
            messageId,
            occurredAt,
            rawText,
            ...(parsedIntent ? { parsedIntent: parsedIntent(ledger, rawText) } : {}),
            ...extra,
          });
          if (
            typeof result.body.recordId === "string" &&
            !ledger.records.includes(result.body.recordId)
          )
            ledger.records.push(result.body.recordId);
          const code = /确认 ([0-9A-F]{8})/u.exec(String(result.body.reply ?? ""))?.[1];
          if (code) ledger.codes.push(code);
          results.push(result);
        }
        expect(normalized(results[1]), `${messageId}: ${text(d1)}`).toEqual(normalized(results[0]));
        if (process.env.WORK_BOT_PARITY_TRACE)
          console.log(messageId, JSON.stringify(normalized(results[1])));
        return results[1]!;
      };

      expect(
        (await step("wx-amy", "bind-store", () => `绑定店铺 ${storeCode}`)).body,
      ).toMatchObject({ outcome: "STORE_BOUND" });
      await step("wx-amy", "bind-amy", () => "绑定 Amy");
      await step("wx-ben", "bind-ben", () => "绑定 Ben");
      await step("wx-ben", "bind-ambiguous", () => "绑定 a");
      expect((await step("wx-ben", "start-ben", () => "上工 Deep")).body).toMatchObject({
        outcome: "WORK_STARTED",
      });
      await step("wx-ben", "start-ben-again", () => "上工 Deep");
      expect((await step("wx-amy", "start-cara", () => "Cara 上工 Deep 90")).body).toMatchObject({
        outcome: "WORK_STARTED",
      });
      await step("wx-amy", "start-unknown", () => "上工 Shiatsu");
      await step(
        "wx-ben",
        "adjust-ben",
        () => "加 Hot stone 和 Review 折扣",
        () => ({
          kind: "ADJUST",
          addons: [{ name: "Hot stone", mention: "Hot stone" }],
          discounts: [{ name: "Review", mention: "Review 折扣" }],
        }),
      );
      await step(
        "wx-ben",
        "adjust-unknown",
        () => "加 Cupping",
        () => ({ kind: "ADJUST", addons: [{ name: "Cupping", mention: "Cupping" }] }),
      );
      expect((await step("wx-ben", "finish-ben", () => "下工 99.5 6 现金")).body).toMatchObject({
        outcome: "WORK_FINISHED",
      });
      await step("wx-ben", "finish-none", () => "下工 10 1 刷卡");
      expect(
        (await step("wx-amy", "finish-cara", () => "Cara 下了，收 140 0 刷卡")).body,
      ).toMatchObject({ outcome: "WORK_FINISHED" });
      await step(
        "wx-ben",
        "query-unverified",
        () => "查最近 3 天记录",
        () => ({ kind: "QUERY", days: 3 }),
      );

      // An owner's unverified WeChat identity acts with employee rights; managing a record always needs confirmation.
      const updateText = (ledger: Ledger) => `把 ${ledger.records[0]!} 改为高亮，收 95 现金 5 小费`;
      expect(
        (
          await step("wx-amy", "manage-update", updateText, (ledger, rawText) => ({
            kind: "MANAGE",
            operation: "UPDATE",
            recordId: ledger.records[0],
            details: { isHighlighted: true },
            payment: { cashServiceCents: 9500, cashTipCents: 500 },
            evidence: rawText,
          }))
        ).body,
      ).toMatchObject({ outcome: "CONFIRMATION_REQUIRED" });
      await step("wx-ben", "manage-update-stolen", (ledger) => `确认 ${ledger.codes[0]!}`);
      expect(
        (await step("wx-amy", "manage-update-confirm", (ledger) => `确认 ${ledger.codes[0]!}`))
          .body,
      ).toMatchObject({ outcome: "WORK_MANAGED" });
      await step("wx-amy", "manage-update-again", (ledger) => `确认 ${ledger.codes[0]!}`);

      const deleteText = (ledger: Ledger) => `删除 ${ledger.records[1]!}`;
      await step("wx-amy", "manage-delete", deleteText, (ledger, rawText) => ({
        kind: "MANAGE",
        operation: "DELETE",
        recordId: ledger.records[1],
        evidence: rawText,
      }));
      expect(
        (await step("wx-amy", "manage-delete-cancel", (ledger) => `取消 ${ledger.codes[1]!}`)).body,
      ).toMatchObject({ outcome: "PREVIEW_CANCELLED" });
      await step("wx-amy", "manage-delete-late", (ledger) => `确认 ${ledger.codes[1]!}`);
      await step(
        "wx-amy",
        "manage-commission",
        (ledger: Ledger) => `把 ${ledger.records[1]!} 提成改为 60`,
        (ledger, rawText) => ({
          kind: "MANAGE",
          operation: "UPDATE",
          recordId: ledger.records[1],
          details: { mainServiceCommissionBps: 6000 },
          evidence: rawText,
        }),
      );
      await step("wx-amy", "manage-commission-confirm", (ledger) => `确认 ${ledger.codes[2]!}`);

      const batch = "Ben 上工 Deep 60，Cara 上工 Deep 90";
      expect(
        (
          await step(
            "wx-amy",
            "batch-start",
            () => batch,
            () => ({
              kind: "BATCH",
              actions: [
                {
                  kind: "START",
                  serviceAlias: "Deep",
                  durationMinutes: 60,
                  memberName: "Ben",
                  memberMention: "Ben",
                },
                {
                  kind: "START",
                  serviceAlias: "Deep",
                  durationMinutes: 90,
                  memberName: "Cara",
                  memberMention: "Cara",
                },
              ],
            }),
          )
        ).body,
      ).toMatchObject({ outcome: "BATCH_COMPLETED" });
      await step(
        "wx-amy",
        "batch-rejected",
        () => "Ben 上工 Deep 60，Cara 上工 Deep 90 again",
        () => ({
          kind: "BATCH",
          actions: [
            {
              kind: "START",
              serviceAlias: "Deep",
              durationMinutes: 60,
              memberName: "Ben",
              memberMention: "Ben",
            },
            {
              kind: "START",
              serviceAlias: "Deep",
              durationMinutes: 90,
              memberName: "Cara",
              memberMention: "Cara",
            },
          ],
        }),
      );
      await step(
        "wx-ben",
        "board",
        () => "现在谁有空",
        () => ({ kind: "BOARD", view: "AVAILABILITY" }),
      );
      await step("wx-ben", "help", () => "帮助");

      const manage = (operation: "DELETE" | "RESTORE", verb: string, index: number) =>
        [
          (ledger: Ledger) => `${verb} ${ledger.records[index]!}`,
          (ledger: Ledger, rawText: string) => ({
            kind: "MANAGE",
            operation,
            recordId: ledger.records[index],
            evidence: rawText,
          }),
        ] as const;
      await step("wx-amy", "delete-ben", ...manage("DELETE", "删除", 0));
      expect(
        (await step("wx-amy", "delete-ben-confirm", (ledger) => `确认 ${ledger.codes[3]!}`)).body,
      ).toMatchObject({ outcome: "WORK_MANAGED" });
      await step("wx-amy", "restore-ben", ...manage("RESTORE", "恢复", 0));
      expect(
        (await step("wx-amy", "restore-ben-unverified", (ledger) => `确认 ${ledger.codes[4]!}`))
          .body,
      ).toMatchObject({ code: "WORK_RECORD_RESTORE_FORBIDDEN" });
      const verifiedAt = new Date();
      await prisma.workBotMemberBinding.updateMany({
        where: { senderId: "wx-amy", groupBinding: { botId } },
        data: { verifiedAt, version: { increment: 1 } },
      });
      await db
        .prepare(
          `UPDATE work_bot_member_bindings SET verified_at = ?, version = version + 1 WHERE sender_id = 'wx-amy'`,
        )
        .bind(verifiedAt.toISOString())
        .run();
      await step("wx-amy", "restore-ben-verified", ...manage("RESTORE", "恢复", 0));
      expect(
        (await step("wx-amy", "restore-ben-confirm", (ledger) => `确认 ${ledger.codes[5]!}`)).body,
      ).toMatchObject({ outcome: "WORK_MANAGED" });
      await step(
        "wx-amy",
        "query-employees",
        () => "按员工汇总今天全部记录",
        () => ({ kind: "QUERY", days: 1, status: "ALL", groupBy: "EMPLOYEE" }),
      );
      // Records that start at the same instant are ordered by their random IDs, so the list names one employee.
      await step(
        "wx-amy",
        "query-list",
        () => "查 Cara 今天全部记录列表",
        () => ({ kind: "QUERY", days: 1, status: "ALL", memberName: "Cara" }),
      );
      await step(
        "wx-amy",
        "query-pending",
        () => "查今天待付款记录",
        () => ({ kind: "QUERY", days: 1, status: "PENDING_PAYMENT", memberName: "Cara" }),
      );

      // A follow-up joins the previous message as evidence and always asks for confirmation.
      const followUp = {
        messageId: "follow-source",
        occurredAt: new Date(base.getTime() + 500).toISOString(),
        rawText: "Deep",
      };
      const followIntent = () => ({ kind: "START", serviceAlias: "Deep" });
      const follow = await step("wx-amy", "follow-start", () => "上工", followIntent, { followUp });
      expect(follow.body).toMatchObject({ outcome: "CONFIRMATION_REQUIRED" });
      expect(
        (await step("wx-amy", "follow-confirm", (ledger) => `确认 ${ledger.codes[6]!}`)).body,
      ).toMatchObject({ outcome: "WORK_STARTED" });
      expect(
        await step("wx-amy", "follow-start", () => "上工", followIntent, { followUp }),
      ).toEqual(follow);
      await step("wx-amy", "follow-source", () => "Deep");

      // Rows written by both ledgers, compared field by field.
      const nasRecords = await prisma.workRecord.findMany({
        where: { storeId },
        include: {
          employee: true,
          serviceSnapshot: true,
          discountSnapshots: { orderBy: { position: "asc" } },
          addonSnapshots: { orderBy: { position: "asc" } },
        },
      });
      const ledgerRows = (
        rows: {
          employee: string;
          startAt: string;
          status: string;
          deleted: boolean;
          highlighted: boolean;
          values: unknown[];
        }[],
      ) =>
        rows.sort(
          (left, right) =>
            left.employee.localeCompare(right.employee) ||
            left.startAt.localeCompare(right.startAt),
        );
      const expected = ledgerRows(
        nasRecords.map((row) => ({
          employee: row.employee.displayName,
          startAt: row.startAt.toISOString(),
          status: row.status,
          deleted: row.deletedAt !== null,
          highlighted: row.isHighlighted,
          values: [
            row.businessDate.toISOString().slice(0, 10),
            row.endAt?.toISOString() ?? null,
            row.actualDurationMinutes,
            ...[
              row.mainServiceAmountCents,
              row.addonTotalCents,
              row.grossFeeBaseCents,
              row.discountTotalCents,
              row.discountedFeePerformanceCents,
              row.mainServiceWageCents,
              row.addonWageCents,
              row.totalLargeFeeWageCents,
              row.cashServiceCents,
              row.cardServiceCents,
              row.cashTipCents,
              row.cardTipCents,
              row.totalTipCents,
              row.actualServiceCollectedCents,
              row.paymentDifferenceCents,
              row.employeeTotalIncomeCents,
            ].map((value) => value?.toString() ?? null),
            row.serviceSnapshot && [
              row.serviceSnapshot.shortName,
              row.serviceSnapshot.amountCents.toString(),
              row.serviceSnapshot.durationMinutes,
              row.serviceSnapshot.commissionBps,
              row.serviceSnapshot.commissionSource,
              row.serviceSnapshot.wageCents.toString(),
              row.serviceSnapshot.priceOptionLabel,
              row.serviceSnapshot.catalogPriceCents?.toString() ?? null,
            ],
            row.discountSnapshots.map((item) => [
              item.name,
              item.amountCents.toString(),
              item.isAutomatic,
            ]),
            row.addonSnapshots.map((item) => [
              item.name,
              item.amountCents.toString(),
              item.commissionBps,
              item.wageCents.toString(),
            ]),
          ],
        })),
      );
      const cents = [
        "main_service_amount_cents",
        "addon_total_cents",
        "gross_fee_base_cents",
        "discount_total_cents",
        "discounted_fee_performance_cents",
        "main_service_wage_cents",
        "addon_wage_cents",
        "total_large_fee_wage_cents",
        "cash_service_cents",
        "card_service_cents",
        "cash_tip_cents",
        "card_tip_cents",
        "total_tip_cents",
        "actual_service_collected_cents",
        "payment_difference_cents",
        "employee_total_income_cents",
      ];
      const { results: d1Rows } = await db
        .prepare(
          `SELECT r.*, m.display_name, ${cents.map((column) => `CAST(r.${column} AS TEXT) AS t_${column}`).join(", ")},
        s.short_name AS s_short, CAST(s.amount_cents AS TEXT) AS s_amount, s.duration_minutes AS s_duration, s.commission_bps AS s_bps,
        s.commission_source AS s_source, CAST(s.wage_cents AS TEXT) AS s_wage, s.price_option_label AS s_label, CAST(s.catalog_price_cents AS TEXT) AS s_catalog,
        (SELECT json_group_array(json_array(name, CAST(amount_cents AS TEXT), json(CASE is_automatic WHEN 1 THEN 'true' ELSE 'false' END)))
          FROM (SELECT * FROM work_record_discount_snapshots WHERE work_record_id = r.id ORDER BY position)) AS discounts,
        (SELECT json_group_array(json_array(name, CAST(amount_cents AS TEXT), commission_bps, CAST(wage_cents AS TEXT)))
          FROM (SELECT * FROM work_record_addon_snapshots WHERE work_record_id = r.id ORDER BY position)) AS addons
        FROM work_records r JOIN store_memberships m ON m.id = r.employee_membership_id
        LEFT JOIN work_record_service_snapshots s ON s.work_record_id = r.id WHERE r.store_id = ?`,
        )
        .bind(storeId)
        .all<Record<string, unknown>>();
      const actual = ledgerRows(
        d1Rows.map((row) => ({
          employee: row.display_name as string,
          startAt: row.start_at as string,
          status: row.status as string,
          deleted: row.deleted_at !== null,
          highlighted: Boolean(row.is_highlighted),
          values: [
            row.business_date,
            row.end_at,
            row.actual_duration_minutes,
            ...cents.map((column) => row[`t_${column}`]),
            row.s_short === null
              ? null
              : [
                  row.s_short,
                  row.s_amount,
                  row.s_duration,
                  row.s_bps,
                  row.s_source,
                  row.s_wage,
                  row.s_label,
                  row.s_catalog,
                ],
            JSON.parse(row.discounts as string),
            JSON.parse(row.addons as string),
          ],
        })),
      );
      expect(actual).toEqual(expected);
      expect(actual).toHaveLength(5);

      const nasOperations = await prisma.workBotOperation.findMany({
        where: { botId },
        orderBy: { messageId: "asc" },
      });
      const { results: d1Operations } = await db
        .prepare(
          `SELECT message_id, sender_id, intent, outcome, reply, work_record_id IS NOT NULL AS linked
        FROM work_bot_operations WHERE bot_id = ? ORDER BY message_id`,
        )
        .bind(botId)
        .all<Record<string, unknown>>();
      expect(
        normalized(
          d1Operations.map((row) => [
            row.message_id,
            row.sender_id,
            row.intent,
            row.outcome,
            row.reply,
            Boolean(row.linked),
          ]),
        ),
      ).toEqual(
        normalized(
          nasOperations.map((row) => [
            row.messageId,
            row.senderId,
            row.intent,
            row.outcome,
            row.reply,
            row.workRecordId !== null,
          ]),
        ),
      );

      const names = new Map([
        [amy, "Amy"],
        [ben, "Ben"],
        [cara, "Cara"],
      ]);
      const nasAudits = await prisma.auditLog.findMany({
        where: { storeId, action: { startsWith: "work_bot." } },
      });
      const { results: d1Audits } = await db
        .prepare(
          `SELECT action, source, actor_user_id, actor_membership_id, business_date,
        (SELECT COUNT(*) FROM domain_outbox o WHERE json_extract(o.payload_json, '$.auditLogId') = a.id) AS outbox
        FROM audit_logs a WHERE store_id = ? AND action LIKE 'work_bot.%'`,
        )
        .bind(storeId)
        .all<Record<string, unknown>>();
      const auditRows = (rows: unknown[][]) => rows.map((row) => JSON.stringify(row)).sort();
      expect(
        auditRows(
          d1Audits.map((row) => [
            row.action,
            row.source,
            row.actor_user_id,
            names.get(row.actor_membership_id as string) ?? null,
            row.business_date,
          ]),
        ),
      ).toEqual(
        auditRows(
          nasAudits.map((row) => [
            row.action,
            row.source,
            row.actorUserId,
            names.get(row.actorMembershipId ?? "") ?? null,
            row.businessDate?.toISOString().slice(0, 10) ?? null,
          ]),
        ),
      );
      expect(d1Audits.every((row) => row.outbox === 1)).toBe(true);
    } finally {
      await platform.dispose();
    }
  }, 360_000);
});
