import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let db: Env["DB"];
let dispose: () => Promise<void>;
const token = "backup-export-test-token-0123456789abcdef";

beforeAll(async () => {
  const proxy = await getPlatformProxy<Pick<Env, "DB">>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  db = proxy.env.DB;
  dispose = proxy.dispose;
  await applyD1Migrations(db);
  const insert = db.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
  );
  await db.batch(
    Array.from({ length: 501 }, (_, index) =>
      insert.bind(
        crypto.randomUUID(),
        `uid-${index}`,
        `+1202555${String(index).padStart(4, "0")}`,
        "2026-12-16T00:00:00.000Z",
      ),
    ),
  );
});
afterAll(async () => {
  await dispose?.();
});

function get(path: string, secret: string | undefined, authorization = `Bearer ${token}`) {
  const env = { DB: db, ...(secret && { BACKUP_EXPORT_TOKEN: secret }) } as unknown as Env;
  return worker.fetch(
    new Request(`https://backup.test${path}`, { headers: { Authorization: authorization } }),
    env,
  );
}

it("exists only with a configured token and rejects other credentials", async () => {
  expect((await get("/_mn-backup/tables", undefined)).status).toBe(404);
  expect((await get("/_mn-backup/tables", "short")).status).toBe(404);
  expect((await get("/_mn-backup/tables", token, "Bearer wrong")).status).toBe(401);
  expect((await get("/_mn-backup/rows?table=sqlite_master", token)).status).toBe(400);
  expect((await get("/_mn-backup/rows?table=users;DROP", token)).status).toBe(400);
});

it("lists tables and pages every row with exact values, splitting wide tables", async () => {
  const tables = await (await get("/_mn-backup/tables", token)).text();
  const users = tables
    .split("\n")
    .find((line) => line.startsWith("users\t"))!
    .split("\t");
  expect(users[1]).toBe("501");
  const workRecords = tables
    .split("\n")
    .find((line) => line.startsWith("work_records\t"))!
    .split("\t")[2]!
    .split(",");
  expect(workRecords.length).toBeGreaterThan(30);
  const first = await get("/_mn-backup/rows?table=users&after=0", token);
  expect(first.headers.get("X-Backup-Rows")).toBe("500");
  const last = first.headers.get("X-Backup-Last-Rowid");
  const second = await get(`/_mn-backup/rows?table=users&after=${last}`, token);
  expect(second.headers.get("X-Backup-Rows")).toBe("1");
  const [rowid, groups] = JSON.parse((await second.text()).trim()) as [number, unknown[][]];
  expect(rowid).toBe(Number(last) + 1);
  expect(groups.flat()).toContain("+12025550500");
  expect(
    (await (await get("/_mn-backup/schema", token)).json<{ name: string }[]>()).some(
      (entry) => entry.name === "work_records",
    ),
  ).toBe(true);
});

it("lists every table within a few D1 queries", async () => {
  let queries = 0;
  const counted = new Proxy(db, {
    get(target, key) {
      if (key === "prepare")
        return (sql: string) => {
          queries += 1;
          return target.prepare(sql);
        };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const env = { DB: counted, BACKUP_EXPORT_TOKEN: token } as unknown as Env;
  const response = await worker.fetch(
    new Request("https://backup.test/_mn-backup/tables", {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  const lines = (await response.text()).trim().split("\n");
  expect(lines.length).toBeGreaterThan(50);
  expect(lines.every((line) => line.split("\t")[2]!.length > 0)).toBe(true);
  expect(queries).toBeLessThanOrEqual(5);
});
