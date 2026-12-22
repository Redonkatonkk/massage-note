import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  hasStoreCapability,
  type StoreCapability,
  type StoreRole,
} from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, validate, type ApiContext } from "./api-http.mts";
import { accountDisabled, verifiedIdentity } from "./identity-d1.mts";
import type { FirebaseIdentity } from "./auth-processor.ts";

export const activeMembership = `u.status = 'ACTIVE' AND m.status = 'ACTIVE' AND m.deleted_at IS NULL
  AND s.status = 'ACTIVE' AND s.deleted_at IS NULL`;

export interface StoreScope {
  id: string;
  role: StoreRole;
  timezone: string;
  businessCutoffLocal: string;
  actorId: string;
  firebaseUid: string;
  storeId: string;
  /**
   * Set when the WeChat work bot acts for a bound member (NAS `WorkBotAccess`). `actorId` is then the membership ID, as
   * NAS passes it, the member may have no login account, and audit events record source `langbot` with no user.
   */
  workBotBindingId?: string;
  /**
   * Whether the member records work (`store_memberships.is_service_provider`), read from the same membership row as the
   * scope. A pre-check only: commands that depend on it still re-read and re-assert it in their own batch.
   */
  isServiceProvider?: boolean;
}

export function activeMembershipRequired(): never {
  throw new ApiHttpError(403, "ACTIVE_MEMBERSHIP_REQUIRED", "你不是这家店的在职成员");
}

// The binding grants the member's role only after a manager verified the WeChat identity; otherwise employee rights.
const workBotScopeSql = `
    SELECT m.id, CASE WHEN b.verified_at IS NULL THEN 'EMPLOYEE' ELSE m.role END AS role,
      s.timezone, s.business_cutoff_local AS businessCutoffLocal, m.is_service_provider AS isServiceProvider
    FROM work_bot_member_bindings b JOIN work_bot_group_bindings g ON g.id = b.group_binding_id
    JOIN store_memberships m ON m.id = b.membership_id JOIN stores s ON s.id = g.store_id
    WHERE b.id = ? AND s.id = ? AND m.id = ? AND m.store_id = s.id AND m.status = 'ACTIVE' AND m.deleted_at IS NULL
      AND s.status = 'ACTIVE' AND s.deleted_at IS NULL
      AND (m.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.status = 'ACTIVE'))
  `;

async function workBotScope(context: ApiContext): Promise<StoreScope> {
  const bot = context.trustedWorkBot!;
  const storeId = validate(uuidSchema.safeParse(context.params.storeId));
  if (storeId !== bot.storeId) activeMembershipRequired();
  const row = await context.database
    .prepare(workBotScopeSql)
    .bind(bot.bindingId, storeId, bot.membershipId)
    .first<
      Omit<StoreScope, "actorId" | "firebaseUid" | "storeId" | "isServiceProvider"> & {
        isServiceProvider: number;
      }
    >();
  if (!row) throw new ApiHttpError(403, "ACTIVE_MEMBERSHIP_REQUIRED", "微信绑定已失效，请重新绑定");
  const { isServiceProvider, ...membership } = row;
  return {
    ...membership,
    actorId: row.id,
    firebaseUid: "",
    storeId,
    workBotBindingId: bot.bindingId,
    isServiceProvider: isServiceProvider === 1,
  };
}

/**
 * The signed-in account and its active membership of the requested store in one statement (one D1 round trip). The user
 * row always comes back when the account exists; the membership columns are NULL unless `activeMembership` holds for the
 * requested store. `users.firebase_uid` and `(store_id, user_id)` are unique, so there is at most one row.
 */
const storeActorSql = `
    SELECT u.id AS actorId, u.firebase_uid AS firebaseUid, u.status AS userStatus,
      a.id, a.role, a.isServiceProvider, a.timezone, a.businessCutoffLocal
    FROM users u LEFT JOIN (
      SELECT m.user_id AS userId, m.id, m.role, m.is_service_provider AS isServiceProvider,
        s.timezone, s.business_cutoff_local AS businessCutoffLocal
      FROM store_memberships m JOIN users u ON u.id = m.user_id JOIN stores s ON s.id = m.store_id
      WHERE s.id = ?1 AND u.firebase_uid = ?2 AND ${activeMembership}
    ) a ON a.userId = u.id
    WHERE u.firebase_uid = ?2
  `;

interface StoreActorRow {
  actorId: string;
  firebaseUid: string;
  userStatus: string;
  id: string | null;
  role: StoreRole | null;
  isServiceProvider: number | null;
  timezone: string | null;
  businessCutoffLocal: string | null;
}

/** The signed-in account, checked; its store membership is judged only when `scope()` is called. */
export interface StoreActor {
  /** `users.id` */
  actorId: string;
  firebaseUid: string;
  /**
   * Validates `params.storeId` (400 VALIDATION_FAILED) and then the membership (403 ACTIVE_MEMBERSHIP_REQUIRED), and
   * returns the same `StoreScope` `currentStoreScope` returns. Pure; it reads nothing more from D1.
   */
  scope(): StoreScope;
}

function storeActorStatement(database: D1Database, storeId: string, uid: string) {
  // A non-UUID store ID binds harmlessly: it matches no membership, and `scope()` rejects it before the verdict is used.
  return database.prepare(storeActorSql).bind(storeId, uid);
}

function storeActorFrom(context: ApiContext, row: StoreActorRow | null | undefined): StoreActor {
  // The same order as `currentUser`: an account that does not exist, then a disabled account.
  if (!row) throw new ApiHttpError(401, "ACCOUNT_NOT_INITIALIZED", "账号资料尚未建立，请重新登录");
  if (row.userStatus === "DISABLED") accountDisabled();
  return {
    actorId: row.actorId,
    firebaseUid: row.firebaseUid,
    scope() {
      const storeId = validate(uuidSchema.safeParse(context.params.storeId));
      if (
        row.id === null ||
        row.role === null ||
        row.timezone === null ||
        row.businessCutoffLocal === null
      )
        activeMembershipRequired();
      return {
        id: row.id,
        role: row.role,
        timezone: row.timezone,
        businessCutoffLocal: row.businessCutoffLocal,
        actorId: row.actorId,
        firebaseUid: row.firebaseUid,
        storeId,
        isServiceProvider: row.isServiceProvider === 1,
      };
    },
  };
}

/**
 * Verifies the session (unless `verified` is given) and reads the account together with its membership of
 * `params.storeId` in one D1 statement. Throws 401 ACCOUNT_NOT_INITIALIZED and 403 ACCOUNT_DISABLED at once; the store
 * ID and membership verdicts wait for `scope()`. Routes whose NAS twin validates parameters between the account check
 * and the membership check call this, run their validations, then call `scope()`. Never takes the work-bot path.
 */
export async function loadStoreActor(
  context: ApiContext,
  verified?: FirebaseIdentity,
): Promise<StoreActor> {
  const identity = verified ?? (await verifiedIdentity(context));
  const row = await storeActorStatement(
    context.database,
    context.params.storeId ?? "",
    identity.uid,
  ).first<StoreActorRow>();
  return storeActorFrom(context, row);
}

/**
 * Error precedence (as NAS): session, 401 ACCOUNT_NOT_INITIALIZED, 403 ACCOUNT_DISABLED, 400 store ID,
 * 403 ACTIVE_MEMBERSHIP_REQUIRED. One D1 round trip after the session check.
 */
export async function currentStoreScope(
  context: ApiContext,
  verified?: FirebaseIdentity,
): Promise<StoreScope> {
  if (context.trustedWorkBot && !verified) return workBotScope(context);
  return (await loadStoreActor(context, verified)).scope();
}

function requireCapability(scope: StoreScope, capability: StoreCapability | undefined) {
  if (capability && !hasStoreCapability(scope.role, capability)) {
    throw new ApiHttpError(403, "STORE_CAPABILITY_REQUIRED", "你没有执行此操作的权限");
  }
}

/** The store ID and the account the data statements of `readInStoreScope` may bind. */
export interface ScopedReadBinding {
  /** `params.storeId`, already a valid UUID. */
  storeId: string;
  /**
   * The session's Firebase UID. Bind it through `storeActorIdSql` where a statement needs `users.id`. Under the work
   * bot it is "" (the member may have no account), so such a statement matches nothing, exactly as binding the work
   * bot's `actorId` (a membership ID) to `user_id` matched nothing before.
   */
  firebaseUid: string;
  /**
   * A subquery (with its bind values) that yields the scope's own membership as at most one row `(id, role, store_id)`,
   * read in the batch's snapshot, for data statements that depend on the role or the member before the scope is known.
   * For a session it applies exactly the membership condition of the scope statement, so the row it yields is the
   * membership `scope()` returns from the same transaction; under the work bot it is the bound member, which the
   * batch's `confirmStoreScope` checks.
   */
  membership: { sql: string; args: unknown[] };
}

const sessionMembershipSql = `SELECT m.id, m.role, m.store_id FROM store_memberships m JOIN users u ON u.id = m.user_id
      JOIN stores s ON s.id = m.store_id WHERE s.id = ? AND u.firebase_uid = ? AND ${activeMembership}`;

/**
 * Optional response header: the store's realtime revision (`realtime_store_heads`, 0 before its first event) read in
 * the same D1 transaction as the response data, or before it, so it is never ahead of what the body reflects. Sent only
 * on 2xx store reads by the Worker; NAS omits it and the client then falls back to its full resync.
 */
export const storeRevisionHeader = "X-Massage-Store-Revision";

/** The realtime revision statement behind `storeRevisionHeader`; bind it only to a store ID already validated. */
export function storeRevisionStatement(database: D1Database, storeId: string) {
  return database
    .prepare(
      "SELECT COALESCE((SELECT revision FROM realtime_store_heads WHERE store_id = ?), 0) AS revision",
    )
    .bind(storeId);
}

export function storeRevisionFrom(result: D1Result<Record<string, unknown>> | undefined): number {
  const revision = result?.results[0]?.revision;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0)
    throw new Error("Unreadable store revision");
  return revision;
}

/** The response headers for a revision read with the data; none when no revision was read. */
export function storeRevisionHeaders(
  revision: number | undefined,
): Record<string, string> | undefined {
  return revision === undefined ? undefined : { [storeRevisionHeader]: String(revision) };
}

/** `users.id` of the account in `ScopedReadBinding.firebaseUid`, for statements built before the scope is known. */
export const storeActorIdSql = "(SELECT id FROM users WHERE firebase_uid = ?)";

export interface ScopedReadOptions<T> {
  /** Checked after the membership: 403 STORE_CAPABILITY_REQUIRED. */
  capability?: StoreCapability;
  /**
   * Parses and validates the request (query string, route parameters) before any SQL is built. It must be pure (no I/O).
   * Its error (normally 400) is raised only after every scope and capability check passed, as when it ran after them.
   */
  input?: () => T;
  /** An identity the caller already verified; as for `currentStoreScope`, it also bypasses the work-bot path. */
  verified?: FirebaseIdentity;
  /**
   * Also reads the store's realtime revision (`storeRevisionStatement`) in the same batch as the data, returned as
   * `revision` for `storeRevisionHeaders`. Only with a valid store ID and input, like the data statements.
   */
  revision?: boolean;
}

/**
 * A store-scoped read in one D1 round trip after the session check: the account and membership statement and the
 * route's data statements run in one `db.batch` (one transaction), so the membership row is from the same snapshot as
 * the data and no `confirmStoreScope` is needed. The data is returned only after every check passed, in this order:
 * session, 401 ACCOUNT_NOT_INITIALIZED, 403 ACCOUNT_DISABLED, 400 store ID, 403 ACTIVE_MEMBERSHIP_REQUIRED,
 * 403 STORE_CAPABILITY_REQUIRED, then the `input` error. When the store ID or the input is invalid, only the account
 * statement runs, so those 401/403 errors still win over the 400. Checks that need the scope (role-dependent filters,
 * the store time zone) run in the route after this returns. The work bot keeps its own scope read followed by
 * `confirmStoreScope` in the data batch.
 *
 * `results` holds the data statements' results in order.
 */
export async function readInStoreScope<T = undefined>(
  context: ApiContext,
  options: ScopedReadOptions<T>,
  statements: (binding: ScopedReadBinding, input: T) => D1PreparedStatement[],
): Promise<{
  scope: StoreScope;
  input: T;
  results: D1Result<Record<string, unknown>>[];
  revision: number | undefined;
}> {
  const { database } = context;
  // The revision statement goes last, so `results` keeps the data statements' order.
  const withRevision = (storeId: string, data: D1PreparedStatement[]) =>
    options.revision ? [...data, storeRevisionStatement(database, storeId)] : data;
  const split = (results: D1Result<Record<string, unknown>>[]) =>
    options.revision
      ? { results: results.slice(0, -1), revision: storeRevisionFrom(results.at(-1)) }
      : { results, revision: undefined };
  if (context.trustedWorkBot && !options.verified) {
    const scope = await workBotScope(context);
    requireCapability(scope, options.capability);
    const input = options.input ? options.input() : (undefined as T);
    const membership = {
      sql: "SELECT ? AS id, ? AS role, ? AS store_id",
      args: [scope.id, scope.role, scope.storeId],
    };
    const [confirmed, ...results] = await database.batch<Record<string, unknown>>([
      confirmStoreScope(database, scope),
      ...withRevision(
        scope.storeId,
        statements({ storeId: scope.storeId, firebaseUid: "", membership }, input),
      ),
    ]);
    if (!confirmed?.results.length) activeMembershipRequired();
    return { scope, input, ...split(results) };
  }
  const identity = options.verified ?? (await verifiedIdentity(context));
  const storeId = context.params.storeId ?? "";
  let parsed: { input: T } | { error: unknown };
  try {
    parsed = { input: options.input ? options.input() : (undefined as T) };
  } catch (error) {
    parsed = { error };
  }
  const membership = { sql: sessionMembershipSql, args: [storeId, identity.uid] };
  const data =
    "input" in parsed && uuidSchema.safeParse(storeId).success
      ? withRevision(
          storeId,
          statements({ storeId, firebaseUid: identity.uid, membership }, parsed.input),
        )
      : [];
  const [account, ...results] = await database.batch<Record<string, unknown>>([
    storeActorStatement(database, storeId, identity.uid),
    ...data,
  ]);
  const scope = storeActorFrom(context, account?.results[0] as StoreActorRow | undefined).scope();
  requireCapability(scope, options.capability);
  if ("error" in parsed) throw parsed.error;
  return { scope, input: parsed.input, ...split(results) };
}

const confirmStoreScopeSql = `
    SELECT 1 FROM store_memberships m JOIN users u ON u.id = m.user_id JOIN stores s ON s.id = m.store_id
    WHERE s.id = ? AND m.id = ? AND u.id = ? AND u.firebase_uid = ? AND m.role = ? AND ${activeMembership}
  `;

const confirmWorkBotScopeSql = `SELECT 1 FROM (${workBotScopeSql}) WHERE role = ?`;

export function confirmStoreScope(database: D1Database, scope: StoreScope) {
  if (scope.workBotBindingId) {
    return database
      .prepare(confirmWorkBotScopeSql)
      .bind(scope.workBotBindingId, scope.storeId, scope.id, scope.role);
  }
  return database
    .prepare(confirmStoreScopeSql)
    .bind(scope.storeId, scope.id, scope.actorId, scope.firebaseUid, scope.role);
}

export function assertStoreScope(database: D1Database, scope: StoreScope) {
  if (scope.workBotBindingId) {
    return database
      .prepare(
        `INSERT INTO command_preconditions (kind, ok) VALUES ('membership', EXISTS (${confirmWorkBotScopeSql}))`,
      )
      .bind(scope.workBotBindingId, scope.storeId, scope.id, scope.role);
  }
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('membership', EXISTS (${confirmStoreScopeSql}))`,
    )
    .bind(scope.storeId, scope.id, scope.actorId, scope.firebaseUid, scope.role);
}

export async function requireStoreCapability(context: ApiContext, capability: StoreCapability) {
  const scope = await currentStoreScope(context);
  requireCapability(scope, capability);
  return scope;
}
