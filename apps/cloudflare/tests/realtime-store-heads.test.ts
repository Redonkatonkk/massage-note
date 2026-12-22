import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import type worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let db: Env["DB"];
let dispose: () => Promise<void>;
const now = "2026-12-16T18:00:00.000Z";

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
  await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
});

afterAll(async () => {
  await dispose?.();
});

async function newStore() {
  const id = randomUUID();
  await db
    .prepare(
      `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
    VALUES (?, ?, 'Heads', 'UTC', '22:00', 6000, 'ACTIVE', ?)`,
    )
    .bind(id, String(100000 + Math.floor(Math.random() * 899999)), now)
    .run();
  return id;
}

interface Event {
  entityType: string | null;
  businessDate: string | null;
  transactionId?: string;
  topic?: string;
}
function event(store: string, { topic = "store.changed", ...payload }: Event) {
  return db
    .prepare(
      `INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
    VALUES (?, ?, 'work_record', ?, ?, ?)`,
    )
    .bind(store, topic, randomUUID(), JSON.stringify(payload), now);
}
function head(store: string) {
  return db
    .prepare(
      `SELECT revision, entity_type AS entityType, business_date AS businessDate, event_id AS eventId,
    transaction_id AS transactionId FROM realtime_store_heads WHERE store_id = ?`,
    )
    .bind(store)
    .first();
}
async function lastEvent(store: string) {
  return db
    .prepare("SELECT id FROM domain_outbox WHERE store_id = ? ORDER BY rowid DESC LIMIT 1")
    .bind(store)
    .first("id");
}

it("advances the revision once for the events of one transaction and keeps an entity frame when they agree", async () => {
  const store = await newStore();
  const first = randomUUID();
  await db.batch(
    [1, 2, 3].map(() =>
      event(store, { entityType: "work_record", businessDate: "2026-12-16", transactionId: first }),
    ),
  );
  expect(await head(store)).toEqual({
    revision: 1,
    entityType: "work_record",
    businessDate: "2026-12-16",
    eventId: await lastEvent(store),
    transactionId: first,
  });

  // The next command has its own transaction id and advances the revision again, even for the same day.
  const second = randomUUID();
  await db.batch(
    [1, 2].map(() =>
      event(store, {
        entityType: "work_record",
        businessDate: "2026-12-16",
        transactionId: second,
      }),
    ),
  );
  expect(await head(store)).toMatchObject({
    revision: 2,
    entityType: "work_record",
    businessDate: "2026-12-16",
    transactionId: second,
  });
});

it("drops the entity of a transaction whose events touch different dates or entity types", async () => {
  const store = await newStore();
  const dates = randomUUID();
  await db.batch([
    event(store, { entityType: "work_record", businessDate: "2026-12-16", transactionId: dates }),
    event(store, { entityType: "work_record", businessDate: "2026-12-15", transactionId: dates }),
    // A third event that matches the latest one must not restore the entity.
    event(store, { entityType: "work_record", businessDate: "2026-12-15", transactionId: dates }),
  ]);
  expect(await head(store)).toEqual({
    revision: 1,
    entityType: null,
    businessDate: null,
    eventId: await lastEvent(store),
    transactionId: dates,
  });

  const types = randomUUID();
  await db.batch([
    event(store, { entityType: "work_record", businessDate: "2026-12-16", transactionId: types }),
    event(store, {
      entityType: "daily_cash_settlement",
      businessDate: "2026-12-16",
      transactionId: types,
    }),
  ]);
  expect(await head(store)).toMatchObject({ revision: 2, entityType: null, businessDate: null });

  // A single event after a mixed transaction restores the entity frame.
  await event(store, {
    entityType: "work_record",
    businessDate: "2026-12-16",
    transactionId: randomUUID(),
  }).run();
  expect(await head(store)).toMatchObject({
    revision: 3,
    entityType: "work_record",
    businessDate: "2026-12-16",
  });
});

it("keeps one revision per event without a transaction id and ignores other topics and fenced writes", async () => {
  const store = await newStore();
  await db.batch([
    event(store, { entityType: "work_record", businessDate: "2026-12-16" }),
    event(store, { entityType: "work_record", businessDate: "2026-12-16" }),
  ]);
  expect(await head(store)).toMatchObject({
    revision: 2,
    entityType: "work_record",
    transactionId: null,
  });
  // An event without an id never merges with one that has it, and the reverse.
  const shared = randomUUID();
  await db.batch([
    event(store, { entityType: "work_record", businessDate: "2026-12-16", transactionId: shared }),
    event(store, { entityType: "work_record", businessDate: "2026-12-16" }),
    event(store, { entityType: "work_record", businessDate: "2026-12-16", transactionId: shared }),
  ]);
  expect(await head(store)).toMatchObject({ revision: 5 });

  await event(store, {
    entityType: "daily_board",
    businessDate: "2026-12-16",
    topic: "board.weekly_dispatch_applied",
  }).run();
  expect(await head(store)).toMatchObject({ revision: 5 });
  await db.prepare("UPDATE application_write_control SET enabled = 0 WHERE id = 1").run();
  try {
    await event(store, {
      entityType: "work_record",
      businessDate: "2026-12-16",
      transactionId: randomUUID(),
    }).run();
  } finally {
    await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
  }
  expect(await head(store)).toMatchObject({ revision: 5 });
});

it("rolls the head back with a failed transaction", async () => {
  const store = await newStore();
  const committed = randomUUID();
  await event(store, {
    entityType: "work_record",
    businessDate: "2026-12-16",
    transactionId: committed,
  }).run();
  const failed = randomUUID();
  await expect(
    db.batch([
      event(store, {
        entityType: "work_record",
        businessDate: "2026-12-15",
        transactionId: failed,
      }),
      db.prepare("INSERT INTO command_preconditions (kind, ok) VALUES ('version', 0)"),
    ]),
  ).rejects.toThrow(/VERSION_CHANGED/);
  expect(await head(store)).toMatchObject({
    revision: 1,
    businessDate: "2026-12-16",
    transactionId: committed,
  });
  // A retry of the rolled-back attempt may reuse its transaction id: it commits once and advances once.
  await event(store, {
    entityType: "work_record",
    businessDate: "2026-12-15",
    transactionId: failed,
  }).run();
  expect(await head(store)).toMatchObject({
    revision: 2,
    businessDate: "2026-12-15",
    transactionId: failed,
  });
});
