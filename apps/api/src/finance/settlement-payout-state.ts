import { readHandoffEarnings } from "./handoff-splits.js";
import { dateAtUtc, dateOnly } from "../common/utc-date.js";
import { BadRequestException } from "@nestjs/common";
import type { Prisma } from "@massage-note/database";
import type { DailyPayrollPayout, EmployeeSettlementQuery, PayrollPayoutTotals } from "@massage-note/contracts";
import { calculateSettlementDays, type PayrollPayoutChannel, type SettlementDayIncome, type SettlementScope, type SettlementAmountType } from "@massage-note/domain";
import { payrollPayoutHistory, payrollPayoutRulesOn } from "./payroll-payout-rules.js";
import { idempotencyRequestHash } from "../common/idempotency.service.js";

export async function dailyPayouts(tx: Prisma.TransactionClient, storeId: string, membershipIds: string[], businessDate: string) {
  const payouts = new Map<string, DailyPayrollPayout>();
  if (!membershipIds.length) return payouts;
  const inputs = await loadSettlementInputs(tx, storeId, membershipIds, businessDate, businessDate);
  for (const membershipId of inputs.ranges.keys()) {
    const query = { membershipId, dateFrom: businessDate, dateTo: businessDate, paymentScope: "ALL" } as const;
    const state = await buildSettlementState(tx, storeId, query, inputs, false);
    const totals = payoutTotals(state.days, "ALL");
    if (totals) payouts.set(membershipId, { ...totals, revision: settlementStateRevision(query, state) });
  }
  return payouts;
}

export async function dailyPayout(tx: Prisma.TransactionClient, storeId: string, membershipId: string, businessDate: string) {
  return (await dailyPayouts(tx, storeId, [membershipId], businessDate)).get(membershipId);
}

export function settlementStateRevision(query: EmployeeSettlementQuery, state: Awaited<ReturnType<typeof readSettlementState>>) {
  const { membershipId, dateFrom, dateTo, paymentScope, amountType = "ALL" } = query;
  const { records, cash, payroll, rules } = state;
  return idempotencyRequestHash({ selection: { membershipId, dateFrom, dateTo, paymentScope, amountType }, records, cash, payroll, rules });
}

export async function configuredPayoutDue(tx: Prisma.TransactionClient, storeId: string, query: EmployeeSettlementQuery,
  channel: string, dailyCashOnly: boolean, excludePaymentId?: string) {
  const state = await readSettlementState(tx, storeId, query, excludePaymentId);
  const payout = payoutTotals(state.days, query.paymentScope);
  return channel === "CHECK" ? payout?.checkCents : dailyCashOnly ? payout?.dailyCashCents : payout?.cashCents;
}

export function payoutTotals(days: ReturnType<typeof calculateSettlementDays>, scope: SettlementScope): PayrollPayoutTotals | undefined {
  const items = days.flatMap(day => day.payoutItems.filter(item => scope === "ALL" || item.scope === scope));
  if (!items.some(item => item.configured)) return undefined;
  const sum = (field: "cashCents" | "checkCents" | "dailyCashCents" | "legacyCents" | "directCents") => {
    const total = items.reduce((value, item) => value + item[field], 0n);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new BadRequestException({ code: "AMOUNT_TOTAL_TOO_LARGE", messageZh: "结算金额超出系统允许范围" });
    }
    return Number(total);
  };
  return { cashCents: sum("cashCents"), checkCents: sum("checkCents"), dailyCashCents: sum("dailyCashCents"),
    legacyCents: sum("legacyCents"), directCents: sum("directCents") };
}

export async function readSettlementState(tx: Prisma.TransactionClient, storeId: string, query: EmployeeSettlementQuery, excludePaymentId?: string, includeHandoffCalendar = false) {
  const inputs = await loadSettlementInputs(tx, storeId, [query.membershipId], query.dateFrom, query.dateTo, excludePaymentId);
  return buildSettlementState(tx, storeId, query, inputs, includeHandoffCalendar);
}

export async function readDrawerPayrollByWorkDate(tx: Prisma.TransactionClient, storeId: string, dateFrom: string, dateTo: string, membershipIds?: string[]) {
  const members = await tx.storeMembership.findMany({
    where: {
      storeId, role: { not: "OWNER" },
      ...(membershipIds && { id: { in: membershipIds } }),
      workRecords: { some: { storeId, businessDate: { gte: dateAtUtc(dateFrom), lte: dateAtUtc(dateTo) }, status: "CONFIRMED", deletedAt: null } },
    },
    select: { id: true, displayName: true, role: true, dailySettlementEnabled: true },
  });
  if (!members.length) return [];
  const inputs = await loadSettlementInputs(tx, storeId, members.map(member => member.id), dateFrom, dateTo);
  const rows: Array<{ membershipId: string; name: string; businessDate: string; paid: bigint; unpaid: bigint;
    deducted: bigint; paidByDate: Map<string, bigint> }> = [];
  for (const member of members) {
    const query = { membershipId: member.id, dateFrom, dateTo, paymentScope: "ALL" } as const;
    const { days, cash } = await buildSettlementState(tx, storeId, query, inputs, false);
    const settlementModes = new Map(cash.map(row => [dateOnly(row.businessDate), row.dailySettlementEnabled]));
    for (const day of days) {
      const daily = settlementModes.get(day.businessDate) ?? member.dailySettlementEnabled;
      const workDay = { membershipId: member.id, name: member.displayName, businessDate: day.businessDate,
        paid: 0n, unpaid: 0n, deducted: 0n, paidByDate: new Map<string, bigint>() };
      for (const item of day.payoutItems) {
        // Under inherited rules, cash tips go directly to staff. Non-cash earnings
        // only come out of the drawer for daily full settlement.
        const fromDrawer = item.scope === "CASH" ? item.kind === "SERVICE" : daily;
        const legacy = member.role === "EMPLOYEE" && fromDrawer ? item.legacyCents : 0n;
        workDay.unpaid += item.cashCents + legacy;
        workDay.paid += item.cashPaidCents;
        workDay.deducted += item.cashDeductedCents;
        for (const [date, amount] of item.cashPaidByDate ?? []) {
          workDay.paidByDate.set(date, (workDay.paidByDate.get(date) ?? 0n) + amount);
        }
      }
      if (workDay.paid || workDay.unpaid || workDay.deducted) rows.push(workDay);
    }
  }
  return rows;
}

type Period = { periodStart: Date; periodEnd: Date };

// Merge intersecting payments in start order before extending the requested range.
// An employee's earlier payments must not extend another employee's revision.
function connectedRange(periods: Period[], from: string, to: string) {
  const range = { gte: dateAtUtc(from), lte: dateAtUtc(to) };
  const connected: Period[] = [];
  for (const period of periods) {
    const previous = connected.at(-1);
    if (previous && period.periodStart <= previous.periodEnd) {
      if (period.periodEnd > previous.periodEnd) previous.periodEnd = period.periodEnd;
    } else connected.push({ ...period });
  }
  for (const period of connected) {
    if (period.periodEnd < range.gte || period.periodStart > range.lte) continue;
    if (period.periodStart < range.gte) range.gte = period.periodStart;
    if (period.periodEnd > range.lte) range.lte = period.periodEnd;
  }
  return range;
}

// Remove routing keys before hashing to keep existing single-member revisions valid.
function byMember<K extends string, T extends Record<K, string>>(rows: T[], key: K) {
  const grouped = new Map<string, Omit<T, K>[]>();
  for (const row of rows) {
    const { [key]: id, ...value } = row;
    const group = grouped.get(id);
    if (group) group.push(value);
    else grouped.set(id, [value]);
  }
  return grouped;
}

async function loadSettlementInputs(tx: Prisma.TransactionClient, storeId: string, ids: string[], from: string, to: string, excludePaymentId?: string) {
  const selection = { storeId, deletedAt: null, ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}) };
  const periods = byMember(await tx.payrollSettlement.findMany({
    where: { ...selection, membershipId: { in: ids }, confirmation: { is: { amountBased: true } } },
    select: { membershipId: true, periodStart: true, periodEnd: true },
    orderBy: { periodStart: "asc" },
  }), "membershipId");
  const ranges = new Map<string, ReturnType<typeof connectedRange>>();
  const groups = new Map<string, { range: ReturnType<typeof connectedRange>; members: string[] }>();
  for (const id of new Set(ids)) {
    const range = connectedRange(periods.get(id) ?? [], from, to);
    ranges.set(id, range);
    const key = `${dateOnly(range.gte)}:${dateOnly(range.lte)}`;
    const group = groups.get(key);
    if (group) group.members.push(id);
    else groups.set(key, { range, members: [id] });
  }
  const batches = [...groups.values()];
  const workFilters = batches.map(({ range, members }) => ({ employeeMembershipId: { in: members }, businessDate: range }));
  const cashFilters = batches.map(({ range, members }) => ({ membershipId: { in: members }, businessDate: range }));
  const payrollFilters = batches.map(({ range, members }) => ({
    membershipId: { in: members }, periodStart: { lte: range.lte }, periodEnd: { gte: range.gte },
  }));
  const [records, cash, payroll, store] = await Promise.all([
    tx.workRecord.findMany({
      where: { storeId, OR: workFilters, status: "CONFIRMED", deletedAt: null },
      select: { employeeMembershipId: true, id: true, businessDate: true, updatedAt: true, employee: { select: { dailySettlementEnabled: true } }, cashAllocatedServiceWageCents: true, totalLargeFeeWageCents: true,
        cashTipCents: true, cardTipCents: true, giftCardTipCents: true, cashServiceCents: true, cardServiceCents: true, giftCardServiceCents: true },
      orderBy: { id: "asc" },
    }),
    tx.dailyCashSettlement.findMany({
      where: { storeId, OR: cashFilters, status: "SETTLED", deletedAt: null },
      select: { membershipId: true, businessDate: true, cashRetainedCents: true, cashTipCents: true, dailySettlementEnabled: true, version: true }, orderBy: { businessDate: "asc" },
    }),
    tx.payrollSettlement.findMany({
      where: { ...selection, OR: payrollFilters },
      select: { membershipId: true, id: true, periodStart: true, periodEnd: true, settlementDate: true, paymentScope: true,
        amountType: true, version: true, totalPaidCents: true, confirmation: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    tx.store.findUniqueOrThrow({ where: { id: storeId }, select: { payrollPayoutRules: true } }),
  ]);
  const rules = payrollPayoutHistory(store.payrollPayoutRules);
  // Keep display dates outside the rows used to hash an existing payment preview.
  const paymentDates = new Map(payroll.map(row => [row.id, dateOnly(row.settlementDate)]));
  return { ranges, rules, records: byMember(records, "employeeMembershipId"),
    cash: byMember(cash, "membershipId"), payroll: byMember(payroll.map(({ settlementDate: _, ...row }) => row), "membershipId"), paymentDates };
}

async function buildSettlementState(tx: Prisma.TransactionClient, storeId: string, query: EmployeeSettlementQuery,
  inputs: Awaited<ReturnType<typeof loadSettlementInputs>>, includeHandoffCalendar: boolean) {
  const { rules } = inputs;
  const dateRange = inputs.ranges.get(query.membershipId)!;
  const records = inputs.records.get(query.membershipId) ?? [];
  const cash = inputs.cash.get(query.membershipId) ?? [];
  const payroll = inputs.payroll.get(query.membershipId) ?? [];
  const byDay = new Map<string, SettlementDayIncome>();
  for (const record of records) {
    const businessDate = dateOnly(record.businessDate);
    const day = byDay.get(businessDate) ?? { businessDate, cashIncomeCents: 0n, nonCashIncomeCents: 0n, cashTipCents: 0n, nonCashTipCents: 0n, hasCashService: false, hasNonCashService: false, hasCash: false, hasNonCash: false, dailySettlementEnabled: record.employee.dailySettlementEnabled, payoutRules: payrollPayoutRulesOn(rules, businessDate) };
    const cashWage = record.cashAllocatedServiceWageCents ?? 0n;
    const cashIncome = cashWage + (record.cashTipCents ?? 0n);
    const nonCashIncome = record.totalLargeFeeWageCents - cashWage + (record.cardTipCents ?? 0n) + (record.giftCardTipCents ?? 0n);
    day.cashIncomeCents += cashIncome;
    day.nonCashIncomeCents += nonCashIncome;
    day.cashTipCents = (day.cashTipCents ?? 0n) + (record.cashTipCents ?? 0n);
    day.nonCashTipCents = (day.nonCashTipCents ?? 0n) + (record.cardTipCents ?? 0n) + (record.giftCardTipCents ?? 0n);
    day.hasCashService ||= (record.cashServiceCents ?? 0n) !== 0n || cashWage !== 0n;
    day.hasNonCashService ||= (record.cardServiceCents ?? 0n) !== 0n || (record.giftCardServiceCents ?? 0n) !== 0n || record.totalLargeFeeWageCents - cashWage !== 0n;
    day.hasCash ||= (record.cashServiceCents ?? 0n) !== 0n || (record.cashTipCents ?? 0n) !== 0n || cashIncome !== 0n;
    day.hasNonCash ||= (record.cardServiceCents ?? 0n) !== 0n || (record.giftCardServiceCents ?? 0n) !== 0n || (record.cardTipCents ?? 0n) !== 0n || (record.giftCardTipCents ?? 0n) !== 0n || nonCashIncome !== 0n;
    byDay.set(businessDate, day);
  }
  // A split-only cash day is visible as paid. Split amounts stay outside the
  // payout buckets, since payers use their own cash and recipients already have it.
  const receivedHandoffs = new Set<string>();
  if (includeHandoffCalendar && query.paymentScope !== "NON_CASH" && query.amountType !== "TIP") {
    const groups = await readHandoffEarnings(tx, storeId, dateRange, query.membershipId);
    for (const entry of groups.get(query.membershipId)?.entries ?? []) {
      if (entry.amountCents < 0) continue;
      receivedHandoffs.add(entry.businessDate);
      if (!byDay.has(entry.businessDate)) byDay.set(entry.businessDate, {
        businessDate: entry.businessDate, cashIncomeCents: 0n, nonCashIncomeCents: 0n,
        hasCash: false, hasNonCash: false,
      });
    }
  }
  const confirmations = payroll.flatMap((entry) => entry.confirmation && ["CASH", "NON_CASH", "ALL"].includes(entry.paymentScope ?? "")
    ? [{ periodStart: dateOnly(entry.periodStart), periodEnd: dateOnly(entry.periodEnd), paymentScope: entry.paymentScope as SettlementScope, amountType: entry.amountType as SettlementAmountType,
      payoutChannel: (entry.confirmation.payoutChannel ?? undefined) as PayrollPayoutChannel | undefined,
      dailyCashOnly: entry.confirmation.dailyCashOnly,
      ...(entry.confirmation.amountBased ? {
        appliedCents: entry.totalPaidCents + entry.confirmation.deductionCents,
        ...(entry.confirmation.payoutChannel === "CASH"
          ? { cashPaidCents: entry.totalPaidCents, cashPaymentDate: inputs.paymentDates.get(entry.id)! } : {}),
      } : {}) }] : []);
  const days = calculateSettlementDays([...byDay.values()], confirmations,
    cash.map((item) => ({ businessDate: dateOnly(item.businessDate), cashRetainedCents: item.cashRetainedCents, cashTipCents: item.cashTipCents, dailySettlementEnabled: item.dailySettlementEnabled })), query.amountType ?? "ALL")
    .filter(day => day.businessDate >= query.dateFrom && day.businessDate <= query.dateTo)
    .map(day => receivedHandoffs.has(day.businessDate) ? {
      ...day, hasCash: true,
      cashConfirmed: day.cashConfirmed || day.cashUnsettledCents === 0n,
      cashSettled: day.cashSettled || day.cashUnsettledCents === 0n,
    } : day);
  return { days, records, cash, payroll, rules };
}
