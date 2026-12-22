import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { toJsonSafe } from "../../api/src/common/json-safe.interceptor.js";
import { PrismaService } from "../../api/src/database/prisma.service.js";
import { EmployeeSettlementsService } from "../../api/src/finance/employee-settlements.service.js";
import { FinanceQueriesService } from "../../api/src/finance/finance-queries.service.js";
import { StoreAccessService } from "../../api/src/stores/store-access.service.js";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const storeId = randomUUID(),
  ownerId = randomUUID(),
  ownerMember = randomUUID();
const alice = randomUUID(),
  bob = randomUUID(),
  carol = randomUUID(),
  idle = randomUUID();
const storeCode = String(randomInt(100000, 999999));
const uid = `summary-parity-${ownerId}`;
const phone = "+12025550188";

type Row = Record<string, unknown>;
interface Money {
  main: number;
  addon?: number;
  discount?: number;
  cash?: number;
  card?: number;
  gift?: number;
  cashTip?: number;
  cardTip?: number;
  giftTip?: number;
  wage: number;
  cashWage?: number;
}

function record(
  member: string,
  date: string,
  time: string,
  money: Money,
  extra: { pending?: boolean; highlighted?: boolean; deleted?: boolean } = {},
) {
  const addon = money.addon ?? 0,
    discount = money.discount ?? 0;
  const services = [money.cash ?? 0, money.card ?? 0, money.gift ?? 0].map(BigInt);
  const tips = [money.cashTip ?? 0, money.cardTip ?? 0, money.giftTip ?? 0].map(BigInt);
  const collected = services.reduce((sum, value) => sum + value, 0n);
  const tip = tips.reduce((sum, value) => sum + value, 0n);
  const paid = <T>(value: T) => (extra.pending ? null : value);
  const updatedAt = new Date("2026-12-11T00:00:00.000Z");
  return {
    id: randomUUID(),
    storeId,
    employeeMembershipId: member,
    businessDate: new Date(date),
    startAt: new Date(`${date}T${time}:00.000Z`),
    storeTimezoneSnapshot: "UTC",
    businessCutoffSnapshot: "22:00",
    status: extra.pending ? ("PENDING_PAYMENT" as const) : ("CONFIRMED" as const),
    mainServiceAmountCents: BigInt(money.main),
    addonTotalCents: BigInt(addon),
    grossFeeBaseCents: BigInt(money.main + addon),
    discountTotalCents: BigInt(discount),
    discountedFeePerformanceCents: BigInt(money.main + addon - discount),
    mainServiceWageCents: BigInt(money.wage),
    totalLargeFeeWageCents: BigInt(money.wage),
    cashServiceCents: paid(services[0]!),
    cardServiceCents: paid(services[1]!),
    giftCardServiceCents: paid(services[2]!),
    cashTipCents: paid(tips[0]!),
    cardTipCents: paid(tips[1]!),
    giftCardTipCents: paid(tips[2]!),
    totalTipCents: paid(tip),
    actualServiceCollectedCents: paid(collected),
    customerTotalPaidCents: paid(collected + tip),
    employeeTotalIncomeCents: paid(BigInt(money.wage) + tip),
    cashAllocatedServiceWageCents: paid(BigInt(money.cashWage ?? 0)),
    cashAcquiredServiceWageCents: paid(BigInt(money.cashWage ?? 0)),
    cashWageShortfallCents: paid(0n),
    giftCardSerialNumber: !extra.pending && services[2]! + tips[2]! > 0n ? "G-2002" : null,
    isHighlighted: extra.highlighted ?? false,
    deletedAt: extra.deleted ? updatedAt : null,
    createdBy: ownerId,
    updatedBy: ownerId,
    updatedAt,
  };
}

const records = [
  record(alice, "2026-12-02", "15:00", {
    main: 10000,
    addon: 2000,
    discount: 500,
    cash: 6500,
    card: 5000,
    cashTip: 300,
    cardTip: 500,
    wage: 7200,
    cashWage: 4200,
  }),
  record(
    alice,
    "2026-12-05",
    "16:00",
    { main: 8000, gift: 8000, giftTip: 200, wage: 4800 },
    { highlighted: true },
  ),
  record(alice, "2026-12-06", "11:00", { main: 5000, wage: 3000 }, { pending: true }),
  record(
    alice,
    "2026-12-07",
    "11:00",
    { main: 9000, cash: 9000, wage: 5400, cashWage: 5400 },
    { deleted: true },
  ),
  record(alice, "2026-11-30", "11:00", { main: 9000, cash: 9000, wage: 5400, cashWage: 5400 }),
  record(bob, "2026-12-08", "10:00", {
    main: 6000,
    cash: 6000,
    cashTip: 150,
    wage: 3600,
    cashWage: 3600,
  }),
  record(
    bob,
    "2026-12-03",
    "18:30",
    { main: 7000, card: 3000, cash: 4000, cardTip: 900, wage: 4200, cashWage: 2400 },
    { highlighted: true },
  ),
  record(carol, "2026-12-06", "21:00", {
    main: 4000,
    card: 4000,
    giftTip: 100,
    gift: 0,
    wage: 2400,
  }),
  record(ownerMember, "2026-12-10", "09:00", {
    main: 12000,
    cash: 12000,
    cashTip: 1000,
    wage: 7200,
    cashWage: 7200,
  }),
];

function nasFailure(error: unknown) {
  const http = error as {
    getStatus?: () => number;
    getResponse?: () => { code: string; messageZh: string };
  };
  if (!http.getStatus || !http.getResponse) throw error;
  const body = http.getResponse();
  return { status: http.getStatus(), code: body.code, messageZh: body.messageZh };
}

describe.skipIf(!enabled)("PostgreSQL and D1 employee summary delivery parity", () => {
  afterAll(async () => {
    await prisma.employeeSettlementDelivery.deleteMany({ where: { storeId } });
    await prisma.closingDeliveryAgent.deleteMany({ where: { storeId } });
    await prisma.employeeItemCommission.deleteMany({ where: { storeId } });
    await prisma.workRecord.deleteMany({ where: { storeId } });
    await prisma.auditLog.deleteMany({ where: { storeId } });
    await prisma.domainOutbox.deleteMany({ where: { storeId } });
    await prisma.storeMembership.deleteMany({ where: { storeId } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
    await prisma.$disconnect();
  });

  it("queues identical summary jobs for every filter combination", async () => {
    const created = new Date("2026-12-01T00:00:00.000Z");
    const user = {
      id: ownerId,
      phoneE164: `+1557${randomInt(1000000, 9999999)}`,
      firebaseUid: uid,
    };
    const store = {
      id: storeId,
      storeCode,
      name: "Summary parity",
      timezone: "America/Chicago",
      businessCutoffLocal: "22:00",
      globalCommissionBps: 6000,
      status: "ACTIVE" as const,
      closingDefaultLocale: "en_US" as const,
    };
    const members = [
      {
        id: ownerMember,
        userId: ownerId,
        role: "OWNER" as const,
        displayName: "Owner",
        defaultCommissionBps: null,
      },
      {
        id: alice,
        userId: null,
        role: "EMPLOYEE" as const,
        displayName: "Alice",
        defaultCommissionBps: 6000,
      },
      {
        id: bob,
        userId: null,
        role: "MANAGER" as const,
        displayName: "Bob",
        defaultCommissionBps: null,
      },
      {
        id: carol,
        userId: null,
        role: "EMPLOYEE" as const,
        displayName: "Carol",
        defaultCommissionBps: 5500,
      },
      {
        id: idle,
        userId: null,
        role: "EMPLOYEE" as const,
        displayName: "Idle",
        defaultCommissionBps: null,
      },
    ].map((member) => ({
      ...member,
      storeId,
      displayNameNormalized: member.displayName.toLowerCase(),
    }));
    const commissions = [
      {
        id: randomUUID(),
        storeId,
        membershipId: alice,
        itemType: "SERVICE" as const,
        itemId: randomUUID(),
        commissionBps: 5000,
        effectiveFrom: created,
        createdBy: ownerId,
        createdAt: created,
      },
      {
        id: randomUUID(),
        storeId,
        membershipId: carol,
        itemType: "ADDON" as const,
        itemId: randomUUID(),
        commissionBps: 5500,
        effectiveFrom: created,
        createdBy: ownerId,
        createdAt: created,
      },
      {
        id: randomUUID(),
        storeId,
        membershipId: bob,
        itemType: "SERVICE" as const,
        itemId: randomUUID(),
        commissionBps: 4000,
        effectiveFrom: created,
        effectiveTo: new Date("2026-12-05T00:00:00.000Z"),
        createdBy: ownerId,
        createdAt: created,
      },
    ];
    const agent = {
      id: randomUUID(),
      storeId,
      tokenHash: "parity-token-hash",
      tokenPrefix: randomUUID().slice(0, 10),
      lastSeenAt: new Date(),
      lastStatusJson: { messagesAvailable: true },
      createdBy: ownerId,
    };
    await prisma.user.create({ data: user });
    await prisma.store.create({ data: store });
    await prisma.storeMembership.createMany({ data: members });
    await prisma.store.update({ where: { id: storeId }, data: { ownerMembershipId: ownerMember } });
    await prisma.employeeItemCommission.createMany({ data: commissions });
    await prisma.workRecord.createMany({ data: records });
    await prisma.closingDeliveryAgent.create({ data: agent });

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
      function insert(table: string, row: Row, dates: string[] = []) {
        const columns = Object.keys(row).map((key) =>
          key.replace(/[A-Z]/g, (value) => `_${value.toLowerCase()}`),
        );
        const values = Object.entries(row).map(([key, value]) =>
          value instanceof Date
            ? dates.includes(key)
              ? value.toISOString().slice(0, 10)
              : value.toISOString()
            : typeof value === "bigint"
              ? value.toString()
              : typeof value === "boolean"
                ? Number(value)
                : value !== null && typeof value === "object"
                  ? JSON.stringify(value)
                  : value,
        );
        return db
          .prepare(
            `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          )
          .bind(...values);
      }
      const updatedAt = created;
      await db.batch([
        db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
        insert("users", { ...user, updatedAt }),
        insert("stores", { ...store, updatedAt }),
        ...members.map((member) => insert("store_memberships", { ...member, updatedAt })),
        db
          .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
          .bind(ownerMember, storeId),
        ...commissions.map((row) => insert("employee_item_commissions", row)),
        ...records.map((row) => insert("work_records", row, ["businessDate"])),
        insert("closing_delivery_agents", { ...agent, updatedAt }),
      ]);
      const env = {
        DB: db,
        WEB_ORIGIN: "https://fixture.test",
        RATE_LIMIT: {
          getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
        },
        AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
      } as unknown as Environment;
      const queueD1 = (body: object, key: string) =>
        worker.fetch(
          new Request(
            `https://fixture.test/api/v1/stores/${storeId}/employee-settlements/summary-deliveries`,
            {
              method: "POST",
              body: JSON.stringify(body),
              headers: {
                Cookie: "massage_note_session=fixture",
                Origin: "https://fixture.test",
                "Idempotency-Key": key,
                "Content-Type": "application/json",
              },
            },
          ),
          env,
        );
      const access = new StoreAccessService(prisma);
      const settlements = new EmployeeSettlementsService(
        prisma,
        access,
        new FinanceQueriesService(prisma, access),
      );
      const actor = { id: ownerId } as Parameters<typeof settlements.queueEmployeeSummary>[0];
      const comparable = (job: Row) => {
        const {
          id: _id,
          createdAt: _created,
          updatedAt: _updated,
          nextAttemptAt: _next,
          snapshotJson,
          ...rest
        } = job;
        const { generatedAt: _generated, ...snapshot } = snapshotJson as Row;
        return { ...rest, snapshotJson: snapshot };
      };

      const base = { dateFrom: "2026-12-01", dateTo: "2026-12-10", recipientPhoneE164: phone };
      const scenarios = [] as {
        membershipIds: string[];
        paymentMethod: string;
        amountType: string;
        highlightFilter: string;
      }[];
      for (const paymentMethod of ["ALL", "CASH", "NON_CASH"]) {
        for (const amountType of ["ALL", "SERVICE", "TIP"]) {
          for (const highlightFilter of ["ALL", "ONLY_HIGHLIGHTED", "EXCLUDE_HIGHLIGHTED"]) {
            scenarios.push({ membershipIds: [], paymentMethod, amountType, highlightFilter });
          }
        }
      }
      scenarios.push({
        membershipIds: [carol, alice, carol],
        paymentMethod: "ALL",
        amountType: "ALL",
        highlightFilter: "ALL",
      });
      scenarios.push({
        membershipIds: [idle],
        paymentMethod: "ALL",
        amountType: "ALL",
        highlightFilter: "ALL",
      });
      scenarios.push({
        membershipIds: [alice, randomUUID()],
        paymentMethod: "ALL",
        amountType: "ALL",
        highlightFilter: "ALL",
      });
      let queued = 0;
      for (const scenario of scenarios) {
        const input = { ...base, ...scenario } as Parameters<
          typeof settlements.queueEmployeeSummary
        >[2];
        const key = randomUUID();
        const label = JSON.stringify(scenario);
        const expected = await settlements
          .queueEmployeeSummary(actor, storeId, input, key, randomUUID())
          .then(
            (row) => ({ status: 201, id: row.id, body: comparable(toJsonSafe(row) as Row) }),
            (error) => ({ status: 0, id: "", body: nasFailure(error) }),
          );
        const response = await queueD1(input, key);
        const body = await response.json<Row>();
        if (expected.status === 0) {
          const failure = expected.body as ReturnType<typeof nasFailure>;
          expect(
            { status: response.status, code: body.code, messageZh: body.messageZh },
            label,
          ).toEqual(failure);
          continue;
        }
        queued += 1;
        expect(response.status, label).toBe(201);
        expect(comparable(body), label).toEqual(expected.body);
        const [pgAudit, d1Audit] = await Promise.all([
          prisma.auditLog.findFirst({
            where: { storeId, entityId: expected.id },
            select: { afterJson: true, source: true, actorMembershipId: true },
          }),
          db
            .prepare(
              `SELECT after_json AS afterJson, source, actor_membership_id AS actorMembershipId FROM audit_logs
            WHERE store_id = ? AND entity_id = ?`,
            )
            .bind(storeId, body.id as string)
            .first<Row>(),
        ]);
        expect({ ...d1Audit, afterJson: JSON.parse(d1Audit!.afterJson as string) }, label).toEqual(
          pgAudit,
        );

        const replay = await queueD1(
          { ...input, membershipIds: [...input.membershipIds].reverse() },
          key,
        );
        expect(replay.status, label).toBe(201);
        expect(await replay.json(), label).toEqual(body);
      }
      expect(queued).toBeGreaterThan(15);

      const reused = randomUUID();
      type SummaryInput = Parameters<typeof settlements.queueEmployeeSummary>[2];
      const first: SummaryInput = {
        ...base,
        membershipIds: [],
        paymentMethod: "ALL",
        amountType: "ALL",
        highlightFilter: "ALL",
      };
      await settlements.queueEmployeeSummary(actor, storeId, first, reused, randomUUID());
      expect((await queueD1(first, reused)).status).toBe(201);
      const changed: SummaryInput = { ...first, amountType: "TIP" };
      const pgReuse = await settlements
        .queueEmployeeSummary(actor, storeId, changed, reused, randomUUID())
        .catch(nasFailure);
      const d1Reuse = await queueD1(changed, reused);
      expect({
        status: d1Reuse.status,
        ...(await d1Reuse.json<{ code: string; messageZh: string }>()),
      }).toMatchObject(pgReuse as object);

      const offline = new Date(Date.now() - 180_000);
      await prisma.closingDeliveryAgent.update({
        where: { id: agent.id },
        data: { lastSeenAt: offline },
      });
      await db
        .prepare("UPDATE closing_delivery_agents SET last_seen_at = ? WHERE id = ?")
        .bind(offline.toISOString(), agent.id)
        .run();
      const offlineKey = randomUUID();
      const pgOffline = await settlements
        .queueEmployeeSummary(actor, storeId, first, offlineKey, randomUUID())
        .catch(nasFailure);
      const d1Offline = await queueD1(first, offlineKey);
      expect({
        status: d1Offline.status,
        ...(await d1Offline.json<{ code: string; messageZh: string }>()),
      }).toMatchObject(pgOffline as object);
    } finally {
      await platform.dispose();
    }
  }, 60_000);
});
