import { createHash, randomBytes } from "node:crypto";
import { employeeSettlementPayment } from "../../api/src/finance/employee-settlement-values.ts";
import {
  confirmEmployeeSettlementSchema,
  createEmployeeSettlementShareSchema,
  EMPLOYEE_SETTLEMENT_SHARE_TTL_MS,
} from "../../../packages/contracts/src/employee-settlement.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import {
  readSettlementSelection,
  rejectSettlement,
  requireSettlementSelection,
} from "./employee-settlement-read.mts";
import { payrollDateFields } from "./payroll-read.mts";
import { insertPayrollRow, type PayrollRow } from "./payroll-write.mts";
import { executeStoreCommand, retryWhenStoreMoved } from "./store-command.mts";
import { requireStoreCapability } from "./store-scope.mts";

function staleSettlement(): never {
  throw new ApiHttpError(
    409,
    "SETTLEMENT_DATA_CHANGED",
    "记工或结算状态已变化，请重新生成结算单后核对付款",
  );
}

export async function confirmEmployeeSettlement(context: ApiContext) {
  const scope = await requireStoreCapability(context, "PAYROLL_MANAGE");
  const input = validate(
    confirmEmployeeSettlementSchema.safeParse(await readForm(context.request)),
  );
  const { database } = context;
  const { storeId, actorId } = scope;
  return retryWhenStoreMoved(
    (moved) =>
      executeStoreCommand(
        context,
        scope,
        "employee-settlements/confirm",
        input,
        201,
        async (now) => {
          const selection = await readSettlementSelection(database, scope, input, "quote");
          const { member } = selection;
          if (member.role === "OWNER" || member.ownerMembershipId === member.id) {
            throw new ApiHttpError(
              403,
              "OWNER_PAYROLL_FORBIDDEN",
              "店主本人仅可生成结算资料，不能登记付款",
            );
          }
          const startAt = context.deviceTime?.now ?? now;
          if (
            input.dailyCashOnly &&
            (input.dateFrom !== input.dateTo ||
              input.payoutChannel !== "CASH" ||
              input.dateFrom > businessDateFor({ startAt, timezone: member.storeTimezone }))
          ) {
            throw new ApiHttpError(
              400,
              "INVALID_DAILY_PAYROLL_PAYOUT",
              "只可登记已有营业日当天的现金工资",
            );
          }
          const { channel, unsettledCents, deductionCents, totalPaidCents } =
            employeeSettlementPayment(input, selection.quote(now), rejectSettlement);
          const id = crypto.randomUUID();
          const amountType = input.amountType ?? "ALL";
          const dailyCashOnly = input.dailyCashOnly ?? false;
          const amountBased = channel !== undefined || input.paidCents !== undefined;
          const payoutChannel = channel ?? null;
          const row: PayrollRow = {
            id,
            store_id: storeId,
            membership_id: input.membershipId,
            settlement_date: businessDateFor({
              startAt,
              timezone: context.deviceTime?.timezone ?? member.storeTimezone,
            }),
            period_start: input.dateFrom,
            period_end: input.dateTo,
            service_wage_cents: 0n,
            cash_tip_cents: 0n,
            card_tip_cents: 0n,
            adjustment_cents: totalPaidCents,
            total_paid_cents: totalPaidCents,
            payment_method: channel ?? "OTHER",
            payment_scope: input.paymentScope,
            amount_type: amountType,
            note: "",
            created_by: actorId,
            updated_by: actorId,
            created_at: now,
            updated_at: now,
            version: 1,
            deleted_at: null,
            deleted_by: null,
            delete_reason: null,
          };
          const confirmation = {
            payrollSettlementId: id,
            unsettledCents,
            deductionCents,
            amountBased,
            payoutChannel,
            dailyCashOnly,
            fromCashHandoff: false,
            createdAt: now,
          };
          const insertConfirmation = database
            .prepare(
              `INSERT INTO payroll_settlement_confirmations
      (payroll_settlement_id, unsettled_cents, deduction_cents, amount_based, payout_channel, daily_cash_only, from_cash_handoff, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
            )
            .bind(
              id,
              unsettledCents.toString(),
              deductionCents.toString(),
              Number(amountBased),
              payoutChannel,
              Number(dailyCashOnly),
              now,
            );
          const audit = auditMutation(context, scope, {
            action:
              input.paidCents === undefined
                ? "payroll_settlement.confirmed"
                : "payroll_settlement.payment_recorded",
            entityType: "payroll_settlement",
            entityId: id,
            businessDate: null,
            now,
            before: null,
            after: {
              membershipId: input.membershipId,
              dateFrom: input.dateFrom,
              dateTo: input.dateTo,
              paymentScope: input.paymentScope,
              amountType,
              payoutChannel,
              dailyCashOnly,
              unsettledCents,
              deductionCents,
              totalPaidCents,
              revision: input.revision,
            },
          });
          return {
            // The scope embeds the UUID generated above for this attempt, so no other request can have committed under it.
            versionScope: `payroll:${id}`,
            expectedVersion: 0,
            body: { ...payrollDateFields(row), confirmation },
            statements: [
              requireSettlementSelection(database, scope, member),
              insertPayrollRow(database, row),
              insertConfirmation,
              ...audit.statements,
              auditRowChange(
                database,
                storeId,
                audit.transactionId,
                "payroll_settlements",
                id,
                null,
                row,
              ),
              auditRowChange(
                database,
                storeId,
                audit.transactionId,
                "payroll_settlement_confirmations",
                id,
                null,
                {
                  payroll_settlement_id: id,
                  unsettled_cents: unsettledCents,
                  deduction_cents: deductionCents,
                  amount_based: Number(amountBased),
                  payout_channel: payoutChannel,
                  daily_cash_only: Number(dailyCashOnly),
                  from_cash_handoff: 0,
                  created_at: now,
                },
              ),
            ],
          };
        },
        moved,
      ),
    staleSettlement,
  );
}

export async function createEmployeeSettlementShare(context: ApiContext) {
  const scope = await requireStoreCapability(context, "PAYROLL_MANAGE");
  const input = validate(
    createEmployeeSettlementShareSchema.safeParse(await readForm(context.request)),
  );
  const { database } = context;
  return retryWhenStoreMoved(
    (moved) =>
      executeStoreCommand(
        context,
        scope,
        "employee-settlements/shares",
        input,
        201,
        async (now) => {
          const selection = await readSettlementSelection(database, scope, input, "statement");
          const { storeId: _, employee, ...statement } = selection.statement(now);
          const snapshot = { ...statement, employee: { displayName: employee.displayName } };
          const id = crypto.randomUUID();
          const token = randomBytes(32).toString("base64url");
          const tokenHash = createHash("sha256").update(token).digest("hex");
          const expiresAt = new Date(
            Date.parse(now) + EMPLOYEE_SETTLEMENT_SHARE_TTL_MS,
          ).toISOString();
          const audit = auditMutation(context, scope, {
            action: "employee_settlement.share_created",
            entityType: "employee_settlement_share",
            entityId: id,
            businessDate: null,
            now,
            before: null,
            after: { ...input, expiresAt },
          });
          return {
            versionScope: `payroll-share:${id}`,
            expectedVersion: 0,
            body: {
              token,
              createdAt: now,
              expiresAt,
              employeeName: employee.displayName,
              dateFrom: snapshot.dateFrom,
              dateTo: snapshot.dateTo,
              totalIncomeCents: snapshot.summary.totalIncomeCents,
            },
            statements: [
              requireSettlementSelection(database, scope, selection.member),
              database
                .prepare(
                  `INSERT INTO employee_settlement_shares (id, store_id, token_hash, snapshot_json, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
                )
                .bind(id, scope.storeId, tokenHash, JSON.stringify(snapshot), now, expiresAt),
              ...audit.statements,
            ],
          };
        },
        moved,
      ),
    staleSettlement,
  );
}
