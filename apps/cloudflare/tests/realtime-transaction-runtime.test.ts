import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getPlatformProxy, unstable_dev, type Unstable_DevWorker } from "wrangler";
import type { commitCommand } from "../src/command-transaction.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// A work-record save writes several audit events (creation, edit, payment) in one D1 batch. Open boards must receive
// one entity frame for it, which refreshes only the board, instead of a resync that reloads every page's data.
type Database = Parameters<typeof commitCommand>[0];
const store = randomUUID(),
  employeeMembership = randomUUID();
const ownerUser = "realtime-transaction-owner";
const now = new Date().toISOString();
const entry = fileURLToPath(new URL("./fixtures/realtime-runtime.mts", import.meta.url));
let runtime: Unstable_DevWorker | undefined;
let directory: string | undefined;
const sockets: WebSocket[] = [];

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "massage-note-realtime-transaction-"));
  const config = join(directory, "wrangler.json");
  const persist = join(directory, "storage");
  await writeFile(
    config,
    JSON.stringify({
      name: "massage-note-realtime-transaction-fixture",
      main: entry,
      compatibility_date: "2026-12-15",
      d1_databases: [
        {
          binding: "DB",
          database_name: "test-realtime-transaction",
          database_id: "00000000-0000-4000-8000-000000000019",
        },
      ],
      durable_objects: { bindings: [{ name: "REALTIME", class_name: "FixtureRealtime" }] },
      migrations: [{ tag: "v1", new_sqlite_classes: ["FixtureRealtime"] }],
      send_metrics: false,
    }),
  );
  const platform = await getPlatformProxy<{ DB: Database }>({
    configPath: config,
    persist: { path: join(persist, "v3") },
    envFiles: [],
    remoteBindings: false,
  });
  try {
    const { DB: db } = platform.env;
    await applyD1Migrations(db);
    const owner = randomUUID(),
      employee = randomUUID();
    await db.batch([
      db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
      db
        .prepare(
          "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, '+12025550161', ?), (?, 'realtime-transaction-staff', '+12025550162', ?)",
        )
        .bind(owner, ownerUser, now, employee, now),
      db
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
        VALUES (?, '782111', 'Realtime transactions', 'UTC', '22:00', 6000, 'ACTIVE', ?)`,
        )
        .bind(store, now),
      db
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'OWNER', 'Owner', 'owner', ?), (?, ?, ?, 'EMPLOYEE', 'Staff', 'staff', ?)`,
        )
        .bind(randomUUID(), store, owner, now, employeeMembership, store, employee, now),
    ]);
  } finally {
    await platform.dispose();
  }
  runtime = await unstable_dev(entry, {
    config,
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
  for (const socket of sockets) socket.close();
  await runtime?.stop();
  if (directory) await rm(directory, { recursive: true, force: true });
});

// The realtime room delivers frames asynchronously; a loaded CI runner can take well over vitest's default second.
const settled = (assertion: () => void) => vi.waitFor(assertion, { timeout: 10_000, interval: 20 });

function subscribe() {
  const socket = new WebSocket(
    `ws://127.0.0.1:${runtime!.port}/fixture/socket/${store}?user=${ownerUser}`,
  );
  sockets.push(socket);
  const frames: unknown[] = [];
  socket.addEventListener("message", (event) => {
    if (event.data !== "pong") frames.push(JSON.parse(String(event.data)));
  });
  return frames;
}

async function send(path: string, body: object, method = "POST") {
  const origin = `http://127.0.0.1:${runtime!.port}`;
  const response = await runtime!.fetch(`${origin}/api/v1/stores/${store}/work-records${path}`, {
    method,
    headers: {
      Origin: origin,
      Cookie: `massage_note_session=${ownerUser}`,
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const value = (await response.json()) as {
    id: string;
    version: number;
    businessDate: string;
    status: string;
  };
  expect(response.status, JSON.stringify(value)).toBe(method === "POST" ? 201 : 200);
  return value;
}

it("publishes a work-record save with payment as one revision and one entity frame", async () => {
  const frames = subscribe();
  await settled(() =>
    expect(frames).toEqual([{ type: "store.changed", data: { reason: "resync", revision: 0 } }]),
  );

  // Creation, details and payment: three audit events of one command.
  const startAt = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const created = await send("/detailed", {
    create: {
      employeeMembershipId: employeeMembership,
      startAt,
      customService: {
        name: "Fixture service",
        shortName: "FS",
        amountCents: 10000,
        durationMinutes: 60,
      },
    },
    details: { version: 1, note: "Created" },
    payment: { version: 1, cashServiceCents: 10000 },
  });
  expect(created).toMatchObject({ status: "CONFIRMED" });
  const businessDate = created.businessDate.slice(0, 10);
  await settled(() =>
    expect(frames.at(-1)).toEqual({
      id: expect.any(String),
      type: "store.changed",
      data: { entityType: "work_record", businessDate, revision: 1 },
    }),
  );

  // Editing a confirmed record together with its payment: the edit and payment audits share the command.
  const saved = await send(`/${created.id}/save`, {
    details: { version: created.version, note: "Corrected" },
    payment: { version: created.version, cashServiceCents: 6000, cardServiceCents: 4000 },
  });
  expect(saved).toMatchObject({ status: "CONFIRMED" });
  expect(saved.version).toBeGreaterThan(created.version + 1);
  await settled(() =>
    expect(frames.at(-1)).toEqual({
      id: expect.any(String),
      type: "store.changed",
      data: { entityType: "work_record", businessDate, revision: 2 },
    }),
  );
  expect(
    frames.filter((frame) => (frame as { data: { reason?: string } }).data.reason === "resync"),
  ).toHaveLength(1);

  // The head still advances once per later commit.
  const later = await runtime!.fetch("/fixture/commit", {
    method: "POST",
    body: JSON.stringify({ storeId: store, dates: [businessDate] }),
  });
  expect(await later.json()).toEqual({ revision: 3 });
}, 12_000);

it("resyncs open boards when a save with payment moves a record to another business date", async () => {
  const frames = subscribe();
  await settled(() =>
    expect(frames).toEqual([
      { type: "store.changed", data: { reason: "resync", revision: expect.any(Number) } },
    ]),
  );
  const start = (frames[0] as { data: { revision: number } }).data.revision;

  const startAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const created = await send("/detailed", {
    create: {
      employeeMembershipId: employeeMembership,
      startAt,
      customService: {
        name: "Moved service",
        shortName: "MS",
        amountCents: 8000,
        durationMinutes: 60,
      },
    },
    details: { version: 1 },
    payment: { version: 1, cashServiceCents: 8000 },
  });
  const originalDate = created.businessDate.slice(0, 10);
  await settled(() =>
    expect(frames.at(-1)).toMatchObject({
      data: { entityType: "work_record", businessDate: originalDate, revision: start + 1 },
    }),
  );

  // The edit audit names only the new date. Coalesced into one entity frame for that date, a board still showing the
  // original date would keep the moved record; it must resync instead, as it did before events were coalesced.
  const movedStart = new Date(Date.parse(startAt) - 24 * 3_600_000).toISOString();
  const saved = await send(`/${created.id}/save`, {
    details: { version: created.version, startAt: movedStart },
    payment: { version: created.version, cashServiceCents: 5000, cardServiceCents: 3000 },
  });
  expect(saved).toMatchObject({ status: "CONFIRMED" });
  expect(saved.businessDate.slice(0, 10)).not.toBe(originalDate);
  await settled(() =>
    expect(frames.at(-1)).toEqual({
      type: "store.changed",
      data: { reason: "resync", revision: expect.any(Number) },
    }),
  );
  expect((frames.at(-1) as { data: { revision: number } }).data.revision).toBeGreaterThanOrEqual(
    start + 3,
  );
  expect(
    frames.some(
      (frame) =>
        (frame as { data: { businessDate?: string } }).data.businessDate ===
        saved.businessDate.slice(0, 10),
    ),
  ).toBe(false);
}, 12_000);

it("sends an undated frame when an edit alone moves a record to another business date", async () => {
  const frames = subscribe();
  await settled(() =>
    expect(frames).toEqual([
      { type: "store.changed", data: { reason: "resync", revision: expect.any(Number) } },
    ]),
  );
  const start = (frames[0] as { data: { revision: number } }).data.revision;

  const startAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const created = await send("/detailed", {
    create: {
      employeeMembershipId: employeeMembership,
      startAt,
      customService: {
        name: "Moved alone",
        shortName: "MA",
        amountCents: 7000,
        durationMinutes: 60,
      },
    },
    details: { version: 1 },
  });
  expect(created.status).not.toBe("CONFIRMED");
  const originalDate = created.businessDate.slice(0, 10);
  await settled(() =>
    expect(frames.at(-1)).toMatchObject({
      data: { entityType: "work_record", businessDate: originalDate, revision: start + 1 },
    }),
  );

  // One audit event that names only the new date: a frame dated with it would leave boards and closings still showing
  // the original date stale, so the frame carries no date and every open view re-reads.
  const movedStart = new Date(Date.parse(startAt) - 24 * 3_600_000).toISOString();
  const saved = await send(
    `/${created.id}`,
    { version: created.version, startAt: movedStart },
    "PATCH",
  );
  expect(saved.businessDate.slice(0, 10)).not.toBe(originalDate);
  await settled(() =>
    expect(frames.at(-1)).toEqual({
      id: expect.any(String),
      type: "store.changed",
      data: { entityType: "work_record", businessDate: null, revision: start + 2 },
    }),
  );
}, 12_000);
