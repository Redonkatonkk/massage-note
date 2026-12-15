import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";
import { commitCommand } from "../src/command-transaction";

const configPath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
type Database = Parameters<typeof commitCommand>[0];
let db: Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const platform = await getPlatformProxy<{ DB: Database }>({ configPath, persist: false, envFiles: [], remoteBindings: false });
  db = platform.env.DB;
  dispose = platform.dispose;
  const migration = await readFile(new URL("../migrations/0001_command_transactions.sql", import.meta.url), "utf8");
  await db.batch(unstable_splitSqlQuery(migration).map(sql => db.prepare(sql)));
  await db.prepare("CREATE TABLE sample_ledger (id TEXT PRIMARY KEY, cents INTEGER NOT NULL CHECK (cents >= 0)) STRICT").run();
  await db.prepare("CREATE TABLE sample_outbox (id TEXT PRIMARY KEY REFERENCES sample_ledger(id)) STRICT").run();
});

afterAll(async () => { await dispose?.(); });

function command(scope: string, key: string, cents: number, expectedVersion = 0) {
  return {
    identity: { storeId: scope, actorId: "employee", route: "POST /work-records", key },
    scope,
    writeEpoch: 1,
    expectedVersion,
    requestHash: `cents:${cents}`,
    status: 201,
    responseJson: JSON.stringify({ id: key, cents }),
    now: new Date("2026-12-15T20:00:00.000Z"),
    statements: [
      db.prepare("INSERT INTO sample_ledger VALUES (?, ?)").bind(key, cents),
      db.prepare("INSERT INTO sample_outbox VALUES (?)").bind(key),
    ],
  };
}

describe.sequential("D1 command transactions", () => {
  it("starts with writes fenced and rejects a stale writer epoch", async () => {
    const request = command("fence", "fence", 100);
    await expect(commitCommand(db, request)).rejects.toMatchObject({ code: "UPDATE_FENCED" });
    await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
    await expect(commitCommand(db, { ...request, writeEpoch: 2 })).rejects.toMatchObject({ code: "UPDATE_FENCED" });
    expect(await db.prepare("SELECT count(*) AS n FROM sample_ledger").first("n")).toBe(0);
  });

  it("rolls back every statement, receipt and version if the outbox write fails", async () => {
    const request = command("atomic", "atomic", 3500);
    const broken = db.prepare("INSERT INTO sample_outbox VALUES (?)").bind("missing-ledger-row");
    await expect(commitCommand(db, { ...request, statements: [...request.statements, broken] })).rejects.toThrow();
    expect(await db.prepare("SELECT 1 FROM sample_ledger WHERE id = ?").bind("atomic").first()).toBeNull();
    expect(await db.prepare("SELECT 1 FROM sample_outbox WHERE id = ?").bind("atomic").first()).toBeNull();
    expect(await db.prepare("SELECT 1 FROM command_versions WHERE scope = ?").bind("atomic").first()).toBeNull();
    expect(await commitCommand(db, request)).toEqual({ status: 201, responseJson: request.responseJson });
  });

  it("allows only one concurrent command with the same expected version", async () => {
    const results = await Promise.allSettled([
      commitCommand(db, command("parallel", "parallel-a", 1100)),
      commitCommand(db, command("parallel", "parallel-b", 1200)),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "VERSION_CHANGED" } });
    expect(await db.prepare("SELECT version FROM command_versions WHERE scope = ?").bind("parallel").first("version")).toBe(1);
    expect(await db.prepare("SELECT count(*) AS n FROM sample_outbox WHERE id LIKE 'parallel-%'").first("n")).toBe(1);
  });

  it("recovers the stored response after a successful commit and rejects a reused or expired key", async () => {
    const request = command("retry", "retry", 2500);
    const response = await commitCommand(db, request);
    await expect(commitCommand(db, request)).resolves.toEqual(response);
    await expect(commitCommand(db, { ...request, requestHash: "different" })).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    await expect(commitCommand(db, { ...request, now: new Date("2026-12-16T20:00:00.000Z") })).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_EXPIRED" });
    expect(await db.prepare("SELECT count(*) AS n FROM sample_ledger WHERE id = ?").bind("retry").first("n")).toBe(1);
  });
});
