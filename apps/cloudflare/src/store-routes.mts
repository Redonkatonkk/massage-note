import { profileDisplayName, normalizeDisplayName } from "../../api/src/stores/display-name.ts";
import type { StoreSnapshotFields } from "../../api/src/stores/store-settings-values.ts";
import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  createStoreSchema,
  defaultPayrollPayoutRules,
  dispatchRuleIdSchema,
  payrollPayoutHistorySchema,
  storeCodeSchema,
} from "../../../packages/contracts/src/store.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { hasStoreCapability, type StoreRole } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, apiResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import { assertWriteEpoch, verifiedIdentity, writeFence } from "./identity-d1.mts";
import { accountFrom, accountStatement, currentUserForWrite } from "./user-routes.mts";
import {
  camelize,
  moneyProjection,
  prismaDate,
  restoreMoneyColumns,
  serializeMembership,
} from "./d1-values.mts";
import {
  activeMembership,
  activeMembershipRequired,
  storeRevisionFrom,
  storeRevisionHeaders,
  storeRevisionStatement,
} from "./store-scope.mts";

const storeMoney = [
  "monday_thursday_auto_discount_threshold_cents",
  "monday_thursday_auto_discount_amount_cents",
  "gift_card_auto_discount_threshold_cents",
  "cash_reset_amount_cents",
] as const;
export const storeProjection = `s.*, ${moneyProjection("s", storeMoney)}`;
const storeBoolean = [
  "monday_thursday_auto_discount_enabled",
  "gift_card_auto_discount_enabled",
  "automatic_dispatch_enabled",
  "cash_settlement_enabled",
  "exclude_highlighted_from_dispatch",
] as const;

export function serializeStore(row: Record<string, unknown>) {
  const values = restoreMoneyColumns(row);
  values.next_gift_card_serial_number = values.gift_card_next_serial_number;
  delete values.gift_card_next_serial_number;
  for (const column of storeBoolean) values[column] = Boolean(values[column]);
  for (const column of ["weekly_dispatch_json", "payroll_payout_rules"]) {
    const json: unknown = values[column];
    values[column] = typeof json === "string" ? JSON.parse(json) : null;
  }
  values.weekly_dispatch_effective_from = prismaDate(
    (values.weekly_dispatch_effective_from ?? null) as string | null,
  );
  return camelize(values) as Record<string, unknown> &
    StoreSnapshotFields & { nextGiftCardSerialNumber: number; workBotInstructionsVersion: number };
}

interface ListedStore {
  membershipId: string;
  role: StoreRole;
  displayName: string;
  isServiceProvider: number;
  id: string;
  storeCode: string;
  name: string;
  timezone: string;
  businessCutoffLocal: string;
  globalCommissionBps: number;
  status: string;
  version: number;
}

// The account and the memberships are read in one batch (one round trip). `users.firebase_uid` is unique, so joining by
// it matches exactly the rows `u.id = actor.id AND u.firebase_uid = actor.firebaseUid` matched; the account checks still
// run first and the memberships are returned only after they pass.
export async function listStores(context: ApiContext) {
  const identity = await verifiedIdentity(context);
  const { database } = context;
  const [account, memberships] = await database.batch<Record<string, unknown>>([
    accountStatement(database, identity.uid),
    database
      .prepare(
        `
      SELECT m.id AS membershipId, m.role, m.display_name AS displayName, m.is_service_provider AS isServiceProvider,
        s.id, s.store_code AS storeCode, s.name, s.timezone, s.business_cutoff_local AS businessCutoffLocal,
        s.global_commission_bps AS globalCommissionBps, s.status, s.version
      FROM store_memberships m JOIN users u ON u.id = m.user_id JOIN stores s ON s.id = m.store_id
      WHERE u.firebase_uid = ? AND ${activeMembership} ORDER BY m.joined_at, m.id
    `,
      )
      .bind(identity.uid),
  ]);
  accountFrom(account);
  const results = memberships!.results as unknown as ListedStore[];
  return apiResponse(
    results.map(({ membershipId, role, displayName, isServiceProvider, ...store }) => ({
      id: membershipId,
      role,
      displayName,
      isServiceProvider: Boolean(isServiceProvider),
      store,
    })),
    200,
  );
}

export async function resolveStoreCode(context: ApiContext) {
  const code = validate(storeCodeSchema.safeParse(context.params.code));
  const store = await context.database
    .prepare(
      `
    SELECT id, store_code AS storeCode, name FROM stores WHERE store_code = ? AND status = 'ACTIVE' AND deleted_at IS NULL
  `,
    )
    .bind(code)
    .first<Record<string, unknown>>();
  if (!store) throw new ApiHttpError(404, "STORE_CODE_NOT_FOUND", "没有找到这个店铺代码");
  return apiResponse(store, 200);
}

interface StoreDetailRow extends Record<string, unknown> {
  memberRole: StoreRole;
  ownerId: string | null;
  ownerDisplayName: string | null;
  ownerUserId: string | null;
  smsStoreId: string | null;
  smsEnabled: number | null;
  smsSendTimeLocal: string | null;
  smsPhoneE164: string | null;
}

// One batch as in listStores. With an invalid store ID only the account is read, so 401/403 still win over the 400. The
// store's realtime revision is read in the same batch as the details (`X-Massage-Store-Revision`, sent only with the 200).
export async function getStore(context: ApiContext) {
  const identity = await verifiedIdentity(context);
  const { database } = context;
  const requested = uuidSchema.safeParse(context.params.storeId);
  const [account, details, revision] = await database.batch<Record<string, unknown>>([
    accountStatement(database, identity.uid),
    ...(requested.success
      ? [
          database
            .prepare(
              `
      SELECT ${storeProjection}, m.role AS memberRole, owner.id AS ownerId, owner.display_name AS ownerDisplayName, owner.user_id AS ownerUserId,
        sms.store_id AS smsStoreId, sms.enabled AS smsEnabled, sms.send_time_local AS smsSendTimeLocal, sms.phone_e164 AS smsPhoneE164
      FROM stores s JOIN store_memberships m ON m.store_id = s.id JOIN users u ON u.id = m.user_id
      LEFT JOIN store_memberships owner ON owner.id = s.owner_membership_id
      LEFT JOIN dispatch_sms_settings sms ON sms.store_id = s.id AND m.role IN ('OWNER', 'MANAGER')
      WHERE s.id = ? AND u.firebase_uid = ? AND ${activeMembership}
    `,
            )
            .bind(requested.data, identity.uid),
          storeRevisionStatement(database, requested.data),
        ]
      : []),
  ]);
  accountFrom(account);
  validate(requested);
  const row = details?.results[0] as StoreDetailRow | undefined;
  if (!row) activeMembershipRequired();
  const {
    memberRole,
    ownerId,
    ownerDisplayName,
    ownerUserId,
    smsStoreId,
    smsEnabled,
    smsSendTimeLocal,
    smsPhoneE164,
    ...columns
  } = row;
  const { payrollPayoutRules, ...store } = serializeStore(columns);
  const rule = selectedDispatchRule(store, context.dispatchRotationStoreId);
  const enabled = store.automaticDispatchEnabled && rule !== null;
  const result = {
    ...store,
    automaticDispatchEnabled: enabled,
    dispatchRuleId: rule,
    availableDispatchRules: dispatchRuleIdSchema.options,
    payrollPayoutSettings:
      payrollPayoutRules == null
        ? null
        : (payrollPayoutHistorySchema.parse(payrollPayoutRules).at(-1) ?? null),
    ownerMembership: ownerId && { id: ownerId, displayName: ownerDisplayName, userId: ownerUserId },
  };
  const headers = storeRevisionHeaders(storeRevisionFrom(revision));
  if (!hasStoreCapability(memberRole, "STORE_SETTINGS_MANAGE"))
    return apiResponse(result, 200, headers);
  return apiResponse(
    {
      ...result,
      dispatchSms: smsStoreId && {
        enabled: enabled && Boolean(smsEnabled),
        sendTimeLocal: smsSendTimeLocal,
        phoneE164: smsPhoneE164,
      },
    },
    200,
    headers,
  );
}

export async function createStore(context: ApiContext) {
  const { user: actor, epoch: readEpoch } = await currentUserForWrite(context);
  const input = validate(createStoreSchema.safeParse(await readForm(context.request)));
  const displayName = profileDisplayName(actor);
  if (!displayName) throw new ApiHttpError(400, "PROFILE_REQUIRED", "请先填写姓名，再创建店铺");
  const { database } = context;
  const epoch = readEpoch();
  const storeId = crypto.randomUUID();
  const membershipId = crypto.randomUUID();
  const auditId = crypto.randomUUID();
  const now = new Date().toISOString();
  const rule = input.dispatchRuleId ?? null;
  const employment = input.ownerEmploymentType ?? null;
  const initialPayroll = [
    {
      effectiveFrom: businessDateFor({ startAt: now, timezone: input.timezone }),
      rules: defaultPayrollPayoutRules,
    },
  ];
  const after = {
    name: input.name,
    storeCode: input.storeCode,
    timezone: input.timezone,
    businessCutoffLocal: input.businessCutoffLocal,
    globalCommissionBps: input.globalCommissionBps,
    dispatchRuleId: rule,
    automaticDispatchEnabled: rule !== null,
  };

  try {
    const results = await database.batch<Record<string, unknown>>([
      database
        .prepare(
          `
        INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps,
          dispatch_rule_id, automatic_dispatch_enabled, payroll_payout_rules, status, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ? FROM users
        WHERE id = ? AND firebase_uid = ? AND status = 'ACTIVE' AND ${writeFence}
      `,
        )
        .bind(
          storeId,
          input.storeCode,
          input.name,
          input.timezone,
          input.businessCutoffLocal,
          input.globalCommissionBps,
          rule,
          Number(rule !== null),
          JSON.stringify(initialPayroll),
          now,
          now,
          actor.id,
          actor.firebaseUid,
          epoch,
        ),
      database
        .prepare(
          `
        INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, employment_type, created_at, joined_at, updated_at)
        SELECT ?, id, ?, 'OWNER', ?, ?, ?, ?, ?, ? FROM stores WHERE id = ?
      `,
        )
        .bind(
          membershipId,
          actor.id,
          displayName,
          normalizeDisplayName(displayName),
          employment,
          now,
          now,
          now,
          storeId,
        ),
      database
        .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
        .bind(membershipId, storeId),
      database
        .prepare(
          `
        INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type, entity_id,
          after_json, request_id, actor_snapshot_json, created_at)
        SELECT ?, id, ?, ?, 'api', 'store.created', 'store', id, ?, ?, ?, ? FROM stores WHERE id = ?
      `,
        )
        .bind(
          auditId,
          actor.id,
          membershipId,
          JSON.stringify(after),
          context.requestId,
          JSON.stringify({ id: membershipId, displayName, role: "OWNER" }),
          now,
          storeId,
        ),
      database
        .prepare(
          `
        INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
        SELECT store_id, 'store.changed', entity_type, entity_id, ?, ? FROM audit_logs WHERE id = ?
      `,
        )
        .bind(
          JSON.stringify({
            auditLogId: auditId,
            action: "store.created",
            entityType: "store",
            entityId: storeId,
            businessDate: null,
            actorMembershipId: membershipId,
            createdAt: now,
          }),
          now,
          auditId,
        ),
      database.prepare(`SELECT ${storeProjection} FROM stores s WHERE id = ?`).bind(storeId),
      database.prepare("SELECT * FROM store_memberships WHERE id = ?").bind(membershipId),
    ]);
    if (results[0]?.meta.changes !== 1) {
      await assertWriteEpoch(database, epoch);
      throw new ApiHttpError(401, "INVALID_SESSION", "登录已过期，请重新登录");
    }
    return apiResponse(
      {
        store: serializeStore(results[5]!.results[0]!),
        membership: serializeMembership(results[6]!.results[0]!),
      },
      201,
    );
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !error.message.includes("UNIQUE constraint failed: stores.store_code")
    )
      throw error;
    const existing = await database
      .prepare(
        `
      SELECT ${storeProjection}, m.id AS currentOwner FROM stores s JOIN store_memberships m ON m.store_id = s.id JOIN users u ON u.id = m.user_id
      WHERE s.store_code = ? AND u.id = ? AND u.firebase_uid = ? AND m.role = 'OWNER' AND ${activeMembership}
    `,
      )
      .bind(input.storeCode, actor.id, actor.firebaseUid)
      .first<Record<string, unknown> & { currentOwner: string }>();
    if (existing) {
      const { currentOwner, ...values } = existing;
      const stored = serializeStore(values);
      if (
        stored.name === input.name &&
        stored.timezone === input.timezone &&
        stored.businessCutoffLocal === input.businessCutoffLocal &&
        stored.globalCommissionBps === input.globalCommissionBps &&
        stored.dispatchRuleId === rule &&
        stored.automaticDispatchEnabled === (rule !== null)
      ) {
        const membership = await database
          .prepare(
            `
          SELECT m.* FROM store_memberships m JOIN stores s ON s.id = m.store_id JOIN users u ON u.id = m.user_id
          WHERE m.id = ? AND u.id = ? AND u.firebase_uid = ? AND m.role = 'OWNER' AND ${activeMembership}
        `,
          )
          .bind(currentOwner, actor.id, actor.firebaseUid)
          .first<Record<string, unknown>>();
        if (
          membership &&
          (input.ownerEmploymentType === undefined || membership.employment_type === employment)
        ) {
          return apiResponse({ store: stored, membership: serializeMembership(membership) }, 201);
        }
      }
    }
    throw new ApiHttpError(409, "STORE_CODE_TAKEN", "这个 6 位店铺代码已被使用，请换一个代码");
  }
}
