import { idempotencyKeySchema, uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  setEmployeeDefaultCommissionSchema,
  setEmployeeItemCommissionSchema,
} from "../../../packages/contracts/src/commission-config.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import {
  commissionCatalogs,
  commissionRefreshQueries,
  prepareCommissionRefresh,
} from "./commission-refresh.mts";
import { serializeMembership } from "./d1-values.mts";
import {
  memberById,
  membershipNotFound,
  updateMembershipFields,
  type MembershipRow,
} from "./membership-d1.mts";
import { executeStoreCommand } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
} from "./store-scope.mts";

interface CommissionStore {
  timezone: string;
  version: number;
  global_commission_bps: number;
  payroll_payout_rules: string | null;
}

class LedgerChanged extends Error {}

function commissionConflict(member: MembershipRow): never {
  throw new ApiHttpError(
    409,
    "MEMBERSHIP_VERSION_CONFLICT",
    "成员提成已被其他设备修改，请刷新后重试",
    undefined,
    serializeMembership(member),
  );
}

export const setDefaultCommission = (context: ApiContext) => setCommission(context, "default");
export const setItemCommission = (context: ApiContext) => setCommission(context, "item");

async function setCommission(context: ApiContext, kind: "default" | "item") {
  // NAS parses the store ID, member ID, body and Idempotency-Key in its controller before the service checks capability.
  const body = await readForm(context.request);
  validate(uuidSchema.safeParse(context.params.storeId));
  const id = validate(uuidSchema.safeParse(context.params.membershipId));
  const defaults =
    kind === "default" ? validate(setEmployeeDefaultCommissionSchema.safeParse(body)) : null;
  const item = kind === "item" ? validate(setEmployeeItemCommissionSchema.safeParse(body)) : null;
  const input = item ?? defaults!;
  validate(
    idempotencyKeySchema.safeParse(context.request.headers.get("Idempotency-Key") ?? undefined),
  );
  const { database } = context;
  const historyTable = item ? "employee_item_commissions" : "employee_default_commissions";
  const itemWhere = item ? " AND item_type = ? AND item_id = ?" : "";
  const itemArgs = item ? [item.itemType, item.itemId] : [];
  const itemTable = item && commissionCatalogs[item.itemType].table;
  for (let attempt = 0; attempt < 3; attempt++) {
    const scope = await requireStoreCapability(context, "CATALOG_MANAGE");
    try {
      return await executeStoreCommand(
        context,
        scope,
        `members/:membershipId/${kind}-commission`,
        { membershipId: id, input },
        200,
        async (now) => {
          const storeId = scope.storeId;
          const date = businessDateFor({
            startAt: context.deviceTime?.now ?? now,
            timezone: context.deviceTime?.timezone ?? scope.timezone,
          });
          const [permission, members, stores, target, latest, ...refresh] = await database.batch<
            Record<string, unknown>
          >([
            confirmStoreScope(database, scope),
            database.prepare(memberById).bind(storeId, id),
            database
              .prepare(
                "SELECT timezone, version, global_commission_bps, payroll_payout_rules FROM stores WHERE id = ?",
              )
              .bind(storeId),
            itemTable
              ? database
                  .prepare(
                    `SELECT id, version FROM ${itemTable} WHERE store_id = ? AND id = ? AND deleted_at IS NULL`,
                  )
                  .bind(storeId, item!.itemId)
              : database.prepare("SELECT 1"),
            database
              .prepare(
                `SELECT MAX(effective_from) AS since FROM ${historyTable}
            WHERE store_id = ? AND membership_id = ?${itemWhere}`,
              )
              .bind(storeId, id, ...itemArgs),
            ...commissionRefreshQueries(database, storeId, date, id),
          ]);
          if (!permission?.results.length) activeMembershipRequired();
          const member = members?.results[0] as MembershipRow | undefined;
          if (!member || member.deleted_at !== null) membershipNotFound();
          if (item && !target?.results.length)
            throw new ApiHttpError(404, "COMMISSION_ITEM_NOT_FOUND", "提成项目不存在或已经删除");
          if (member.version !== input.version) commissionConflict(member);

          const store = stores?.results[0] as unknown as CommissionStore;
          if (!context.deviceTime && store.timezone !== scope.timezone) throw new LedgerChanged();
          const changed = Boolean(item) || member.default_commission_bps !== input.commissionBps;
          const employeeDefaultBps = item ? member.default_commission_bps : input.commissionBps;
          const since = latest?.results[0]?.since as string | null;
          const effective =
            since && now <= since ? new Date(Date.parse(since) + 1).toISOString() : now;
          const history =
            changed && input.commissionBps !== null
              ? {
                  id: crypto.randomUUID(),
                  storeId,
                  membershipId: id,
                  ...(item && { itemType: item.itemType, itemId: item.itemId }),
                  commissionBps: input.commissionBps,
                  effectiveFrom: effective,
                  effectiveTo: null,
                  createdBy: scope.actorId,
                  createdAt: now,
                }
              : null;
          const transactionId = crypto.randomUUID();
          const element = item && { itemType: item.itemType, itemId: item.itemId };
          const audit = changed
            ? auditMutation(context, scope, {
                action: item
                  ? "commission.employee_item_changed"
                  : "commission.employee_default_changed",
                entityType: "store_membership",
                entityId: id,
                businessDate: null,
                now,
                transactionId,
                before: item
                  ? { ...element, membershipVersion: member.version }
                  : { commissionBps: member.default_commission_bps, version: member.version },
                after: {
                  ...(item
                    ? { ...element, membershipVersion: member.version + 1 }
                    : { version: member.version + 1 }),
                  commissionBps: input.commissionBps,
                  effectiveFrom: history?.effectiveFrom ?? null,
                },
              })
            : null;
          const recalculated = prepareCommissionRefresh(context, scope, refresh, {
            membershipId: id,
            businessDate: date,
            employeeDefaultBps,
            storeDefaultBps: store.global_commission_bps,
            payrollRules: store.payroll_payout_rules,
            now,
            transactionId,
            ...(item && {
              item: { type: item.itemType, id: item.itemId, bps: item.commissionBps },
            }),
          });
          return {
            versionScope: `membership-commission:${id}`,
            body: {
              membership: serializeMembership({
                ...member,
                default_commission_bps: employeeDefaultBps,
                version: member.version + 1,
                updated_at: now,
              }),
              history,
              refreshedCurrentDayRecordCount: recalculated.count,
            },
            statements: [
              database
                .prepare(
                  `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
              SELECT 1 FROM stores WHERE id = ? AND version = ? AND timezone = ? AND global_commission_bps = ? AND payroll_payout_rules IS ?
            ))`,
                )
                .bind(
                  storeId,
                  store.version,
                  store.timezone,
                  store.global_commission_bps,
                  store.payroll_payout_rules,
                ),
              ...(itemTable
                ? [
                    database
                      .prepare(
                        `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
              SELECT 1 FROM ${itemTable} WHERE store_id = ? AND id = ? AND version = ? AND deleted_at IS NULL
            ))`,
                      )
                      .bind(storeId, item!.itemId, target!.results[0]!.version),
                  ]
                : []),
              ...updateMembershipFields(
                database,
                scope,
                member,
                item ? {} : { default_commission_bps: employeeDefaultBps },
                now,
              ),
              ...(changed
                ? [
                    database
                      .prepare(
                        `UPDATE ${historyTable} SET effective_to = ?
              WHERE store_id = ? AND membership_id = ? AND effective_to IS NULL${itemWhere}`,
                      )
                      .bind(effective, storeId, id, ...itemArgs),
                  ]
                : []),
              ...(history
                ? [
                    database
                      .prepare(
                        `INSERT INTO ${historyTable}
              (id, store_id, membership_id, commission_bps, effective_from, created_by, created_at${item ? ", item_type, item_id" : ""})
              VALUES (?, ?, ?, ?, ?, ?, ?${item ? ", ?, ?" : ""})`,
                      )
                      .bind(
                        history.id,
                        storeId,
                        id,
                        history.commissionBps,
                        effective,
                        scope.actorId,
                        now,
                        ...itemArgs,
                      ),
                  ]
                : []),
              ...(audit?.statements ?? []),
              ...recalculated.statements,
            ],
          };
        },
        () => {
          throw new LedgerChanged();
        },
      );
    } catch (error) {
      if (!(error instanceof LedgerChanged)) throw error;
    }
  }
  throw new ApiHttpError(
    409,
    "MEMBERSHIP_VERSION_CONFLICT",
    "成员提成已被其他设备修改，请刷新后重试",
  );
}
