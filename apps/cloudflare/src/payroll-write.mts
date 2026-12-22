import { payrollPayoutHistory } from "../../api/src/finance/payroll-payout-rules.ts";
import {
  hasConfiguredPayrollPeriod,
  sumConfiguredPayroll,
} from "../../api/src/finance/payroll-settlement-values.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  createPayrollSettlementSchema,
  deletePayrollSettlementSchema,
  restorePayrollSettlementSchema,
  updatePayrollSettlementSchema,
  type UpdatePayrollSettlementInput,
} from "../../../packages/contracts/src/finance.ts";
import type {
  EmployeeSettlementAmountType,
  EmployeeSettlementPaymentScope,
} from "../../../packages/contracts/src/employee-settlement.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { calculatePayrollPaymentTotal } from "../../../packages/domain/src/finance.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import { calculateMemberPayroll, memberPayrollQueries } from "./board-payroll.mts";
import {
  payrollDateFields,
  payrollJoin,
  payrollNotFound,
  payrollParts,
  payrollProjection,
} from "./payroll-read.mts";
import { assertOneChanged, executeStoreCommand, retryWhenStoreMoved } from "./store-command.mts";
import { requireStoreCapability, type StoreScope } from "./store-scope.mts";

type Row = Record<string, unknown>;
export interface PayrollRow extends Row {
  id: string;
  store_id: string;
  membership_id: string;
  period_start: string;
  period_end: string;
  settlement_date: string;
  service_wage_cents: bigint;
  cash_tip_cents: bigint;
  card_tip_cents: bigint;
  adjustment_cents: bigint;
  total_paid_cents: bigint;
  payment_method: string;
  payment_scope: EmployeeSettlementPaymentScope | null;
  amount_type: EmployeeSettlementAmountType;
  note: string;
  version: number;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
  deleted_by: string | null;
  delete_reason: string | null;
}

interface StorePayroll {
  ownerMembershipId: string | null;
  timezone: string;
  rules: string | null;
  revision: number;
}

const storedRoute = "/api/v1/stores/:storeId/payroll-settlements";
const financialRevision =
  "COALESCE((SELECT version FROM store_financial_versions WHERE store_id = s.id), 0)";

function auditFields(row: PayrollRow) {
  const {
    membership_id,
    settlement_date,
    period_start,
    period_end,
    service_wage_cents,
    cash_tip_cents,
    card_tip_cents,
    adjustment_cents,
    total_paid_cents,
    payment_method,
    payment_scope,
    amount_type,
    note,
    version,
  } = row;
  return {
    membershipId: membership_id,
    settlementDate: settlement_date,
    periodStart: period_start,
    periodEnd: period_end,
    serviceWageCents: service_wage_cents,
    cashTipCents: cash_tip_cents,
    cardTipCents: card_tip_cents,
    adjustmentCents: adjustment_cents,
    totalPaidCents: total_paid_cents,
    paymentMethod: payment_method,
    paymentScope: payment_scope,
    amountType: amount_type,
    note,
    version,
  };
}

function payrollAudit(
  context: ApiContext,
  scope: StoreScope,
  action: string,
  before: PayrollRow | null,
  after: PayrollRow,
  reason?: string,
) {
  const change = auditMutation(context, scope, {
    action: `payroll_settlement.${action}`,
    entityType: "payroll_settlement",
    entityId: after.id,
    businessDate: null,
    now: after.updated_at,
    ...(reason && { reason }),
    before: !before
      ? null
      : action === "restored"
        ? { deletedAt: before.deleted_at, deletedBy: before.deleted_by, version: before.version }
        : auditFields(before),
    after:
      action === "deleted"
        ? {
            deletedAt: after.deleted_at,
            deletedBy: after.deleted_by,
            deleteReason: after.delete_reason,
            version: after.version,
          }
        : action === "restored"
          ? { deletedAt: null, version: after.version }
          : auditFields(after),
  });
  return [
    ...change.statements,
    auditRowChange(
      context.database,
      scope.storeId,
      change.transactionId,
      "payroll_settlements",
      after.id,
      before,
      after,
    ),
  ];
}

function versionGuard(database: D1Database, scope: StoreScope, store: StorePayroll) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
    SELECT 1 FROM stores s WHERE s.id = ? AND s.owner_membership_id IS ? AND ${financialRevision} = ?))`,
    )
    .bind(scope.storeId, store.ownerMembershipId, store.revision);
}

function storePayroll(database: D1Database, scope: StoreScope) {
  return database
    .prepare(
      `SELECT s.owner_membership_id AS ownerMembershipId, s.timezone, s.payroll_payout_rules AS rules,
    ${financialRevision} AS revision FROM stores s WHERE s.id = ? AND s.status = 'ACTIVE' AND s.deleted_at IS NULL`,
    )
    .bind(scope.storeId);
}

function targetMembership(database: D1Database, scope: StoreScope, id: string) {
  return database
    .prepare(
      "SELECT id, display_name AS displayName, role, status FROM store_memberships WHERE store_id = ? AND id = ?",
    )
    .bind(scope.storeId, id);
}

function assertPayable(
  store: StorePayroll | undefined,
  membershipId: string,
  member: Row | null | undefined,
): asserts store is StorePayroll {
  if (!store || !member)
    throw new ApiHttpError(404, "PAYROLL_MEMBER_NOT_FOUND", "没有找到该店的工资结算对象");
  if (store.ownerMembershipId === membershipId) {
    throw new ApiHttpError(
      403,
      "OWNER_PAYROLL_FORBIDDEN",
      "店主本人的服务收入不进入老板尚欠和工资结算",
    );
  }
}

function payrollRules(store: StorePayroll): unknown {
  return store.rules === null ? null : JSON.parse(store.rules);
}

function assertLegacy(
  store: StorePayroll,
  row: Pick<PayrollRow, "period_start" | "period_end" | "payment_scope" | "amount_type">,
) {
  if (
    hasConfiguredPayrollPeriod(
      payrollRules(store),
      row.period_start,
      row.period_end,
      row.payment_scope ?? "ALL",
      row.amount_type,
    )
  ) {
    throw new ApiHttpError(
      409,
      "PAYROLL_PAYOUT_PREVIEW_REQUIRED",
      "所选项目有工资发放规则，请从上方区间结算单选择发放方式并登记",
    );
  }
}

function assertTotal(amount: bigint, reason?: string, amountBased = false) {
  if (amount > BigInt(Number.MAX_SAFE_INTEGER) || amount < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new ApiHttpError(400, "AMOUNT_TOTAL_TOO_LARGE", "本次支付总额超出系统允许范围");
  }
  if (amount >= 0n) return;
  if (amountBased)
    throw new ApiHttpError(400, "SETTLEMENT_PAYMENT_NEGATIVE", "分次付款的实付金额不能为负数");
  if (!reason)
    throw new ApiHttpError(
      400,
      "NEGATIVE_PAYROLL_CONFIRMATION_REQUIRED",
      "负数支付总额必须二次确认并填写原因",
    );
}

function payoutChanged(): never {
  throw new ApiHttpError(
    409,
    "SETTLEMENT_DATA_CHANGED",
    "这笔发放会超过当前未结金额，请核对该区间的付款记录",
  );
}

async function assertPayout(
  database: D1Database,
  scope: StoreScope,
  store: StorePayroll,
  row: PayrollRow,
  confirmation: NonNullable<ReturnType<typeof payrollParts>["confirmation"]>,
  exclude?: string,
) {
  const { membership_id, period_start, period_end, amount_type, payment_scope, total_paid_cents } =
    row;
  const { payoutChannel, dailyCashOnly, deductionCents } = confirmation;
  const [current, ...inputs] = await database.batch<Row>([
    storePayroll(database, scope),
    ...memberPayrollQueries(
      database,
      scope.storeId,
      membership_id,
      period_start,
      period_end,
      exclude,
    ),
  ]);
  if (current?.results[0]?.revision !== store.revision) payoutChanged();
  const { days } = calculateMemberPayroll(inputs, payrollPayoutHistory(payrollRules(store)), {
    membershipId: membership_id,
    dateFrom: period_start,
    dateTo: period_end,
    amountType: amount_type,
    paymentScope: payment_scope ?? "ALL",
  });
  const totals = sumConfiguredPayroll(days, payment_scope, () => {
    throw new ApiHttpError(400, "AMOUNT_TOTAL_TOO_LARGE", "结算金额超出系统允许范围");
  });
  const due =
    payoutChannel === "CHECK"
      ? totals?.checkCents
      : dailyCashOnly
        ? totals?.dailyCashCents
        : totals?.cashCents;
  if (due === undefined || total_paid_cents + deductionCents > BigInt(due)) payoutChanged();
}

function writeAmounts(input: {
  serviceWageCents: bigint;
  cashTipCents: bigint;
  cardTipCents: bigint;
  adjustmentCents: bigint;
}) {
  return {
    service_wage_cents: input.serviceWageCents,
    cash_tip_cents: input.cashTipCents,
    card_tip_cents: input.cardTipCents,
    adjustment_cents: input.adjustmentCents,
    total_paid_cents: calculatePayrollPaymentTotal(input),
  };
}

function patchedAmounts(input: UpdatePayrollSettlementInput, row: PayrollRow) {
  const serviceWageCents = BigInt(input.serviceWageCents ?? row.service_wage_cents);
  const cashTipCents = BigInt(input.cashTipCents ?? row.cash_tip_cents);
  const cardTipCents = BigInt(input.cardTipCents ?? row.card_tip_cents);
  const adjustmentCents =
    input.totalPaidCents === undefined
      ? BigInt(input.adjustmentCents ?? row.adjustment_cents)
      : BigInt(input.totalPaidCents) - serviceWageCents - cashTipCents - cardTipCents;
  return writeAmounts({ serviceWageCents, cashTipCents, cardTipCents, adjustmentCents });
}

function sqlValue(value: unknown) {
  return typeof value === "bigint" ? value.toString() : value;
}

export function insertPayrollRow(database: D1Database, row: PayrollRow) {
  const columns = Object.keys(row);
  return database
    .prepare(
      `INSERT INTO payroll_settlements (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    )
    .bind(...Object.values(row).map(sqlValue));
}

export async function createPayrollSettlement(context: ApiContext) {
  const scope = await requireStoreCapability(context, "PAYROLL_MANAGE");
  const input = validate(createPayrollSettlementSchema.safeParse(await readForm(context.request)));
  const { database } = context;
  const id = crypto.randomUUID();
  const exhausted = (): never => {
    throw new ApiHttpError(409, "SETTLEMENT_DATA_CHANGED", "工资结算数据已变化，请刷新后重试");
  };
  return retryWhenStoreMoved(
    (moved) =>
      executeStoreCommand(
        context,
        scope,
        { storedRoute },
        input,
        201,
        async (now) => {
          const [storeRow, memberRow] = await database.batch<Row>([
            storePayroll(database, scope),
            targetMembership(database, scope, input.membershipId),
          ]);
          const store = storeRow?.results[0] as StorePayroll | undefined;
          const membership = memberRow?.results[0];
          assertPayable(store, input.membershipId, membership);
          const compact = "totalPaidCents" in input;
          const amounts = compact
            ? writeAmounts({
                serviceWageCents: 0n,
                cashTipCents: 0n,
                cardTipCents: 0n,
                adjustmentCents: BigInt(input.totalPaidCents),
              })
            : writeAmounts({
                serviceWageCents: BigInt(input.serviceWageCents),
                cashTipCents: BigInt(input.cashTipCents),
                cardTipCents: BigInt(input.cardTipCents),
                adjustmentCents: BigInt(input.adjustmentCents),
              });
          const reason = compact ? undefined : input.negativeTotalReason;
          const row: PayrollRow = {
            id,
            store_id: scope.storeId,
            membership_id: input.membershipId,
            settlement_date: compact
              ? businessDateFor({
                  startAt: context.deviceTime?.now ?? now,
                  timezone: context.deviceTime?.timezone ?? store.timezone,
                })
              : input.settlementDate,
            period_start: input.periodStart,
            period_end: input.periodEnd,
            ...amounts,
            payment_method: compact ? "OTHER" : input.paymentMethod,
            payment_scope: compact ? input.paymentScope : null,
            amount_type: compact ? (input.amountType ?? "ALL") : "ALL",
            note: compact ? "" : input.note,
            version: 1,
            created_at: now,
            updated_at: now,
            created_by: scope.actorId,
            updated_by: scope.actorId,
            deleted_at: null,
            deleted_by: null,
            delete_reason: null,
          };
          assertLegacy(store, row);
          assertTotal(row.total_paid_cents, reason);
          // The scope embeds the UUID generated for this request; earlier attempts of the retry loop never committed under it.
          return {
            versionScope: `payroll:${id}`,
            expectedVersion: 0,
            body: { ...payrollDateFields(row), membership, confirmation: null },
            statements: [
              versionGuard(database, scope, store),
              insertPayrollRow(database, row),
              ...payrollAudit(context, scope, "created", null, row, reason),
            ],
          };
        },
        moved,
      ),
    exhausted,
  );
}

const mutations = {
  updated: { route: `${storedRoute}/:id`, status: 200 },
  deleted: { route: `DELETE ${storedRoute}/:id`, status: 200 },
  restored: { route: `${storedRoute}/:id/restore`, status: 201 },
};

type PayrollChange =
  | {
      action: "updated";
      input: ReturnType<typeof updatePayrollSettlementSchema.parse>;
    }
  | {
      action: "deleted";
      input: ReturnType<typeof deletePayrollSettlementSchema.parse>;
    }
  | {
      action: "restored";
      input: ReturnType<typeof restorePayrollSettlementSchema.parse>;
    };

function readChange(action: keyof typeof mutations, value: unknown): PayrollChange {
  if (action === "updated")
    return { action, input: validate(updatePayrollSettlementSchema.safeParse(value)) };
  if (action === "deleted")
    return { action, input: validate(deletePayrollSettlementSchema.safeParse(value)) };
  return { action, input: validate(restorePayrollSettlementSchema.safeParse(value)) };
}

function payrollEdit(current: PayrollRow, input: UpdatePayrollSettlementInput) {
  return {
    ...current,
    ...patchedAmounts(input, current),
    membership_id: input.membershipId ?? current.membership_id,
    period_start: input.periodStart ?? current.period_start,
    period_end: input.periodEnd ?? current.period_end,
    payment_scope: input.paymentScope ?? current.payment_scope,
    amount_type: input.amountType ?? current.amount_type,
    settlement_date: input.settlementDate ?? current.settlement_date,
    payment_method: input.paymentMethod ?? current.payment_method,
    note: input.note ?? current.note,
  };
}

async function changePayrollSettlement(context: ApiContext, action: keyof typeof mutations) {
  const scope = await requireStoreCapability(context, "PAYROLL_MANAGE");
  const id = validate(uuidSchema.safeParse(context.params.settlementId));
  const change = readChange(action, await readForm(context.request));
  const { input } = change;
  const { database } = context;
  const select = () =>
    database
      .prepare(
        `SELECT ${payrollProjection} FROM payroll_settlements p ${payrollJoin}
    WHERE p.store_id = ? AND p.id = ?`,
      )
      .bind(scope.storeId, id);
  const conflict = (row: Row): never => {
    const { columns, membership, confirmation } = payrollParts(row);
    throw new ApiHttpError(
      409,
      "PAYROLL_SETTLEMENT_VERSION_CONFLICT",
      "工资结算记录已发生变化，请刷新后重试",
      undefined,
      { ...payrollDateFields(columns), membership, confirmation },
    );
  };
  const { route, status } = mutations[action];
  const latestConflict = async (): Promise<never> => {
    const latest = await select().first<Row>();
    if (!latest) payrollNotFound();
    return conflict(latest);
  };
  return retryWhenStoreMoved(
    (moved) =>
      executeStoreCommand(
        context,
        scope,
        { storedRoute: route },
        { settlementId: id, input },
        200,
        async (now) => {
          const [storeRead, paymentRead] = await database.batch<Row>([
            storePayroll(database, scope),
            select(),
          ]);
          const row = paymentRead?.results[0];
          if (!row || Boolean(row.deleted_at) !== (action === "restored")) payrollNotFound();
          const { columns, membership: originalMember, confirmation } = payrollParts(row);
          if (confirmation?.fromCashHandoff) {
            throw new ApiHttpError(
              409,
              "PAYROLL_CASH_HANDOFF_PAYMENT",
              "此工资由现金交接登记，请在对应营业日更正现金交接",
            );
          }
          const before = columns as PayrollRow;
          const store = storeRead?.results[0] as StorePayroll | undefined;
          const after =
            change.action === "updated" ? payrollEdit(before, change.input) : { ...before };
          let membership: Row | null = originalMember;
          let reason: string | undefined;
          if (change.action === "deleted") {
            reason = change.input.reason;
            Object.assign(after, {
              deleted_at: now,
              deleted_by: scope.actorId,
              delete_reason: reason ?? null,
            });
          } else {
            if (after.membership_id !== before.membership_id)
              membership = await targetMembership(
                database,
                scope,
                after.membership_id,
              ).first<Row>();
            assertPayable(store, after.membership_id, membership);
            if (change.action === "updated") {
              reason = change.input.negativeTotalReason;
              if (after.period_end < after.period_start)
                throw new ApiHttpError(
                  400,
                  "INVALID_PAYROLL_PERIOD",
                  "覆盖结束日期不能早于开始日期",
                );
              assertTotal(after.total_paid_cents, reason, confirmation?.amountBased);
              if (confirmation?.payoutChannel) {
                if (
                  (change.input.paymentMethod &&
                    change.input.paymentMethod !== confirmation.payoutChannel) ||
                  (confirmation.dailyCashOnly && after.period_start !== after.period_end)
                ) {
                  throw new ApiHttpError(
                    400,
                    "PAYROLL_PAYOUT_METHOD_FIXED",
                    "发放方式须与付款记录一致，日结现金仅可登记一天",
                  );
                }
                await assertPayout(
                  database,
                  scope,
                  store,
                  { ...after, payment_scope: after.payment_scope ?? "ALL" },
                  confirmation,
                  id,
                );
              } else if (
                after.period_start !== before.period_start ||
                after.period_end !== before.period_end ||
                after.membership_id !== before.membership_id ||
                after.payment_scope !== before.payment_scope ||
                after.amount_type !== before.amount_type
              ) {
                assertLegacy(store, after);
              }
            } else {
              if (confirmation?.payoutChannel)
                await assertPayout(database, scope, store, after, confirmation);
              Object.assign(after, { deleted_at: null, deleted_by: null, delete_reason: null });
            }
          }
          if (before.version !== input.version) conflict(row);
          Object.assign(after, {
            updated_at: now,
            updated_by: scope.actorId,
            version: before.version + 1,
          });
          const changed = Object.entries(after).filter(([key, value]) => value !== before[key]);
          const update = database
            .prepare(
              `UPDATE payroll_settlements SET ${changed.map(([column]) => `${column} = ?`).join(", ")}
      WHERE id = ? AND store_id = ? AND version = ? AND deleted_at ${action === "restored" ? "IS NOT NULL" : "IS NULL"}`,
            )
            .bind(...changed.map(([, value]) => sqlValue(value)), id, scope.storeId, input.version);
          return {
            versionScope: `payroll:${id}`,
            body: { ...payrollDateFields(after), membership, confirmation },
            statements: [
              ...(store ? [versionGuard(database, scope, store)] : []),
              update,
              assertOneChanged(database),
              ...payrollAudit(context, scope, action, before, after, reason),
            ],
          };
        },
        moved,
        status,
        { versionScope: `payroll:${id}` },
      ),
    latestConflict,
  );
}

export const updatePayrollSettlement = (context: ApiContext) =>
  changePayrollSettlement(context, "updated");
export const removePayrollSettlement = (context: ApiContext) =>
  changePayrollSettlement(context, "deleted");
export const restorePayrollSettlement = (context: ApiContext) =>
  changePayrollSettlement(context, "restored");
