import type { PayrollPayoutRevision, PayrollPayoutRules } from "@massage-note/contracts";
import type { Prisma } from "@massage-note/database";

export interface StoreSnapshotFields {
  id: string;
  name: string;
  timezone: string;
  businessCutoffLocal: string;
  globalCommissionBps: number;
  mondayThursdayAutoDiscountEnabled: boolean;
  mondayThursdayAutoDiscountThresholdCents: bigint;
  mondayThursdayAutoDiscountAmountCents: bigint;
  giftCardAutoDiscountEnabled: boolean;
  giftCardAutoDiscountThresholdCents: bigint;
  giftCardAutoDiscountBps: number;
  cashSettlementEnabled: boolean;
  cashSettlementCycle: string;
  cashResetWeekday: number;
  cashResetMonthDay: number;
  cashResetAmountCents: bigint;
  payrollPayoutRules: Prisma.JsonValue | null;
  closingDefaultLocale: string;
  automaticDispatchEnabled: boolean;
  excludeHighlightedFromDispatch: boolean;
  dispatchRuleId: string | null;
  ownerMembershipId: string | null;
  status: string;
  version: number;
}

export function storeSnapshot(store: StoreSnapshotFields) {
  return {
    id: store.id,
    name: store.name,
    timezone: store.timezone,
    businessCutoffLocal: store.businessCutoffLocal,
    globalCommissionBps: store.globalCommissionBps,
    mondayThursdayAutoDiscountEnabled: store.mondayThursdayAutoDiscountEnabled,
    mondayThursdayAutoDiscountThresholdCents:
      store.mondayThursdayAutoDiscountThresholdCents.toString(),
    mondayThursdayAutoDiscountAmountCents: store.mondayThursdayAutoDiscountAmountCents.toString(),
    giftCardAutoDiscountEnabled: store.giftCardAutoDiscountEnabled,
    giftCardAutoDiscountThresholdCents: store.giftCardAutoDiscountThresholdCents.toString(),
    giftCardAutoDiscountBps: store.giftCardAutoDiscountBps,
    cashSettlementEnabled: store.cashSettlementEnabled,
    cashSettlementCycle: store.cashSettlementCycle,
    cashResetWeekday: store.cashResetWeekday,
    cashResetMonthDay: store.cashResetMonthDay,
    cashResetAmountCents: store.cashResetAmountCents.toString(),
    payrollPayoutRules: store.payrollPayoutRules,
    closingDefaultLocale: store.closingDefaultLocale,
    automaticDispatchEnabled: store.automaticDispatchEnabled,
    excludeHighlightedFromDispatch: store.excludeHighlightedFromDispatch,
    dispatchRuleId: store.dispatchRuleId,
    ownerMembershipId: store.ownerMembershipId,
    status: store.status,
    version: store.version,
  };
}

export function payrollRulesChanged(
  previous: PayrollPayoutRules | undefined,
  requested: PayrollPayoutRules,
) {
  return Object.entries(requested).some(([key, rule]) => {
    const saved = previous?.[key as keyof PayrollPayoutRules];
    return rule?.cashTiming !== saved?.cashTiming || rule?.checkBps !== saved?.checkBps;
  });
}

export function revisePayrollRules(
  history: readonly PayrollPayoutRevision[],
  rules: PayrollPayoutRules,
  today: string,
  hasActivity: boolean,
) {
  const last = history.at(-1);
  const next = new Date(today);
  next.setUTCDate(next.getUTCDate() + 1);
  const effectiveFrom =
    last && last.effectiveFrom > today
      ? last.effectiveFrom
      : hasActivity
        ? next.toISOString().slice(0, 10)
        : today;
  return [
    ...history.filter((item) => item.effectiveFrom < effectiveFrom),
    { effectiveFrom, rules },
  ];
}
