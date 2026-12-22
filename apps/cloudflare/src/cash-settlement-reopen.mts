import { businessDateSchema, uuidSchema } from "../../../packages/contracts/src/common.ts";
import { reopenCashSchema } from "../../../packages/contracts/src/finance.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import {
  cashSettlementImage,
  cashSettlementMoney,
  serializeCashSettlement,
} from "./cash-settlement-values.mts";
import { moneyProjection, restoreMoneyColumns } from "./d1-values.mts";
import { assertOneChanged, executeStoreCommand } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
} from "./store-scope.mts";

const payMoney = [
  "service_wage_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "adjustment_cents",
  "total_paid_cents",
];
const handoffPayments = `FROM payroll_settlements p
  JOIN payroll_settlement_confirmations c ON c.payroll_settlement_id = p.id AND c.from_cash_handoff = 1
  WHERE p.store_id = ? AND p.period_start = ? AND p.membership_id = ? AND p.period_end = ? AND p.deleted_at IS NULL`;

export async function reopenCashSettlementRow(context: ApiContext) {
  const date = validate(businessDateSchema.safeParse(context.params.businessDate));
  const membershipId = validate(uuidSchema.safeParse(context.params.membershipId));
  const input = validate(reopenCashSchema.safeParse(await readForm(context.request)));
  const scope = await requireStoreCapability(context, "CASH_SETTLEMENT_MANAGE");
  const { database } = context;
  const keys = [scope.storeId, date, membershipId];
  const settlement = () =>
    database
      .prepare(
        `SELECT c.*, ${moneyProjection("c", cashSettlementMoney)} FROM daily_cash_settlements c
    WHERE c.store_id = ? AND c.business_date = ? AND c.membership_id = ? AND c.deleted_at IS NULL`,
      )
      .bind(...keys);
  const conflict = (row?: Record<string, unknown>): never => {
    throw new ApiHttpError(
      409,
      "CASH_SETTLEMENT_VERSION_CONFLICT",
      "现金结算状态已发生变化，请刷新后重试",
      undefined,
      row && serializeCashSettlement(cashSettlementImage(row)),
    );
  };
  return executeStoreCommand(
    context,
    scope,
    "cash-settlements/:date/:membershipId/reopen",
    { businessDate: date, membershipId, input },
    200,
    async (now) => {
      const [permission, cash, payroll] = await database.batch<Record<string, unknown>>([
        confirmStoreScope(database, scope),
        settlement(),
        database
          .prepare(`SELECT p.*, ${moneyProjection("p", payMoney)} ${handoffPayments} ORDER BY p.id`)
          .bind(...keys, date),
      ]);
      if (!permission?.results.length) activeMembershipRequired();
      const row = cash?.results[0];
      if (!row)
        throw new ApiHttpError(
          404,
          "CASH_SETTLEMENT_ROW_NOT_FOUND",
          "没有找到该员工在这个营业日的现金结算",
        );
      if (row.status !== "SETTLED" || row.version !== input.version) conflict(row);
      const id = row.id as string;
      const prior = cashSettlementImage(row);
      const change = {
        status: "UNSETTLED",
        version: input.version + 1,
        settled_at: null,
        settled_by: null,
        updated_at: now,
      };
      const reopened = { ...prior, ...change };
      const payments = payroll!.results;
      const versionTokens = JSON.stringify(
        payments.map((payment) => [payment.id, payment.version]),
      );
      const remove = {
        deleted_at: now,
        updated_at: now,
        deleted_by: scope.actorId,
        updated_by: scope.actorId,
        delete_reason: input.reason ?? "取消现金交接",
      };
      const audit = auditMutation(context, scope, {
        action: "cash_settlement.reopened",
        entityType: "daily_cash_settlement",
        entityId: id,
        businessDate: date,
        now,
        before: { status: row.status, version: row.version },
        after: {
          status: change.status,
          version: change.version,
          reversedDailyPayments: payments.length,
        },
        ...(input.reason && { reason: input.reason }),
      });
      return {
        body: serializeCashSettlement(reopened),
        versionScope: `cash-settlement:${scope.storeId}:${date}:${membershipId}`,
        statements: [
          database
            .prepare(
              `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
        (SELECT json_group_array(json_array(id, version)) FROM (SELECT p.id, p.version ${handoffPayments} ORDER BY p.id)) = ?)`,
            )
            .bind(...keys, date, versionTokens),
          database
            .prepare(
              `UPDATE daily_cash_settlements SET status = 'UNSETTLED', version = ?, settled_at = NULL, settled_by = NULL, updated_at = ?
        WHERE id = ? AND store_id = ? AND membership_id = ? AND status = 'SETTLED' AND deleted_at IS NULL AND version = ?`,
            )
            .bind(change.version, now, id, scope.storeId, membershipId, input.version),
          assertOneChanged(database),
          auditRowChange(
            database,
            scope.storeId,
            audit.transactionId,
            "daily_cash_settlements",
            id,
            prior,
            reopened,
          ),
          ...(payments.length
            ? [
                database
                  .prepare(
                    `UPDATE payroll_settlements SET deleted_at = ?, updated_at = ?, deleted_by = ?, updated_by = ?, delete_reason = ?,
          version = version + 1 WHERE id IN (SELECT p.id ${handoffPayments})`,
                  )
                  .bind(
                    now,
                    now,
                    scope.actorId,
                    scope.actorId,
                    remove.delete_reason,
                    ...keys,
                    date,
                  ),
                ...payments.map((payment) => {
                  const before = restoreMoneyColumns(payment);
                  return auditRowChange(
                    database,
                    scope.storeId,
                    audit.transactionId,
                    "payroll_settlements",
                    payment.id as string,
                    before,
                    { ...before, ...remove, version: Number(payment.version) + 1 },
                  );
                }),
              ]
            : []),
          ...audit.statements,
        ],
      };
    },
    async () => {
      const [permission, cash] = await database.batch<Record<string, unknown>>([
        confirmStoreScope(database, scope),
        settlement(),
      ]);
      if (!permission?.results.length) activeMembershipRequired();
      return conflict(cash?.results[0]);
    },
    201,
  );
}
