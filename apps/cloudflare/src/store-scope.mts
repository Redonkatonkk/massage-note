import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { hasStoreCapability, type StoreCapability, type StoreRole } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, validate, type ApiContext } from "./api-http.mts";
import { currentUser } from "./identity-d1.mts";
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
}

export function activeMembershipRequired(): never {
  throw new ApiHttpError(403, "ACTIVE_MEMBERSHIP_REQUIRED", "你不是这家店的在职成员");
}

// The binding grants the member's role only after a manager verified the WeChat identity; otherwise employee rights.
const workBotScopeSql = `
    SELECT m.id, CASE WHEN b.verified_at IS NULL THEN 'EMPLOYEE' ELSE m.role END AS role,
      s.timezone, s.business_cutoff_local AS businessCutoffLocal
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
  const row = await context.database.prepare(workBotScopeSql).bind(bot.bindingId, storeId, bot.membershipId)
    .first<Omit<StoreScope, "actorId" | "firebaseUid" | "storeId">>();
  if (!row) throw new ApiHttpError(403, "ACTIVE_MEMBERSHIP_REQUIRED", "微信绑定已失效，请重新绑定");
  return { ...row, actorId: row.id, firebaseUid: "", storeId, workBotBindingId: bot.bindingId };
}

export async function currentStoreScope(context: ApiContext, verified?: FirebaseIdentity): Promise<StoreScope> {
  if (context.trustedWorkBot && !verified) return workBotScope(context);
  const actor = await currentUser(context, verified);
  const storeId = validate(uuidSchema.safeParse(context.params.storeId));
  const row = await context.database.prepare(`
    SELECT m.id, m.role, s.timezone, s.business_cutoff_local AS businessCutoffLocal
    FROM store_memberships m JOIN users u ON u.id = m.user_id JOIN stores s ON s.id = m.store_id
    WHERE s.id = ? AND u.id = ? AND u.firebase_uid = ? AND ${activeMembership}
  `).bind(storeId, actor.id, actor.firebaseUid).first<Omit<StoreScope, "actorId" | "firebaseUid" | "storeId">>();
  if (!row) activeMembershipRequired();
  return { ...row, actorId: actor.id, firebaseUid: actor.firebaseUid, storeId };
}

const confirmStoreScopeSql = `
    SELECT 1 FROM store_memberships m JOIN users u ON u.id = m.user_id JOIN stores s ON s.id = m.store_id
    WHERE s.id = ? AND m.id = ? AND u.id = ? AND u.firebase_uid = ? AND m.role = ? AND ${activeMembership}
  `;

const confirmWorkBotScopeSql = `SELECT 1 FROM (${workBotScopeSql}) WHERE role = ?`;

export function confirmStoreScope(database: D1Database, scope: StoreScope) {
  if (scope.workBotBindingId) {
    return database.prepare(confirmWorkBotScopeSql).bind(scope.workBotBindingId, scope.storeId, scope.id, scope.role);
  }
  return database.prepare(confirmStoreScopeSql).bind(scope.storeId, scope.id, scope.actorId, scope.firebaseUid, scope.role);
}

export function assertStoreScope(database: D1Database, scope: StoreScope) {
  if (scope.workBotBindingId) {
    return database.prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('membership', EXISTS (${confirmWorkBotScopeSql}))`)
      .bind(scope.workBotBindingId, scope.storeId, scope.id, scope.role);
  }
  return database.prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('membership', EXISTS (${confirmStoreScopeSql}))`)
    .bind(scope.storeId, scope.id, scope.actorId, scope.firebaseUid, scope.role);
}

export async function requireStoreCapability(context: ApiContext, capability: StoreCapability) {
  const scope = await currentStoreScope(context);
  if (!hasStoreCapability(scope.role, capability)) {
    throw new ApiHttpError(403, "STORE_CAPABILITY_REQUIRED", "你没有执行此操作的权限");
  }
  return scope;
}
