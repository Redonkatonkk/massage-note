import type {
  ConfirmEmployeeSettlementInput,
  EmployeeSettlementPaymentScope,
  EmployeeSettlementQuery,
  HandoffEarning,
} from "@massage-note/contracts";
import { settlementUnsettledTotal, type calculateSettlementDays } from "@massage-note/domain";
import { dateOnly } from "../common/utc-date.js";
import { netHandoffEarnings } from "./handoff-splits.js";
import { sumConfiguredPayroll } from "./payroll-settlement-values.js";

type SnapshotName = { name: string; shortName: string | null };

export interface SettlementStatementRecord {
  id: string;
  businessDate: Date | string;
  startAt: Date | string;
  endAt: Date | string | null;
  serviceSnapshot: SnapshotName | null;
  addonSnapshots: { name: string; shortName: string }[];
  grossFeeBaseCents: bigint;
  totalLargeFeeWageCents: bigint;
  cashAllocatedServiceWageCents: bigint | null;
  cashServiceCents: bigint | null;
  cardServiceCents: bigint | null;
  giftCardServiceCents: bigint | null;
  cashTipCents: bigint | null;
  cardTipCents: bigint | null;
  giftCardTipCents: bigint | null;
}

type RejectSettlement = (
  status: 400 | 409,
  code: string,
  message: string,
  latestResource?: object,
) => never;

function iso(value: string | Date) {
  return typeof value === "string" ? value : value.toISOString();
}

export function acceptsSettlementHandoffs(query: EmployeeSettlementQuery) {
  return query.paymentScope !== "NON_CASH" && query.amountType !== "TIP";
}

export function buildSettlementStatement(
  storeId: string,
  member: { id: string; displayName: string; storeName: string; storeTimezone: string },
  query: EmployeeSettlementQuery,
  rows: readonly SettlementStatementRecord[],
  handoffEarnings: HandoffEarning[],
  generatedAt: string,
  fail: RejectSettlement,
) {
  const amountType = query.amountType ?? "ALL";
  const safeNumber = (value: bigint) => {
    const number = Number(value);
    if (!Number.isSafeInteger(number)) fail(400, "MONEY_OUT_OF_RANGE", "结算金额超出系统允许范围");
    return number;
  };
  const handoffNet = netHandoffEarnings(handoffEarnings);
  const records = rows
    .map((record) => {
      const cashLargeFeeWageCents =
        amountType === "TIP" ? 0n : (record.cashAllocatedServiceWageCents ?? 0n);
      const nonCashLargeFeeWageCents =
        amountType === "TIP" ? 0n : record.totalLargeFeeWageCents - cashLargeFeeWageCents;
      const cashTipCents = amountType === "SERVICE" ? 0n : (record.cashTipCents ?? 0n);
      const nonCashTipCents =
        amountType === "SERVICE"
          ? 0n
          : (record.cardTipCents ?? 0n) + (record.giftCardTipCents ?? 0n);
      const cashIncomeCents = cashLargeFeeWageCents + cashTipCents;
      const nonCashIncomeCents = nonCashLargeFeeWageCents + nonCashTipCents;
      return {
        id: record.id,
        businessDate:
          typeof record.businessDate === "string"
            ? record.businessDate
            : dateOnly(record.businessDate),
        startAt: iso(record.startAt),
        endAt: record.endAt === null ? null : iso(record.endAt),
        serviceName: record.serviceSnapshot?.name ?? "自定义项目",
        serviceShortName:
          record.serviceSnapshot?.shortName ?? record.serviceSnapshot?.name ?? "自定义",
        addons: record.addonSnapshots,
        grossFeeBaseCents: safeNumber(record.grossFeeBaseCents),
        cashServiceCents: safeNumber(record.cashServiceCents ?? 0n),
        cardServiceCents: safeNumber(record.cardServiceCents ?? 0n),
        giftCardServiceCents: safeNumber(record.giftCardServiceCents ?? 0n),
        nonCashServiceCents: safeNumber(
          (record.cardServiceCents ?? 0n) + (record.giftCardServiceCents ?? 0n),
        ),
        cashLargeFeeWageCents: safeNumber(cashLargeFeeWageCents),
        nonCashLargeFeeWageCents: safeNumber(nonCashLargeFeeWageCents),
        cashTipCents: safeNumber(cashTipCents),
        cardTipCents: safeNumber(amountType === "SERVICE" ? 0n : (record.cardTipCents ?? 0n)),
        giftCardTipCents: safeNumber(
          amountType === "SERVICE" ? 0n : (record.giftCardTipCents ?? 0n),
        ),
        nonCashTipCents: safeNumber(nonCashTipCents),
        cashIncomeCents: safeNumber(cashIncomeCents),
        nonCashIncomeCents: safeNumber(nonCashIncomeCents),
        totalIncomeCents: safeNumber(cashIncomeCents + nonCashIncomeCents),
      };
    })
    .filter(
      (record) =>
        includeRecord(record, query.paymentScope) &&
        (amountType !== "TIP" ||
          (query.paymentScope !== "NON_CASH" && record.cashTipCents !== 0) ||
          (query.paymentScope !== "CASH" && record.nonCashTipCents !== 0)),
    );
  if (records.length > 999)
    fail(
      400,
      "RECORD_LIMIT_EXCEEDED",
      `当前范围有 ${records.length} 笔已确认记工，最多支持 999 笔，请缩短日期区间`,
      { recordCount: records.length, limit: 999 },
    );
  const sum = (key: keyof (typeof records)[number]) =>
    safeNumber(
      records.reduce(
        (total, record) => total + (typeof record[key] === "number" ? BigInt(record[key]) : 0n),
        0n,
      ),
    );
  return {
    storeId,
    storeName: member.storeName,
    storeTimezone: member.storeTimezone,
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    paymentScope: query.paymentScope,
    amountType,
    employee: { membershipId: member.id, displayName: member.displayName },
    summary: {
      recordCount: records.length,
      cashServiceCents: sum("cashServiceCents"),
      nonCashServiceCents: sum("nonCashServiceCents"),
      cashLargeFeeWageCents: sum("cashLargeFeeWageCents"),
      nonCashLargeFeeWageCents: sum("nonCashLargeFeeWageCents"),
      cashTipCents: sum("cashTipCents"),
      nonCashTipCents: sum("nonCashTipCents"),
      cashIncomeCents: safeNumber(BigInt(sum("cashIncomeCents")) + handoffNet),
      nonCashIncomeCents: sum("nonCashIncomeCents"),
      totalIncomeCents:
        query.paymentScope === "CASH"
          ? safeNumber(BigInt(sum("cashIncomeCents")) + handoffNet)
          : query.paymentScope === "NON_CASH"
            ? sum("nonCashIncomeCents")
            : safeNumber(BigInt(sum("totalIncomeCents")) + handoffNet),
    },
    records,
    ...(handoffEarnings.length ? { handoffEarnings } : {}),
    generatedAt,
  };
}

function includeRecord(
  record: {
    cashServiceCents: number;
    nonCashServiceCents: number;
    cashTipCents: number;
    nonCashTipCents: number;
    cashIncomeCents: number;
    nonCashIncomeCents: number;
  },
  scope: EmployeeSettlementPaymentScope,
) {
  if (scope === "ALL") return true;
  if (scope === "CASH")
    return (
      record.cashServiceCents !== 0 || record.cashTipCents !== 0 || record.cashIncomeCents !== 0
    );
  return (
    record.nonCashServiceCents !== 0 ||
    record.nonCashTipCents !== 0 ||
    record.nonCashIncomeCents !== 0
  );
}

export function employeeSettlementQuote(
  query: EmployeeSettlementQuery,
  records: readonly { businessDate: string }[],
  days: ReturnType<typeof calculateSettlementDays>,
  revision: () => string,
  fail: RejectSettlement,
) {
  const unsettledCents = settlementUnsettledTotal(days, query.paymentScope);
  if (unsettledCents > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail(400, "AMOUNT_TOTAL_TOO_LARGE", "结算金额超出系统允许范围");
  }
  const recordDates = new Set(records.map((record) => record.businessDate));
  const relevant = days.filter(
    (day) =>
      recordDates.has(day.businessDate) &&
      (query.paymentScope === "ALL" ||
        (query.paymentScope === "CASH" ? day.hasCash : day.hasNonCash)),
  );
  const payout = sumConfiguredPayroll(days, query.paymentScope, () =>
    fail(400, "AMOUNT_TOTAL_TOO_LARGE", "结算金额超出系统允许范围"),
  );
  return {
    unsettledCents: Number(unsettledCents),
    ...(payout ? { payout } : {}),
    fullyConfirmed: payout
      ? relevant.length > 0 && unsettledCents === 0n
      : relevant.length > 0 &&
        relevant.every(
          (day) =>
            (query.paymentScope === "NON_CASH" ||
              !day.hasCash ||
              (day.cashSettled && day.cashUnsettledCents === 0n)) &&
            (query.paymentScope === "CASH" || !day.hasNonCash || day.nonCashSettled) &&
            (day.hasCash || day.hasNonCash || (day.cashConfirmed && day.nonCashConfirmed)),
        ),
    revision: revision(),
  };
}

export function employeeSettlementPayment(
  input: ConfirmEmployeeSettlementInput,
  preview: { records: readonly unknown[]; payment: ReturnType<typeof employeeSettlementQuote> },
  fail: RejectSettlement,
) {
  if (preview.payment.revision !== input.revision) {
    fail(409, "SETTLEMENT_DATA_CHANGED", "记工或结算状态已变化，请重新生成结算单后核对付款");
  }
  if (preview.records.length === 0) {
    fail(400, "EMPTY_SETTLEMENT", "当前范围没有可登记付款的已确认记工");
  }
  const payout = preview.payment.payout;
  const channel = input.payoutChannel;
  if (channel && !payout) fail(400, "PAYOUT_RULE_NOT_APPLICABLE", "当前范围没有对应的工资发放规则");
  const outstanding =
    channel === "CHECK"
      ? payout!.checkCents
      : channel === "CASH"
        ? input.dailyCashOnly
          ? payout!.dailyCashCents
          : payout!.cashCents
        : (payout?.legacyCents ?? preview.payment.unsettledCents);
  if (preview.payment.fullyConfirmed || (outstanding === 0 && (channel || payout))) {
    fail(409, "SETTLEMENT_ALREADY_CONFIRMED", "所选范围已确认结清，无需重复登记");
  }
  const unsettledCents = BigInt(outstanding);
  const deductionCents = BigInt(input.deductionCents);
  if (deductionCents > unsettledCents) {
    fail(400, "SETTLEMENT_DEDUCTION_TOO_LARGE", "抵扣金额不能超过本次未结金额");
  }
  const totalPaidCents =
    input.paidCents === undefined ? unsettledCents - deductionCents : BigInt(input.paidCents);
  if (totalPaidCents + deductionCents > unsettledCents) {
    fail(400, "SETTLEMENT_PAYMENT_TOO_LARGE", "实付与抵扣合计不能超过本次未结金额");
  }
  if (totalPaidCents + deductionCents === 0n && unsettledCents > 0n) {
    fail(400, "SETTLEMENT_PAYMENT_REQUIRED", "请输入本次实付金额或抵扣金额");
  }
  return { channel, unsettledCents, deductionCents, totalPaidCents };
}
