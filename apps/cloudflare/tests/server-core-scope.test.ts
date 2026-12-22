import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { ApiHttpError, type ApiContext } from "../src/api-http.mts";
import {
  commandVersionStatement,
  commandVersionFrom,
  executeStoreCommand,
} from "../src/store-command.mts";
import { epochFrom, epochStatement } from "../src/identity-d1.mts";
import {
  currentStoreScope,
  loadStoreActor,
  readInStoreScope,
  storeActorIdSql,
  type StoreScope,
} from "../src/store-scope.mts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

let base: D1Database;
let dispose: () => Promise<void>;
const origin = "https://server-core.test";
const now = "2026-12-16T22:30:00.000Z";
const store = randomUUID(),
  setupStore = randomUUID(),
  deletedStore = randomUUID();
const owner = randomUUID(),
  employee = randomUUID(),
  disabled = randomUUID(),
  departed = randomUUID(),
  outsider = randomUUID();
const ownerMember = randomUUID(),
  employeeMember = randomUUID();

beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    persist: false,
    envFiles: [],
    remoteBindings: false,
  });
  base = proxy.env.DB;
  dispose = proxy.dispose;
  await applyD1Migrations(base);
  const insertStore =
    base.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status,
    deleted_at, updated_at) VALUES (?, ?, 'Fixture', 'America/New_York', '22:00', 6000, ?, ?, ?)`);
  const user = base.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, status, updated_at) VALUES (?, ?, ?, ?, ?)",
  );
  const member =
    base.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized,
    is_service_provider, status, deleted_at, joined_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const add = (
    id: string,
    storeId: string,
    userId: string,
    role: string,
    provider: number,
    status = "ACTIVE",
    deletedAt: string | null = null,
  ) => member.bind(id, storeId, userId, role, role, `${id}`, provider, status, deletedAt, now, now);
  await base.batch([
    base.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    insertStore.bind(store, "300001", "ACTIVE", null, now),
    insertStore.bind(setupStore, "300002", "SETUP", null, now),
    insertStore.bind(deletedStore, "300003", "ACTIVE", now, now),
    user.bind(owner, "owner", "+12025550160", "ACTIVE", now),
    user.bind(employee, "employee", "+12025550161", "ACTIVE", now),
    user.bind(disabled, "disabled", "+12025550162", "DISABLED", now),
    user.bind(departed, "departed", "+12025550163", "ACTIVE", now),
    user.bind(outsider, "outsider", "+12025550164", "ACTIVE", now),
    add(ownerMember, store, owner, "OWNER", 0),
    add(employeeMember, store, employee, "EMPLOYEE", 1),
    add(randomUUID(), setupStore, employee, "EMPLOYEE", 1),
    add(randomUUID(), deletedStore, employee, "EMPLOYEE", 1),
    add(randomUUID(), store, disabled, "EMPLOYEE", 1),
    add(randomUUID(), store, departed, "EMPLOYEE", 1, "INACTIVE", now),
  ]);
});
afterAll(async () => {
  await dispose?.();
});

/** Wraps D1 so each round trip (a statement run on its own, or one batch) is recorded in order. */
function counting(database: D1Database) {
  const hops: string[] = [];
  type Wrapped = { inner: D1PreparedStatement; sql: string };
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement =>
    ({
      inner: statement,
      sql,
      bind: (...values: unknown[]) => wrap(statement.bind(...values), sql),
      first: (column?: string) => {
        hops.push(sql.replace(/\s+/g, " ").trim());
        return column === undefined ? statement.first() : statement.first(column);
      },
      all: () => {
        hops.push(sql.replace(/\s+/g, " ").trim());
        return statement.all();
      },
      run: () => {
        hops.push(sql.replace(/\s+/g, " ").trim());
        return statement.run();
      },
    }) as unknown as D1PreparedStatement;
  const db = {
    prepare: (sql: string) => wrap(database.prepare(sql), sql),
    batch: (statements: D1PreparedStatement[]) => {
      hops.push(`batch(${statements.length})`);
      return database.batch(
        (statements as unknown as Partial<Wrapped>[]).map(
          (statement) => statement.inner ?? (statement as D1PreparedStatement),
        ),
      );
    },
  } as unknown as D1Database;
  return { db, hops };
}

function context(
  uid: string,
  storeId: string | undefined,
  options: { database?: D1Database; path?: string; key?: string } = {},
): ApiContext {
  return {
    request: new Request(`${origin}${options.path ?? "/api/v1/stores/x"}`, {
      method: "POST",
      headers: { Origin: origin, ...(options.key && { "Idempotency-Key": options.key }) },
    }),
    requestId: "server-core-test",
    params: { storeId },
    database: options.database ?? base,
    sessionCookieName: "massage_note_session",
    trustedIdentity: { uid },
  };
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiHttpError) return { status: error.status, code: error.code };
    throw error;
  }
  throw new Error("Expected an ApiHttpError");
}

describe("currentStoreScope reads the account and the membership in one statement", () => {
  it("keeps the NAS error precedence: account, disabled, store ID, membership", async () => {
    const notInitialized = { status: 401, code: "ACCOUNT_NOT_INITIALIZED" };
    const accountDisabled = { status: 403, code: "ACCOUNT_DISABLED" };
    const invalid = { status: 400, code: "VALIDATION_FAILED" };
    const membership = { status: 403, code: "ACTIVE_MEMBERSHIP_REQUIRED" };
    expect(await failure(currentStoreScope(context("nobody", "not-a-uuid")))).toEqual(
      notInitialized,
    );
    expect(await failure(currentStoreScope(context("nobody", store)))).toEqual(notInitialized);
    expect(await failure(currentStoreScope(context("disabled", "not-a-uuid")))).toEqual(
      accountDisabled,
    );
    expect(await failure(currentStoreScope(context("disabled", undefined)))).toEqual(
      accountDisabled,
    );
    expect(await failure(currentStoreScope(context("disabled", store)))).toEqual(accountDisabled);
    expect(await failure(currentStoreScope(context("outsider", "not-a-uuid")))).toEqual(invalid);
    expect(await failure(currentStoreScope(context("outsider", undefined)))).toEqual(invalid);
    expect(await failure(currentStoreScope(context("outsider", store)))).toEqual(membership);
    expect(await failure(currentStoreScope(context("departed", store)))).toEqual(membership);
    // An active membership of a store that is still being set up or was deleted grants nothing.
    expect(await failure(currentStoreScope(context("employee", setupStore)))).toEqual(membership);
    expect(await failure(currentStoreScope(context("employee", deletedStore)))).toEqual(membership);
    expect(await failure(currentStoreScope(context("employee", randomUUID())))).toEqual(membership);
  });

  it("returns the same scope in one D1 round trip, with the member's service-provider flag", async () => {
    const { db, hops } = counting(base);
    const scope = await currentStoreScope(context("employee", store, { database: db }));
    expect(scope).toEqual({
      id: employeeMember,
      role: "EMPLOYEE",
      timezone: "America/New_York",
      businessCutoffLocal: "22:00",
      actorId: employee,
      firebaseUid: "employee",
      storeId: store,
      isServiceProvider: true,
    } satisfies StoreScope);
    expect(hops).toHaveLength(1);
    expect((await currentStoreScope(context("owner", store))).isServiceProvider).toBe(false);
  });

  it("defers the store ID and membership verdicts of loadStoreActor until scope() is called", async () => {
    const outsiderActor = await loadStoreActor(context("outsider", "not-a-uuid"));
    expect(outsiderActor).toMatchObject({ actorId: outsider, firebaseUid: "outsider" });
    expect(() => outsiderActor.scope()).toThrow(
      expect.objectContaining({ status: 400, code: "VALIDATION_FAILED" }),
    );
    const member = await loadStoreActor(context("outsider", store));
    expect(() => member.scope()).toThrow(
      expect.objectContaining({ status: 403, code: "ACTIVE_MEMBERSHIP_REQUIRED" }),
    );
    expect(await failure(loadStoreActor(context("disabled", "not-a-uuid")))).toEqual({
      status: 403,
      code: "ACCOUNT_DISABLED",
    });
    expect((await loadStoreActor(context("owner", store))).scope()).toMatchObject({
      id: ownerMember,
      role: "OWNER",
      storeId: store,
    });
  });
});

describe("readInStoreScope", () => {
  const read = (uid: string, storeId: string | undefined, input: () => string) =>
    readInStoreScope(
      context(uid, storeId),
      { capability: "STORE_SETTINGS_MANAGE", input },
      ({ storeId: id }, value) => [
        base.prepare("SELECT name, ? AS input FROM stores WHERE id = ?").bind(value, id),
      ],
    );

  it("returns the data with the scope in one batch only after every check", async () => {
    const result = await readInStoreScope(
      context("owner", store),
      { capability: "STORE_SETTINGS_MANAGE", input: () => "q" },
      ({ storeId: id, firebaseUid }, value) => [
        base.prepare("SELECT name, ? AS input FROM stores WHERE id = ?").bind(value, id),
        base.prepare(`SELECT id FROM users WHERE id = ${storeActorIdSql}`).bind(firebaseUid),
      ],
    );
    expect(result.scope).toMatchObject({ id: ownerMember, role: "OWNER", storeId: store });
    expect(result.input).toBe("q");
    expect(result.results.map((entry) => entry.results)).toEqual([
      [{ name: "Fixture", input: "q" }],
      [{ id: owner }],
    ]);
  });

  it("raises account, store ID, membership, capability and input errors in that order", async () => {
    const badInput = () => {
      throw new ApiHttpError(400, "QUERY_INVALID", "bad");
    };
    expect(await failure(read("nobody", store, badInput))).toEqual({
      status: 401,
      code: "ACCOUNT_NOT_INITIALIZED",
    });
    expect(await failure(read("disabled", "not-a-uuid", badInput))).toEqual({
      status: 403,
      code: "ACCOUNT_DISABLED",
    });
    expect(await failure(read("outsider", "not-a-uuid", badInput))).toEqual({
      status: 400,
      code: "VALIDATION_FAILED",
    });
    expect(await failure(read("outsider", store, badInput))).toEqual({
      status: 403,
      code: "ACTIVE_MEMBERSHIP_REQUIRED",
    });
    expect(await failure(read("employee", store, badInput))).toEqual({
      status: 403,
      code: "STORE_CAPABILITY_REQUIRED",
    });
    expect(await failure(read("owner", store, badInput))).toEqual({
      status: 400,
      code: "QUERY_INVALID",
    });
  });

  it("runs only the account statement when the store ID or the input is invalid", async () => {
    const build = vi.fn(() => [base.prepare("SELECT 1")]);
    const { db, hops } = counting(base);
    const scoped = (storeId: string, input: () => string) =>
      readInStoreScope(context("owner", storeId, { database: db }), { input }, build);
    expect(await failure(scoped("not-a-uuid", () => "ok"))).toEqual({
      status: 400,
      code: "VALIDATION_FAILED",
    });
    expect(
      await failure(
        scoped(store, () => {
          throw new ApiHttpError(400, "QUERY_INVALID", "bad");
        }),
      ),
    ).toEqual({ status: 400, code: "QUERY_INVALID" });
    expect(build).not.toHaveBeenCalled();
    expect(hops).toEqual(["batch(1)", "batch(1)"]);
  });
});

describe("executeStoreCommand reads the receipt and the epoch in one batch", () => {
  const setFence = (enabled: boolean) =>
    base
      .prepare("UPDATE application_write_control SET enabled = ? WHERE id = 1")
      .bind(enabled ? 1 : 0)
      .run();
  const ownerScope = () => currentStoreScope(context("owner", store));
  const run = async (
    key: string,
    payload: object,
    prepare: Parameters<typeof executeStoreCommand>[5],
    options?: { versionScope?: string },
  ) => {
    const { db, hops } = counting(base);
    const onConflict = vi.fn((code: string): never => {
      throw new ApiHttpError(409, `TEST_${code}`, "conflict");
    });
    const scope = await ownerScope();
    const response = await executeStoreCommand(
      context("owner", store, { database: db, key }),
      scope,
      "server-core-test",
      payload,
      201,
      prepare,
      onConflict,
      undefined,
      options,
    );
    return { response, hops, onConflict };
  };
  const prepared = (versionScope: string, extra: { expectedVersion?: number } = {}) =>
    vi.fn(async () => ({
      versionScope,
      statements: [],
      body: { versionScope },
      ...extra,
    }));

  it("commits in three round trips, and in two when the version is known", async () => {
    const scope = `server-core:${randomUUID()}`;
    const first = await run(randomUUID(), { n: 1 }, prepared(scope));
    expect(first.response.status).toBe(201);
    expect(first.hops).toEqual([
      "batch(2)",
      "SELECT version FROM command_versions WHERE scope = ?",
      expect.stringMatching(/^batch\(/),
    ]);

    const fresh = await run(
      randomUUID(),
      { n: 2 },
      prepared(`server-core:${randomUUID()}`, { expectedVersion: 0 }),
    );
    expect(fresh.response.status).toBe(201);
    expect(fresh.hops).toEqual(["batch(2)", expect.stringMatching(/^batch\(/)]);

    // The hoisted version read joins the first batch and carries the version the first commit wrote.
    const hoisted = await run(randomUUID(), { n: 3 }, prepared(scope), { versionScope: scope });
    expect(hoisted.response.status).toBe(201);
    expect(hoisted.hops).toEqual(["batch(3)", expect.stringMatching(/^batch\(/)]);
    expect(
      await base
        .prepare("SELECT version FROM command_versions WHERE scope = ?")
        .bind(scope)
        .first("version"),
    ).toBe(2);

    // A different scope from prepare is read again instead of reusing the hoisted version.
    const moved = await run(randomUUID(), { n: 4 }, prepared(scope), {
      versionScope: `server-core:${randomUUID()}`,
    });
    expect(moved.response.status).toBe(201);
    expect(moved.hops).toEqual([
      "batch(3)",
      "SELECT version FROM command_versions WHERE scope = ?",
      expect.stringMatching(/^batch\(/),
    ]);
  });

  it("still lets the commit trigger reject a stale expected version", async () => {
    const scope = `server-core:${randomUUID()}`;
    expect((await run(randomUUID(), { n: 5 }, prepared(scope))).response.status).toBe(201);
    const stale = run(randomUUID(), { n: 6 }, prepared(scope, { expectedVersion: 0 }));
    expect(await failure(stale)).toEqual({ status: 409, code: "TEST_VERSION_CHANGED" });
  });

  it("judges the receipt before the write fence", async () => {
    const key = randomUUID();
    const scope = `server-core:${randomUUID()}`;
    const committed = await run(key, { n: 7 }, prepared(scope));
    expect(await committed.response.json()).toEqual({ versionScope: scope });
    await setFence(false);
    try {
      const prepare = prepared(scope);
      const replay = await run(key, { n: 7 }, prepare);
      expect(replay.response.status).toBe(201);
      expect(await replay.response.json()).toEqual({ versionScope: scope });
      expect(replay.hops).toEqual(["batch(2)"]);
      expect(await failure(run(key, { n: 8 }, prepare))).toEqual({
        status: 409,
        code: "IDEMPOTENCY_KEY_REUSED",
      });
      expect(await failure(run(randomUUID(), { n: 9 }, prepare))).toEqual({
        status: 503,
        code: "UPDATE_FENCED",
      });
      expect(prepare).not.toHaveBeenCalled();
    } finally {
      await setFence(true);
    }
  });

  it("keeps the same NAS-compatible conflicts for expired and unfinished receipts", async () => {
    const expiredKey = randomUUID(),
      pendingKey = randomUUID();
    const route = "/api/v1/stores/:storeId/server-core-test";
    const { idempotencyRequestHash } = await import("../../api/src/common/idempotency-hash.ts");
    const receipt =
      base.prepare(`INSERT INTO idempotency_requests (id, store_id, user_id, route, key, request_hash, status, response_code,
      response_json, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    await base.batch([
      receipt.bind(
        randomUUID(),
        store,
        owner,
        route,
        expiredKey,
        idempotencyRequestHash({ n: 10 }),
        "COMPLETED",
        201,
        "{}",
        "2000-01-01T00:00:00.000Z",
        now,
        now,
      ),
      receipt.bind(
        randomUUID(),
        store,
        owner,
        route,
        pendingKey,
        idempotencyRequestHash({ n: 11 }),
        "PROCESSING",
        null,
        null,
        "2999-01-01T00:00:00.000Z",
        now,
        now,
      ),
    ]);
    expect(await failure(run(expiredKey, { n: 10 }, prepared("x")))).toEqual({
      status: 409,
      code: "IDEMPOTENCY_KEY_EXPIRED",
    });
    expect(await failure(run(pendingKey, { n: 11 }, prepared("x")))).toEqual({
      status: 409,
      code: "IDEMPOTENCY_REQUEST_IN_PROGRESS",
    });
  });

  it("exposes the epoch and version reads for route batches", async () => {
    const scope = `server-core:${randomUUID()}`;
    const [epoch, missing] = await base.batch([
      epochStatement(base),
      commandVersionStatement(base, scope),
    ]);
    expect(epochFrom(epoch!)).toBe(1);
    expect(commandVersionFrom(missing!)).toBe(0);
    await setFence(false);
    try {
      const [fenced] = await base.batch([epochStatement(base)]);
      expect(() => epochFrom(fenced!)).toThrow(
        expect.objectContaining({ status: 503, code: "UPDATE_FENCED" }),
      );
    } finally {
      await setFence(true);
    }
  });
});
