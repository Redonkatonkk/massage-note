import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let database: Env["DB"];
let dispose: () => Promise<void>;
const storeId = randomUUID();
const ownerId = randomUUID();
const employeeId = randomUUID();
const otherStoreId = randomUUID();
const origin = "https://catalog-fixture.test";

beforeAll(async () => {
  const proxy = await getPlatformProxy<Pick<Env, "DB">>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  ({ DB: database } = proxy.env);
  dispose = proxy.dispose;
  await applyD1Migrations(database);
  const now = new Date().toISOString();
  await database.batch([
    database.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    ...[storeId, otherStoreId].map((id, index) =>
      database
        .prepare(
          `INSERT INTO stores
      (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, ?, 'Catalog fixture', 'UTC', '22:00', 6000, 'ACTIVE', ?)`,
        )
        .bind(id, String(192370 + index), now),
    ),
    ...[
      [ownerId, "owner", "+12025550103"],
      [employeeId, "employee", "+12025550104"],
    ].map(([id, uid, phone]) =>
      database
        .prepare("INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)")
        .bind(id, uid, phone, now),
    ),
    ...[
      [storeId, ownerId, "OWNER"],
      [storeId, employeeId, "EMPLOYEE"],
      [otherStoreId, ownerId, "OWNER"],
    ].map(([store, actor, role]) =>
      database
        .prepare(
          `INSERT INTO store_memberships
        (id, store_id, user_id, role, display_name, display_name_normalized, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(randomUUID(), store, actor, role, role, role?.toLowerCase(), now),
    ),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

function request(
  method: string,
  path: string,
  body?: object,
  { key = randomUUID(), employee = false, store = storeId } = {},
) {
  const env = {
    DB: database,
    WEB_ORIGIN: origin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: {
      getByName: () => ({
        fetch: async () => Response.json({ uid: employee ? "employee" : "owner" }),
      }),
    },
  } as unknown as Env;
  return worker.fetch(
    new Request(`${origin}/api/v1/stores/${store}/catalog${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: "massage_note_session=catalog-fixture",
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      ...(body && { body: JSON.stringify(body) }),
    }),
    env,
  );
}

const long = {
  durationMinutes: 60,
  priceCents: 10857,
  priceOptionLabel: "Standard",
  automaticDiscountAmountCents: 151,
};
const short = { durationMinutes: 30, priceCents: 6043, automaticDiscountRateBps: 375 };
const setup = {
  serviceItems: [{ fullName: "Massage", shortName: "Body", priceOptions: [long, short] }],
  addonItems: [{ name: "Oil", shortName: "Oil", amountCents: 601 }],
  discountItems: [{ name: "First visit", shortName: "Welcome", amountCents: 0, rateBps: 251 }],
};
type Item = {
  id: string;
  version: number;
  position: number;
  priceOptions?: { id: string; durationMinutes: number }[];
};
type Catalog = { serviceItems: Item[]; addonItems: Item[]; discountItems: Item[] };

it("preserves the catalog contract for initialization, concurrent edits, replay, archived items and historical price IDs", async () => {
  const keys = [randomUUID(), randomUUID()];
  const initialized = await Promise.all(
    keys.map((key) => request("POST", "/setup", setup, { key })),
  );
  expect(initialized.map((response) => response.status).sort()).toEqual([201, 409]);
  const winner = initialized.findIndex((response) => response.status === 201);
  const catalog = (await initialized[winner]!.json()) as Catalog;
  expect(await (await request("POST", "/setup", setup, { key: keys[winner]! })).json()).toEqual(
    catalog,
  );
  expect(await (await request("GET", "", undefined, { employee: true })).json()).toEqual(catalog);
  const service = catalog.serviceItems[0]!;
  const servicePath = `/items/${service.id}`;
  expect(service).toMatchObject({
    priceCents: long.priceCents,
    durationMinutes: long.durationMinutes,
    isEnabled: true,
    priceOptions: [
      { ...long, automaticDiscountRateBps: null },
      { ...short, automaticDiscountAmountCents: null },
    ],
  });
  const update = {
    type: "SERVICE",
    version: 1,
    priceOptions: [short, long],
    defaultCommissionBps: 5750,
  };
  const denied = await request("PATCH", servicePath, update, { employee: true });
  expect(denied.status).toBe(403);
  const wrongStore = await request("PATCH", servicePath, update, { store: otherStoreId });
  expect(wrongStore.status).toBe(404);
  const key = randomUUID();
  const changes = await Promise.all([
    request("PATCH", servicePath, update, { key }),
    request("PATCH", servicePath, { type: "SERVICE", version: 1, shortName: "New name" }),
  ]);
  expect(changes.map((response) => response.status).sort()).toEqual([200, 409]);
  const changed = changes[0]!.ok
    ? changes[0]!
    : await request("PATCH", servicePath, { ...update, version: 2 }, { key });
  expect(changed.status).toBe(200);
  const saved = (await changed.json()) as Item;
  expect(saved).toMatchObject({
    priceCents: short.priceCents,
    durationMinutes: short.durationMinutes,
    defaultCommissionBps: 5750,
    priceOptions: [
      { id: service.priceOptions![1]!.id, position: 0 },
      { id: service.priceOptions![0]!.id, position: 1 },
    ],
  });
  const reject = await request("PATCH", servicePath, { ...update, version: 1 });
  expect(reject.status).toBe(409);
  expect(await reject.json()).toMatchObject({
    code: "CATALOG_ITEM_VERSION_CONFLICT",
    latestResource: saved,
  });

  const addon = catalog.addonItems[0]!;
  const addonInput = { type: "ADDON", name: "Towel", shortName: "Towel", amountCents: 245 };
  const create = await request("POST", "/items", addonInput);
  expect(create.status).toBe(201);
  const second = (await create.json()) as Item;
  expect(second).toMatchObject({
    position: 1,
    version: 1,
    amountCents: 245,
    durationMinutes: null,
  });
  const reordered = await request("POST", "/reorder", {
    type: "ADDON",
    items: [second, addon].map(({ id, version }) => ({ id, version })),
  });
  expect(reordered.status).toBe(201);
  expect(await reordered.json()).toMatchObject({
    type: "ADDON",
    items: [
      { id: second.id, position: 0, version: 2 },
      { id: addon.id, position: 1, version: 2 },
    ],
  });
  const stale = await request("POST", "/reorder", {
    type: "ADDON",
    items: [addon, second].map(({ id, version }) => ({ id, version })),
  });
  expect(stale.status).toBe(409);
  const deleted = await request("DELETE", `/items/${addon.id}`, {
    type: "ADDON",
    version: 2,
    reason: "Fixture archive",
  });
  expect(deleted.status).toBe(200);
  expect(await deleted.json()).toMatchObject({
    version: 3,
    isEnabled: false,
    deletedBy: ownerId,
    deleteReason: "Fixture archive",
  });
  expect(
    ((await (await request("GET", "")).json()) as Catalog).addonItems.map((item) => item.id),
  ).toEqual([second.id]);
  expect(
    ((await (await request("GET", "?includeDeleted=true")).json()) as Catalog).addonItems.map(
      (item) => item.id,
    ),
  ).toEqual([addon.id, second.id]);
  const restore = await request("POST", `/items/${addon.id}/restore`, {
    type: "ADDON",
    version: 3,
  });
  expect(restore.status).toBe(201);
  expect(await restore.json()).toMatchObject({
    version: 4,
    isEnabled: true,
    deletedAt: null,
    deletedBy: null,
    deleteReason: null,
  });
  const discount = catalog.discountItems[0]!;
  const adjust = await request("PATCH", `/items/${discount.id}`, {
    type: "DISCOUNT",
    version: 1,
    amountCents: 97,
    rateBps: null,
  });
  expect(await adjust.json()).toMatchObject({ amountCents: 97, rateBps: null, version: 2 });
  expect(
    await database
      .prepare(
        `SELECT COUNT(*) AS count FROM audit_logs a JOIN domain_outbox o
    ON o.aggregate_id = a.entity_id AND json_extract(o.payload_json, '$.auditLogId') = a.id
    WHERE a.store_id = ? AND a.action = 'catalog.item_created'`,
      )
      .bind(storeId)
      .first("count"),
  ).toBe(1);
});

it("rolls back the price-option replacements, audit and receipt when the write fails", async () => {
  const created = await request(
    "POST",
    "/items",
    { type: "SERVICE", ...setup.serviceItems[0]! },
    { store: otherStoreId },
  );
  const item = (await created.json()) as Item;
  expect(created.status).toBe(201);
  await database
    .prepare(
      `CREATE TRIGGER fixture_catalog_abort BEFORE INSERT ON domain_outbox
    WHEN json_extract(NEW.payload_json, '$.action') = 'catalog.item_updated' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`,
    )
    .run();
  const key = randomUUID();
  const args = { key, store: otherStoreId };
  const update = {
    type: "SERVICE",
    version: 1,
    priceOptions: [{ durationMinutes: 60, priceCents: 17417 }],
  };
  const path = `/items/${item.id}`;
  try {
    expect((await request("PATCH", path, update, args)).status).toBe(500);
    expect(
      await database
        .prepare("SELECT COUNT(*) AS count FROM idempotency_requests WHERE key = ?")
        .bind(key)
        .first("count"),
    ).toBe(0);
    expect(
      await database
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_logs WHERE entity_id = ? AND action = 'catalog.item_updated'",
        )
        .bind(item.id)
        .first("count"),
    ).toBe(0);
    const unchanged = (await (
      await request("GET", "", undefined, { store: otherStoreId })
    ).json()) as Catalog;
    expect(unchanged.serviceItems).toEqual([item]);
  } finally {
    await database.prepare("DROP TRIGGER fixture_catalog_abort").run();
  }
  const retry = await request("PATCH", path, update, args);
  expect(retry.status).toBe(200);
  const saved = await retry.json();
  expect(saved).toMatchObject({
    version: 2,
    priceCents: 17417,
    priceOptions: [{ priceCents: 17417 }],
  });
  expect(await (await request("PATCH", path, update, args)).json()).toEqual(saved);
});
