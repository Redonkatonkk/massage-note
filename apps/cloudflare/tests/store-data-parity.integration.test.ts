import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { StoreBackup } from "../../../packages/contracts/src/store-data.ts";
import type { User } from "../../../packages/database/src/generated/client/index.js";
import { PrismaService } from "../../api/src/database/prisma.service.js";
import { StoreAccessService } from "../../api/src/stores/store-access.service.js";
import { StoreDataService } from "../../api/src/store-data/store-data.service.js";
import { checksum } from "../../api/src/store-data/store-backup.js";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";
import {
  cleanupStores,
  copyToD1,
  seedEmptyStore,
  seedIds,
  seedRichStore,
  seedUsers,
} from "./fixtures/store-data-seed.ts";

// DATABASE_INTEGRATION_TESTS=1 DATABASE_URL=postgresql://massage:massage@localhost:5432/massage_note_test
// UPDATE_STORE_DATA_FIXTURE=1 additionally rewrites tests/fixtures/store-data-nas-backup.json.
const enabled = process.env.DATABASE_INTEGRATION_TESTS === "1";
// NAS imports lock the business tables; other PostgreSQL suites running alongside can hold them for seconds.
vi.setConfig({ testTimeout: 30_000 });
const prisma = new PrismaService();
const service = new StoreDataService(prisma, new StoreAccessService(prisma));
const ids = seedIds();
const targets = [randomUUID(), randomUUID(), randomUUID()];
const targetOwners = targets.map(() => randomUUID());
const actor = { id: ids.users[0]! } as User;
const origin = "https://store-data-parity.test";

type Env = Parameters<typeof worker.fetch>[1];
let db: D1Database;
let dispose: () => Promise<void>;

function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const env = {
    DB: db,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: {
      getByName: () => ({
        fetch: async (_url: string, init: { body: string }) =>
          Response.json({ uid: JSON.parse(init.body).value }),
      }),
    },
  } as unknown as Env;
  return worker.fetch(
    new Request(`${origin}/api/v1/stores/${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: `massage_note_session=store-data-${ids.users[0]}`,
        "Content-Type": "application/json",
        "X-Request-Id": "parity-request-01",
        ...headers,
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    env,
  );
}

async function cfExport(storeId: string, mode = "full", previewId?: string) {
  const response = await call(
    "GET",
    `${storeId}/data/export?mode=${mode}${previewId ? `&previewId=${previewId}` : ""}`,
  );
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as StoreBackup;
}

async function cfImport(storeId: string, backup: StoreBackup) {
  const preview = await call("POST", `${storeId}/data/import/preview`, { backup });
  expect(preview.status, await preview.clone().text()).toBe(201);
  const { previewId, targetName } = (await preview.json()) as {
    previewId: string;
    targetName: string;
  };
  await cfExport(storeId, "full", previewId);
  return { previewId, confirmName: targetName };
}

async function nasImport(storeId: string, backup: StoreBackup) {
  const preview = await service.preview(actor, storeId, backup);
  await service.export(actor, storeId, "full", preview.previewId);
  return { previewId: preview.previewId, confirmName: preview.targetName };
}

/** Both runtimes draw remapped identifiers from crypto.randomUUID; the same sequence gives the same identifiers. */
function sameIdentifiers() {
  const base = randomUUID().slice(0, 24);
  let counter = 0;
  const spy = vi
    .spyOn(globalThis.crypto, "randomUUID")
    .mockImplementation(
      () =>
        `${base}${(++counter).toString(16).padStart(12, "0")}` as ReturnType<Crypto["randomUUID"]>,
    );
  return {
    reset: () => {
      counter = 0;
    },
    restore: () => spy.mockRestore(),
  };
}

function comparable(backup: StoreBackup) {
  const { exportedAt: _exportedAt, checksum: _checksum, ...rest } = backup;
  return rest;
}

/** Imported audit history gets fresh identifiers and the import audit a fresh time in each database. */
function importedState(backup: StoreBackup) {
  const { data, ...rest } = comparable(backup);
  const audits = data.tables.auditLog
    .map(({ id: _id, createdAt, ...row }) => ({
      ...row,
      createdAt: row.action === "store.data_imported" ? null : createdAt,
    }))
    .sort((a, b) => (`${a.originAuditId}:${a.action}` < `${b.originAuditId}:${b.action}` ? -1 : 1));
  return { ...rest, data: { ...data, tables: { ...data.tables, auditLog: audits } } };
}

describe.skipIf(!enabled).sequential("PostgreSQL and D1 store data parity", () => {
  beforeAll(async () => {
    await seedUsers(prisma, ids.users);
    await seedRichStore(prisma, ids);
    for (const [index, storeId] of targets.entries())
      await seedEmptyStore(
        prisma,
        storeId,
        targetOwners[index]!,
        ids.users[0]!,
        `Target ${index} 目标`,
      );
    const proxy = await getPlatformProxy<Pick<Env, "DB">>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    db = proxy.env.DB;
    dispose = proxy.dispose;
    await applyD1Migrations(db);
    await copyToD1(prisma, db, ids.users, [ids.store, ...targets]);
    await db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
  }, 60_000);

  afterAll(async () => {
    await dispose?.();
    if (enabled) await cleanupStores(prisma, [ids.store, ...targets], ids.users);
    await prisma.$disconnect();
  });

  it("exports the same file and fingerprint from the same rows", async () => {
    const nas = await service.export(actor, ids.store, "full");
    if (process.env.UPDATE_STORE_DATA_FIXTURE === "1") {
      await writeFile(
        new URL("./fixtures/store-data-nas-backup.json", import.meta.url),
        JSON.stringify(nas, null, 2) + "\n",
      );
    }
    const response = await call("GET", `${ids.store}/data/export?mode=full`);
    expect(response.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toMatch(
      new RegExp(
        `^attachment; filename="massage-note-${nas.source.storeCode}-full-\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d-\\d{3}Z\\.json"$`,
      ),
    );
    const cf = (await response.json()) as StoreBackup;
    expect(comparable(cf)).toEqual(comparable(nas));
    expect(cf.data.tables.dailyEmployeeRow.map((row) => row.position).sort()).toEqual([
      "-2.5",
      "0.0000000001",
      "1234567890.0000000009",
    ]);
    expect(
      cf.data.tables.auditLog.filter(
        (row) =>
          (row.afterJson as { isFullTimeLeaveUndone?: boolean } | null)?.isFullTimeLeaveUndone,
      ),
    ).toHaveLength(1);
    expect(
      cf.data.tables.payrollSettlement.some((row) => row.totalPaidCents === "9007199254750001"),
    ).toBe(true);

    // The preview fingerprint hashes the canonical capture: equal hashes mean equal rows.
    const preview = await call("POST", `${ids.store}/data/import/preview`, { backup: nas });
    const body = (await preview.json()) as {
      targetFingerprint: string;
      counts: object;
      source: object;
    };
    expect(preview.status).toBe(201);
    expect(body.targetFingerprint).toBe(checksum(await service.capture(prisma, ids.store)));
    const nasPreview = await service.preview(actor, ids.store, nas);
    expect(body).toMatchObject({
      targetFingerprint: nasPreview.targetFingerprint,
      counts: nasPreview.counts,
      source: nasPreview.source,
      mode: "full",
    });

    const uuids = sameIdentifiers();
    try {
      const nasDemo = await service.export(actor, ids.store, "anonymized");
      uuids.reset();
      expect(comparable(await cfExport(ids.store, "anonymized"))).toEqual(comparable(nasDemo));
    } finally {
      uuids.restore();
    }
  });

  it("imports a NAS file into D1 with the same result as the NAS import", async () => {
    const file = await service.export(actor, ids.store, "full");
    const nasInput = await nasImport(targets[0]!, file);
    const cfInput = await cfImport(targets[0]!, file);
    const uuids = sameIdentifiers();
    const key = randomUUID();
    let nasResult: unknown;
    let cfResponse: Response;
    try {
      nasResult = await service.confirm(
        actor,
        targets[0]!,
        { backup: file, ...nasInput },
        key,
        "parity-request-01",
      );
      uuids.reset();
      cfResponse = await call(
        "POST",
        `${targets[0]}/data/import/confirm`,
        { backup: file, ...cfInput },
        { "Idempotency-Key": key },
      );
    } finally {
      uuids.restore();
    }
    expect(cfResponse.status).toBe(201);
    expect(await cfResponse.json()).toEqual(nasResult);
    const nas = await service.export(actor, targets[0]!, "full");
    const cf = await cfExport(targets[0]!);
    expect(importedState(cf)).toEqual(importedState(nas));
    // Replays return the stored result in both runtimes.
    const replay = await call(
      "POST",
      `${targets[0]}/data/import/confirm`,
      { backup: file, ...cfInput },
      { "Idempotency-Key": key },
    );
    expect(replay.status).toBe(201);
    expect(await replay.text()).toBe(
      JSON.stringify(
        await service.confirm(
          actor,
          targets[0]!,
          { backup: file, ...nasInput },
          key,
          "parity-request-02",
        ),
      ),
    );
    const outbox = await db
      .prepare("SELECT count(*) AS n FROM domain_outbox WHERE store_id = ?")
      .bind(targets[0])
      .first<number>("n");
    expect(outbox).toBe(await prisma.domainOutbox.count({ where: { storeId: targets[0]! } }));
  });

  it("imports a D1 export into PostgreSQL with the same result as the D1 import", async () => {
    const file = await cfExport(targets[0]!);
    const nasInput = await nasImport(targets[1]!, file);
    const cfInput = await cfImport(targets[1]!, file);
    const uuids = sameIdentifiers();
    const key = randomUUID();
    try {
      await service.confirm(
        actor,
        targets[1]!,
        { backup: file, ...nasInput },
        key,
        "parity-request-01",
      );
      uuids.reset();
      expect(
        (
          await call(
            "POST",
            `${targets[1]}/data/import/confirm`,
            { backup: file, ...cfInput },
            { "Idempotency-Key": key },
          )
        ).status,
      ).toBe(201);
    } finally {
      uuids.restore();
    }
    expect(importedState(await cfExport(targets[1]!))).toEqual(
      importedState(await service.export(actor, targets[1]!, "full")),
    );

    const demo = await cfExport(ids.store, "anonymized");
    const demoNas = await nasImport(targets[2]!, demo);
    const demoCf = await cfImport(targets[2]!, demo);
    const demoIds = sameIdentifiers();
    try {
      await service.confirm(
        actor,
        targets[2]!,
        { backup: demo, ...demoNas },
        key,
        "parity-request-01",
      );
      demoIds.reset();
      expect(
        (
          await call(
            "POST",
            `${targets[2]}/data/import/confirm`,
            { backup: demo, ...demoCf },
            { "Idempotency-Key": key },
          )
        ).status,
      ).toBe(201);
    } finally {
      demoIds.restore();
    }
    expect(importedState(await cfExport(targets[2]!))).toEqual(
      importedState(await service.export(actor, targets[2]!, "full")),
    );
  });
});
