import { idempotencyRequestHash } from "../../api/src/common/idempotency-hash.ts";
import { firstDispatchDate } from "../../api/src/common/dispatch-sms-time.ts";
import { payrollPayoutHistory } from "../../api/src/finance/payroll-payout-rules.ts";
import { cashSettlementSettingsChanged } from "../../api/src/stores/cash-settlement-settings.ts";
import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import { nextDispatchSmsSettings } from "../../api/src/stores/dispatch-sms-settings-values.ts";
import {
  payrollRulesChanged,
  revisePayrollRules,
  storeSnapshot,
} from "../../api/src/stores/store-settings-values.ts";
import { idempotencyKeySchema, uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  deleteStoreSchema,
  dispatchRuleIdSchema,
  fullTimePartTimeDispatchRule,
  transferOwnerSchema,
  updateStoreSchema,
  type UpdateStoreInput,
} from "../../../packages/contracts/src/store.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, apiJsonResponse, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { restoreMoneyColumns, serializeMembership } from "./d1-values.mts";
import { currentUser } from "./identity-d1.mts";
import {
  memberById,
  isActiveMember,
  updateMembershipFields,
  type MembershipRow,
} from "./membership-d1.mts";
import { assertOneChanged, executeStoreCommand } from "./store-command.mts";
import { serializeStore, storeProjection } from "./store-routes.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  currentStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

const storeById = `SELECT ${storeProjection} FROM stores s WHERE s.id = ?`;
const activeStoreById = `${storeById} AND s.status = 'ACTIVE' AND s.deleted_at IS NULL`;
const unconfiguredProviders = `SELECT m.display_name FROM store_memberships m WHERE m.store_id = ?
  AND m.status = 'ACTIVE' AND m.deleted_at IS NULL AND m.is_service_provider = 1 AND m.employment_type IS NULL`;
const activity = `EXISTS (SELECT 1 FROM work_records WHERE store_id = ?)
  OR EXISTS (SELECT 1 FROM payroll_settlements WHERE store_id = ?)
  OR EXISTS (SELECT 1 FROM daily_cash_settlements WHERE store_id = ?)
  OR EXISTS (SELECT 1 FROM business_day_closings WHERE store_id = ?)`;
const updateRoute = "/api/v1/stores/:storeId";
const transferRoute = "/api/v1/stores/:storeId/owner-transfer";
const deleteRoute = "/api/v1/stores/:storeId:delete";

class StoreInputsChanged extends Error {}

function storeNotFound(): never {
  throw new ApiHttpError(404, "STORE_NOT_FOUND", "店铺不存在或已停用");
}

function storeConflict(store: ReturnType<typeof serializeStore>): never {
  throw new ApiHttpError(
    409,
    "STORE_VERSION_CONFLICT",
    "店铺设置已被其他人修改，请刷新后重试",
    undefined,
    store,
  );
}

function ensureStoreVersion(row: Record<string, unknown> | undefined, version: number) {
  if (!row) storeNotFound();
  const store = serializeStore(row);
  if (store.version !== version) storeConflict(store);
  return store;
}

function updateStoreColumns(
  database: D1Database,
  scope: StoreScope,
  current: ReturnType<typeof serializeStore>,
  fields: Record<string, unknown>,
  now: string,
) {
  return [
    database
      .prepare(
        `UPDATE stores SET version = version + 1, updated_at = ?,
      ${Object.keys(fields)
        .map((field) => `${field} = ?`)
        .join(", ")}
      WHERE id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND version = ?
        AND gift_card_next_serial_number = ? AND work_bot_instructions_version = ?`,
      )
      .bind(
        now,
        ...Object.values(fields).map((value) =>
          typeof value === "bigint" ? value.toString() : value,
        ),
        scope.storeId,
        current.version,
        current.nextGiftCardSerialNumber,
        current.workBotInstructionsVersion,
      ),
    assertOneChanged(database),
  ];
}

function updateFields(input: UpdateStoreInput, enabled: boolean, ruleId: string | null) {
  const fields = {
    name: input.name,
    timezone: input.timezone,
    business_cutoff_local: input.businessCutoffLocal,
    global_commission_bps: input.globalCommissionBps,
    closing_default_locale: input.closingDefaultLocale,
    ...(input.mondayThursdayAutoDiscountEnabled !== undefined && {
      monday_thursday_auto_discount_enabled: Number(input.mondayThursdayAutoDiscountEnabled),
      monday_thursday_auto_discount_threshold_cents: BigInt(
        input.mondayThursdayAutoDiscountThresholdCents!,
      ),
      monday_thursday_auto_discount_amount_cents: BigInt(
        input.mondayThursdayAutoDiscountAmountCents!,
      ),
    }),
    ...(input.giftCardAutoDiscountEnabled !== undefined && {
      gift_card_auto_discount_enabled: Number(input.giftCardAutoDiscountEnabled),
      gift_card_auto_discount_threshold_cents: BigInt(input.giftCardAutoDiscountThresholdCents!),
      gift_card_auto_discount_bps: input.giftCardAutoDiscountBps,
    }),
    ...(input.cashSettlementEnabled !== undefined && {
      cash_settlement_enabled: Number(input.cashSettlementEnabled),
      cash_settlement_cycle: input.cashSettlementCycle,
      cash_reset_weekday: input.cashResetWeekday,
      cash_reset_month_day: input.cashResetMonthDay,
      cash_reset_amount_cents: BigInt(input.cashResetAmountCents!),
    }),
    automatic_dispatch_enabled: Number(enabled),
    dispatch_rule_id: ruleId,
    exclude_highlighted_from_dispatch:
      input.excludeHighlightedFromDispatch === undefined
        ? undefined
        : Number(input.excludeHighlightedFromDispatch),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

interface DispatchSmsRow extends Record<string, unknown> {
  enabled: number;
  send_time_local: string;
  phone_e164: string | null;
}

function dispatchSmsChanges(
  context: ApiContext,
  scope: StoreScope,
  row: DispatchSmsRow | undefined,
  input: UpdateStoreInput["dispatchSms"],
  ruleActive: boolean,
  timingChanged: boolean,
  timezone: string,
  now: string,
  transactionId: string,
) {
  if (input?.enabled && !ruleActive)
    throw new ApiHttpError(
      400,
      "DISPATCH_SMS_RANKING_DISABLED",
      "请先开启每日开门排位，再开启排工短信",
    );
  const previous = row
    ? {
        enabled: Boolean(row.enabled),
        sendTimeLocal: row.send_time_local,
        phoneE164: row.phone_e164,
      }
    : null;
  const next = nextDispatchSmsSettings(previous, input, ruleActive, timingChanged);
  if (!next) return [];
  const { database } = context;
  const start = next.enabled
    ? firstDispatchDate(new Date(now), timezone, next.sendTimeLocal).toISOString().slice(0, 10)
    : null;
  const audit = auditMutation(context, scope, {
    action: "dispatch_sms.settings_updated",
    entityType: "store",
    entityId: scope.storeId,
    businessDate: null,
    now,
    transactionId,
    before: null,
    after: {
      enabled: next.enabled,
      sendTimeLocal: next.sendTimeLocal,
      recipientChanged: next.phoneE164 !== previous?.phoneE164,
    },
  });
  return [
    database
      .prepare(
        `INSERT INTO dispatch_sms_settings (store_id, enabled, send_time_local, phone_e164, start_on_date)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT (store_id) DO UPDATE SET enabled = excluded.enabled, send_time_local = excluded.send_time_local,
      phone_e164 = excluded.phone_e164, start_on_date = excluded.start_on_date`,
      )
      .bind(scope.storeId, Number(next.enabled), next.sendTimeLocal, next.phoneE164, start),
    database
      .prepare(
        `UPDATE dispatch_sms_deliveries SET status = 'CANCELLED', last_error_code = 'SETTINGS_CHANGED',
      lease_token = NULL, lease_expires_at = NULL, updated_at = ?
      WHERE store_id = ? AND status IN ('QUEUED', 'CLAIMED') AND dispatch_started_at IS NULL`,
      )
      .bind(now, scope.storeId),
    ...audit.statements,
  ];
}

export async function updateStore(context: ApiContext) {
  // NAS parses the store ID, body and Idempotency-Key in its controller before the service checks capability.
  const body = await readForm(context.request);
  const requestedStoreId = validate(uuidSchema.safeParse(context.params.storeId));
  const input = validate(updateStoreSchema.safeParse(body));
  validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
  const { database } = context;
  for (let attempt = 0; attempt < 3; attempt++) {
    const scope = await requireStoreCapability(context, "STORE_SETTINGS_MANAGE");
    const storeId = scope.storeId;
    try {
      return await executeStoreCommand(
        context,
        scope,
        { storedRoute: updateRoute },
        input,
        200,
        async (now) => {
          const [permission, stores, providers, sms, ledger] = await database.batch<
            Record<string, unknown>
          >([
            confirmStoreScope(database, scope),
            database.prepare(activeStoreById).bind(storeId),
            database.prepare(`${unconfiguredProviders} ORDER BY m.joined_at, m.id`).bind(storeId),
            database
              .prepare(
                "SELECT enabled, send_time_local, phone_e164 FROM dispatch_sms_settings WHERE store_id = ?",
              )
              .bind(storeId),
            database
              .prepare(`SELECT (${activity}) AS hasActivity`)
              .bind(storeId, storeId, storeId, storeId),
          ]);
          if (!permission?.results.length) activeMembershipRequired();
          const row = stores?.results[0];
          if (!row) storeNotFound();
          const current = serializeStore(row);
          const previousRule = selectedDispatchRule(current, context.dispatchRotationStoreId);
          const previousActiveRule = current.automaticDispatchEnabled ? previousRule : null;
          const rule = input.dispatchRuleId === undefined ? previousRule : input.dispatchRuleId;
          const enabled = input.automaticDispatchEnabled ?? previousActiveRule !== null;
          if (enabled && !rule)
            throw new ApiHttpError(409, "DISPATCH_RULE_REQUIRED", "请先选择排位规则");
          const checkRoster =
            enabled &&
            rule === fullTimePartTimeDispatchRule &&
            (input.automaticDispatchEnabled === true || input.dispatchRuleId !== undefined);
          if (checkRoster && providers?.results.length) {
            throw new ApiHttpError(
              409,
              "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED",
              `请先设置全职或兼职：${providers.results.map((member) => member.display_name).join("、")}`,
            );
          }
          // NAS validates the dispatch rule and roster against the locked row before its version-guarded update.
          if (current.version !== input.version) storeConflict(current);
          const timezone = input.timezone ?? current.timezone;
          const today = businessDateFor({ startAt: now, timezone });
          const history = payrollPayoutHistory(current.payrollPayoutRules);
          const hasActivity = Boolean(ledger?.results[0]?.hasActivity);
          const requested = input.payrollPayoutRules;
          const revised =
            requested && payrollRulesChanged(history.at(-1)?.rules, requested)
              ? revisePayrollRules(history, requested, today, hasActivity)
              : null;
          const fields = {
            ...updateFields(input, enabled, rule),
            ...(revised && { payroll_payout_rules: JSON.stringify(revised) }),
          };
          const updated = serializeStore({
            ...restoreMoneyColumns(row!),
            ...fields,
            version: input.version + 1,
            updated_at: now,
          });
          const transactionId = crypto.randomUUID();
          const smsStatements =
            input.dispatchSms !== undefined ||
            previousActiveRule !== (enabled ? rule : null) ||
            current.timezone !== timezone ||
            current.automaticDispatchEnabled !== enabled
              ? dispatchSmsChanges(
                  context,
                  scope,
                  sms?.results[0] as DispatchSmsRow | undefined,
                  input.dispatchSms,
                  enabled && rule !== null,
                  current.timezone !== timezone || previousActiveRule !== (enabled ? rule : null),
                  timezone,
                  now,
                  transactionId,
                )
              : [];
          const audit = auditMutation(context, scope, {
            action: "store.settings_updated",
            entityType: "store",
            entityId: storeId,
            now,
            transactionId,
            businessDate: cashSettlementSettingsChanged(current, updated) ? today : null,
            before: storeSnapshot(current),
            after: storeSnapshot(updated),
          });
          const { payrollPayoutRules: _history, ...details } = updated;
          return {
            versionScope: `store-settings:${storeId}`,
            body: {
              ...details,
              availableDispatchRules: dispatchRuleIdSchema.options,
              payrollPayoutSettings: (revised ?? history).at(-1) ?? null,
            },
            statements: [
              ...(checkRoster
                ? [
                    database
                      .prepare(
                        `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
              NOT EXISTS (${unconfiguredProviders}))`,
                      )
                      .bind(storeId),
                  ]
                : []),
              ...(revised
                ? [
                    database
                      .prepare(
                        `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
              (${activity}) = ?)`,
                      )
                      .bind(storeId, storeId, storeId, storeId, Number(hasActivity)),
                  ]
                : []),
              ...updateStoreColumns(database, scope, current, fields, now),
              ...smsStatements,
              ...audit.statements,
            ],
          };
        },
        () => {
          throw new StoreInputsChanged();
        },
      );
    } catch (error) {
      // The next attempt rereads the store and repeats NAS's check order, including the version check.
      if (!(error instanceof StoreInputsChanged)) throw error;
    }
  }
  const latest = await database
    .prepare(storeById)
    .bind(requestedStoreId)
    .first<Record<string, unknown>>();
  ensureStoreVersion(latest ?? undefined, input.version);
  throw new ApiHttpError(409, "STORE_VERSION_CONFLICT", "店铺设置已被其他人修改，请刷新后重试");
}

/** Authenticate the completed command's original caller even after ownership or store status changes. */
async function replayFormerOwnerCommand(
  context: ApiContext,
  storeId: string,
  actorId: string,
  firebaseUid: string,
  route: string,
  payload: unknown,
) {
  const key = validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
  const deleted = route === deleteRoute;
  const response = await context.database
    .prepare(
      `SELECT r.response_json AS body
    FROM idempotency_requests r JOIN users u ON u.id = r.user_id
    JOIN stores s ON s.id = r.store_id JOIN store_memberships m ON m.store_id = s.id AND m.user_id = u.id
    WHERE r.store_id = ? AND r.user_id = ? AND u.firebase_uid = ? AND u.status = 'ACTIVE'
      AND m.status = 'ACTIVE' AND m.deleted_at IS NULL
      AND r.route = ? AND r.key = ? AND r.request_hash = ? AND r.status = 'COMPLETED' AND r.expires_at > ?
      AND r.response_code = 200 AND r.response_json IS NOT NULL
      AND ${
        deleted
          ? "s.status = 'DELETED' AND s.deleted_by = u.id AND m.role = 'OWNER'"
          : "s.status = 'ACTIVE' AND s.deleted_at IS NULL AND m.role = 'MANAGER'"
      }`,
    )
    .bind(
      storeId,
      actorId,
      firebaseUid,
      route,
      key,
      idempotencyRequestHash(payload),
      new Date().toISOString(),
    )
    .first<string>("body");
  return response && response !== "null"
    ? apiJsonResponse(response, route === transferRoute ? 201 : 200)
    : null;
}

export async function transferStoreOwner(context: ApiContext) {
  const input = validate(transferOwnerSchema.safeParse(await readForm(context.request)));
  const scope = await currentStoreScope(context);
  if (scope.role !== "OWNER") {
    const replay =
      scope.role === "MANAGER" &&
      (await replayFormerOwnerCommand(
        context,
        scope.storeId,
        scope.actorId,
        scope.firebaseUid,
        transferRoute,
        input,
      ));
    if (replay) return replay;
    throw new ApiHttpError(403, "STORE_CAPABILITY_REQUIRED", "你没有执行此操作的权限");
  }
  const { database } = context;
  const { storeId } = scope;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await executeStoreCommand(
        context,
        scope,
        { storedRoute: transferRoute },
        input,
        200,
        async (now) => {
          const [permission, stores, previous, candidates, accounts] = await database.batch<
            Record<string, unknown>
          >([
            confirmStoreScope(database, scope),
            database.prepare(activeStoreById).bind(storeId),
            database.prepare(memberById).bind(storeId, scope.id),
            database.prepare(memberById).bind(storeId, input.newOwnerMembershipId),
            database
              .prepare(
                `SELECT u.id FROM users u JOIN store_memberships m ON m.user_id = u.id
            WHERE m.store_id = ? AND m.id = ? AND u.status = 'ACTIVE'`,
              )
              .bind(storeId, input.newOwnerMembershipId),
          ]);
          if (!permission?.results.length) activeMembershipRequired();
          const row = stores?.results[0];
          const store = ensureStoreVersion(row, input.version);
          if (store.ownerMembershipId !== scope.id) storeConflict(store);
          if (input.newOwnerMembershipId === scope.id) {
            throw new ApiHttpError(409, "OWNER_ALREADY_ASSIGNED", "该成员已经是店铺拥有者");
          }
          const target = candidates?.results[0] as MembershipRow | undefined;
          if (!target || !isActiveMember(target))
            throw new ApiHttpError(404, "NEW_OWNER_NOT_FOUND", "新的拥有者必须是本店在职成员");
          if (!accounts?.results.length) {
            throw new ApiHttpError(
              409,
              "NEW_OWNER_ACCOUNT_REQUIRED",
              "新店主必须先认领账号且账号处于启用状态",
            );
          }
          const former = previous!.results[0] as MembershipRow;
          const audit = auditMutation(context, scope, {
            action: "store.owner_transferred",
            entityType: "store",
            entityId: storeId,
            businessDate: null,
            now,
            before: {
              ownerMembershipId: former.id,
              ownerRole: former.role,
              storeVersion: input.version,
            },
            after: {
              ownerMembershipId: target.id,
              previousOwnerRole: "MANAGER",
              newOwnerRole: "OWNER",
              storeVersion: input.version + 1,
            },
          });
          return {
            versionScope: `store-settings:${storeId}`,
            body: {
              store: {
                ...store,
                ownerMembershipId: target.id,
                version: input.version + 1,
                updatedAt: now,
              },
              previousOwner: serializeMembership({
                ...former,
                role: "MANAGER",
                version: former.version + 1,
                updated_at: now,
              }),
              newOwner: serializeMembership({
                ...target,
                role: "OWNER",
                version: target.version + 1,
                updated_at: now,
              }),
            },
            statements: [
              database
                .prepare(
                  `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
              SELECT 1 FROM stores WHERE id = ? AND owner_membership_id = ?
            ) AND EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'ACTIVE'))`,
                )
                .bind(storeId, scope.id, target.user_id),
              ...updateMembershipFields(database, scope, former, { role: "MANAGER" }, now),
              ...updateMembershipFields(database, scope, target, { role: "OWNER" }, now),
              ...updateStoreColumns(
                database,
                scope,
                store,
                { owner_membership_id: target.id },
                now,
              ),
              ...audit.statements,
            ],
          };
        },
        () => {
          throw new StoreInputsChanged();
        },
        201,
      );
    } catch (error) {
      if (error instanceof ApiHttpError && error.code === "ACTIVE_MEMBERSHIP_REQUIRED") {
        const replay = await replayFormerOwnerCommand(
          context,
          storeId,
          scope.actorId,
          scope.firebaseUid,
          transferRoute,
          input,
        );
        if (replay) return replay;
        await currentStoreScope(context);
        const latest = await database
          .prepare(storeById)
          .bind(storeId)
          .first<Record<string, unknown>>();
        if (latest) storeConflict(serializeStore(latest));
      }
      if (!(error instanceof StoreInputsChanged)) throw error;
    }
  }
  const latest = await database.prepare(storeById).bind(storeId).first<Record<string, unknown>>();
  if (latest) storeConflict(serializeStore(latest));
  storeNotFound();
}

export async function deleteStore(context: ApiContext) {
  const input = validate(deleteStoreSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const storeId = validate(uuidSchema.safeParse(context.params.storeId));
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const scope = await requireStoreCapability(context, "STORE_DELETE");
      return await executeStoreCommand(
        context,
        scope,
        { storedRoute: deleteRoute },
        input,
        200,
        async (now) => {
          const [permission, rows] = await database.batch<Record<string, unknown>>([
            confirmStoreScope(database, scope),
            database.prepare(activeStoreById).bind(storeId),
          ]);
          if (!permission?.results.length) activeMembershipRequired();
          const current = ensureStoreVersion(rows?.results[0], input.version);
          const deleted = {
            ...current,
            status: "DELETED",
            deletedAt: now,
            deletedBy: scope.actorId,
            deleteReason: input.reason,
            version: input.version + 1,
            updatedAt: now,
          };
          const audit = auditMutation(context, scope, {
            action: "store.deleted",
            entityType: "store",
            entityId: storeId,
            businessDate: null,
            now,
            reason: input.reason,
            before: storeSnapshot(current),
            after: storeSnapshot(deleted),
          });
          return {
            versionScope: `store-settings:${storeId}`,
            body: deleted,
            statements: [
              ...updateStoreColumns(
                database,
                scope,
                current,
                {
                  status: "DELETED",
                  deleted_at: now,
                  deleted_by: scope.actorId,
                  delete_reason: input.reason,
                },
                now,
              ),
              ...audit.statements,
            ],
          };
        },
        () => {
          throw new StoreInputsChanged();
        },
      );
    } catch (error) {
      if (error instanceof ApiHttpError && error.code === "ACTIVE_MEMBERSHIP_REQUIRED") {
        const actor = await currentUser(context);
        const replay = await replayFormerOwnerCommand(
          context,
          storeId,
          actor.id,
          actor.firebaseUid,
          deleteRoute,
          input,
        );
        if (replay) return replay;
      }
      if (!(error instanceof StoreInputsChanged)) throw error;
      await requireStoreCapability(context, "STORE_DELETE");
      const latest = await database
        .prepare(storeById)
        .bind(storeId)
        .first<Record<string, unknown>>();
      ensureStoreVersion(latest ?? undefined, input.version);
    }
  }
  const latest = await database.prepare(storeById).bind(storeId).first<Record<string, unknown>>();
  if (latest) storeConflict(serializeStore(latest));
  storeNotFound();
}
