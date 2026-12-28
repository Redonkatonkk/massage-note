import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import {
  storeBackupTables,
  type BackupRow,
  type StoreBackup,
  type StoreBackupFile,
} from "../../../packages/contracts/src/store-data.ts";
import {
  remapBackupData,
  runHashing,
  sealSteps,
} from "../../api/src/store-data/store-backup-values.ts";
import { captureStore, storeDataMarkerSql } from "../src/store-data-d1.mts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
let db: D1Database;
let dispose: () => Promise<void>;
let fixture: StoreBackup;
let legacyFixture: StoreBackupFile;
const origin = "https://store-data.test";
const now = "2026-12-16T12:00:00.000Z";
const [owner, manager, employee, stranger] = [
  randomUUID(),
  randomUUID(),
  randomUUID(),
  randomUUID(),
];
const [target, spare, foreign] = [randomUUID(), randomUUID(), randomUUID()];
const [targetOwner, targetManager, targetEmployee, spareOwner, foreignOwner] = [
  randomUUID(),
  randomUUID(),
  randomUUID(),
  randomUUID(),
  randomUUID(),
];
const uid = (user: string) => `uid-${user}`;

const seal = (backup: StoreBackup) =>
  runHashing(sealSteps(backup), (text) => createHash("sha256").update(text).digest("hex"));

beforeAll(async () => {
  legacyFixture = JSON.parse(
    await readFile(new URL("./fixtures/store-data-nas-backup.json", import.meta.url), "utf8"),
  ) as StoreBackupFile;
  fixture = seal({
    ...legacyFixture,
    data: {
      ...legacyFixture.data,
      tables: {
        ...legacyFixture.data.tables,
        workRecord: legacyFixture.data.tables.workRecord.map((record) => ({
          ...record,
          customerGender: "FEMALE",
        })),
        paymentBreakdown: legacyFixture.data.tables.paymentBreakdown.map((payment) => ({
          ...payment,
          giftCardUsedAt: null,
        })),
        cashAdjustment: [
          {
            id: randomUUID(),
            storeId: legacyFixture.data.store.id!,
            businessDate: "2026-12-16T00:00:00.000Z",
            amountCents: "-650",
            note: "Drawer fixture note",
            createdAt: now,
          },
        ],
      },
    },
  });
  const proxy = await getPlatformProxy<Pick<Env, "DB">>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  db = proxy.env.DB;
  dispose = proxy.dispose;
  await applyD1Migrations(db);
  const user = db.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
  );
  const store =
    db.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
    VALUES (?, ?, ?, 'America/Chicago', '23:00', 5000, 'ACTIVE', ?)`);
  const member =
    db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  await db.batch([
    db.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    ...[owner, manager, employee, stranger].map((id, index) =>
      user.bind(id, uid(id), `+1202555${String(1000 + index)}`, now),
    ),
    store.bind(target, "100001", "目标店", now),
    store.bind(spare, "100002", "Spare store", now),
    store.bind(foreign, "100003", "Foreign", now),
    member.bind(targetOwner, target, owner, "OWNER", "Target owner", "target owner", now),
    member.bind(targetManager, target, manager, "MANAGER", "Manager", "manager", now),
    member.bind(targetEmployee, target, employee, "EMPLOYEE", "Employee", "employee", now),
    member.bind(spareOwner, spare, owner, "OWNER", "Spare owner", "spare owner", now),
    member.bind(foreignOwner, foreign, stranger, "OWNER", "Foreign owner", "foreign owner", now),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(targetOwner, target),
    db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(spareOwner, spare),
    db
      .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
      .bind(foreignOwner, foreign),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

function call(
  method: string,
  path: string,
  options: {
    user?: string | null;
    body?: unknown;
    key?: string;
    raw?: BodyInit;
    headers?: Record<string, string>;
    database?: D1Database;
  } = {},
) {
  const env = {
    DB: options.database ?? db,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: {
      getByName: () => ({
        fetch: async (_url: string, init: { body: string }) =>
          Response.json({ uid: JSON.parse(init.body).value }),
      }),
    },
  } as unknown as Env;
  const user = options.user === undefined ? owner : options.user;
  const headers: Record<string, string> = {
    Origin: origin,
    "Content-Type": "application/json",
    "X-Request-Id": "store-data-test",
    ...options.headers,
  };
  if (user) headers.Cookie = `massage_note_session=${uid(user)}`;
  if (options.key) headers["Idempotency-Key"] = options.key;
  const body =
    options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  return worker.fetch(
    new Request(`${origin}/api/v1/stores/${path}`, {
      method,
      headers,
      ...(body !== undefined && { body, duplex: "half" }),
    } as RequestInit),
    env,
  );
}

async function json(response: Response, status: number) {
  const text = await response.text();
  expect(response.status, text).toBe(status);
  return JSON.parse(text) as Record<string, unknown>;
}

it("previews checksum-verified legacy backups without a drawer adjustment table", async () => {
  const result = await json(
    await call("POST", `${spare}/data/import/preview`, { body: { backup: legacyFixture } }),
    201,
  );
  expect(result).toMatchObject({ counts: { cashAdjustment: 0 } });
});

const exportFull = async (store = target) =>
  (await json(await call("GET", `${store}/data/export?mode=full`), 200)) as unknown as StoreBackup;

async function prepare(store: string, backup: StoreBackup) {
  const preview = await json(
    await call("POST", `${store}/data/import/preview`, { body: { backup } }),
    201,
  );
  await json(
    await call("GET", `${store}/data/export?mode=full&previewId=${preview.previewId}`),
    200,
  );
  return {
    backup,
    previewId: preview.previewId as string,
    confirmName: preview.targetName as string,
  };
}

const count = (sql: string, ...args: unknown[]) =>
  db
    .prepare(sql)
    .bind(...args)
    .first<number>("n");

describe.sequential("store data export and import on D1", () => {
  it("restricts every route to the owner of the store", async () => {
    for (const user of [manager, employee]) {
      expect(
        await json(await call("GET", `${target}/data/export?mode=full`, { user }), 403),
      ).toMatchObject({
        code: "STORE_DATA_OWNER_REQUIRED",
        messageZh: "只有店长可以导入或导出店铺数据",
      });
      expect(
        await json(
          await call("POST", `${target}/data/import/preview`, { user, body: { backup: fixture } }),
          403,
        ),
      ).toMatchObject({ code: "STORE_DATA_OWNER_REQUIRED" });
      expect(
        await json(
          await call("POST", `${target}/data/import/confirm`, {
            user,
            key: randomUUID(),
            body: { backup: fixture, previewId: randomUUID(), confirmName: "x" },
          }),
          403,
        ),
      ).toMatchObject({ code: "STORE_DATA_OWNER_REQUIRED" });
    }
    expect(
      await json(await call("GET", `${target}/data/export?mode=full`, { user: stranger }), 403),
    ).toMatchObject({ code: "ACTIVE_MEMBERSHIP_REQUIRED" });
    expect(
      await json(await call("GET", `${target}/data/export?mode=full`, { user: null }), 401),
    ).toMatchObject({ code: "SESSION_REQUIRED" });
    // Parameters are validated before store access, as on the NAS.
    expect(
      await json(await call("GET", `${target}/data/export`, { user: stranger }), 400),
    ).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(
      await json(await call("GET", `${target}/data/export?mode=full&previewId=nope`), 400),
    ).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(
      await json(
        await call("POST", `${target}/data/import/confirm`, {
          body: { backup: fixture, previewId: randomUUID(), confirmName: "x" },
        }),
        400,
      ),
    ).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("rejects oversized and malformed bodies like the NAS body parser", async () => {
    expect(
      await json(
        await call("POST", `${target}/data/import/preview`, {
          raw: '{"backup":',
          headers: { "Content-Length": String(52 * 1024 * 1024) },
        }),
        413,
      ),
    ).toMatchObject({
      code: "REQUEST_BODY_TOO_LARGE",
      messageZh: "请求文件过大，导入文件不能超过 50 MiB",
    });
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 200) controller.enqueue(chunk);
        else controller.close();
      },
    });
    expect(
      await json(await call("POST", `${target}/data/import/preview`, { raw: stream }), 413),
    ).toMatchObject({ code: "REQUEST_BODY_TOO_LARGE" });
    // The reader stops right after the limit instead of buffering the whole upload.
    expect(sent).toBeLessThan(60);
    expect(
      await json(await call("POST", `${target}/data/import/preview`, { raw: '{"backup":' }), 400),
    ).toMatchObject({ code: "INVALID_JSON_BODY" });
    expect(
      await json(await call("POST", `${target}/data/import/preview`, { raw: '"text"' }), 400),
    ).toMatchObject({ code: "INVALID_JSON_BODY" });
    const invalid = await json(
      await call("POST", `${target}/data/import/preview`, {
        body: { backup: { ...fixture, formatVersion: 2 } },
      }),
      400,
    );
    expect(invalid).toMatchObject({
      code: "VALIDATION_FAILED",
      fieldErrors: { "backup.formatVersion": [expect.any(String)] },
    });
  });

  it("rejects tampered files, other stores' rows and missing references", async () => {
    const preview = (backup: unknown) =>
      call("POST", `${target}/data/import/preview`, { body: { backup } });
    expect(await json(await preview({ ...fixture, checksum: "0".repeat(64) }), 400)).toMatchObject({
      code: "STORE_BACKUP_INVALID",
      messageZh: "数据文件校验失败：校验值不匹配",
    });
    const crossStore = structuredClone(fixture);
    crossStore.data.tables.workRecord[0]!.storeId = foreign;
    expect(await json(await preview(seal(crossStore)), 400)).toMatchObject({
      messageZh: "数据文件校验失败：包含其他店铺的数据",
    });
    const dangling = structuredClone(fixture);
    dangling.data.tables.workRecord[0]!.employeeMembershipId = foreignOwner;
    expect(await json(await preview(seal(dangling)), 400)).toMatchObject({
      messageZh: "数据文件校验失败：workRecord.employeeMembershipId 引用不存在",
    });
    // A preview belongs to its store and user.
    const other = await prepare(spare, fixture);
    expect(
      await json(
        await call("POST", `${target}/data/import/confirm`, { key: randomUUID(), body: other }),
        409,
      ),
    ).toMatchObject({ code: "STORE_IMPORT_PREVIEW_INVALID" });
  });

  it("imports the NAS fixture atomically with its side effects and replays the confirmation", async () => {
    const jobs = [randomUUID(), randomUUID()];
    const job =
      db.prepare(`INSERT INTO dispatch_sms_deliveries (id, store_id, target_date, recipient_phone_e164, status, lease_token, dispatch_started_at, updated_at)
      VALUES (?, ?, ?, '+12025550199', 'CLAIMED', 'lease', ?, ?)`);
    await db.batch([
      db
        .prepare(
          "INSERT INTO dispatch_sms_settings (store_id, enabled, send_time_local, phone_e164, start_on_date) VALUES (?, 1, '17:00', '+12025550199', '2026-12-17')",
        )
        .bind(target),
      job.bind(jobs[0], target, "2026-12-17", null, now),
      job.bind(jobs[1], target, "2026-12-18", now, now),
      db
        .prepare(
          "INSERT INTO closing_delivery_agents (store_id, token_hash, token_prefix, created_by) VALUES (?, 'hash', 'mna_x', ?)",
        )
        .bind(target, owner),
      db
        .prepare(
          "INSERT INTO store_join_requests (id, store_id, user_id, requested_display_name, updated_at) VALUES (?, ?, ?, 'Joiner', ?)",
        )
        .bind(randomUUID(), target, stranger, now),
      db
        .prepare(
          "INSERT INTO employee_settlement_shares (id, store_id, token_hash, snapshot_json, expires_at) VALUES (?, ?, ?, '{}', ?)",
        )
        .bind(randomUUID(), target, randomUUID(), now),
      db
        .prepare(
          "INSERT INTO work_bot_group_bindings (id, platform, bot_id, group_id, store_id, updated_at) VALUES (?, 'qq', 'bot', 'group', ?, ?)",
        )
        .bind(randomUUID(), target, now),
      db
        .prepare(
          `INSERT INTO ai_change_previews (id, store_id, user_id, operation, canonical_payload_json, base_versions_json, warnings_json, expires_at)
        VALUES (?, ?, ?, 'x', '{}', '{}', '[]', ?)`,
        )
        .bind(randomUUID(), target, owner, now),
    ]);
    // An earlier Worker command whose receipt must not block the key after the import.
    const earlier = await call("PATCH", target, {
      key: randomUUID(),
      body: { version: 1, name: "目标店" },
    });
    expect(earlier.status).toBe(200);
    expect(
      await count(
        "SELECT count(*) AS n FROM command_receipts WHERE identity LIKE ?",
        `["${target}",%`,
      ),
    ).toBeGreaterThan(0);
    // Receipts of other stores survive the import, including identities that sort right next to the target's.
    const neighbours = [
      JSON.stringify([foreign, owner, "/api/v1/stores/:storeId", "k"]),
      `["${target}"-`,
      `["${target}"]`,
    ];
    await db.batch(
      neighbours.map((identity, index) =>
        db
          .prepare(
            `INSERT INTO command_receipts (identity, scope, write_epoch, expected_version,
      request_hash, response_status, response_json, expires_at) VALUES (?, ?, 1, 0, 'hash', 200, '{}', ?)`,
          )
          .bind(identity, `store-data-neighbour:${index}:${randomUUID()}`, now),
      ),
    );

    const preview = await json(
      await call("POST", `${target}/data/import/preview`, { body: { backup: fixture } }),
      201,
    );
    expect(preview).toMatchObject({
      targetName: "目标店",
      mode: "full",
      source: fixture.source,
      counts: Object.fromEntries(
        storeBackupTables.map((table) => [table, fixture.data.tables[table].length]),
      ),
    });
    expect(Object.keys(preview.source as object)).toEqual([
      "storeName",
      "storeCode",
      "dateFrom",
      "dateTo",
    ]);
    const input = { backup: fixture, previewId: preview.previewId, confirmName: "目标店" };
    expect(
      await json(
        await call("POST", `${target}/data/import/confirm`, { key: randomUUID(), body: input }),
        409,
      ),
    ).toMatchObject({ code: "STORE_IMPORT_RECOVERY_REQUIRED" });
    expect(
      await json(
        await call("GET", `${target}/data/export?mode=anonymized&previewId=${preview.previewId}`),
        400,
      ),
    ).toMatchObject({
      code: "STORE_BACKUP_INVALID",
      messageZh: "数据文件校验失败：覆盖前备份必须使用完整模式",
    });
    const recovery = await call(
      "GET",
      `${target}/data/export?mode=full&previewId=${preview.previewId}`,
    );
    expect(recovery.status).toBe(200);
    const before = (await recovery.json()) as StoreBackup;
    expect(
      await json(
        await call("POST", `${target}/data/import/confirm`, {
          key: randomUUID(),
          body: { ...input, confirmName: "wrong" },
        }),
        400,
      ),
    ).toMatchObject({ messageZh: "数据文件校验失败：确认店铺名称不匹配" });

    let counter = 0;
    const base = randomUUID().slice(0, 24);
    const spy = vi
      .spyOn(globalThis.crypto, "randomUUID")
      .mockImplementation(
        () =>
          `${base}${(++counter).toString(16).padStart(12, "0")}` as ReturnType<
            Crypto["randomUUID"]
          >,
      );
    const key = randomUUID();
    let expected: StoreBackup["data"];
    try {
      const result = await json(
        await call("POST", `${target}/data/import/confirm`, { key, body: input }),
        201,
      );
      expect(result).toEqual({ imported: true, storeId: target, mode: "full" });
      counter = 0;
      expected = remapBackupData(fixture, target, targetOwner);
    } finally {
      spy.mockRestore();
    }
    const replay = await call("POST", `${target}/data/import/confirm`, { key, body: input });
    expect(replay.status).toBe(201);
    expect(await replay.text()).toBe(
      JSON.stringify({ mode: "full", storeId: target, imported: true }),
    );
    expect(
      await json(
        await call("POST", `${target}/data/import/confirm`, {
          key,
          body: { ...input, confirmName: "other" },
        }),
        409,
      ),
    ).toMatchObject({ code: "STORE_IMPORT_ALREADY_COMPLETED" });
    expect(
      await json(
        await call("POST", `${target}/data/import/confirm`, { key: randomUUID(), body: input }),
        409,
      ),
    ).toMatchObject({ code: "STORE_IMPORT_ALREADY_COMPLETED" });

    // The re-export holds exactly the remapped file, apart from the target's identity and owner binding.
    const restored = await exportFull();
    const order = (table: string) => (row: BackupRow) =>
      String(table === "payrollSettlementConfirmation" ? row.payrollSettlementId : row.id);
    for (const table of storeBackupTables.filter((table) => table !== "auditLog")) {
      const rows = expected.tables[table]
        .map((row) =>
          table === "storeMembership"
            ? {
                ...row,
                userId: row.id === targetOwner ? owner : null,
                closingDeliveryEnabled: false,
                ...(row.id === targetOwner && { version: 2 }),
              }
            : row,
        )
        .sort((a, b) => (order(table)(a) < order(table)(b) ? -1 : 1));
      expect(restored.data.tables[table], table).toEqual(rows);
    }
    expect(restored.data.store).toEqual({
      ...expected.store,
      id: target,
      storeCode: "100001",
      ownerMembershipId: targetOwner,
      createdAt: before.data.store.createdAt,
      status: "ACTIVE",
      deletedAt: null,
      deletedBy: null,
      deleteReason: null,
      version: Number(before.data.store.version) + 1,
      workBotInstructionsVersion: Number(before.data.store.workBotInstructionsVersion) + 1,
    });
    expect(restored.data.tables.dailyEmployeeRow.map((row) => row.position).sort()).toEqual([
      "-2.5",
      "0.0000000001",
      "1234567890.0000000009",
    ]);
    expect(restored.data.tables.payrollSettlement.map((row) => row.totalPaidCents)).toContain(
      "9007199254750001",
    );

    // Imported history keeps its origin, gets no outbox events; the import itself is audited once.
    const history = restored.data.tables.auditLog.filter(
      (row) => row.source === "data_import_history",
    );
    expect(history.map((row) => row.originAuditId).sort()).toEqual(
      fixture.data.tables.auditLog.map((row) => row.id).sort(),
    );
    expect(history.every((row) => row.actorUserId === null && row.actorSnapshotJson !== null)).toBe(
      true,
    );
    const imported = restored.data.tables.auditLog.filter(
      (row) => row.action === "store.data_imported",
    );
    expect(imported).toHaveLength(1);
    expect(imported[0]).toMatchObject({
      actorUserId: owner,
      actorMembershipId: targetOwner,
      requestId: "store-data-test",
      afterJson: { mode: "full", sourceChecksum: fixture.checksum, counts: preview.counts },
      actorSnapshotJson: {
        id: targetOwner,
        role: "OWNER",
        displayName: expected.tables.storeMembership.find((row) => row.id === targetOwner)!
          .displayName,
      },
    });
    expect(
      await count(
        "SELECT count(*) AS n FROM domain_outbox WHERE store_id = ? AND json_extract(payload_json, '$.action') = 'store.data_imported'",
        target,
      ),
    ).toBe(1);
    expect(
      await count(`SELECT count(*) AS n FROM domain_outbox o JOIN audit_logs a ON a.id = json_extract(o.payload_json, '$.auditLogId')
      WHERE a.source = 'data_import_history'`),
    ).toBe(0);

    expect(
      (
        await db
          .prepare(
            "SELECT id, status, lease_token, last_error_code FROM dispatch_sms_deliveries WHERE store_id = ? ORDER BY dispatch_started_at IS NULL DESC",
          )
          .bind(target)
          .all()
      ).results,
    ).toEqual([
      { id: jobs[0], status: "CANCELLED", lease_token: null, last_error_code: "SETTINGS_CHANGED" },
      { id: jobs[1], status: "CLAIMED", lease_token: "lease", last_error_code: null },
    ]);
    for (const table of [
      "dispatch_sms_settings",
      "store_join_requests",
      "employee_settlement_shares",
      "work_bot_group_bindings",
      "idempotency_requests",
    ]) {
      expect(
        await count(`SELECT count(*) AS n FROM ${table} WHERE store_id = ?`, target),
        table,
      ).toBe(0);
    }
    expect(
      await count(
        "SELECT count(*) AS n FROM command_receipts WHERE identity LIKE ?",
        `["${target}",%`,
      ),
    ).toBe(0);
    expect(
      await count(
        "SELECT count(*) AS n FROM command_receipts WHERE identity IN (SELECT value FROM json_each(?))",
        JSON.stringify(neighbours),
      ),
    ).toBe(3);
    expect(
      await db
        .prepare("SELECT revoked_at FROM closing_delivery_agents WHERE store_id = ?")
        .bind(target)
        .first("revoked_at"),
    ).not.toBeNull();
    expect(
      await db
        .prepare("SELECT status FROM ai_change_previews WHERE store_id = ?")
        .bind(target)
        .first("status"),
    ).toBe("CANCELLED");
    // Other members lost their place; the owner stays bound to the importing account.
    expect(
      await json(await call("GET", `${target}/data/export?mode=full`, { user: manager }), 403),
    ).toMatchObject({ code: "ACTIVE_MEMBERSHIP_REQUIRED" });

    // Importing the same file again keeps one copy of each historical audit.
    const again = await prepare(target, fixture);
    await json(
      await call("POST", `${target}/data/import/confirm`, { key: randomUUID(), body: again }),
      201,
    );
    expect(await count("SELECT count(*) AS n FROM audit_logs WHERE store_id = ?", target)).toBe(
      restored.data.tables.auditLog.length + 1,
    );
  });

  it("round-trips a D1 export and imports anonymized files", async () => {
    const exported = await exportFull();
    const input = await prepare(spare, exported);
    await json(
      await call("POST", `${spare}/data/import/confirm`, { key: randomUUID(), body: input }),
      201,
    );
    const copy = await exportFull(spare);
    const shape = (backup: StoreBackup) =>
      Object.fromEntries(
        storeBackupTables
          .filter((table) => table !== "auditLog")
          .map((table) => [
            table,
            backup.data.tables[table]
              .map((row) =>
                JSON.stringify(row, (key, value: unknown) =>
                  typeof value === "string" &&
                  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
                    ? "<id>"
                    : key === "version" && row.role === "OWNER"
                      ? undefined
                      : value,
                ),
              )
              .sort(),
          ]),
      );
    expect(shape(copy)).toEqual(shape(exported));

    const demo = (await json(
      await call("GET", `${target}/data/export?mode=anonymized`),
      200,
    )) as unknown as StoreBackup;
    expect(demo.mode).toBe("anonymized");
    const text = JSON.stringify(demo);
    for (const value of [
      "PRIVATE_PERSON_7031",
      "+12025550123",
      "PRIVATE_ONLINE_USER",
      target,
      owner,
    ])
      expect(text).not.toContain(value);
    const demoInput = await prepare(spare, demo);
    await json(
      await call("POST", `${spare}/data/import/confirm`, { key: randomUUID(), body: demoInput }),
      201,
    );
    expect((await exportFull(spare)).data.tables.workRecord).toHaveLength(
      demo.data.tables.workRecord.length,
    );
  });

  it("keeps the store unchanged when a constraint fails, the data changed or the preview expired", async () => {
    const broken = structuredClone(fixture);
    broken.data.tables.storeMembership[1]!.displayNameNormalized =
      broken.data.tables.storeMembership[0]!.displayNameNormalized!;
    const before = await captureStore(db, spare, true);
    const failing = await prepare(spare, seal(broken));
    expect(
      await json(
        await call("POST", `${spare}/data/import/confirm`, { key: randomUUID(), body: failing }),
        409,
      ),
    ).toMatchObject({
      code: "STORE_IMPORT_FAILED",
      messageZh: "导入未完成，原有数据已保留。请检查文件或稍后重新预览",
    });
    expect(await captureStore(db, spare, true)).toEqual(before);

    const changed = await prepare(spare, fixture);
    await db.prepare("UPDATE stores SET version = version + 1 WHERE id = ?").bind(spare).run();
    expect(
      await json(
        await call("POST", `${spare}/data/import/confirm`, { key: randomUUID(), body: changed }),
        409,
      ),
    ).toMatchObject({ code: "STORE_IMPORT_DATA_CHANGED" });
    await db
      .prepare("UPDATE store_data_import_previews SET expires_at = ? WHERE id = ?")
      .bind("2000-01-01T00:00:00.000Z", changed.previewId)
      .run();
    expect(
      await json(
        await call("POST", `${spare}/data/import/confirm`, { key: randomUUID(), body: changed }),
        409,
      ),
    ).toMatchObject({ code: "STORE_IMPORT_PREVIEW_EXPIRED" });
    expect(
      await json(
        await call("GET", `${spare}/data/export?mode=full&previewId=${changed.previewId}`),
        409,
      ),
    ).toMatchObject({ code: "STORE_IMPORT_PREVIEW_EXPIRED" });
  });

  it("rolls back when the store changes after the fingerprint check, before the import batch", async () => {
    const input = await prepare(spare, fixture);
    let raced = 0;
    // A concurrent write that lands between the capture batch and the atomic import batch.
    const racing = new Proxy(db, {
      get(target, property) {
        if (property === "batch") {
          return async (statements: D1PreparedStatement[]) => {
            if (statements.length > 40 && !raced++) {
              await target
                .prepare(
                  "UPDATE store_memberships SET updated_at = ? WHERE store_id = ? AND id <> ?",
                )
                .bind("2031-01-01T00:00:00.000Z", spare, spareOwner)
                .run();
            }
            return target.batch(statements);
          };
        }
        const value = Reflect.get(target, property) as unknown;
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    const before = await captureStore(db, spare);
    const outboxBefore = await count(
      "SELECT count(*) AS n FROM domain_outbox WHERE store_id = ?",
      spare,
    );
    expect(
      await json(
        await call("POST", `${spare}/data/import/confirm`, {
          key: randomUUID(),
          body: input,
          database: racing,
        }),
        409,
      ),
    ).toMatchObject({
      code: "STORE_IMPORT_DATA_CHANGED",
      messageZh: "店铺数据已变化，请重新校验并下载覆盖前备份",
    });
    expect(raced).toBe(1);
    const after = await captureStore(db, spare);
    const moved = (data: StoreBackup["data"]) =>
      data.tables.storeMembership.map((row) =>
        row.id === spareOwner ? row : { ...row, updatedAt: "2031-01-01T00:00:00.000Z" },
      );
    expect(after.data.tables.storeMembership).toEqual(moved(before.data));
    expect(after.data.tables.storeMembership.length).toBeGreaterThan(1);
    expect({ ...after.data, tables: { ...after.data.tables, storeMembership: [] } }).toEqual({
      ...before.data,
      tables: { ...before.data.tables, storeMembership: [] },
    });
    expect(await count("SELECT count(*) AS n FROM domain_outbox WHERE store_id = ?", spare)).toBe(
      outboxBefore,
    );
    expect(
      await db
        .prepare("SELECT result_json FROM store_data_import_previews WHERE id = ?")
        .bind(input.previewId)
        .first("result_json"),
    ).toBeNull();
  });

  it("detects writes between the fingerprint read and the import batch", async () => {
    const marker = () =>
      db.prepare(`SELECT ${storeDataMarkerSql} AS m`).bind(spare).first<string>("m");
    const initial = await marker();
    expect((await captureStore(db, spare, true)).marker).toBe(initial);
    expect((await captureStore(db, spare)).marker).toBeNull();
    // A write that keeps every length still moves the latest update time or a numeric total.
    await db
      .prepare("UPDATE store_memberships SET updated_at = ? WHERE store_id = ? AND id <> ?")
      .bind("2030-01-01T00:00:00.000Z", spare, spareOwner)
      .run();
    expect(await marker()).not.toBe(initial);
    const next = await marker();
    await db
      .prepare(
        "UPDATE expense_period_overrides SET amount_cents = amount_cents + 1 WHERE rule_id IN (SELECT r.id FROM expense_rule_revisions r JOIN expense_items i ON i.id = r.item_id WHERE i.store_id = ?)",
      )
      .bind(spare)
      .run();
    expect(await marker()).not.toBe(next);
  });
  it("refuses store files and stores too large for one free-plan request", async () => {
    const large = JSON.stringify({ backup: { ...fixture, padding: "x".repeat(300 * 1024) } });
    expect(
      await json(await call("POST", `${target}/data/import/preview`, { raw: large }), 413),
    ).toMatchObject({ code: "STORE_DATA_TOO_LARGE" });
    const ids = Array.from({ length: 1_501 }, () => crypto.randomUUID());
    const outbox =
      db.prepare(`INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
      VALUES (?, 'store.changed', 'test', ?, '{}', ?)`);
    for (let offset = 0; offset < ids.length; offset += 500) {
      await db.batch(
        ids
          .slice(offset, offset + 500)
          .map((id) => outbox.bind(target, id, new Date().toISOString())),
      );
    }
    expect(await json(await call("GET", `${target}/data/export?mode=full`), 413)).toMatchObject({
      code: "STORE_DATA_TOO_LARGE",
    });
    await db
      .prepare("DELETE FROM domain_outbox WHERE aggregate_type = 'test' AND store_id = ?")
      .bind(target)
      .run()
      .catch(() => undefined);
  });
});
