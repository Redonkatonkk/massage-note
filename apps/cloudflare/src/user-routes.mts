import {
  deleteAccountSchema,
  updatePasswordSchema,
  updateProfileSchema,
} from "../../../packages/contracts/src/user.ts";
import {
  ApiHttpError,
  apiResponse,
  nativeClient,
  readForm,
  validate,
  type ApiContext,
} from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { processAuth } from "./auth-processor.ts";
import {
  accountDisabled,
  assertWriteEpoch,
  comparePassword,
  epochFrom,
  epochPrecondition,
  epochStatement,
  hashPassword,
  verifiedIdentity,
  writeFence,
  type D1User,
} from "./identity-d1.mts";
import { membershipSnapshot, type MembershipRow as StoreMembershipRow } from "./membership-d1.mts";
import { assertOneChanged } from "./store-command.mts";
import type { StoreScope } from "./store-scope.mts";

interface Profile {
  id: string;
  phoneE164: string;
  firstName: string | null;
  lastName: string | null;
  status: D1User["status"];
}

interface MembershipRow {
  id: string;
  role: string;
  displayName: string;
  isServiceProvider: number;
  storeId: string;
  storeCode: string;
  storeName: string;
  timezone: string;
  businessCutoffLocal: string;
  storeStatus: string;
}

const profileFields =
  "id, phone_e164 AS phoneE164, first_name AS firstName, last_name AS lastName, status";
const accountFields = `id, firebase_uid AS firebaseUid, phone_e164 AS phoneE164, password_hash AS passwordHash,
  first_name AS firstName, last_name AS lastName, status`;

/** The signed-in account's row (the same columns `currentUser` reads), to run in a caller's own `db.batch`. */
export function accountStatement(database: D1Database, firebaseUid: string) {
  return database
    .prepare(`SELECT ${accountFields} FROM users WHERE firebase_uid = ?`)
    .bind(firebaseUid);
}

/** The account from an `accountStatement` result, with `currentUser`'s 401 ACCOUNT_NOT_INITIALIZED and 403 ACCOUNT_DISABLED. */
export function accountFrom(result: D1Result | undefined): D1User {
  const user = result?.results[0] as D1User | undefined;
  if (!user) throw new ApiHttpError(401, "ACCOUNT_NOT_INITIALIZED", "账号资料尚未建立，请重新登录");
  if (user.status === "DISABLED") accountDisabled();
  return user;
}

/**
 * `currentUser` with the write epoch read in the same batch (one D1 round trip). The account errors are raised at once;
 * `epoch()` raises 503 UPDATE_FENCED only when the caller reaches the point where it used to call `writeEpoch`.
 */
export async function currentUserForWrite(context: ApiContext) {
  const identity = await verifiedIdentity(context);
  const { database } = context;
  const [account, epochRows] = await database.batch([
    accountStatement(database, identity.uid),
    epochStatement(database),
  ]);
  return { user: accountFrom(account), epoch: () => epochFrom(epochRows!) };
}

export async function me(context: ApiContext) {
  const identity = await verifiedIdentity(context);
  const { database } = context;
  const [profiles, memberships] = await database.batch<Profile | MembershipRow>([
    database
      .prepare(
        `SELECT ${profileFields}, password_hash AS passwordHash FROM users WHERE firebase_uid = ?`,
      )
      .bind(identity.uid),
    database
      .prepare(
        `
      SELECT m.id, m.role, m.display_name AS displayName, m.is_service_provider AS isServiceProvider,
        s.id AS storeId, s.store_code AS storeCode, s.name AS storeName, s.timezone,
        s.business_cutoff_local AS businessCutoffLocal, s.status AS storeStatus
      FROM users u JOIN store_memberships m ON m.user_id = u.id JOIN stores s ON m.store_id = s.id
      WHERE u.firebase_uid = ? AND u.status = 'ACTIVE' AND m.status = 'ACTIVE' AND m.deleted_at IS NULL
        AND s.status = 'ACTIVE' AND s.deleted_at IS NULL
      ORDER BY m.joined_at, m.id
    `,
      )
      .bind(identity.uid),
  ]);
  const result = profiles?.results[0] as (Profile & { passwordHash?: string | null }) | undefined;
  if (!result)
    throw new ApiHttpError(401, "ACCOUNT_NOT_INITIALIZED", "账号资料尚未建立，请重新登录");
  if (result.status === "DISABLED") accountDisabled();
  const { passwordHash, ...profile } = result;
  const rows = (memberships?.results ?? []) as MembershipRow[];
  const accessible = rows.map((row) => ({
    id: row.id,
    role: row.role,
    displayName: row.displayName,
    isServiceProvider: Boolean(row.isServiceProvider),
    store: {
      id: row.storeId,
      storeCode: row.storeCode,
      name: row.storeName,
      timezone: row.timezone,
      businessCutoffLocal: row.businessCutoffLocal,
      status: row.storeStatus,
    },
  }));
  return apiResponse(
    {
      ...profile,
      memberships: accessible,
      hasPassword: Boolean(passwordHash),
      needsProfile: !profile.firstName || !profile.lastName,
    },
    200,
  );
}

export async function updateProfile(context: ApiContext) {
  const { user, epoch: readEpoch } = await currentUserForWrite(context);
  const input = validate(updateProfileSchema.safeParse(await readForm(context.request)));
  const epoch = readEpoch();
  const profile = await context.database
    .prepare(
      `
    UPDATE users SET first_name = ?, last_name = ?, updated_at = ?
    WHERE id = ? AND firebase_uid = ? AND status = 'ACTIVE' AND ${writeFence}
    RETURNING ${profileFields}, updated_at AS updatedAt
  `,
    )
    .bind(
      input.firstName,
      input.lastName,
      new Date().toISOString(),
      user.id,
      user.firebaseUid,
      epoch,
    )
    .first<Profile & { updatedAt: string }>();
  if (!profile) {
    await assertWriteEpoch(context.database, epoch);
    throw new ApiHttpError(401, "INVALID_SESSION", "登录已过期，请重新登录");
  }
  return apiResponse(profile, 200);
}

export async function updatePassword(context: ApiContext) {
  const { user, epoch: readEpoch } = await currentUserForWrite(context);
  const input = validate(updatePasswordSchema.safeParse(await readForm(context.request)));
  if (
    user.passwordHash &&
    (!input.currentPassword ||
      !(await comparePassword(context, input.currentPassword, user.passwordHash)))
  ) {
    throw new ApiHttpError(401, "INVALID_CURRENT_PASSWORD", "当前密码不正确");
  }
  const epoch = readEpoch();
  const digest = await hashPassword(context, input.newPassword);
  const result = await context.database
    .prepare(
      `
    UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND firebase_uid = ? AND status = 'ACTIVE'
      AND password_hash IS ? AND ${writeFence}
  `,
    )
    .bind(digest, new Date().toISOString(), user.id, user.firebaseUid, user.passwordHash, epoch)
    .run();
  if (result.meta.changes !== 1) {
    await assertWriteEpoch(context.database, epoch);
    throw new ApiHttpError(409, "PASSWORD_CHANGED", "密码已被修改，请使用最新密码重试");
  }
  return apiResponse({ hasPassword: true }, 200);
}

/** Active stores the account (bound by user ID) still owns; `DELETE /me` refuses while there is one. */
const ownedStores = `FROM store_memberships m JOIN stores s ON s.id = m.store_id
  WHERE m.user_id = ? AND m.role = 'OWNER' AND m.status = 'ACTIVE' AND s.status = 'ACTIVE' AND s.deleted_at IS NULL`;

export const accountDeletedReason = "ACCOUNT_DELETED";

/**
 * `DELETE /me`: removes the login identity and personal data while every store keeps its history. In one D1 batch (one
 * transaction behind the write fence): each active membership is deactivated as `deactivateMember` would, with one
 * `membership.deactivated` audit per store; every membership of the account is unlinked from it; the account's AI
 * previews, data import previews and pending join requests are deleted; and the `users` row becomes a tombstone that
 * frees the phone number and the Firebase uid. AI conversations and their query logs stay: D1 keeps `ai_query_logs`
 * immutable (0003_business_guards) and they now name only the tombstone. After the commit the Firebase account is
 * revoked and deleted; a failure there is only logged, because D1 no longer holds that uid.
 */
export async function deleteAccount(context: ApiContext) {
  const identity = await verifiedIdentity(context);
  const { database } = context;
  const body = await readForm(context.request);
  for (let attempt = 0; attempt < 2; attempt++) {
    const [account, epochRows, owned, active] = await database.batch<Record<string, unknown>>([
      accountStatement(database, identity.uid),
      epochStatement(database),
      database
        .prepare(
          `SELECT s.id, s.name, s.version ${ownedStores.replace("m.user_id = ?", "m.user_id = (SELECT id FROM users WHERE firebase_uid = ?)")}
        ORDER BY s.name, s.id`,
        )
        .bind(identity.uid),
      database
        .prepare(
          `SELECT m.* FROM store_memberships m JOIN users u ON u.id = m.user_id
        WHERE u.firebase_uid = ? AND m.status = 'ACTIVE' ORDER BY m.store_id, m.id`,
        )
        .bind(identity.uid),
    ]);
    // Like NAS: the session guard (401/403) answers before the body is validated, and the body before the owner check.
    const user = accountFrom(account);
    validate(deleteAccountSchema.safeParse(body));
    const stores = owned!.results as { id: string; name: string; version: number }[];
    if (stores.length) {
      throw new ApiHttpError(
        409,
        "ACCOUNT_OWNS_STORE",
        "你还是店主，请先转移店主或删除店铺",
        undefined,
        { stores },
      );
    }
    const epoch = epochFrom(epochRows!);
    const memberships = active!.results as StoreMembershipRow[];
    const now = new Date().toISOString();
    const deactivations = memberships.flatMap((member) => {
      // The audit names the member as its own actor, in its own store.
      const scope = {
        id: member.id,
        storeId: member.store_id as string,
        actorId: user.id,
      } as StoreScope;
      const after = {
        ...member,
        status: "INACTIVE",
        left_at: now,
        deleted_by: user.id,
        delete_reason: accountDeletedReason,
        user_id: null,
        closing_delivery_enabled: 0,
        closing_delivery_phone_e164: null,
        version: member.version + 1,
      };
      return [
        database
          .prepare(
            `UPDATE store_memberships SET status = 'INACTIVE', left_at = ?, deleted_by = ?, delete_reason = ?,
          user_id = NULL, closing_delivery_enabled = 0, closing_delivery_phone_e164 = NULL, version = version + 1, updated_at = ?
          WHERE id = ? AND user_id = ? AND status = 'ACTIVE' AND version = ?`,
          )
          .bind(now, user.id, accountDeletedReason, now, member.id, user.id, member.version),
        assertOneChanged(database),
        ...auditMutation(context, scope, {
          action: "membership.deactivated",
          entityType: "store_membership",
          entityId: member.id,
          businessDate: null,
          now,
          before: membershipSnapshot(member),
          after: membershipSnapshot(after),
          reason: accountDeletedReason,
        }).statements,
      ];
    });
    try {
      await database.batch([
        epochPrecondition(database, epoch),
        // Nothing the reads relied on may have changed: no store became owned and no membership became active.
        database
          .prepare(
            `INSERT INTO command_preconditions (kind, ok) VALUES ('version', NOT EXISTS (SELECT 1 ${ownedStores})
          AND (SELECT COUNT(*) FROM store_memberships WHERE user_id = ? AND status = 'ACTIVE') = ?)`,
          )
          .bind(user.id, user.id, memberships.length),
        ...deactivations,
        database
          .prepare(
            `UPDATE store_memberships SET user_id = NULL, closing_delivery_enabled = 0, closing_delivery_phone_e164 = NULL,
          version = version + 1, updated_at = ? WHERE user_id = ?`,
          )
          .bind(now, user.id),
        database.prepare("DELETE FROM ai_change_previews WHERE user_id = ?").bind(user.id),
        database.prepare("DELETE FROM store_data_import_previews WHERE user_id = ?").bind(user.id),
        database
          .prepare("DELETE FROM store_join_requests WHERE user_id = ? AND status = 'PENDING'")
          .bind(user.id),
        database
          .prepare(
            `INSERT INTO realtime_user_revocations (user_id, revoked_at_seconds) VALUES (?, ?)
          ON CONFLICT (user_id) DO UPDATE SET revoked_at_seconds = MAX(revoked_at_seconds, excluded.revoked_at_seconds)`,
          )
          .bind(user.id, Math.floor(Date.now() / 1000)),
        database
          .prepare(
            `UPDATE users SET firebase_uid = 'deleted:' || id, phone_e164 = 'deleted:' || id, first_name = NULL,
          last_name = NULL, password_hash = NULL, status = 'DISABLED', updated_at = ? WHERE id = ? AND firebase_uid = ? AND status = 'ACTIVE'`,
          )
          .bind(now, user.id, user.firebaseUid),
        assertOneChanged(database),
      ]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("MASSAGE_NOTE_WRITE_FENCED"))
        throw new ApiHttpError(503, "UPDATE_FENCED", "系统正在暂停写入，请稍后重试");
      if (message.includes("MASSAGE_NOTE_VERSION_CHANGED")) continue;
      throw error;
    }
    try {
      await processAuth(context.authProcessor, "delete-user", user.firebaseUid);
    } catch (error) {
      // Never the phone number or uid: the request ID finds the request, and D1 no longer holds the account.
      console.warn(
        `Firebase account deletion failed after DELETE /me, request ${context.requestId}`,
        error instanceof ApiHttpError ? error.code : "UNKNOWN",
      );
    }
    for (const storeId of new Set(memberships.map((member) => member.store_id as string)))
      context.notifyStore?.(storeId);
    const headers = nativeClient(context.request)
      ? undefined
      : {
          "Set-Cookie": `${context.sessionCookieName}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; HttpOnly; SameSite=Lax`,
        };
    return apiResponse({ deleted: true }, 200, headers);
  }
  throw new ApiHttpError(409, "ACCOUNT_CHANGED", "账号资料已被修改，请刷新后重试");
}
