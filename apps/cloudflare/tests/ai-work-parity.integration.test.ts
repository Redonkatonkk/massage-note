import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { Prisma } from "../../../packages/database/src/generated/client/index.js";
import { AiService } from "../../api/src/ai/ai.service.ts";
import { jsonSafe } from "../../api/src/ai/ai-work-values.ts";
import {
  businessReadTool as nasReadTool,
  readBusinessData,
} from "../../api/src/ai/business-reader.ts";
import { deviceTimeContext } from "../../api/src/common/device-time.ts";
import { PrismaService } from "../../api/src/database/prisma.service.ts";
import { IdempotencyService } from "../../api/src/common/idempotency.service.ts";
import { CashSettlementsService } from "../../api/src/finance/cash-settlements.service.ts";
import { FinanceQueriesService } from "../../api/src/finance/finance-queries.service.ts";
import { StoreAccessService } from "../../api/src/stores/store-access.service.ts";
import { businessModels } from "../src/ai-work-business-models.mts";
import { businessReadTool, readBusinessDataD1 } from "../src/ai-work-business-reader.mts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// Seeds the same store in PostgreSQL and D1, then compares the NAS AI reader and work-assistant previews with the Worker.
const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
type Env = Parameters<typeof worker.fetch>[1];
type Row = Record<string, unknown>;

const store = randomUUID(),
  owner = randomUUID(),
  staff = randomUUID();
const ownerMember = randomUUID(),
  staffMember = randomUUID(),
  helperMember = randomUUID();
const service = randomUUID(),
  addon = randomUUID(),
  discount = randomUUID();
const paid = randomUUID(),
  pending = randomUUID(),
  removed = randomUUID(),
  placeholder = randomUUID(),
  earlier = randomUUID();
const board = randomUUID();
const day = "2026-12-16",
  previousDay = "2026-12-15";
const deviceTime = `${day}T18:00:00.000Z`;
const code = String(randomInt(100000, 999999));
const ownerUid = `ai-parity-${owner}`,
  staffUid = `ai-parity-${staff}`;
const ownerPhone = `+1557${randomInt(1000000, 9999999)}`,
  staffPhone = `+1558${randomInt(1000000, 9999999)}`;
const origin = "https://ai-parity.test";
const realFetch = globalThis.fetch;

function record(id: string, member: string, date: string, start: string, extra: object = {}) {
  return {
    id,
    storeId: store,
    employeeMembershipId: member,
    businessDate: new Date(date),
    startAt: new Date(start),
    storeTimezoneSnapshot: "UTC",
    businessCutoffSnapshot: "22:00",
    mainServiceAmountCents: 10000n,
    grossFeeBaseCents: 12000n,
    addonTotalCents: 2000n,
    discountTotalCents: 500n,
    discountedFeePerformanceCents: 11500n,
    mainServiceWageCents: 6000n,
    addonWageCents: 1200n,
    totalLargeFeeWageCents: 7200n,
    createdBy: owner,
    updatedBy: owner,
    ...extra,
  };
}

async function seedPostgres() {
  await prisma.user.createMany({
    data: [
      { id: owner, firebaseUid: ownerUid, phoneE164: ownerPhone },
      { id: staff, firebaseUid: staffUid, phoneE164: staffPhone },
    ],
  });
  await prisma.store.create({
    data: {
      id: store,
      storeCode: code,
      name: "AI parity",
      timezone: "UTC",
      businessCutoffLocal: "22:00",
      globalCommissionBps: 6000,
      status: "ACTIVE",
    },
  });
  await prisma.storeMembership.createMany({
    data: [
      {
        id: ownerMember,
        storeId: store,
        userId: owner,
        role: "OWNER",
        displayName: "Boss",
        displayNameNormalized: "boss",
      },
      {
        id: staffMember,
        storeId: store,
        userId: staff,
        role: "EMPLOYEE",
        displayName: "Amy",
        displayNameNormalized: "amy",
      },
      {
        id: helperMember,
        storeId: store,
        role: "EMPLOYEE",
        displayName: "Cleo",
        displayNameNormalized: "cleo",
        isServiceProvider: false,
      },
    ],
  });
  await prisma.serviceItem.create({
    data: {
      id: service,
      storeId: store,
      fullName: "足底按摩",
      shortName: "足疗",
      durationMinutes: 60,
      priceCents: 10000n,
      position: 1,
      priceOptions: {
        create: [
          { durationMinutes: 90, priceCents: 16000n, priceOptionLabel: "加强", position: 3 },
          { durationMinutes: 60, priceCents: 10000n, position: 1 },
          { durationMinutes: 90, priceCents: 14000n, priceOptionLabel: "标准", position: 2 },
        ],
      },
    },
  });
  await prisma.addonItem.create({
    data: {
      id: addon,
      storeId: store,
      name: "热石",
      shortName: "热石",
      amountCents: 2000n,
      durationMinutes: 15,
      position: 1,
    },
  });
  await prisma.discountItem.create({
    data: {
      id: discount,
      storeId: store,
      name: "会员优惠",
      shortName: "会员",
      amountCents: 500n,
      position: 1,
    },
  });
  await prisma.workRecord.createMany({
    data: [
      record(paid, staffMember, day, `${day}T15:00:00.000Z`, {
        status: "CONFIRMED",
        endAt: new Date(`${day}T16:15:00.000Z`),
        note: "老客",
        cashServiceCents: 6500n,
        cardServiceCents: 5000n,
        giftCardServiceCents: 0n,
        cashTipCents: 300n,
        cardTipCents: 200n,
        giftCardTipCents: 0n,
        totalTipCents: 500n,
        actualServiceCollectedCents: 11500n,
        customerTotalPaidCents: 12000n,
        employeeTotalIncomeCents: 7700n,
        cashAllocatedServiceWageCents: 3900n,
        cashAcquiredServiceWageCents: 3900n,
        cashWageShortfallCents: 0n,
        paymentDifferenceCents: 0n,
      }),
      record(pending, ownerMember, day, `${day}T17:00:00.000Z`),
      record(removed, staffMember, day, `${day}T14:00:00.000Z`, {
        deletedAt: new Date(`${day}T14:30:00.000Z`),
        deletedBy: owner,
        deleteReason: "重复",
      }),
      record(placeholder, staffMember, day, `${day}T13:00:00.000Z`, {
        status: "PLACEHOLDER",
        mainServiceAmountCents: 0n,
        grossFeeBaseCents: 0n,
        addonTotalCents: 0n,
        discountTotalCents: 0n,
        discountedFeePerformanceCents: 0n,
        mainServiceWageCents: 0n,
        addonWageCents: 0n,
        totalLargeFeeWageCents: 0n,
      }),
      record(earlier, staffMember, previousDay, `${previousDay}T15:00:00.000Z`, { note: "昨天" }),
    ],
  });
  await prisma.workRecordServiceSnapshot.create({
    data: {
      workRecordId: paid,
      sourceServiceItemId: service,
      isCustom: false,
      name: "足底按摩",
      shortName: "足疗",
      amountCents: 10000n,
      durationMinutes: 60,
      commissionBps: 6000,
      commissionSource: "GLOBAL",
      wageCents: 6000n,
      catalogPriceCents: 10000n,
    },
  });
  await prisma.workRecordAddonSnapshot.createMany({
    data: [
      {
        workRecordId: paid,
        sourceAddonItemId: addon,
        isCustom: false,
        name: "热石",
        shortName: "热石",
        amountCents: 2000n,
        durationMinutes: 15,
        commissionBps: 6000,
        commissionSource: "GLOBAL",
        wageCents: 1200n,
        position: 1,
      },
      {
        workRecordId: paid,
        isCustom: true,
        name: "精油",
        shortName: "油",
        amountCents: 0n,
        commissionBps: 6000,
        commissionSource: "GLOBAL",
        wageCents: 0n,
        position: 2,
      },
    ],
  });
  await prisma.workRecordDiscountSnapshot.create({
    data: {
      workRecordId: paid,
      sourceDiscountItemId: discount,
      isCustom: false,
      name: "会员优惠",
      amountCents: 500n,
      position: 1,
    },
  });
  await prisma.dailyBoard.create({
    data: {
      id: board,
      storeId: store,
      businessDate: new Date(day),
      rows: {
        create: [
          {
            storeId: store,
            membershipId: staffMember,
            position: new Prisma.Decimal("1"),
            addedBy: owner,
          },
          {
            storeId: store,
            membershipId: ownerMember,
            position: new Prisma.Decimal("2.5"),
            addedBy: owner,
            isHidden: true,
          },
        ],
      },
    },
  });
  await prisma.giftCardSale.create({
    data: {
      storeId: store,
      businessDate: new Date(day),
      serialNumber: "8801",
      serialNumberNormalized: "8801",
      faceValueCents: 5000n,
      amountCents: 5000n,
      cashCents: 5000n,
      operatorMembershipId: ownerMember,
      createdBy: owner,
      updatedBy: owner,
    },
  });
}

function d1Value(kind: string, value: unknown) {
  if (value === null || value === undefined) return null;
  if (kind === "date") return (value as Date).toISOString().slice(0, 10);
  if (kind === "time") return (value as Date).toISOString();
  if (kind === "money") return (value as bigint).toString();
  if (kind === "bool") return Number(value);
  if (kind === "json") return JSON.stringify(value);
  if (kind === "decimal") {
    const [whole, fraction = ""] = String(value).split(".");
    return (
      BigInt(whole!) * 10_000_000_000n +
      BigInt(fraction.padEnd(10, "0")) +
      100_000_000_000_000_000_000n
    )
      .toString()
      .padStart(21, "0");
  }
  return value;
}

async function copyRows(
  db: Env["DB"],
  model: keyof typeof businessModels,
  where: string,
  ...args: unknown[]
) {
  const { table, fields } = businessModels[model];
  const rows = await prisma.$queryRawUnsafe<Row[]>(
    `SELECT * FROM "${table}" WHERE ${where} ORDER BY ctid`,
    ...args,
  );
  const columns = fields.map((field) => `"${field[1]}"`).join(", ");
  return rows.map((row) =>
    db
      .prepare(`INSERT INTO "${table}" (${columns}) VALUES (${fields.map(() => "?").join(", ")})`)
      .bind(...fields.map(([, column, kind]) => d1Value(kind, row[column]))),
  );
}

async function seedD1(db: Env["DB"]) {
  const now = new Date().toISOString();
  const records = "work_record_id IN (SELECT id FROM work_records WHERE store_id = $1::uuid)";
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    db
      .prepare(
        "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?), (?, ?, ?, ?)",
      )
      .bind(owner, ownerUid, ownerPhone, now, staff, staffUid, staffPhone, now),
    ...(await copyRows(db, "Store", "id = $1::uuid", store)),
    ...(await copyRows(db, "StoreMembership", "store_id = $1::uuid", store)),
    ...(await copyRows(db, "ServiceItem", "store_id = $1::uuid", store)),
    ...(await copyRows(db, "ServiceItemPriceOption", "service_item_id = $1::uuid", service)),
    ...(await copyRows(db, "AddonItem", "store_id = $1::uuid", store)),
    ...(await copyRows(db, "DiscountItem", "store_id = $1::uuid", store)),
    ...(await copyRows(db, "WorkRecord", "store_id = $1::uuid", store)),
    ...(await copyRows(db, "WorkRecordServiceSnapshot", records, store)),
    ...(await copyRows(db, "WorkRecordAddonSnapshot", records, store)),
    ...(await copyRows(db, "WorkRecordDiscountSnapshot", records, store)),
    ...(await copyRows(db, "DailyBoard", "store_id = $1::uuid", store)),
    ...(await copyRows(db, "DailyEmployeeRow", "store_id = $1::uuid", store)),
    ...(await copyRows(db, "GiftCardSale", "store_id = $1::uuid", store)),
  ]);
}

async function settle<T>(work: () => Promise<T>) {
  try {
    return { value: jsonSafe(await work()) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function withoutGenerated(value: Record<string, unknown>) {
  const { conversationId: _conversation, ...rest } = value;
  const preview = rest.preview as Record<string, unknown> | null;
  if (!preview) return rest;
  const { previewId: _id, expiresAt: _expires, ...stable } = preview;
  return { ...rest, preview: stable };
}

const contextMarker = "可选员工、项目和初始今日记录（可用只读工具查询其他日期）：";
function promptContext(user: string) {
  return JSON.parse(user.slice(user.indexOf(contextMarker) + contextMarker.length));
}

describe.skipIf(!enabled)("PostgreSQL and D1 AI work assistant parity", () => {
  afterAll(async () => {
    const where = { storeId: store };
    await prisma.aiQueryLog.deleteMany({ where });
    await prisma.aiChangePreview.deleteMany({ where });
    await prisma.aiConversation.deleteMany({ where });
    await prisma.workRecordServiceSnapshot.deleteMany({ where: { workRecord: where } });
    await prisma.workRecordAddonSnapshot.deleteMany({ where: { workRecord: where } });
    await prisma.workRecordDiscountSnapshot.deleteMany({ where: { workRecord: where } });
    await prisma.workRecord.deleteMany({ where });
    await prisma.dailyEmployeeRow.deleteMany({ where });
    await prisma.dailyBoard.deleteMany({ where });
    await prisma.giftCardSale.deleteMany({ where });
    await prisma.discountItem.deleteMany({ where });
    await prisma.addonItem.deleteMany({ where });
    await prisma.serviceItemPriceOption.deleteMany({ where: { serviceItemId: service } });
    await prisma.serviceItem.deleteMany({ where });
    await prisma.auditLog.deleteMany({ where });
    await prisma.domainOutbox.deleteMany({ where });
    await prisma.storeMembership.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: store } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, staff] } } });
    await prisma.$disconnect();
  });

  it("matches the business reader, work context and previews across the two databases", async () => {
    // The generated D1 metadata must stay identical to the Prisma models the NAS reader inspects.
    for (const [name, model] of Object.entries(businessModels)) {
      const dmmf = Prisma.dmmf.datamodel.models.find((item) => item.name === name)!;
      expect(model.table).toBe(dmmf.dbName);
      expect(model.fields.map((field) => [field[0], field[1]])).toEqual(
        dmmf.fields
          .filter((field) => field.kind !== "object")
          .map((field) => [field.name, field.dbName ?? field.name]),
      );
    }
    expect(businessReadTool).toEqual(nasReadTool);

    await seedPostgres();
    const platform = await getPlatformProxy<Pick<Env, "DB">>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    try {
      const db = platform.env.DB;
      await applyD1Migrations(db);
      await seedD1(db);

      const ownerScope = { id: ownerMember, role: "OWNER" },
        staffScope = { id: staffMember, role: "EMPLOYEE" };
      const queries: Array<[{ id: string; role: string }, object]> = [
        [ownerScope, { table: "WorkRecord" }],
        [ownerScope, { table: "WorkRecord", includeDeleted: true }],
        [ownerScope, { table: "WorkRecord", dateFrom: previousDay, dateTo: previousDay }],
        [ownerScope, { table: "WorkRecord", dateFrom: day }],
        [ownerScope, { table: "WorkRecord", dateField: "deletedAt", dateFrom: day, dateTo: day }],
        [ownerScope, { table: "WorkRecord", dateField: "startAt", dateTo: previousDay }],
        [ownerScope, { table: "WorkRecord", membershipId: staffMember }],
        [ownerScope, { table: "WorkRecord", id: paid }],
        [ownerScope, { table: "WorkRecord", offset: 2 }],
        [ownerScope, { table: "WorkRecordServiceSnapshot" }],
        [ownerScope, { table: "WorkRecordAddonSnapshot" }],
        [ownerScope, { table: "WorkRecordDiscountSnapshot" }],
        [ownerScope, { table: "ServiceItemPriceOption" }],
        [ownerScope, { table: "ServiceItem" }],
        [ownerScope, { table: "AddonItem" }],
        [ownerScope, { table: "DiscountItem" }],
        [ownerScope, { table: "Store" }],
        [ownerScope, { table: "StoreMembership" }],
        [ownerScope, { table: "DailyBoard" }],
        [ownerScope, { table: "DailyEmployeeRow" }],
        [
          ownerScope,
          { table: "GiftCardSale", dateField: "businessDate", dateFrom: day, dateTo: day },
        ],
        [ownerScope, { table: "PaymentBreakdown" }],
        [ownerScope, { table: "Unknown" }],
        [ownerScope, { table: "WorkRecord", dateField: "note", dateFrom: day }],
        [ownerScope, { table: "WorkRecord", dateFrom: day, dateTo: previousDay }],
        [ownerScope, { table: "Store", membershipId: staffMember }],
        [ownerScope, { table: "WorkRecord", extra: true }],
        [staffScope, { table: "WorkRecord" }],
        [staffScope, { table: "WorkRecordAddonSnapshot" }],
        [staffScope, { table: "StoreMembership" }],
        [staffScope, { table: "ServiceItem" }],
        [staffScope, { table: "Store" }],
        [staffScope, { table: "GiftCardSale" }],
        [staffScope, { table: "WorkRecord", membershipId: ownerMember }],
        [staffScope, { table: "DailyEmployeeRow" }],
      ];
      const outcomes: Array<{ value?: unknown; error?: string }> = [];
      for (const [member, input] of queries) {
        const expected = await settle(() => readBusinessData(prisma, store, member, input));
        const actual = await settle(() => readBusinessDataD1(db, store, member, input));
        expect(actual, JSON.stringify({ member, input })).toEqual(expected);
        outcomes.push(expected);
      }
      expect(
        outcomes.filter(
          (outcome) => ((outcome.value as { rows?: unknown[] } | undefined)?.rows?.length ?? 0) > 0,
        ),
      ).toHaveLength(26);
      expect(new Set(outcomes.flatMap((outcome) => outcome.error ?? []))).toEqual(
        new Set([
          "Invalid business query",
          "Invalid date range or field",
          "Invalid employee scope",
          "该数据需要店铺管理权限",
        ]),
      );

      // Work assistant previews from the same model output.
      const access = new StoreAccessService(prisma);
      const nasModel = {
        provider: "openai",
        model: "gpt-6.2-sol",
        isConfigured: () => true,
        complete: vi.fn(),
      };
      const nas = (configured: boolean) =>
        new AiService(
          prisma,
          access,
          {} as never,
          {} as never,
          {} as never,
          (configured ? nasModel : { ...nasModel, isConfigured: () => false }) as never,
          {} as never,
        );
      const runNas = (configured: boolean, uid: string, text: string) =>
        deviceTimeContext.run({ timezone: "UTC", now: new Date(deviceTime) }, () =>
          nas(configured).workMessage({ id: uid } as never, store, { text, locale: "zh-CN" }),
        );
      const runWorker = async (configured: boolean, uid: string, text: string) => {
        const response = await worker.fetch(
          new Request(`${origin}/api/v1/stores/${store}/ai/work/messages`, {
            method: "POST",
            body: JSON.stringify({ text }),
            headers: {
              Origin: origin,
              Cookie: "massage_note_session=ai-parity",
              "Content-Type": "application/json",
              "X-Device-Timezone": "UTC",
              "X-Device-Time": deviceTime,
            },
          }),
          {
            DB: db,
            WEB_ORIGIN: origin,
            ...(configured && { OPENAI_API_KEY: "parity-key" }),
            RATE_LIMIT: {
              getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
            },
            AUTH_PROCESSOR: {
              getByName: () => ({
                fetch: async () => Response.json({ uid: uid === owner ? ownerUid : staffUid }),
              }),
            },
          } as unknown as Env,
        );
        const body = (await response.json()) as Record<string, unknown>;
        expect(response.status, JSON.stringify(body)).toBe(201);
        return body;
      };

      const fallbackText = "给 Amy 记 足疗 60分，现金大费100，刷卡小费20";
      const summaries: unknown[] = [];
      expect(withoutGenerated(await runWorker(false, owner, fallbackText))).toEqual(
        withoutGenerated(jsonSafe(await runNas(false, owner, fallbackText)) as Row),
      );

      const cases: Array<{ uid: string; text: string; args: object }> = [
        {
          uid: owner,
          text: "修改 Amy 的记录",
          args: {
            operation: "UPDATE",
            recordId: paid,
            note: "改",
            cardTipCents: 900,
            addons: [{ name: "热石" }, { name: "精油", amountCents: 300 }],
          },
        },
        {
          uid: owner,
          text: "修改昨天那条",
          args: {
            operation: "UPDATE",
            recordId: earlier,
            serviceName: "足疗",
            serviceDurationMinutes: 60,
            cashServiceCents: 14000,
          },
        },
        {
          uid: owner,
          text: "给 Amy 记 足疗 90分 档位 标准",
          args: {
            operation: "CREATE",
            employeeName: "Amy",
            serviceName: "足底按摩",
            serviceDurationMinutes: 90,
            discounts: [{ name: "会员" }],
          },
        },
        {
          uid: owner,
          text: "给 Amy 记 足疗 90分",
          args: {
            operation: "CREATE",
            employeeName: "Amy",
            serviceName: "足疗",
            serviceDurationMinutes: 90,
          },
        },
        {
          uid: staff,
          text: "删除我的记录",
          args: { operation: "DELETE", recordId: paid, reason: "录错" },
        },
        {
          uid: staff,
          text: "删除老板的记录",
          args: { operation: "DELETE", recordId: pending, reason: "录错" },
        },
      ];
      for (const { uid, text, args } of cases) {
        const output = {
          content: "",
          provider: "openai",
          model: "gpt-6.2-sol",
          toolCall: { name: "prepare_work_change", arguments: args },
        };
        nasModel.complete.mockReset().mockResolvedValue(output);
        const expected = await deviceTimeContext.run(
          { timezone: "UTC", now: new Date(deviceTime) },
          async () => {
            try {
              return {
                value: jsonSafe(
                  await nas(true).workMessage({ id: uid } as never, store, {
                    text,
                    locale: "zh-CN",
                  }),
                ) as Row,
              };
            } catch (error) {
              return { error: (error as { getResponse?: () => unknown }).getResponse?.() };
            }
          },
        );
        summaries.push(
          "error" in expected
            ? (expected.error as { code: string }).code
            : ((expected.value.preview as { operation?: string } | null)?.operation ??
                expected.value.answer),
        );
        const nasRequest = nasModel.complete.mock.calls[0]![0] as { system: string; user: string };
        let workerRequest: { instructions: string; input: Array<{ content: string }> } | undefined;
        const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (resource, init) => {
          const url =
            typeof resource === "string"
              ? resource
              : resource instanceof URL
                ? resource.href
                : resource.url;
          if (!url.endsWith("/v1/responses")) return realFetch(resource, init);
          workerRequest = JSON.parse(String(init!.body));
          return Response.json({
            status: "completed",
            output: [
              {
                type: "function_call",
                name: "prepare_work_change",
                arguments: JSON.stringify(args),
                call_id: "parity",
              },
            ],
          });
        });
        try {
          if ("error" in expected) {
            const response = await worker.fetch(
              new Request(`${origin}/api/v1/stores/${store}/ai/work/messages`, {
                method: "POST",
                body: JSON.stringify({ text }),
                headers: {
                  Origin: origin,
                  Cookie: "massage_note_session=ai-parity",
                  "Content-Type": "application/json",
                  "X-Device-Timezone": "UTC",
                  "X-Device-Time": deviceTime,
                },
              }),
              {
                DB: db,
                WEB_ORIGIN: origin,
                OPENAI_API_KEY: "parity-key",
                RATE_LIMIT: {
                  getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
                },
                AUTH_PROCESSOR: {
                  getByName: () => ({
                    fetch: async () => Response.json({ uid: uid === owner ? ownerUid : staffUid }),
                  }),
                },
              } as unknown as Env,
            );
            expect(await response.json(), text).toMatchObject(expected.error as object);
          } else {
            expect(withoutGenerated(await runWorker(true, uid, text)), text).toEqual(
              withoutGenerated(expected.value),
            );
          }
        } finally {
          spy.mockRestore();
        }
        expect(workerRequest!.instructions, text).toBe(nasRequest.system);
        expect(promptContext(workerRequest!.input.at(-1)!.content), text).toEqual(
          promptContext(nasRequest.user),
        );
      }
      // Deterministic finance answers over the real finance summary and cash settlement routes.
      const finance = new AiService(
        prisma,
        access,
        new FinanceQueriesService(prisma, access),
        new CashSettlementsService(prisma, access, new IdempotencyService(prisma)),
        {} as never,
        { ...nasModel, isConfigured: () => false } as never,
        {} as never,
      );
      for (const [uid, text, locale] of [
        [owner, "今天 Amy 的大费", "zh-CN"],
        [owner, "过去3天现金 还有谁没结清", "zh-CN"],
        [staff, "past 3 days daily discounted service fees", "en-US"],
        [owner, "this month gift cards and tips", "en-US"],
      ] as const) {
        const expected = jsonSafe(
          await deviceTimeContext.run({ timezone: "UTC", now: new Date(deviceTime) }, () =>
            finance.financeMessage({ id: uid } as never, store, { text, locale }),
          ),
        ) as Row;
        const response = await worker.fetch(
          new Request(`${origin}/api/v1/stores/${store}/ai/finance/messages`, {
            method: "POST",
            body: JSON.stringify({ text, locale }),
            headers: {
              Origin: origin,
              Cookie: "massage_note_session=ai-parity",
              "Content-Type": "application/json",
              "X-Device-Timezone": "UTC",
              "X-Device-Time": deviceTime,
            },
          }),
          {
            DB: db,
            WEB_ORIGIN: origin,
            RATE_LIMIT: {
              getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
            },
            AUTH_PROCESSOR: {
              getByName: () => ({
                fetch: async () => Response.json({ uid: uid === owner ? ownerUid : staffUid }),
              }),
            },
          } as unknown as Env,
        );
        const actual = (await response.json()) as Row;
        expect(response.status, JSON.stringify(actual)).toBe(201);
        expect(withoutGenerated(actual), text).toEqual(withoutGenerated(expected));
      }

      expect(summaries).toEqual([
        "UPDATE_WORK_RECORD",
        "UPDATE_WORK_RECORD",
        "CREATE_WORK_RECORD",
        expect.stringContaining("请用档位名称或档价明确选择"),
        "DELETE_WORK_RECORD",
        "AI_RECORD_NOT_UNIQUE",
      ]);
    } finally {
      await platform.dispose();
    }
  });
});
