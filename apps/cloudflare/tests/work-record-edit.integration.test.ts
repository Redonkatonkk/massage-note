import { randomInt, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { deviceTimeContext } from "../../api/src/common/device-time.ts";
import { IdempotencyService } from "../../api/src/common/idempotency.service.ts";
import { toJsonSafe } from "../../api/src/common/json-safe.interceptor.ts";
import { PrismaService } from "../../api/src/database/prisma.service.ts";
import { StoreAccessService } from "../../api/src/stores/store-access.service.ts";
import { WorkRecordsService } from "../../api/src/work-records/work-records.service.ts";
import {
  createDetailedWorkRecordSchema,
  saveWorkRecordSchema,
} from "../../../packages/contracts/src/work-record.ts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
const postgres = process.env.DATABASE_INTEGRATION_TESTS === "1";
const prisma = new PrismaService();
const nas = new WorkRecordsService(
  prisma,
  new StoreAccessService(prisma),
  new IdempotencyService(prisma),
);
let db: Env["DB"];
let dispose: () => Promise<void>;
const origin = "https://edit-fixture.test";
const store = randomUUID(),
  owner = randomUUID(),
  staff = randomUUID(),
  managerMember = randomUUID(),
  member = randomUUID();
const day = "2026-12-16";
const now = day + "T18:00:00.000Z";
const code = String(randomInt(100000, 999999));
const uid = `fixture-${owner}`,
  staffUid = `fixture-${staff}`;
const ownerPhone = "+1555" + randomInt(1000000, 9999999),
  staffPhone = "+1555" + randomInt(1000000, 9999999);

beforeAll(async () => {
  const platform = await getPlatformProxy<Pick<Env, "DB">>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  db = platform.env.DB;
  dispose = platform.dispose;
  await applyD1Migrations(db);
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    db
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, ?, 'Edit fixture', 'UTC', '22:00', 6000, 'ACTIVE', ?)`,
      )
      .bind(store, code, now),
    ...[
      [owner, uid, ownerPhone],
      [staff, staffUid, staffPhone],
    ].map(([id, key, phone]) =>
      db
        .prepare("INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)")
        .bind(id, key, phone, now),
    ),
    ...[
      [managerMember, owner, "OWNER"],
      [member, staff, "EMPLOYEE"],
    ].map(([id, user, role]) =>
      db
        .prepare(
          `INSERT INTO store_memberships
      (id, store_id, user_id, role, display_name, display_name_normalized, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, store, user, role, role, String(role).toLowerCase(), now),
    ),
  ]);
  if (postgres) {
    await prisma.user.createMany({
      data: [
        { id: owner, firebaseUid: uid, phoneE164: ownerPhone },
        { id: staff, firebaseUid: staffUid, phoneE164: staffPhone },
      ],
    });
    await prisma.store.create({
      data: {
        id: store,
        storeCode: code,
        name: "Edit fixture",
        timezone: "UTC",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 6000,
        status: "ACTIVE",
      },
    });
    await prisma.storeMembership.createMany({
      data: [
        {
          id: managerMember,
          storeId: store,
          userId: owner,
          role: "OWNER",
          displayName: "OWNER",
          displayNameNormalized: "owner",
        },
        {
          id: member,
          storeId: store,
          userId: staff,
          role: "EMPLOYEE",
          displayName: "EMPLOYEE",
          displayNameNormalized: "employee",
        },
      ],
    });
  }
});

afterAll(async () => {
  await dispose?.();
  if (!postgres) return;
  try {
    await prisma.dailyEmployeeRow.deleteMany({ where: { storeId: store } });
    await prisma.dailyBoard.deleteMany({ where: { storeId: store } });
    await prisma.workRecord.deleteMany({ where: { storeId: store } });
    await prisma.idempotencyRequest.deleteMany({ where: { storeId: store } });
    await prisma.auditLog.deleteMany({ where: { storeId: store } });
    await prisma.domainOutbox.deleteMany({ where: { storeId: store } });
    await prisma.storeMembership.deleteMany({ where: { storeId: store } });
    await prisma.store.deleteMany({ where: { id: store } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, staff] } } });
  } finally {
    await prisma.$disconnect();
  }
});

const base = `/api/v1/stores/${store}/work-records`;
function send(method: string, path: string, body?: object, key = randomUUID(), actor = uid) {
  const env = {
    DB: db,
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid: actor }) }) },
  } as unknown as Env;
  return worker.fetch(
    new Request(origin + base + path, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=edit-fixture",
        "Idempotency-Key": key,
        "Content-Type": "application/json",
        "X-Device-Timezone": "UTC",
        "X-Device-Time": now,
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    env,
  );
}
const detailed = {
  create: {
    employeeMembershipId: member,
    startAt: day + "T16:00:00.000Z",
    customerGender: "MALE",
    customService: {
      name: "Fixture service",
      shortName: "FS",
      amountCents: 10000,
      durationMinutes: 60,
    },
  },
  details: {
    version: 1,
    addons: [
      {
        name: "Fixture add-on",
        shortName: "FA",
        amountCents: 2500,
        durationMinutes: 15,
        isCustom: true,
      },
    ],
    discounts: [{ name: "Five percent", amountCents: 0, rateBps: 500, isCustom: true }],
    note: "Detailed note",
  },
  payment: {
    version: 1,
    cashServiceCents: 5000,
    cardServiceCents: 4875,
    giftCardServiceCents: 2000,
    giftCardSerialNumber: "1234",
    cashTipCents: 220,
    cardTipCents: 555,
  },
  handoffSplit: { recipientMembershipId: managerMember, amountCents: 501 },
};
const actor = { id: owner } as Parameters<typeof nas.createDetailed>[0];

function omitGeneratedIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitGeneratedIds);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key]) =>
          ![
            "id",
            "workRecordId",
            "updatedAt",
            "createdAt",
            "confirmedAt",
            "giftCardUsedAt",
          ].includes(key),
      )
      .map(([key, field]) => [key, omitGeneratedIds(field)]),
  );
}

it("commits detailed creation, mixed payment, date edits and payment clearing with NAS ledger parity", async () => {
  const key = randomUUID();
  const first = await send("POST", "/detailed", detailed, key);
  const value = (await first.json()) as { id: string };
  expect(first.status, JSON.stringify(value)).toBe(201);
  expect(value).toMatchObject({
    version: 3,
    status: "CONFIRMED",
    payment: { giftCardUsedAt: expect.any(String) },
    customerGender: "MALE",
    endAt: day + "T17:15:00.000Z",
    grossFeeBaseCents: 12500,
    discountTotalCents: 625,
    employeeTotalIncomeCents: 8275,
    paymentDifferenceCents: 0,
    handoffAmountCents: 501,
    handoffFromDrawer: false,
    handoffPaidBusinessDate: day + "T00:00:00.000Z",
  });
  expect(await (await send("POST", "/detailed", detailed, key)).json()).toEqual(value);
  const { auditTrail, ...stored } = (await (await send("GET", `/${value.id}`)).json()) as {
    auditTrail: { action: string }[];
    [field: string]: unknown;
  };
  expect(stored).toEqual(value);
  expect(auditTrail.map((entry) => entry.action).sort()).toEqual([
    "work_record.created_with_custom_service",
    "work_record.handoff_split_changed",
    "work_record.payment_confirmed",
    "work_record.updated",
  ]);
  const expected = postgres
    ? await deviceTimeContext.run({ timezone: "UTC", now: new Date(now) }, () =>
        nas.createDetailed(
          actor,
          store,
          createDetailedWorkRecordSchema.parse(detailed),
          key,
          randomUUID(),
        ),
      )
    : null;
  if (expected) expect(omitGeneratedIds(value)).toEqual(omitGeneratedIds(toJsonSafe(expected)));

  const edit = { version: 3, startAt: "2026-12-15T15:00:00.000Z", mainServiceAmountCents: 12000 };
  const denied = await send("PATCH", `/${value.id}`, edit, randomUUID(), staffUid);
  expect(denied.status).toBe(403);
  const edited = await send("PATCH", `/${value.id}`, edit);
  const editBody = await edited.json();
  expect(edited.status, JSON.stringify(editBody)).toBe(200);
  expect(editBody).toMatchObject({
    version: 4,
    customerGender: "MALE",
    businessDate: "2026-12-15T00:00:00.000Z",
    discountTotalCents: 725,
    paymentDifferenceCents: -1900,
  });
  if (expected) {
    const actual = await deviceTimeContext.run({ timezone: "UTC", now: new Date(now) }, () =>
      nas.update(actor, store, expected.id, edit, randomUUID(), randomUUID()),
    );
    expect(omitGeneratedIds(editBody)).toEqual(omitGeneratedIds(toJsonSafe(actual)));
  }

  const save = {
    details: { version: 4, note: "Pending correction", customerGender: null },
    payment: { version: 4, cashServiceCents: 0 },
    handoffSplit: null,
  };
  const saved = await send("POST", `/${value.id}/save`, save);
  const saveBody = await saved.json();
  expect(saved.status, JSON.stringify(saveBody)).toBe(201);
  expect(saveBody).toMatchObject({
    version: 6,
    customerGender: null,
    status: "PENDING_PAYMENT",
    payment: null,
    handoffAmountCents: null,
    giftCardSerialNumber: null,
    customerTotalPaidCents: null,
    note: "Pending correction",
  });
  if (expected) {
    const actual = await deviceTimeContext.run({ timezone: "UTC", now: new Date(now) }, () =>
      nas.save(
        actor,
        store,
        expected.id,
        saveWorkRecordSchema.parse(save),
        randomUUID(),
        randomUUID(),
      ),
    );
    expect(omitGeneratedIds(saveBody)).toEqual(omitGeneratedIds(toJsonSafe(actual)));
  }
});

it("rolls back composed commands and retries with a stable receipt when notification insertion fails", async () => {
  const key = randomUUID();
  const before = await db
    .prepare("SELECT count(*) AS n FROM work_records WHERE store_id = ?")
    .bind(store)
    .first("n");
  await db
    .prepare(
      `CREATE TRIGGER fixture_edit_abort BEFORE INSERT ON domain_outbox
    WHEN json_extract(NEW.payload_json, '$.action') = 'work_record.payment_confirmed'
    BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`,
    )
    .run();
  try {
    expect((await send("POST", "/detailed", detailed, key)).status).toBe(500);
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM work_records WHERE store_id = ?")
        .bind(store)
        .first("n"),
    ).toBe(before);
    expect(
      await db
        .prepare("SELECT count(*) AS n FROM idempotency_requests WHERE key = ?")
        .bind(key)
        .first("n"),
    ).toBe(0);
  } finally {
    await db.prepare("DROP TRIGGER fixture_edit_abort").run();
  }
  const results = await Promise.all(
    [key, key].map((id) => send("POST", "/detailed", detailed, id)),
  );
  expect(results.map((result) => result.status)).toEqual([201, 201]);
  const [one, two] = (await Promise.all(results.map((result) => result.json()))) as [
    { id: string },
    object,
  ];
  expect(one).toEqual(two);
  const edits = await Promise.all(
    ["A", "B"].map((note) => send("PATCH", `/${one.id}`, { version: 3, note })),
  );
  expect(edits.map((result) => result.status).sort()).toEqual([200, 409]);
});

it("reopens both cash settlements when a paid entry moves and respects the handoff posting-day closing", async () => {
  const earlier = "2026-12-14";
  const create = await send("POST", "/detailed", {
    ...detailed,
    create: { ...detailed.create, startAt: earlier + "T16:00:00.000Z" },
  });
  expect(create.status).toBe(201);
  const record = (await create.json()) as { id: string };
  const source = randomUUID(),
    target = randomUUID();
  const settle =
    db.prepare(`INSERT INTO daily_cash_settlements (id, store_id, business_date, membership_id, cash_service_cents, cash_tip_cents,
    cash_received_cents, cash_allocated_service_wage_cents, cash_acquired_service_wage_cents, cash_wage_shortfall_cents,
    cash_retained_cents, cash_to_submit_to_store_cents, status, settled_at, settled_by, updated_at)
    VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 'SETTLED', ?, ?, ?)`);
  const closing = randomUUID();
  await db.batch([
    settle.bind(source, store, earlier, member, now, owner, now),
    settle.bind(target, store, earlier, managerMember, now, owner, now),
    db
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no,
      warning_snapshot_json, totals_snapshot_json, closed_by) VALUES (?, ?, ?, 1, '[]', '{}', ?)`,
      )
      .bind(closing, store, day, owner),
  ]);
  const endpoint = `/${record.id}/save`;
  const change = {
    details: { version: 3, employeeMembershipId: managerMember },
    payment: { ...detailed.payment, version: 3 },
    handoffSplit: null,
  };
  const blocked = await send("POST", endpoint, change);
  expect(blocked.status).toBe(409);
  expect(await blocked.json()).toMatchObject({
    code: "BUSINESS_DAY_CLOSED",
    latestResource: { businessDate: day },
  });
  await db
    .prepare("UPDATE business_day_closings SET status = 'CANCELLED' WHERE id = ?")
    .bind(closing)
    .run();
  const reassigned = await send("POST", endpoint, change);
  const result = await reassigned.json();
  expect(reassigned.status, JSON.stringify(result)).toBe(201);
  expect(result).toMatchObject({
    version: 5,
    employeeMembershipId: managerMember,
    handoffAmountCents: null,
    status: "CONFIRMED",
  });
  expect(
    (
      await db
        .prepare(
          `SELECT status, version FROM daily_cash_settlements WHERE store_id = ? AND id IN (?, ?)`,
        )
        .bind(store, source, target)
        .all()
    ).results,
  ).toEqual([
    { status: "UNSETTLED", version: 2 },
    { status: "UNSETTLED", version: 2 },
  ]);
});

it("saves the maximum number of addons and discounts in a single batch", async () => {
  const large = {
    create: { ...detailed.create, startAt: "2026-12-18T15:00:00.000Z" },
    details: {
      version: 1,
      addons: Array.from({ length: 30 }, (_, index) => ({
        name: `Addon ${index}`,
        shortName: `A${index}`,
        isCustom: true,
        amountCents: 17,
        durationMinutes: 1,
      })),
      discounts: Array.from({ length: 30 }, (_, index) => ({
        name: `Discount ${index}`,
        isCustom: true,
        amountCents: 5,
      })),
    },
  };
  const response = await send("POST", "/detailed", large);
  const record = (await response.json()) as {
    id: string;
    addonSnapshots: unknown[];
    discountSnapshots: unknown[];
  };
  expect(response.status, JSON.stringify(record)).toBe(201);
  expect(record).toMatchObject({
    version: 2,
    status: "PENDING_PAYMENT",
    grossFeeBaseCents: 10510,
    discountTotalCents: 150,
    actualDurationMinutes: 90,
  });
  expect(record.addonSnapshots).toHaveLength(30);
  expect(record.discountSnapshots).toHaveLength(30);
  const edited = await send("PATCH", `/${record.id}`, { version: 2, note: "Batch retained" });
  expect(edited.status).toBe(200);
  expect(await edited.json()).toMatchObject({
    addonSnapshots: record.addonSnapshots,
    discountSnapshots: record.discountSnapshots,
    version: 3,
  });
});
