import type { CreateEmployeeSummaryDeliveryInput, StoreRole } from "@massage-note/contracts";
import { idempotencyRequestHash } from "../common/idempotency-hash.js";

/** Shared by the NAS service and the Cloudflare Worker so both backends queue identical employee summary jobs. */
export const summaryQueuedAction = "finance.employee_summary_delivery_queued";

function sortedRequestHash(value: Record<string, unknown>, membershipIds: readonly string[]) {
  return idempotencyRequestHash({ ...value, membershipIds: [...new Set(membershipIds)].sort() });
}

export function summaryRequestHash(input: CreateEmployeeSummaryDeliveryInput) {
  return sortedRequestHash(input, input.membershipIds);
}

/** Jobs queued before snapshots stored a request hash keep the original filters in the audit log. */
export function legacySummaryRequestHash(
  snapshot: Record<string, unknown>,
  auditAfter: Record<string, unknown> | null | undefined,
) {
  return (
    snapshot.requestHash ??
    (auditAfter ? sortedRequestHash(auditAfter, auditAfter.membershipIds as string[]) : null)
  );
}

export function isSameSummaryRequest(
  existing: {
    documentType: string;
    periodStart: string;
    periodEnd: string;
    paymentScope: string;
    recipientPhoneE164: string;
  },
  input: CreateEmployeeSummaryDeliveryInput,
  previousHash: unknown,
) {
  return (
    previousHash === summaryRequestHash(input) &&
    existing.documentType === "EMPLOYEE_SUMMARY" &&
    existing.periodStart === input.dateFrom &&
    existing.periodEnd === input.dateTo &&
    existing.paymentScope === input.paymentMethod &&
    existing.recipientPhoneE164 === input.recipientPhoneE164
  );
}

export function summaryAuditAfter(input: CreateEmployeeSummaryDeliveryInput) {
  return {
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    paymentMethod: input.paymentMethod,
    amountType: input.amountType,
    highlightFilter: input.highlightFilter,
    membershipIds: input.membershipIds,
    recipientPhoneE164: input.recipientPhoneE164,
  };
}

export interface SummaryEmployeeTotals {
  membershipId: string;
  displayName: string;
  role: StoreRole;
  defaultCommissionBps: number | null;
  hasDifferentItemCommission: boolean;
  recordCount: number;
  mainServiceAmountCents: bigint;
  addonTotalCents: bigint;
  grossFeeBaseCents: bigint;
  totalTipCents: bigint;
  totalLargeFeeWageCents: bigint;
  employeeIncomeCents: bigint;
}

export function buildSummarySnapshot(
  context: {
    requestHash: string;
    storeName: string;
    storeTimezone: string;
    filters: Pick<
      CreateEmployeeSummaryDeliveryInput,
      "dateFrom" | "dateTo" | "paymentMethod" | "amountType" | "highlightFilter"
    >;
    generatedAt: string;
  },
  employees: readonly SummaryEmployeeTotals[],
  outOfRange: () => never,
) {
  const safeNumber = (value: bigint) => {
    const number = Number(value);
    if (!Number.isSafeInteger(number)) outOfRange();
    return number;
  };
  return {
    documentType: "EMPLOYEE_SUMMARY" as const,
    requestHash: context.requestHash,
    storeName: context.storeName,
    storeTimezone: context.storeTimezone,
    dateFrom: context.filters.dateFrom,
    dateTo: context.filters.dateTo,
    paymentMethod: context.filters.paymentMethod,
    amountType: context.filters.amountType,
    highlightFilter: context.filters.highlightFilter,
    employees: employees.map((employee) => ({
      membershipId: employee.membershipId,
      displayName: employee.displayName,
      role: employee.role,
      defaultCommissionBps: employee.defaultCommissionBps,
      hasDifferentItemCommission: employee.hasDifferentItemCommission,
      recordCount: employee.recordCount,
      mainServiceAmountCents: safeNumber(employee.mainServiceAmountCents),
      addonTotalCents: safeNumber(employee.addonTotalCents),
      grossFeeBaseCents: safeNumber(employee.grossFeeBaseCents),
      totalTipCents: safeNumber(employee.totalTipCents),
      totalLargeFeeWageCents: safeNumber(employee.totalLargeFeeWageCents),
      employeeIncomeCents: safeNumber(employee.employeeIncomeCents),
    })),
    generatedAt: context.generatedAt,
  };
}
