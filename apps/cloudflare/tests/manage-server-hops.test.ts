import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { ApiHttpError, type ApiContext } from "../src/api-http.mts";
import { listAuditLogs, undoAuditLog } from "../src/audit-routes.mts";
import { listAiConversations } from "../src/ai-chat.mts";
import { listCatalog } from "../src/catalog-read.mts";
import {
  changeCatalogItemVisibility,
  createCatalogItem,
  updateCatalogItem,
} from "../src/catalog-write.mts";
import { rejectJoinRequest } from "../src/join-requests.mts";
import {
  changeLostCustomer,
  createLostCustomer,
  getLostCustomers,
} from "../src/lost-customers.mts";
import { listJoinRequests, listMemberCommissions, listMembers } from "../src/membership-read.mts";
import { createEmployee, updateMember } from "../src/membership-write.mts";
import { createStore, getStore, listStores } from "../src/store-routes.mts";
import { updatePassword, updateProfile } from "../src/user-routes.mts";
import { deleteWorkBotAlias, updateWorkBotAlias } from "../src/work-bot-admin.mts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

// Latency of these routes is the number of sequential D1 round trips. Each test records the round trips (a statement run
// on its own, or one batch) and checks that the error precedence and the write-epoch fence are unchanged.

let base: D1Database;
let dispose: () => Promise<void>;
const origin = "https://manage-server.test";
const today = "2026-12-16";
const deviceNow = new Date("2026-12-16T18:00:00.000Z");
const store = randomUUID();
const owner = randomUUID(),
  employee = randomUUID(),
  outsider = randomUUID(),
  applicant = randomUUID(),
  noPassword = randomUUID();
const ownerMember = randomUUID(),
  employeeMember = randomUUID();
const serviceItem = randomUUID(),
  alias = randomUUID(),
  joinRequest = randomUUID(),
  lostToday = randomUUID(),
  lostClosed = randomUUID();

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
  const now = new Date().toISOString();
  const user = base.prepare(
    "INSERT INTO users (id, firebase_uid, phone_e164, password_hash, first_name, last_name, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const member =
    base.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const lost =
    base.prepare(`INSERT INTO lost_customers (id, store_id, business_date, occurred_time, created_by, updated_by, updated_at)
    VALUES (?, ?, ?, '10:00', ?, ?, ?)`);
  await base.batch([
    base.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
    base
      .prepare(
        `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, '400001', 'Manage fixture', 'UTC', '22:00', 6000, 'ACTIVE', ?)`,
      )
      .bind(store, now),
    user.bind(owner, "owner", "+12025550170", "digest", "Olive", "Owner", now),
    user.bind(employee, "employee", "+12025550171", null, "Eve", "Employee", now),
    user.bind(outsider, "outsider", "+12025550172", null, "Otto", "Outsider", now),
    user.bind(applicant, "applicant", "+12025550173", null, "Ann", "Applicant", now),
    user.bind(noPassword, "no-password", "+12025550174", null, "Nora", "Nopass", now),
    member.bind(ownerMember, store, owner, "OWNER", "Owner", "owner", now),
    member.bind(employeeMember, store, employee, "EMPLOYEE", "Employee", "employee", now),
    base.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerMember, store),
    base
      .prepare(
        `INSERT INTO service_items (id, store_id, full_name, short_name, duration_minutes, price_cents, position, updated_at)
      VALUES (?, ?, 'Foot massage', 'Foot', 60, 5000, 0, ?)`,
      )
      .bind(serviceItem, store, now),
    base
      .prepare(
        `INSERT INTO service_item_price_options (service_item_id, duration_minutes, price_cents, position) VALUES (?, 60, 5000, 0)`,
      )
      .bind(serviceItem),
    base
      .prepare(
        `INSERT INTO work_bot_aliases (id, store_id, alias, alias_normalized, service_item_id, duration_minutes, updated_at)
      VALUES (?, ?, 'foot', 'foot', ?, 60, ?)`,
      )
      .bind(alias, store, serviceItem, now),
    base
      .prepare(
        `INSERT INTO store_join_requests (id, store_id, user_id, requested_display_name, updated_at) VALUES (?, ?, ?, 'Ann', ?)`,
      )
      .bind(joinRequest, store, applicant, now),
    lost.bind(lostToday, store, today, owner, owner, now),
    lost.bind(lostClosed, store, "2026-12-10", owner, owner, now),
    base
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
      VALUES (?, ?, '2026-12-10', 1, '[]', '{}', ?)`,
      )
      .bind(randomUUID(), store, ownerMember),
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

interface Call {
  method?: string;
  path?: string;
  body?: object;
  params?: Record<string, string>;
  key?: string;
  authProcessor?: DurableObjectNamespace;
}

function call(uid: string, options: Call = {}) {
  const { db, hops } = counting(base);
  const context: ApiContext = {
    request: new Request(`${origin}${options.path ?? "/api/v1/stores/x"}`, {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "Idempotency-Key": options.key ?? randomUUID(),
      },
      ...(options.body && { body: JSON.stringify(options.body) }),
    }),
    requestId: "manage-server-test",
    params: { storeId: store, ...options.params },
    database: db,
    sessionCookieName: "massage_note_session",
    trustedIdentity: { uid },
    deviceTime: { timezone: "UTC", now: deviceNow },
    authProcessor: options.authProcessor,
  };
  return { context, hops };
}

async function outcome(promise: Promise<Response>) {
  try {
    const response = await promise;
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  } catch (error) {
    if (error instanceof ApiHttpError) return { status: error.status, code: error.code };
    throw error;
  }
}

async function fenced<T>(run: () => Promise<T>) {
  await base.prepare("UPDATE application_write_control SET enabled = 0 WHERE id = 1").run();
  try {
    return await run();
  } finally {
    await base.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1").run();
  }
}

describe("scoped GETs read the scope and the data in one round trip", () => {
  it("lists catalog, members, join requests, commissions, audit, lost customers and AI conversations in one batch", async () => {
    const routes: [string, (context: ApiContext) => Promise<Response>, Call?][] = [
      ["catalog", listCatalog],
      ["members", listMembers],
      ["join requests", listJoinRequests],
      ["commissions", listMemberCommissions, { params: { membershipId: employeeMember } }],
      ["audit", listAuditLogs],
      [
        "lost customers",
        getLostCustomers,
        { path: `/api/v1/stores/x/lost-customers?businessDate=${today}` },
      ],
      ["AI conversations", listAiConversations],
    ];
    for (const [name, route, options] of routes) {
      const { context, hops } = call("owner", options);
      const result = await outcome(route(context));
      expect(result.status, name).toBe(200);
      expect(hops, name).toHaveLength(1);
      expect(hops[0], name).toMatch(/^batch\(/);
    }
    const { context } = call("owner", {
      path: `/api/v1/stores/x/lost-customers?businessDate=${today}`,
    });
    expect((await outcome(getLostCustomers(context))).body).toEqual([
      expect.objectContaining({ id: lostToday, businessDate: today }),
    ]);
    const catalog = await outcome(listCatalog(call("owner").context));
    expect(catalog.body).toMatchObject({
      serviceItems: [{ id: serviceItem, priceOptions: [{ durationMinutes: 60 }] }],
      addonItems: [],
      discountItems: [],
    });
  });

  it("keeps 401/403 before the 400 and the capability before the query", async () => {
    const lostPath = (query: string) => ({ path: `/api/v1/stores/x/lost-customers?${query}` });
    expect(
      await outcome(getLostCustomers(call("nobody", lostPath("businessDate=bad")).context)),
    ).toEqual({ status: 401, code: "ACCOUNT_NOT_INITIALIZED" });
    expect(
      await outcome(getLostCustomers(call("outsider", lostPath("businessDate=bad")).context)),
    ).toEqual({ status: 403, code: "ACTIVE_MEMBERSHIP_REQUIRED" });
    expect(
      await outcome(getLostCustomers(call("employee", lostPath("businessDate=bad")).context)),
    ).toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
    expect(
      await outcome(
        getLostCustomers(call("employee", lostPath("businessDate=2026-12-10")).context),
      ),
    ).toEqual({ status: 403, code: "LOST_CUSTOMER_HISTORY_FORBIDDEN" });
    expect(
      await outcome(
        listAuditLogs(call("employee", { path: "/api/v1/stores/x/audit?limit=bad" }).context),
      ),
    ).toEqual({ status: 403, code: "STORE_CAPABILITY_REQUIRED" });
    expect(
      await outcome(
        listAuditLogs(call("owner", { path: "/api/v1/stores/x/audit?limit=bad" }).context),
      ),
    ).toMatchObject({ status: 400 });
    expect(await outcome(listMembers(call("employee").context))).toEqual({
      status: 403,
      code: "STORE_CAPABILITY_REQUIRED",
    });
    expect(await outcome(listMembers(call("outsider").context))).toEqual({
      status: 403,
      code: "ACTIVE_MEMBERSHIP_REQUIRED",
    });
    expect(
      await outcome(listCatalog(call("owner", { params: { storeId: "bad" } }).context)),
    ).toMatchObject({ status: 400 });
    // The member ID is still validated before the session's account.
    expect(
      await outcome(
        listMemberCommissions(call("nobody", { params: { membershipId: "bad" } }).context),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await outcome(
        listMemberCommissions(call("owner", { params: { membershipId: randomUUID() } }).context),
      ),
    ).toEqual({ status: 404, code: "MEMBERSHIP_NOT_FOUND" });
    expect(
      await outcome(
        undoAuditLog(
          call("owner", { method: "POST", params: { auditLogId: randomUUID() } }).context,
        ),
      ),
    ).toEqual({ status: 404, code: "AUDIT_NOT_FOUND" });
  });

  it("reads GET /stores and GET /stores/:id with the account in one batch, in the old error order", async () => {
    const list = call("owner");
    expect(await outcome(listStores(list.context))).toMatchObject({
      status: 200,
      body: [{ id: ownerMember, role: "OWNER", store: { id: store } }],
    });
    expect(list.hops).toEqual(["batch(2)"]);
    const detail = call("owner");
    expect(await outcome(getStore(detail.context))).toMatchObject({
      status: 200,
      body: { id: store, ownerMembership: { id: ownerMember } },
    });
    // The account, the details and the store's realtime revision.
    expect(detail.hops).toEqual(["batch(3)"]);
    expect(await outcome(getStore(call("nobody", { params: { storeId: "bad" } }).context))).toEqual(
      { status: 401, code: "ACCOUNT_NOT_INITIALIZED" },
    );
    expect(
      await outcome(getStore(call("outsider", { params: { storeId: "bad" } }).context)),
    ).toMatchObject({ status: 400 });
    expect(await outcome(getStore(call("outsider").context))).toEqual({
      status: 403,
      code: "ACTIVE_MEMBERSHIP_REQUIRED",
    });
    expect(await outcome(listStores(call("nobody").context))).toEqual({
      status: 401,
      code: "ACCOUNT_NOT_INITIALIZED",
    });
  });
});

describe("writes read the write epoch with their first reads", () => {
  it("member edits judge the version conflict before the fence, in two round trips before the write", async () => {
    const conflict = await fenced(() =>
      outcome(
        updateMember(
          call("owner", {
            method: "PATCH",
            body: { version: 9, displayName: "Eve" },
            params: { membershipId: employeeMember },
          }).context,
        ),
      ),
    );
    expect(conflict).toMatchObject({ status: 409, code: "MEMBERSHIP_VERSION_CONFLICT" });
    const blocked = await fenced(() =>
      outcome(
        updateMember(
          call("owner", {
            method: "PATCH",
            body: { version: 1, displayName: "Eve" },
            params: { membershipId: employeeMember },
          }).context,
        ),
      ),
    );
    expect(blocked).toEqual({ status: 503, code: "UPDATE_FENCED" });
    const { context, hops } = call("owner", {
      method: "PATCH",
      body: { version: 1, displayName: "Eve" },
      params: { membershipId: employeeMember },
    });
    expect(await outcome(updateMember(context))).toMatchObject({
      status: 200,
      body: { displayName: "Eve", version: 2 },
    });
    expect(hops).toEqual([
      expect.stringContaining("SELECT u.id AS actorId"),
      "batch(5)",
      expect.stringMatching(/^batch\(/),
    ]);
  });

  it("creating an employee reads the epoch with the store policy and is fenced before the policy checks", async () => {
    expect(
      await fenced(() =>
        outcome(createEmployee(call("owner", { body: { name: "Fresh" } }).context)),
      ),
    ).toEqual({ status: 503, code: "UPDATE_FENCED" });
    const { context, hops } = call("owner", { body: { name: "Fresh" } });
    expect(await outcome(createEmployee(context))).toMatchObject({
      status: 201,
      body: { displayName: "Fresh" },
    });
    expect(hops).toEqual([
      expect.stringContaining("SELECT u.id AS actorId"),
      "batch(2)",
      expect.stringMatching(/^batch\(/),
    ]);
  });

  it("join request review judges the status/version before the fence", async () => {
    const params = { joinRequestId: joinRequest };
    expect(
      await fenced(() =>
        outcome(rejectJoinRequest(call("owner", { body: { version: 5 }, params }).context)),
      ),
    ).toMatchObject({ status: 409, code: "JOIN_REQUEST_VERSION_CONFLICT" });
    expect(
      await fenced(() =>
        outcome(rejectJoinRequest(call("owner", { body: { version: 1 }, params }).context)),
      ),
    ).toEqual({ status: 503, code: "UPDATE_FENCED" });
    const { context, hops } = call("owner", { body: { version: 1 }, params });
    expect(await outcome(rejectJoinRequest(context))).toMatchObject({
      status: 201,
      body: { status: "REJECTED", version: 2 },
    });
    expect(hops).toEqual([
      expect.stringContaining("SELECT u.id AS actorId"),
      "batch(5)",
      expect.stringMatching(/^batch\(/),
    ]);
  });

  it("profile, password and store creation read the account and the epoch in one batch", async () => {
    expect(
      await fenced(() =>
        outcome(
          updateProfile(call("employee", { method: "PATCH", body: { firstName: "" } }).context),
        ),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await fenced(() =>
        outcome(
          updateProfile(
            call("employee", { method: "PATCH", body: { firstName: "Eve", lastName: "E" } })
              .context,
          ),
        ),
      ),
    ).toEqual({ status: 503, code: "UPDATE_FENCED" });
    const profile = call("employee", {
      method: "PATCH",
      body: { firstName: "Eve", lastName: "E" },
    });
    expect(await outcome(updateProfile(profile.context))).toMatchObject({
      status: 200,
      body: { firstName: "Eve", lastName: "E" },
    });
    expect(profile.hops).toEqual([
      "batch(2)",
      expect.stringContaining("UPDATE users SET first_name"),
    ]);
    expect(
      await outcome(updateProfile(call("nobody", { method: "PATCH", body: {} }).context)),
    ).toEqual({ status: 401, code: "ACCOUNT_NOT_INITIALIZED" });

    // A wrong current password still wins over the fence.
    const authProcessor = {
      getByName: () => ({ fetch: async () => Response.json({ valid: false }) }),
    } as unknown as DurableObjectNamespace;
    expect(
      await fenced(() =>
        outcome(
          updatePassword(
            call("owner", {
              method: "PATCH",
              authProcessor,
              body: { currentPassword: "wrong-password", newPassword: "new-password" },
            }).context,
          ),
        ),
      ),
    ).toEqual({ status: 401, code: "INVALID_CURRENT_PASSWORD" });
    expect(
      await fenced(() =>
        outcome(
          updatePassword(
            call("no-password", { method: "PATCH", body: { newPassword: "new-password" } }).context,
          ),
        ),
      ),
    ).toEqual({ status: 503, code: "UPDATE_FENCED" });

    expect(
      await fenced(() =>
        outcome(
          createStore(
            call("outsider", {
              body: {
                name: "New",
                storeCode: "400002",
                timezone: "UTC",
                businessCutoffLocal: "22:00",
                globalCommissionBps: 6000,
              },
            }).context,
          ),
        ),
      ),
    ).toEqual({ status: 503, code: "UPDATE_FENCED" });
    const created = call("outsider", {
      body: {
        name: "New",
        storeCode: "400002",
        timezone: "UTC",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 6000,
      },
    });
    expect(await outcome(createStore(created.context))).toMatchObject({
      status: 201,
      body: { store: { storeCode: "400002" } },
    });
    expect(created.hops).toEqual(["batch(2)", "batch(7)"]);
  });

  it("work bot alias edits read the alias, the service option and the epoch together, in the old error order", async () => {
    const body = (extra: object) => ({
      alias: "foot",
      serviceItemId: serviceItem,
      durationMinutes: 60,
      isEnabled: true,
      version: 1,
      ...extra,
    });
    const missing = { params: { aliasId: randomUUID() } };
    expect(
      await fenced(() =>
        outcome(
          updateWorkBotAlias(
            call("owner", { method: "PATCH", body: body({ durationMinutes: 45 }), ...missing })
              .context,
          ),
        ),
      ),
    ).toMatchObject({ status: 404 });
    expect(
      await fenced(() =>
        outcome(
          updateWorkBotAlias(
            call("owner", {
              method: "PATCH",
              body: body({ durationMinutes: 45 }),
              params: { aliasId: alias },
            }).context,
          ),
        ),
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await fenced(() =>
        outcome(
          updateWorkBotAlias(
            call("owner", { method: "PATCH", body: body({}), params: { aliasId: alias } }).context,
          ),
        ),
      ),
    ).toEqual({ status: 503, code: "UPDATE_FENCED" });
    const { context, hops } = call("owner", {
      method: "PATCH",
      body: body({ alias: "feet" }),
      params: { aliasId: alias },
    });
    expect(await outcome(updateWorkBotAlias(context))).toMatchObject({
      status: 200,
      body: { alias: "feet", version: 2 },
    });
    expect(hops).toEqual([
      expect.stringContaining("SELECT u.id AS actorId"),
      "batch(3)",
      expect.stringMatching(/^batch\(/),
    ]);
    expect(
      await fenced(() =>
        outcome(
          deleteWorkBotAlias(
            call("owner", { method: "DELETE", body: { version: 2 }, ...missing }).context,
          ),
        ),
      ),
    ).toMatchObject({ status: 404 });
  });
});

describe("store commands skip or hoist the command version read", () => {
  it("lost-customer create and edit, with the closing lock read with the record", async () => {
    const create = call("employee", { body: { businessDate: today, occurredTime: "11:00" } });
    const created = await outcome(createLostCustomer(create.context));
    expect(created).toMatchObject({ status: 201, body: { businessDate: today, version: 1 } });
    // Scope, receipt and epoch, the closing pre-check, then the commit: no separate command-version read.
    expect(create.hops.some((hop) => hop.includes("command_versions"))).toBe(false);
    const id = (created.body as { id: string }).id;

    const edit = call("employee", {
      method: "PATCH",
      body: { version: 1, occurredTime: "12:00" },
      params: { id },
    });
    expect(await outcome(changeLostCustomer(edit.context))).toMatchObject({
      status: 200,
      body: { occurredTime: "12:00", version: 2 },
    });
    expect(edit.hops.filter((hop) => hop.includes("command_versions"))).toEqual([]);
    expect(edit.hops).toHaveLength(4);
    expect(
      await base
        .prepare("SELECT version FROM command_versions WHERE scope = ?")
        .bind(`lost-customer:${id}`)
        .first("version"),
    ).toBe(2);

    // A stale client version still conflicts; a second edit expecting the new version succeeds.
    expect(
      await outcome(
        changeLostCustomer(
          call("employee", {
            method: "PATCH",
            body: { version: 1, occurredTime: "13:00" },
            params: { id },
          }).context,
        ),
      ),
    ).toEqual({ status: 409, code: "LOST_CUSTOMER_VERSION_CONFLICT" });
    expect(
      await outcome(
        changeLostCustomer(
          call("employee", { method: "DELETE", body: { version: 2 }, params: { id } }).context,
        ),
      ),
    ).toMatchObject({ status: 200, body: { version: 3 } });

    expect(
      await outcome(
        changeLostCustomer(
          call("owner", {
            method: "PATCH",
            body: { version: 1, occurredTime: "12:00" },
            params: { id: randomUUID() },
          }).context,
        ),
      ),
    ).toEqual({ status: 404, code: "LOST_CUSTOMER_NOT_FOUND" });
    expect(
      await outcome(
        changeLostCustomer(
          call("owner", {
            method: "PATCH",
            body: { version: 1, occurredTime: "12:00" },
            params: { id: lostClosed },
          }).context,
        ),
      ),
    ).toEqual({ status: 409, code: "BUSINESS_DAY_CLOSED" });
    expect(
      await outcome(
        changeLostCustomer(
          call("employee", {
            method: "PATCH",
            body: { version: 9, occurredTime: "12:00" },
            params: { id: lostClosed },
          }).context,
        ),
      ),
    ).toEqual({ status: 409, code: "BUSINESS_DAY_CLOSED" });
    expect(
      await outcome(
        changeLostCustomer(
          call("employee", {
            method: "PATCH",
            body: { version: 9, occurredTime: "12:00" },
            params: { id: lostToday },
          }).context,
        ),
      ),
    ).toEqual({ status: 409, code: "LOST_CUSTOMER_VERSION_CONFLICT" });
  });

  it("catalog item create skips the version read and edits hoist it, keeping the version guard", async () => {
    const create = call("owner", {
      body: { type: "ADDON", name: "Hot stones", shortName: "Stones", amountCents: 1000 },
    });
    const created = await outcome(createCatalogItem(create.context));
    expect(created).toMatchObject({ status: 201, body: { name: "Hot stones", version: 1 } });
    expect(create.hops.some((hop) => hop.includes("command_versions"))).toBe(false);
    const itemId = (created.body as { id: string }).id;

    const update = call("owner", {
      method: "PATCH",
      body: { type: "ADDON", version: 1, name: "Warm stones" },
      params: { itemId },
    });
    expect(await outcome(updateCatalogItem(update.context))).toMatchObject({
      status: 200,
      body: { name: "Warm stones", version: 2 },
    });
    expect(update.hops.some((hop) => hop.includes("command_versions"))).toBe(false);
    expect(update.hops).toHaveLength(4);

    expect(
      await outcome(
        updateCatalogItem(
          call("owner", {
            method: "PATCH",
            body: { type: "ADDON", version: 1, name: "Stale" },
            params: { itemId },
          }).context,
        ),
      ),
    ).toMatchObject({ status: 409, code: "CATALOG_ITEM_VERSION_CONFLICT" });
    expect(
      await outcome(
        changeCatalogItemVisibility(
          call("owner", {
            method: "DELETE",
            body: { type: "ADDON", version: 2, reason: "Seasonal" },
            params: { itemId },
          }).context,
        ),
      ),
    ).toMatchObject({ status: 200, body: { version: 3 } });
    expect(
      await outcome(
        changeCatalogItemVisibility(
          call("owner", { method: "POST", body: { type: "ADDON", version: 3 }, params: { itemId } })
            .context,
        ),
      ),
    ).toMatchObject({ status: 201, body: { version: 4 } });
    expect(
      await base
        .prepare("SELECT version FROM command_versions WHERE scope = ?")
        .bind(`catalog-item:${itemId}`)
        .first("version"),
    ).toBe(4);
  });
});
