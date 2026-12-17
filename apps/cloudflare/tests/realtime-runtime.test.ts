import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getPlatformProxy, unstable_dev, type Unstable_DevWorker } from "wrangler";
import type { commitCommand } from "../src/command-transaction.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Database = Parameters<typeof commitCommand>[0];
const store = randomUUID(), foreignStore = randomUUID(), employeeMembership = randomUUID();
const primaryUser = "realtime-owner";
const otherUser = "realtime-employee";
const now = new Date().toISOString();
const entry = fileURLToPath(new URL("./fixtures/realtime-runtime.mts", import.meta.url));
let runtime: Unstable_DevWorker | undefined;
let directory: string | undefined;
const sockets: WebSocket[] = [];

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "massage-note-realtime-runtime-"));
  const config = join(directory, "wrangler.json");
  const persist = join(directory, "storage");
  await writeFile(config, JSON.stringify({
    name: "massage-note-realtime-fixture",
    main: entry,
    compatibility_date: "2026-12-15",
    d1_databases: [{ binding: "DB", database_name: "test-realtime", database_id: "00000000-0000-4000-8000-000000000009" }],
    durable_objects: { bindings: [{ name: "REALTIME", class_name: "FixtureRealtime" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["FixtureRealtime"] }],
    send_metrics: false,
  }));
  const platform = await getPlatformProxy<{ DB: Database }>({
    configPath: config, persist: { path: join(persist, "v3") }, envFiles: [], remoteBindings: false,
  });
  try {
    const { DB: db } = platform.env;
    await applyD1Migrations(db);
    const owner = randomUUID(), employee = randomUUID();
    await db.batch([
      db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
      db.prepare("INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, '+12025550151', ?), (?, ?, '+12025550152', ?)")
        .bind(owner, primaryUser, now, employee, otherUser, now),
      db.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
        VALUES (?, '782101', 'Realtime main', 'UTC', '22:00', 6000, 'ACTIVE', ?),
          (?, '782102', 'Realtime foreign', 'UTC', '22:00', 6000, 'ACTIVE', ?)`)
        .bind(store, now, foreignStore, now),
      db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'OWNER', 'Owner', 'owner', ?), (?, ?, ?, 'EMPLOYEE', 'Staff', 'staff', ?)`)
        .bind(randomUUID(), store, owner, now, employeeMembership, store, employee, now),
    ]);
  } finally {
    await platform.dispose();
  }
  runtime = await unstable_dev(entry, {
    config, persist: true, persistTo: persist, local: true, envFiles: [], ip: "127.0.0.1", logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true, watch: false, showInteractiveDevSession: false, forceLocal: true },
  });
}, 20_000);

afterAll(async () => {
  for (const socket of sockets) socket.close();
  await runtime?.stop();
  if (directory) await rm(directory, { recursive: true, force: true });
});

function subscribe(user: string, revision?: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${runtime!.port}/fixture/socket/${store}?user=${user}${revision === undefined ? "" : `&revision=${revision}`}`);
  sockets.push(socket);
  const frames: unknown[] = [];
  socket.addEventListener("message", event => { frames.push(event.data === "pong" ? "pong" : JSON.parse(String(event.data))); });
  return { socket, frames };
}

function fixtureCommit(dates: string[], details: object = {}) {
  return runtime!.fetch("/fixture/commit", { method: "POST", body: JSON.stringify({ storeId: store, dates, ...details }) });
}

it("bridges the two transports, publishes committed changes and drops revoked sessions", async () => {
  const owner = subscribe(primaryUser);
  const employee = subscribe(otherUser);
  const legacy = await runtime!.fetch(`/api/v1/stores/${store}/events`, { headers: {
    Cookie: `massage_note_session=${primaryUser}`, "Last-Event-ID": randomUUID(),
  } });
  expect(legacy.status, await (legacy.status === 200 ? "" : legacy.text())).toBe(200);
  expect(legacy.headers.get("Content-Type")).toMatch(/^text\/event-stream/);
  expect(legacy.headers.get("Cache-Control")).toBe("no-cache, no-store, no-transform");
  const reader = legacy.body!.getReader();
  const decoder = new TextDecoder();
  let sse = "";
  try {
    sse += decoder.decode((await reader.read()).value);
    expect(sse).toContain("event: store.changed");
    expect(sse).toContain('"reason":"resync"');
    await vi.waitFor(() => {
      expect(owner.frames).toEqual([{ type: "store.changed", data: { reason: "resync", revision: 0 } }]);
      expect(employee.frames).toEqual(owner.frames);
    });
    owner.socket.send("ping");
    await vi.waitFor(() => expect(owner.frames.at(-1)).toBe("pong"));
    const wrongStore = await runtime!.fetch(`/api/v1/stores/${foreignStore}/events`, { headers: { Cookie: `massage_note_session=${primaryUser}` } });
    expect(wrongStore.status).toBe(403);
    const wrongOrigin = await runtime!.fetch(`/api/v1/stores/${store}/events`, { headers: { Origin: "https://foreign.test", Cookie: `massage_note_session=${primaryUser}` } });
    expect(wrongOrigin.status).toBe(403);
    const rollback = await fixtureCommit(["2026-10-22"], { rollback: true });
    expect(rollback.status).toBe(409);
    expect(await (await fixtureCommit([])).json()).toEqual({ revision: null });

    const currentDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const origin = `http://127.0.0.1:${runtime!.port}`;
    const changed = await runtime!.fetch(`${origin}/api/v1/stores/${store}/lost-customers`, {
      method: "POST",
      headers: { Origin: origin, Cookie: `massage_note_session=${primaryUser}`, "Content-Type": "application/json",
        "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ businessDate: currentDate, occurredTime: "16:00", note: "private fixture note" }),
    });
    expect(changed.status, await changed.clone().text()).toBe(201);
    const last = { type: "store.changed", data: { entityType: "lost_customer", businessDate: currentDate, revision: 1 } };
    await vi.waitFor(() => {
      expect(owner.frames.at(-1)).toEqual({ ...last, id: expect.any(String) });
      expect(employee.frames.at(-1)).toEqual(owner.frames.at(-1));
    });
    while (!sse.includes('"entityType":"lost_customer"')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      sse += decoder.decode(chunk.value);
    }
    expect(sse).toContain('"entityType":"lost_customer"');
    expect(sse).not.toContain("private fixture note");

    // Both commits carry an old timestamp and have no immediate wake-up.
    expect(await (await fixtureCommit(["2026-10-19", "2026-10-18"])).json()).toEqual({ revision: 3 });
    // The watchdog reads only the revision and finds the sockets behind.
    await vi.waitFor(() => expect(owner.frames.at(-1)).toEqual({ type: "store.changed", data: { reason: "resync", revision: 3 } }), { timeout: 2_000 });
    // A page that reconnects with the revision it already has keeps its data; an older one reloads.
    const current = subscribe(primaryUser, 3);
    const behind = subscribe(primaryUser, 2);
    await vi.waitFor(() => {
      expect(current.frames).toEqual([{ type: "store.synced", data: { revision: 3 } }]);
      expect(behind.frames).toEqual([{ type: "store.changed", data: { reason: "resync", revision: 3 } }]);
    });
    current.socket.close();
    behind.socket.close();
    const employeeFrameCount = employee.frames.length;
    const removed = await fixtureCommit(["2026-10-17"], { revokeMembership: employeeMembership, notify: true });
    expect(removed.status, await removed.clone().text()).toBe(200);
    expect(await removed.json()).toEqual({ revision: 4 });
    await vi.waitFor(() => expect(employee.frames.slice(employeeFrameCount)).toEqual([{ type: "session.ended" }]));
    expect(owner.frames.at(-1)).toMatchObject({ data: { entityType: "work_record", businessDate: "2026-10-17" } });
    await fixtureCommit(["2026-10-16"], { notify: true });
    await vi.waitFor(() => expect(owner.frames.at(-1)).toMatchObject({ data: { businessDate: "2026-10-16" } }));
    expect(employee.frames.slice(employeeFrameCount)).toEqual([{ type: "session.ended" }]);

    const revoke = await runtime!.fetch(`${origin}/api/v1/auth/sessions`, { method: "DELETE", headers: {
      Origin: origin, Cookie: `massage_note_session=${primaryUser}`,
    } });
    expect(revoke.status).toBe(200);
    await vi.waitFor(() => expect(owner.frames.at(-1)).toEqual({ type: "session.ended" }));
    await vi.waitFor(async () => {
      let chunk = await reader.read();
      while (!chunk.done) chunk = await reader.read();
      expect(chunk.done).toBe(true);
    });
    const expired = await runtime!.fetch(`/api/v1/stores/${store}/events`, { headers: { Cookie: `massage_note_session=${primaryUser}` } });
    expect(expired.status).toBe(403);
  } finally {
    await reader.cancel();
  }
}, 12_000);
