import type {
  EmployeeSettlementAmountType,
  EmployeeSettlementPaymentScope,
  PayrollPayoutTotals,
} from "@massage-note/contracts";
import type { calculateSettlementDays, SettlementScope } from "@massage-note/domain";
import { payrollPayoutHistory, payrollPayoutRulesOn } from "./payroll-payout-rules.js";

export function hasConfiguredPayrollPeriod(
  data: unknown,
  periodStart: string,
  periodEnd: string,
  scope: EmployeeSettlementPaymentScope,
  type: EmployeeSettlementAmountType = "ALL",
) {
  const history = payrollPayoutHistory(data);
  const rules = [
    payrollPayoutRulesOn(history, periodStart),
    ...history
      .filter(
        (revision) => revision.effectiveFrom > periodStart && revision.effectiveFrom <= periodEnd,
      )
      .map((revision) => revision.rules),
  ];
  return rules.some(
    (rule) =>
      rule &&
      ((scope !== "NON_CASH" &&
        ((type !== "TIP" && rule.CASH_SERVICE) || (type !== "SERVICE" && rule.CASH_TIP))) ||
        (scope !== "CASH" &&
          ((type !== "TIP" && rule.NON_CASH_SERVICE) ||
            (type !== "SERVICE" && rule.NON_CASH_TIP)))),
  );
}

export function sumConfiguredPayroll(
  days: ReturnType<typeof calculateSettlementDays>,
  scope: SettlementScope | null,
  amountTooLarge: () => never,
): PayrollPayoutTotals | undefined {
  const items = days.flatMap((day) =>
    day.payoutItems.filter((item) => scope === "ALL" || item.scope === scope),
  );
  if (!items.some((item) => item.configured)) return undefined;
  const sum = (field: keyof PayrollPayoutTotals) => {
    const total = items.reduce((value, item) => value + item[field], 0n);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) amountTooLarge();
    return Number(total);
  };
  return {
    cashCents: sum("cashCents"),
    checkCents: sum("checkCents"),
    dailyCashCents: sum("dailyCashCents"),
    legacyCents: sum("legacyCents"),
    directCents: sum("directCents"),
  };
}
