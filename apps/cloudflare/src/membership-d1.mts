import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import { fullTimePartTimeDispatchRule } from "../../../packages/contracts/src/store.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { serializeMembership } from "./d1-values.mts";
import { assertOneChanged } from "./store-command.mts";
import type { StoreScope } from "./store-scope.mts";

export interface MembershipRow extends Record<string, unknown> {
  id: string;
  user_id: string | null;
  role: string;
  display_name: string;
  status: string;
  version: number;
  deleted_at: string | null;
  is_service_provider: number;
  employment_type: string | null;
  default_commission_bps: number | null;
  daily_settlement_enabled: number;
  closing_delivery_enabled: number;
  closing_delivery_phone_e164: string | null;
  closing_image_locale: string | null;
}

export interface MembershipStorePolicy extends Record<string, unknown> {
  id: string;
  version: number;
  automatic_dispatch_enabled: number;
  dispatch_rule_id: string | null;
}

export const memberById = "SELECT * FROM store_memberships WHERE store_id = ? AND id = ?";
export const memberStorePolicy = `SELECT id, version, automatic_dispatch_enabled, dispatch_rule_id
  FROM stores WHERE id = ? AND status = 'ACTIVE' AND deleted_at IS NULL`;

export function membershipSnapshot(member: Record<string, unknown>) {
  const {
    id,
    userId,
    role,
    displayName,
    isServiceProvider,
    employmentType,
    defaultCommissionBps,
    dailySettlementEnabled,
    closingDeliveryEnabled,
    closingDeliveryPhoneE164,
    closingImageLocale,
    status,
    version,
  } = serializeMembership(member);
  return {
    id,
    userId,
    role,
    displayName,
    isServiceProvider,
    employmentType,
    defaultCommissionBps,
    dailySettlementEnabled,
    closingDeliveryEnabled,
    closingDeliveryPhoneE164,
    closingImageLocale,
    status,
    version,
  };
}

export function membershipNotFound(): never {
  throw new ApiHttpError(404, "MEMBERSHIP_NOT_FOUND", "没有找到该店铺成员");
}

export function ownerTransferRequired(): never {
  throw new ApiHttpError(409, "OWNER_TRANSFER_REQUIRED", "拥有者只能通过店主转移流程变更或离职");
}

export function rethrowDisplayNameConflict(error: unknown): never {
  if (
    error instanceof Error &&
    error.message.includes(
      "UNIQUE constraint failed: store_memberships.store_id, store_memberships.display_name_normalized",
    )
  ) {
    throw new ApiHttpError(409, "DISPLAY_NAME_ALREADY_USED", "该店内显示名称已被在职成员使用");
  }
  throw error;
}

export function isActiveMember(member: MembershipRow) {
  return member.status === "ACTIVE" && member.deleted_at === null;
}

export function requireEmploymentType(
  context: ApiContext,
  store: MembershipStorePolicy,
  member: { active: boolean; provider: boolean; employmentType: string | null },
) {
  if (
    !member.active ||
    !member.provider ||
    member.employmentType ||
    !store.automatic_dispatch_enabled
  )
    return;
  if (
    selectedDispatchRule(
      { id: store.id, automaticDispatchEnabled: true, dispatchRuleId: store.dispatch_rule_id },
      context.dispatchRotationStoreId,
    ) === fullTimePartTimeDispatchRule
  ) {
    throw new ApiHttpError(
      409,
      "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
      "每日开门排位已开启，参与记工的在职成员必须设置全职或兼职",
    );
  }
}

export function guardMembershipStorePolicy(database: D1Database, store: MembershipStorePolicy) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
    SELECT 1 FROM stores WHERE id = ? AND version = ? AND automatic_dispatch_enabled = ? AND dispatch_rule_id IS ?
  ))`,
    )
    .bind(store.id, store.version, store.automatic_dispatch_enabled, store.dispatch_rule_id);
}

export function updateMembershipFields(
  database: D1Database,
  scope: StoreScope,
  member: MembershipRow,
  changes: Partial<MembershipRow>,
  now: string,
) {
  const columns = Object.keys(changes);
  return [
    database
      .prepare(
        `UPDATE store_memberships SET version = version + 1, updated_at = ?
      ${columns.map((column) => `, ${column} = ?`).join("")}
      WHERE store_id = ? AND id = ? AND version = ?`,
      )
      .bind(now, ...Object.values(changes), scope.storeId, member.id, member.version),
    assertOneChanged(database),
  ];
}
