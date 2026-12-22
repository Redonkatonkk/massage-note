import type { DailyPayrollPayout, StoreRole } from "@massage-note/contracts";
import {
  calculateDailyCashSettlement,
  calculateDailyFullSettlement,
  type PayrollPayoutRules,
} from "@massage-note/domain";
import {
  cashSettlementRecordAmounts,
  inheritedCashSettlementAmounts,
} from "./cash-settlement-changes.js";

export interface CalculatedCashRow {
  membershipId: string;
  displayName: string;
  role: StoreRole;
  cashServiceCents: bigint;
  cashTipCents: bigint;
  cashReceivedCents: bigint;
  cashAllocatedServiceWageCents: bigint;
  cashAcquiredServiceWageCents: bigint;
  cashWageShortfallCents: bigint;
  cashRetainedCents: bigint;
  cashToSubmitToStoreCents: bigint;
  dailySettlementEnabled: boolean;
  additionalServiceWagePaidCents: bigint;
  nonCashTipPaidCents: bigint;
  dailySettlementPayoutCents: bigint;
  incompleteRecordCount: number;
  status: "UNSETTLED" | "SETTLED";
  note: string;
  settledBy: string | null;
  settledByDisplayName: string | null;
  settledAt: Date | string | null;
  version: number;
  settlementId: string | null;
}

type CashRecord = Parameters<typeof cashSettlementRecordAmounts>[0] & {
  employeeMembershipId: string;
  status: string;
  employee: { displayName: string; role: StoreRole; dailySettlementEnabled: boolean };
};

type StoredCash = Omit<
  CalculatedCashRow,
  | "membershipId"
  | "displayName"
  | "role"
  | "dailySettlementPayoutCents"
  | "incompleteRecordCount"
  | "settledByDisplayName"
  | "settlementId"
> & { membershipId: string; id: string };

export function calculateCashRows(
  records: CashRecord[],
  existing: StoredCash[],
  allStoreMemberships: { userId: string | null; displayName: string }[],
  rules: PayrollPayoutRules | undefined,
) {
  const settledByName = new Map<string, string>();
  for (const item of allStoreMemberships) {
    if (item.userId && !settledByName.has(item.userId)) {
      settledByName.set(item.userId, item.displayName);
    }
  }
  const employees = new Map<
    string,
    {
      membership: CashRecord["employee"];
      confirmed: ReturnType<typeof cashSettlementRecordAmounts>[];
      incompleteRecordCount: number;
    }
  >();
  for (const record of records) {
    const id = record.employeeMembershipId;
    const group = employees.get(id) ?? {
      membership: record.employee,
      confirmed: [],
      incompleteRecordCount: 0,
    };
    if (record.status === "CONFIRMED") group.confirmed.push(cashSettlementRecordAmounts(record));
    else group.incompleteRecordCount++;
    employees.set(id, group);
  }
  const storedByMembership = new Map(
    existing.map((settlement) => [settlement.membershipId, settlement]),
  );
  return [...employees].map(
    ([membershipId, { membership, confirmed: memberRecords, incompleteRecordCount }]) => {
      const inherited = memberRecords.map((record) =>
        inheritedCashSettlementAmounts(record, rules),
      );
      const calculated = calculateDailyCashSettlement(inherited);
      const stored = storedByMembership.get(membershipId);
      const amounts = stored?.status === "SETTLED" ? stored : calculated;
      const dailySettlementEnabled =
        stored?.status === "SETTLED"
          ? stored.dailySettlementEnabled
          : membership.dailySettlementEnabled;
      const daily = calculateDailyFullSettlement(inherited);
      const additionalServiceWagePaidCents =
        stored?.status === "SETTLED"
          ? stored.additionalServiceWagePaidCents
          : dailySettlementEnabled
            ? daily.additionalServiceWagePaidCents
            : 0n;
      const nonCashTipPaidCents =
        stored?.status === "SETTLED"
          ? stored.nonCashTipPaidCents
          : dailySettlementEnabled
            ? daily.nonCashTipPaidCents
            : 0n;
      return {
        configuredPayout: Boolean(rules),
        configuredCashTips: rules?.CASH_TIP
          ? memberRecords.reduce((sum, record) => sum + record.cashTipCents, 0n)
          : 0n,
        dailySettlementEnabled,
        additionalServiceWagePaidCents,
        nonCashTipPaidCents,
        dailySettlementPayoutCents:
          amounts.cashAcquiredServiceWageCents +
          additionalServiceWagePaidCents +
          nonCashTipPaidCents,
        incompleteRecordCount,
        membershipId,
        displayName: membership.displayName,
        role: membership.role,
        cashServiceCents: amounts.cashServiceCents,
        cashTipCents: amounts.cashTipCents,
        cashReceivedCents: amounts.cashReceivedCents,
        cashAllocatedServiceWageCents: amounts.cashAllocatedServiceWageCents,
        cashAcquiredServiceWageCents: amounts.cashAcquiredServiceWageCents,
        cashWageShortfallCents: amounts.cashWageShortfallCents,
        cashRetainedCents: amounts.cashRetainedCents,
        cashToSubmitToStoreCents: amounts.cashToSubmitToStoreCents,
        status: stored?.status ?? "UNSETTLED",
        note: stored?.note ?? "",
        settledBy: stored?.settledBy ?? null,
        settledByDisplayName: stored?.settledBy
          ? (settledByName.get(stored.settledBy) ?? "原店铺成员")
          : null,
        settledAt: stored?.settledAt ?? null,
        version: stored?.version ?? 0,
        settlementId: stored?.id ?? null,
      };
    },
  );
}

export function cashRowsWithPayouts(
  rows: ReturnType<typeof calculateCashRows>,
  payouts: ReadonlyMap<string, DailyPayrollPayout>,
) {
  return rows.map(({ configuredPayout: _, configuredCashTips, ...row }) => {
    const payout = payouts.get(row.membershipId);
    const directCashTips = BigInt(payout?.directCents ?? 0);
    return {
      ...row,
      ...(payout
        ? {
            payout,
            cashTipCents: row.cashTipCents + configuredCashTips,
            cashReceivedCents: row.cashReceivedCents + configuredCashTips,
            cashRetainedCents: row.cashRetainedCents + directCashTips,
            cashToSubmitToStoreCents:
              row.cashToSubmitToStoreCents + configuredCashTips - directCashTips,
          }
        : {}),
    };
  });
}
