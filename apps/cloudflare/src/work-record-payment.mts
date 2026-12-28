import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { isGiftCardUsername } from "../../../packages/contracts/src/gift-card.ts";
import { giftCardUseTime } from "../../api/src/gift-cards/gift-card-ledger.ts";
import {
  confirmPaymentSchema,
  type ConfirmedPayment,
} from "../../../packages/contracts/src/work-record.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { DomainError } from "../../../packages/domain/src/errors.ts";
import {
  calculateWorkRecordFinance,
  type WorkRecordFinance,
} from "../../../packages/domain/src/finance.ts";
import { canWriteWorkRecord } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import {
  affectedCashQueries,
  clearBotBindings,
  guardCashSettlement,
  guardPayoutHistory,
  reopenCashSettlement,
  type CashSettlementAmounts,
} from "./work-record-effects.mts";
import { requireOpenDay } from "./board-d1.mts";
import { camelize } from "./d1-values.mts";
import { assertOneChanged, executeScopedStoreCommand } from "./store-command.mts";
import { activeMembershipRequired, confirmStoreScope } from "./store-scope.mts";
import {
  serializeMoneyFields,
  workRecordImage,
  workRecordMoney,
  workRecordNotFound,
  workRecordQueries,
  workRecordsFromResults,
} from "./work-record-read.mts";

export const workPaymentAmounts = [
  "cash_service_cents",
  "card_service_cents",
  "gift_card_service_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "gift_card_tip_cents",
];

function toSqlColumn(key: string) {
  return key.replace(/[A-Z]/g, (upper) => `_${upper.toLowerCase()}`);
}

export function financeValues(finance: WorkRecordFinance) {
  return Object.fromEntries(
    Object.entries(finance)
      .map(([key, value]) => [toSqlColumn(key), value])
      .filter(([column]) => workRecordMoney.includes(column as string)),
  ) as Record<string, bigint>;
}

export function workSqlValues(values: Record<string, unknown>) {
  return Object.values(values).map((value) => {
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "boolean") return Number(value);
    return value;
  });
}

export function workAssignments(columns: string[]) {
  return columns.map((column) => `${column} = ?`).join(", ");
}

function closedDay(businessDate: string): never {
  throw new ApiHttpError(
    409,
    "BUSINESS_DAY_CLOSED",
    "该营业日已经日结，请先取消日结再修改记工",
    undefined,
    { businessDate },
  );
}

export function workVersionConflict(record: object): never {
  throw new ApiHttpError(
    409,
    "WORK_RECORD_VERSION_CONFLICT",
    "记工已被其他设备修改，请刷新后重试",
    undefined,
    record,
  );
}

export function computeWorkPayment(
  record: ReturnType<typeof workRecordsFromResults>[number],
  input: ConfirmedPayment,
) {
  if (!record.serviceSnapshot)
    throw new ApiHttpError(409, "SERVICE_SELECTION_REQUIRED", "请先选择项目再确认付款");
  let finance: WorkRecordFinance;
  try {
    finance = calculateWorkRecordFinance({
      mainServiceAmountCents: record.serviceSnapshot.amountCents as bigint,
      mainServiceCommissionBps: record.serviceSnapshot.commissionBps as number,
      addons: record.addonSnapshots.map((addon) => ({
        amountCents: addon.amountCents as bigint,
        commissionBps: addon.commissionBps as number,
      })),
      discountAmountsCents: record.discountSnapshots.map(
        (discount) => discount.amountCents as bigint,
      ),
      cashServiceCents: BigInt(input.cashServiceCents),
      cardServiceCents: BigInt(input.cardServiceCents),
      giftCardServiceCents: BigInt(input.giftCardServiceCents),
      cashTipCents: BigInt(input.cashTipCents),
      cardTipCents: BigInt(input.cardTipCents),
      giftCardTipCents: BigInt(input.giftCardTipCents),
    });
  } catch (error) {
    if (error instanceof DomainError) throw new ApiHttpError(400, error.code, error.message);
    throw error;
  }
  if (
    Object.values(finance).some(
      (value) => typeof value === "bigint" && !Number.isSafeInteger(Number(value)),
    )
  ) {
    throw new ApiHttpError(400, "AMOUNT_TOTAL_TOO_LARGE", "金额合计超出系统允许范围，请检查输入");
  }
  const handoff = record as Record<string, unknown>;
  if (
    handoff.handoffFromDrawer === false &&
    ((handoff.handoffAmountCents as bigint) ?? 0n) >
      finance.cashAllocatedServiceWageCents + finance.cashTipCents
  ) {
    throw new ApiHttpError(
      400,
      "HANDOFF_EXCEEDS_CASH_INCOME",
      "分成金额不能超过分出人本单的现金收入",
    );
  }
  return finance;
}

export async function confirmWorkPayment(context: ApiContext) {
  // NAS validates the record ID and then the body after the membership: the body is read now and judged by `input`.
  const form = await readForm(context.request).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  const { database } = context;
  const selection = (storeId: string, id: string) => ({
    sql: "SELECT * FROM work_records WHERE store_id = ? AND id = ?",
    args: [storeId, id],
    order: "r.id",
  });
  let attemptedDate = "";

  return executeScopedStoreCommand(context, {
    route: "work-records/:recordId/confirm-payment",
    status: 200,
    httpStatus: 201,
    input: () => {
      const id = validate(uuidSchema.safeParse(context.params.recordId));
      if ("error" in form) throw form.error;
      const parsed = validate(confirmPaymentSchema.safeParse(form.value));
      return {
        id,
        input: {
          ...parsed,
          giftCardSerialNumber: parsed.giftCardSerialNumber?.trim() || null,
          giftCardIsOnline: isGiftCardUsername(parsed.giftCardSerialNumber),
        },
      };
    },
    payload: ({ id, input }) => ({ recordId: id, input }),
    // Read with the record: every commit under work-record:<id> also moves the record version the UPDATE below guards.
    versionScope: ({ id }) => `work-record:${id}`,
    // The record and everything the confirmation reads join the scope's own batch.
    reads: (storeId, { id }) => [
      ...workRecordQueries(database, selection(storeId, id)),
      database
        .prepare(
          `SELECT c.id FROM business_day_closings c JOIN work_records r ON r.store_id = c.store_id AND r.business_date = c.business_date
        WHERE r.store_id = ? AND r.id = ? AND c.status = 'CLOSED' LIMIT 1`,
        )
        .bind(storeId, id),
      ...affectedCashQueries(database, storeId, id),
    ],
    prepare: async (scope, { id, input }, now, results) => {
      const versionScope = `work-record:${id}`;
      const record = workRecordsFromResults(results)[0];
      const raw = results[0]?.results[0];
      if (!record || !raw || raw.deleted_at !== null) workRecordNotFound();
      if (raw.status === "PLACEHOLDER")
        throw new ApiHttpError(
          400,
          "PLACEHOLDER_READ_ONLY",
          "占位不包含记工或付款信息，只能删除或恢复",
        );
      const date = record.businessDate.slice(0, 10);
      attemptedDate = date;
      if (results[5]?.results.length) closedDay(date);
      const today = businessDateFor({
        startAt: context.deviceTime?.now ?? new Date(),
        timezone: context.deviceTime?.timezone ?? record.storeTimezoneSnapshot,
      });
      if (
        !canWriteWorkRecord({
          role: scope.role,
          isCurrentBusinessDay: date === today,
          isDayClosed: false,
        })
      ) {
        throw new ApiHttpError(
          403,
          "WORK_RECORD_WRITE_FORBIDDEN",
          "普通员工只能修改当前营业日的记工",
        );
      }
      const finance = computeWorkPayment(record, input);
      if (raw.version !== input.version) workVersionConflict(record);
      const previous = workRecordImage(raw);
      const cents = financeValues(finance);
      const payment = Object.fromEntries(
        workPaymentAmounts.map((column) => [column, cents[column]!]),
      );
      const update = {
        ...cents,
        status: "CONFIRMED",
        gift_card_serial_number: input.giftCardSerialNumber,
        gift_card_is_online: input.giftCardIsOnline,
        updated_by: scope.actorId,
        updated_at: now,
        version: input.version + 1,
      };
      const paymentUpdate = {
        ...payment,
        gift_card_serial_number: input.giftCardSerialNumber,
        gift_card_is_online: input.giftCardIsOnline,
        confirmed_by: scope.actorId,
        confirmed_at: now,
        gift_card_used_at: giftCardUseTime(
          input.giftCardSerialNumber,
          raw.gift_card_serial_number as string | null,
          (record.payment?.giftCardUsedAt as string | null | undefined) ?? null,
          now,
        ),
        updated_at: now,
        version: Number(record.payment?.version ?? 0) + 1,
      };
      const oldPayment = results[4]?.results[0];
      const paymentImage = oldPayment
        ? serializeMoneyFields(oldPayment, ["gift_card_is_online"])
        : null;
      const paymentId = oldPayment ? (oldPayment.id as string) : crypto.randomUUID();
      const nextPayment = {
        id: paymentId,
        work_record_id: id,
        created_at: oldPayment?.created_at ?? now,
        ...paymentUpdate,
      };
      const columns = Object.keys(nextPayment);
      const paymentAudit = auditMutation(context, scope, {
        action: "work_record.payment_confirmed",
        entityType: "work_record",
        entityId: id,
        businessDate: date,
        now,
        before: {
          status: raw.status,
          customerType: raw.customer_type,
          customerGender: raw.customer_gender,
          version: raw.version,
        },
        after: {
          status: update.status,
          version: update.version,
          ...camelize(payment),
          giftCardSerialNumber: input.giftCardSerialNumber,
          giftCardIsOnline: input.giftCardIsOnline,
          actualServiceCollectedCents: finance.actualServiceCollectedCents,
          totalTipCents: finance.totalTipCents,
          employeeTotalIncomeCents: finance.employeeTotalIncomeCents,
          paymentDifferenceCents: finance.paymentDifferenceCents,
        },
      });
      const settled = results[6]?.results[0] ?? null;
      const rules = results[7]?.results[0]?.payroll_payout_rules as string | null;
      const statements = [
        requireOpenDay(database, scope.storeId, date),
        guardCashSettlement(context, scope, date, record.employeeMembershipId, settled),
        guardPayoutHistory(database, scope.storeId, rules),
        database
          .prepare(
            `UPDATE work_records SET ${workAssignments(Object.keys(update))}
          WHERE id = ? AND store_id = ? AND version = ? AND deleted_at IS NULL`,
          )
          .bind(...workSqlValues(update), id, scope.storeId, input.version),
        assertOneChanged(database),
        oldPayment
          ? database
              .prepare(
                `UPDATE payment_breakdowns SET ${workAssignments(Object.keys(paymentUpdate))} WHERE work_record_id = ? AND version = ?`,
              )
              .bind(...workSqlValues(paymentUpdate), id, oldPayment.version)
          : database
              .prepare(
                `INSERT INTO payment_breakdowns (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
              )
              .bind(...workSqlValues(nextPayment)),
        assertOneChanged(database),
        auditRowChange(
          database,
          scope.storeId,
          paymentAudit.transactionId,
          "work_records",
          id,
          previous,
          { ...previous, ...update },
        ),
        auditRowChange(
          database,
          scope.storeId,
          paymentAudit.transactionId,
          "payment_breakdowns",
          paymentId,
          paymentImage,
          nextPayment,
        ),
        ...clearBotBindings(database, scope.storeId, id, now, paymentAudit.transactionId),
        ...(settled
          ? reopenCashSettlement(
              context,
              scope,
              settled,
              raw.status === "CONFIRMED" ? (record as unknown as CashSettlementAmounts) : null,
              finance,
              rules,
              now,
              paymentAudit.transactionId,
            )
          : []),
        ...paymentAudit.statements,
      ];
      return {
        versionScope,
        statements,
        body: { ...record, ...camelize(update), payment: camelize(nextPayment) },
      };
    },
    onConflict: async (scope, { id }, code) => {
      if (code === "CLOSING_CHANGED") closedDay(attemptedDate);
      const [permission, ...results] = await database.batch<Record<string, unknown>>([
        confirmStoreScope(database, scope),
        ...workRecordQueries(database, selection(scope.storeId, id)),
      ]);
      if (!permission?.results.length) activeMembershipRequired();
      const latest = workRecordsFromResults(results)[0];
      if (!latest) workRecordNotFound();
      return workVersionConflict(latest);
    },
  });
}
