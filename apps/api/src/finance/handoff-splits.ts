import type { HandoffEarning } from "@massage-note/contracts";
import type { Prisma } from "@massage-note/database";

const memberSelect = {
  id: true,
  displayName: true,
  role: true,
  dailySettlementEnabled: true,
} as const;
type HandoffMember = Prisma.StoreMembershipGetPayload<{ select: typeof memberSelect }>;
export interface HandoffRecord {
  id: string;
  businessDate: string | Date;
  handoffAmountCents: bigint | null;
  handoffFromDrawer: boolean | null;
  handoffPaidBusinessDate: string | Date | null;
  employee: HandoffMember;
  handoffRecipient: HandoffMember | null;
}

export async function readHandoffEarnings(
  client: Prisma.TransactionClient,
  storeId: string,
  businessDate: Prisma.DateTimeFilter,
  membershipId?: string,
) {
  const records = await client.workRecord.findMany({
    where: {
      storeId,
      businessDate,
      status: "CONFIRMED",
      deletedAt: null,
      handoffAmountCents: { not: null },
      ...(membershipId
        ? {
            OR: [
              { handoffRecipientMembershipId: membershipId },
              { employeeMembershipId: membershipId },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      businessDate: true,
      handoffAmountCents: true,
      handoffFromDrawer: true,
      handoffPaidBusinessDate: true,
      employee: { select: memberSelect },
      handoffRecipient: { select: memberSelect },
    },
    orderBy: [{ businessDate: "asc" }, { startAt: "asc" }, { id: "asc" }],
  });
  return groupHandoffEarnings(records, membershipId);
}

export function groupHandoffEarnings(records: readonly HandoffRecord[], membershipId?: string) {
  const groups = new Map<string, { member: HandoffMember; entries: HandoffEarning[] }>();
  function add(member: HandoffMember, entry: HandoffEarning) {
    if (membershipId && member.id !== membershipId) return;
    const group = groups.get(member.id) ?? { member, entries: [] };
    group.entries.push(entry);
    groups.set(member.id, group);
  }
  const day = (value: string | Date) =>
    value instanceof Date ? value.toISOString().slice(0, 10) : value;
  for (const record of records) {
    if (
      record.handoffAmountCents == null ||
      !record.handoffRecipient ||
      !record.handoffPaidBusinessDate
    )
      continue;
    const entry = {
      recordId: record.id,
      businessDate: day(record.businessDate),
      paidBusinessDate: day(record.handoffPaidBusinessDate),
    };
    const cents = Number(record.handoffAmountCents);
    add(record.handoffRecipient, {
      ...entry,
      amountCents: cents,
      counterpartyName: record.employee.displayName,
    });
    add(record.employee, {
      ...entry,
      amountCents: -cents,
      counterpartyName: record.handoffRecipient.displayName,
      ...(record.handoffFromDrawer ? { fromDrawer: true } : {}),
    });
  }
  return groups;
}

export function netHandoffEarnings(entries: readonly HandoffEarning[]) {
  return entries.reduce(
    (sum, entry) => (entry.fromDrawer ? sum : sum + BigInt(entry.amountCents)),
    0n,
  );
}

export function drawerHandoffWhere(
  storeId: string,
  handoffPaidBusinessDate: Prisma.DateTimeNullableFilter,
): Prisma.WorkRecordWhereInput {
  return {
    storeId,
    handoffPaidBusinessDate,
    handoffFromDrawer: true,
    status: "CONFIRMED",
    deletedAt: null,
  };
}

export async function drawerHandoffPaidCents(
  client: Prisma.TransactionClient,
  storeId: string,
  handoffPaidBusinessDate: Prisma.DateTimeFilter,
) {
  const { _sum } = await client.workRecord.aggregate({
    where: drawerHandoffWhere(storeId, handoffPaidBusinessDate),
    _sum: { handoffAmountCents: true },
  });
  return _sum.handoffAmountCents ?? 0n;
}
