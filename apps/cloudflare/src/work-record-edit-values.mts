import type {
  HandoffSplitInput,
  UpdateWorkRecordInput,
} from "../../../packages/contracts/src/work-record.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { DomainError } from "../../../packages/domain/src/errors.ts";
import {
  calculateWorkRecordFinance,
  type WorkRecordFinance,
} from "../../../packages/domain/src/finance.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { auditMutation } from "./audit-d1.mts";
import { financeValues, workPaymentAmounts } from "./work-record-payment.mts";
import type { StoreScope } from "./store-scope.mts";
import type { workRecordsFromResults } from "./work-record-read.mts";

type Row = Record<string, unknown>;
export type WorkRecordBody = ReturnType<typeof workRecordsFromResults>[number] & Row;
const emptyHandoff = {
  handoff_recipient_membership_id: null,
  handoff_amount_cents: null,
  handoff_paid_business_date: null,
  handoff_from_drawer: null,
};

export function editDates(
  context: ApiContext,
  record: WorkRecordBody,
  input: UpdateWorkRecordInput,
) {
  const originalDate = record.businessDate.slice(0, 10);
  const originalStart = new Date(record.startAt as string);
  const changed =
    input.startAt !== undefined && Date.parse(input.startAt) !== originalStart.getTime();
  const start = changed ? new Date(input.startAt!) : originalStart;
  const timezone = context.deviceTime?.timezone ?? record.storeTimezoneSnapshot;
  const workDate = changed ? businessDateFor({ startAt: start, timezone }) : originalDate;
  if (input.businessDate && input.businessDate !== workDate) {
    throw new ApiHttpError(400, "BUSINESS_DATE_MISMATCH", "营业日必须由开始时间的设备本地日期确定");
  }
  return { originalDate, originalStart, start, changed, workDate, timezone };
}

export function endForEdit(
  record: WorkRecordBody,
  input: UpdateWorkRecordInput,
  start: Date,
  previousStart: Date,
  service: { durationMinutes: number } | null,
  addons: { durationMinutes: number | null }[],
) {
  const previousDuration = (record.serviceSnapshot?.durationMinutes ??
    record.actualDurationMinutes ??
    0) as number;
  const duration = service?.durationMinutes ?? previousDuration;
  const addonMinutes = addons.reduce((sum, addon) => sum + (addon.durationMinutes ?? 0), 0);
  const previousAddonMinutes = record.addonSnapshots.reduce(
    (sum, addon) => sum + Number(addon.durationMinutes ?? 0),
    0,
  );
  const delta = duration - previousDuration + addonMinutes - previousAddonMinutes;
  let end: Date | null;
  if (input.endAt !== undefined) end = input.endAt === null ? null : new Date(input.endAt);
  else if (!service && record.actualDurationMinutes === null) end = null;
  else if (record.endAt)
    end = new Date(
      start.getTime() +
        Math.max(0, Date.parse(record.endAt as string) - previousStart.getTime() + delta * 60_000),
    );
  else
    end =
      delta !== 0 || duration !== previousDuration
        ? new Date(start.getTime() + (duration + addonMinutes) * 60_000)
        : null;
  if (end && end < start)
    throw new ApiHttpError(400, "END_BEFORE_START", "结束时间不能早于开始时间");
  return {
    end_at: end?.toISOString() ?? null,
    actual_duration_minutes: end ? Math.round((end.getTime() - start.getTime()) / 60_000) : null,
  };
}

export function editedFinance(
  original: Row,
  service: { amountCents: bigint; commissionBps: number } | null,
  addons: { amountCents: bigint; commissionBps: number }[],
  discounts: { amountCents: bigint }[],
) {
  if (
    original.status === "CONFIRMED" &&
    workPaymentAmounts.some((column) => original[column] === null)
  ) {
    throw new ApiHttpError(
      409,
      "CONFIRMED_PAYMENT_MISSING",
      "已确认记工缺少付款字段，无法重新计算",
    );
  }
  const payment = (column: string) => (original[column] as bigint | null) ?? 0n;
  let finance: WorkRecordFinance;
  try {
    finance = calculateWorkRecordFinance({
      mainServiceAmountCents: service?.amountCents ?? 0n,
      mainServiceCommissionBps: service?.commissionBps ?? 0,
      addons,
      discountAmountsCents: discounts.map((d) => d.amountCents),
      cashServiceCents: payment("cash_service_cents"),
      cardServiceCents: payment("card_service_cents"),
      giftCardServiceCents: payment("gift_card_service_cents"),
      cashTipCents: payment("cash_tip_cents"),
      cardTipCents: payment("card_tip_cents"),
      giftCardTipCents: payment("gift_card_tip_cents"),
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
  const fields = financeValues(finance);
  const always = [
    "main_service_amount_cents",
    "addon_total_cents",
    "gross_fee_base_cents",
    "discount_total_cents",
    "discounted_fee_performance_cents",
    "main_service_wage_cents",
    "addon_wage_cents",
    "total_large_fee_wage_cents",
  ];
  const confirmed = [
    "total_tip_cents",
    "actual_service_collected_cents",
    "customer_total_paid_cents",
    "payment_difference_cents",
    "employee_total_income_cents",
    "cash_allocated_service_wage_cents",
    "cash_acquired_service_wage_cents",
    "cash_wage_shortfall_cents",
  ];
  return Object.fromEntries(
    (original.status === "CONFIRMED" ? [...always, ...confirmed] : always).map((key) => [
      key,
      fields[key],
    ]),
  );
}

export function pendingWorkPayment() {
  return {
    status: "PENDING_PAYMENT",
    ...emptyHandoff,
    ...Object.fromEntries(
      [
        ...workPaymentAmounts,
        "total_tip_cents",
        "actual_service_collected_cents",
        "customer_total_paid_cents",
        "payment_difference_cents",
        "employee_total_income_cents",
        "cash_allocated_service_wage_cents",
        "cash_acquired_service_wage_cents",
        "cash_wage_shortfall_cents",
        "gift_card_serial_number",
      ].map((column) => [column, null]),
    ),
    gift_card_is_online: false,
    tip_settled_manual_flag: false,
    large_fee_settled_manual_flag: false,
  };
}

export function handoffChange(
  original: Row,
  next: Row,
  edit: HandoffSplitInput | null | undefined,
  date: string,
  employeeRole: string,
) {
  const payerChanged = original.employee_membership_id !== next.employee_membership_id;
  if (edit === undefined)
    return { fields: payerChanged ? emptyHandoff : {}, guardDate: null, validateRecipient: false };
  const previousDate = original.handoff_paid_business_date as string | null;
  if (edit === null)
    return { fields: emptyHandoff, guardDate: previousDate, validateRecipient: false };
  if (edit.recipientMembershipId === next.employee_membership_id) {
    throw new ApiHttpError(400, "HANDOFF_RECIPIENT_IS_PAYER", "分成收款人不能是分出人");
  }
  const amount = BigInt(edit.amountCents);
  if (
    !payerChanged &&
    original.handoff_recipient_membership_id === edit.recipientMembershipId &&
    original.handoff_amount_cents === amount
  ) {
    return { fields: {}, guardDate: null, validateRecipient: false };
  }
  const postingDate = previousDate ?? date;
  return {
    fields: {
      handoff_amount_cents: amount,
      handoff_paid_business_date: postingDate,
      handoff_recipient_membership_id: edit.recipientMembershipId,
      handoff_from_drawer: payerChanged
        ? employeeRole !== "EMPLOYEE"
        : (original.handoff_from_drawer ?? employeeRole !== "EMPLOYEE"),
    },
    guardDate: postingDate,
    validateRecipient: true,
  };
}

export function assertHandoffBalance(row: Row) {
  if (
    row.handoff_from_drawer === false &&
    ((row.handoff_amount_cents as bigint | null) ?? 0n) >
      ((row.cash_allocated_service_wage_cents as bigint | null) ?? 0n) +
        ((row.cash_tip_cents as bigint | null) ?? 0n)
  ) {
    throw new ApiHttpError(
      400,
      "HANDOFF_EXCEEDS_CASH_INCOME",
      "分成金额不能超过分出人本单的现金收入",
    );
  }
}

function handoffSnapshot(row: Row) {
  if (row.handoff_amount_cents == null || !row.handoff_paid_business_date) return null;
  return {
    employeeMembershipId: row.employee_membership_id,
    recipientMembershipId: row.handoff_recipient_membership_id,
    amountCents: String(row.handoff_amount_cents),
    paidBusinessDate: row.handoff_paid_business_date as string,
    fromDrawer: row.handoff_from_drawer,
    businessDate: row.business_date as string,
  };
}

export function handoffAudits(
  context: ApiContext,
  scope: StoreScope,
  id: string,
  before: Row,
  after: Row,
  now: string,
  transactionId: string,
) {
  const prior = handoffSnapshot(before);
  const next = handoffSnapshot(after);
  if (JSON.stringify(prior) === JSON.stringify(next)) return [];
  const dates = [
    ...new Set([
      prior?.businessDate,
      next?.businessDate,
      prior?.paidBusinessDate,
      next?.paidBusinessDate,
    ]),
  ];
  return dates.flatMap((date) =>
    date
      ? auditMutation(context, scope, {
          action: "work_record.handoff_split_changed",
          entityType: "work_record",
          entityId: id,
          businessDate: date,
          now,
          transactionId,
          before: prior,
          after: next,
        }).statements
      : [],
  );
}

export function workEditAuditSnapshot(row: Row) {
  return {
    employeeMembershipId: row.employee_membership_id,
    businessDate: row.business_date,
    startAt: row.start_at,
    grossFeeBaseCents: row.gross_fee_base_cents,
    discountTotalCents: row.discount_total_cents,
    automaticDiscountSuppressed: row.automatic_discount_suppressed,
    isHighlighted: row.is_highlighted,
    isDispatchExcluded: row.is_dispatch_excluded,
    customerType: row.customer_type,
    customerGender: row.customer_gender,
    version: row.version,
  };
}
