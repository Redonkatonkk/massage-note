import {
  calculateWorkRecordFinance,
  multiplyByBps,
  resolveCommission,
  resolveCustomItemCommission,
} from "@massage-note/domain";

interface CommissionSnapshot {
  id: string;
  amountCents: bigint;
  commissionBps: number;
  commissionSource: string;
  wageCents: bigint;
}

export interface CommissionRefreshRecord {
  status: string;
  serviceSnapshot: (CommissionSnapshot & { sourceServiceItemId: string | null }) | null;
  addonSnapshots: (CommissionSnapshot & { sourceAddonItemId: string | null })[];
  discountSnapshots: { amountCents: bigint }[];
  cashServiceCents: bigint | null;
  cardServiceCents: bigint | null;
  giftCardServiceCents: bigint | null;
  cashTipCents: bigint | null;
  cardTipCents: bigint | null;
  giftCardTipCents: bigint | null;
  mainServiceWageCents: bigint;
  addonWageCents: bigint;
  totalLargeFeeWageCents: bigint;
  employeeTotalIncomeCents: bigint | null;
  cashAllocatedServiceWageCents: bigint | null;
  cashAcquiredServiceWageCents: bigint | null;
  cashWageShortfallCents: bigint | null;
  handoffFromDrawer: boolean | null;
  handoffAmountCents: bigint | null;
}

interface CommissionDefaults {
  employeeDefaultBps: number | null;
  storeDefaultBps: number;
  employeeItems: ReadonlyMap<string, number>;
  serviceItems: ReadonlyMap<string, number | null>;
  addonItems: ReadonlyMap<string, number | null>;
}

function recomputeSnapshot(
  snapshot: CommissionSnapshot,
  itemType: "SERVICE" | "ADDON",
  itemId: string | null,
  defaults: CommissionDefaults,
) {
  const scope = {
    employeeDefaultBps: defaults.employeeDefaultBps,
    storeDefaultBps: defaults.storeDefaultBps,
  };
  const itemDefaults = itemType === "SERVICE" ? defaults.serviceItems : defaults.addonItems;
  const commission =
    snapshot.commissionSource === "MANAGER_OVERRIDE"
      ? { bps: snapshot.commissionBps, source: snapshot.commissionSource }
      : itemId
        ? resolveCommission({
            ...scope,
            employeeItemBps: defaults.employeeItems.get(`${itemType}:${itemId}`) ?? null,
            itemDefaultBps: itemDefaults.get(itemId) ?? null,
          })
        : resolveCustomItemCommission(scope);
  return {
    id: snapshot.id,
    amountCents: snapshot.amountCents,
    commissionBps: commission.bps,
    commissionSource: commission.source,
    wageCents: multiplyByBps(snapshot.amountCents, commission.bps),
  };
}

function snapshotChanged(current: CommissionSnapshot, next: CommissionSnapshot) {
  return (
    current.commissionBps !== next.commissionBps ||
    current.commissionSource !== next.commissionSource ||
    current.wageCents !== next.wageCents
  );
}

export function refreshWorkRecordCommission(
  record: CommissionRefreshRecord,
  defaults: CommissionDefaults,
) {
  if (!record.serviceSnapshot) return null;
  const service = recomputeSnapshot(
    record.serviceSnapshot,
    "SERVICE",
    record.serviceSnapshot.sourceServiceItemId,
    defaults,
  );
  const addons = record.addonSnapshots.map((addon) =>
    recomputeSnapshot(addon, "ADDON", addon.sourceAddonItemId, defaults),
  );
  const finance = calculateWorkRecordFinance({
    mainServiceAmountCents: service.amountCents,
    mainServiceCommissionBps: service.commissionBps,
    addons,
    discountAmountsCents: record.discountSnapshots.map((discount) => discount.amountCents),
    cashServiceCents: record.cashServiceCents ?? 0n,
    cardServiceCents: record.cardServiceCents ?? 0n,
    giftCardServiceCents: record.giftCardServiceCents ?? 0n,
    cashTipCents: record.cashTipCents ?? 0n,
    cardTipCents: record.cardTipCents ?? 0n,
    giftCardTipCents: record.giftCardTipCents ?? 0n,
  });
  // Preserve the booked cash basis if the new rate would overdraw an employee-funded split.
  if (
    record.handoffFromDrawer === false &&
    (record.handoffAmountCents ?? 0n) > finance.cashAllocatedServiceWageCents + finance.cashTipCents
  )
    return null;

  const wages = {
    mainServiceWageCents: finance.mainServiceWageCents,
    addonWageCents: finance.addonWageCents,
    totalLargeFeeWageCents: finance.totalLargeFeeWageCents,
    ...(record.status === "CONFIRMED" && {
      employeeTotalIncomeCents: finance.employeeTotalIncomeCents,
      cashAllocatedServiceWageCents: finance.cashAllocatedServiceWageCents,
      cashAcquiredServiceWageCents: finance.cashAcquiredServiceWageCents,
      cashWageShortfallCents: finance.cashWageShortfallCents,
    }),
  };
  const totalsChanged = (Object.keys(wages) as (keyof typeof wages)[]).some(
    (field) => wages[field] !== record[field],
  );
  const snapshotsChanged =
    snapshotChanged(record.serviceSnapshot, service) ||
    addons.some((addon, index) => snapshotChanged(record.addonSnapshots[index]!, addon));
  return totalsChanged || snapshotsChanged ? { service, addons, wages } : null;
}
