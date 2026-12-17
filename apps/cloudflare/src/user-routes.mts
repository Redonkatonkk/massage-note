import { updatePasswordSchema, updateProfileSchema } from "../../../packages/contracts/src/user.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import {
  accountDisabled, assertWriteEpoch, comparePassword, epochFrom, epochStatement, hashPassword, verifiedIdentity, writeFence, type D1User,
} from "./identity-d1.mts";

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

const profileFields = "id, phone_e164 AS phoneE164, first_name AS firstName, last_name AS lastName, status";
const accountFields = `id, firebase_uid AS firebaseUid, phone_e164 AS phoneE164, password_hash AS passwordHash,
  first_name AS firstName, last_name AS lastName, status`;

/** The signed-in account's row (the same columns `currentUser` reads), to run in a caller's own `db.batch`. */
export function accountStatement(database: D1Database, firebaseUid: string) {
  return database.prepare(`SELECT ${accountFields} FROM users WHERE firebase_uid = ?`).bind(firebaseUid);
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
  const [account, epochRows] = await database.batch([accountStatement(database, identity.uid), epochStatement(database)]);
  return { user: accountFrom(account), epoch: () => epochFrom(epochRows!) };
}

export async function me(context: ApiContext) {
  const identity = await verifiedIdentity(context);
  const { database } = context;
  const [profiles, memberships] = await database.batch<Profile | MembershipRow>([
    database.prepare(`SELECT ${profileFields}, password_hash AS passwordHash FROM users WHERE firebase_uid = ?`).bind(identity.uid),
    database.prepare(`
      SELECT m.id, m.role, m.display_name AS displayName, m.is_service_provider AS isServiceProvider,
        s.id AS storeId, s.store_code AS storeCode, s.name AS storeName, s.timezone,
        s.business_cutoff_local AS businessCutoffLocal, s.status AS storeStatus
      FROM users u JOIN store_memberships m ON m.user_id = u.id JOIN stores s ON m.store_id = s.id
      WHERE u.firebase_uid = ? AND u.status = 'ACTIVE' AND m.status = 'ACTIVE' AND m.deleted_at IS NULL
        AND s.status = 'ACTIVE' AND s.deleted_at IS NULL
      ORDER BY m.joined_at, m.id
    `).bind(identity.uid),
  ]);
  const result = profiles?.results[0] as (Profile & { passwordHash?: string | null }) | undefined;
  if (!result) throw new ApiHttpError(401, "ACCOUNT_NOT_INITIALIZED", "账号资料尚未建立，请重新登录");
  if (result.status === "DISABLED") accountDisabled();
  const { passwordHash, ...profile } = result;
  const rows = (memberships?.results ?? []) as MembershipRow[];
  const accessible = rows.map(row => ({
    id: row.id, role: row.role, displayName: row.displayName, isServiceProvider: Boolean(row.isServiceProvider),
    store: { id: row.storeId, storeCode: row.storeCode, name: row.storeName, timezone: row.timezone, businessCutoffLocal: row.businessCutoffLocal, status: row.storeStatus },
  }));
  return apiResponse({ ...profile, memberships: accessible, hasPassword: Boolean(passwordHash), needsProfile: !profile.firstName || !profile.lastName }, 200);
}

export async function updateProfile(context: ApiContext) {
  const { user, epoch: readEpoch } = await currentUserForWrite(context);
  const input = validate(updateProfileSchema.safeParse(await readForm(context.request)));
  const epoch = readEpoch();
  const profile = await context.database.prepare(`
    UPDATE users SET first_name = ?, last_name = ?, updated_at = ?
    WHERE id = ? AND firebase_uid = ? AND status = 'ACTIVE' AND ${writeFence}
    RETURNING ${profileFields}, updated_at AS updatedAt
  `).bind(input.firstName, input.lastName, new Date().toISOString(), user.id, user.firebaseUid, epoch).first<Profile & { updatedAt: string }>();
  if (!profile) {
    await assertWriteEpoch(context.database, epoch);
    throw new ApiHttpError(401, "INVALID_SESSION", "登录已过期，请重新登录");
  }
  return apiResponse(profile, 200);
}

export async function updatePassword(context: ApiContext) {
  const { user, epoch: readEpoch } = await currentUserForWrite(context);
  const input = validate(updatePasswordSchema.safeParse(await readForm(context.request)));
  if (user.passwordHash && (!input.currentPassword || !(await comparePassword(context, input.currentPassword, user.passwordHash)))) {
    throw new ApiHttpError(401, "INVALID_CURRENT_PASSWORD", "当前密码不正确");
  }
  const epoch = readEpoch();
  const digest = await hashPassword(context, input.newPassword);
  const result = await context.database.prepare(`
    UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND firebase_uid = ? AND status = 'ACTIVE'
      AND password_hash IS ? AND ${writeFence}
  `).bind(digest, new Date().toISOString(), user.id, user.firebaseUid, user.passwordHash, epoch).run();
  if (result.meta.changes !== 1) {
    await assertWriteEpoch(context.database, epoch);
    throw new ApiHttpError(409, "PASSWORD_CHANGED", "密码已被修改，请使用最新密码重试");
  }
  return apiResponse({ hasPassword: true }, 200);
}
