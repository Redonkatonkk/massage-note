import { cashSettlementSettingsSchema } from "@massage-note/contracts";
import type { Prisma, Store } from "@massage-note/database";
import { businessDateFor } from "@massage-note/domain";
import { dateOnly } from "../common/utc-date.js";

export const cashSettlementSettingsSelect = {
  cashSettlementEnabled: true,
  cashSettlementCycle: true,
  cashResetWeekday: true,
  cashResetMonthDay: true,
  cashResetAmountCents: true,
} as const;

export type CashSettlementSettings = Pick<Store, keyof typeof cashSettlementSettingsSelect>;

export function cashSettlementSettingsChanged(
  before: CashSettlementSettings,
  after: CashSettlementSettings,
) {
  const fields = Object.keys(cashSettlementSettingsSelect) as Array<keyof CashSettlementSettings>;
  return fields.some((field) => before[field] !== after[field]);
}

function settingsSnapshot(value: Prisma.JsonValue | null) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const amount = value.cashResetAmountCents;
  const parsed = cashSettlementSettingsSchema.safeParse({
    ...value,
    cashResetAmountCents:
      typeof amount === "string" && /^\d+$/.test(amount) ? Number(amount) : amount,
  });
  if (!parsed.success) return;
  return {
    settings: { ...parsed.data, cashResetAmountCents: BigInt(parsed.data.cashResetAmountCents) },
    timezone: typeof value.timezone === "string" ? value.timezone : undefined,
    version: typeof value.version === "number" ? value.version : undefined,
  };
}

export async function cashSettlementSettingsOn(
  client: Pick<Prisma.TransactionClient, "auditLog">,
  storeId: string,
  businessDate: string,
  current: CashSettlementSettings & { timezone: string },
): Promise<CashSettlementSettings> {
  if (businessDate >= businessDateFor({ startAt: new Date(), timezone: current.timezone }))
    return current;

  const audits = await client.auditLog.findMany({
    where: {
      storeId,
      entityId: storeId,
      entityType: "store",
      source: { not: "data_import_history" },
      action: { in: ["store.settings_updated", "store.data_imported"] },
    },
    select: {
      action: true,
      createdAt: true,
      businessDate: true,
      beforeJson: true,
      afterJson: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return cashSettlementSettingsFromAudit(audits, businessDate, current);
}

interface CashSettingsAudit {
  action: string;
  createdAt: Date | string;
  businessDate: Date | string | null;
  beforeJson: Prisma.JsonValue;
  afterJson: Prisma.JsonValue;
}

export function cashSettlementSettingsFromAudit(
  audits: CashSettingsAudit[],
  businessDate: string,
  current: CashSettlementSettings & { timezone: string },
): CashSettlementSettings {
  let earliest: { date: string; version: number; settings: CashSettlementSettings } | undefined;
  for (const audit of audits) {
    // An import replaces the target's business data and its settings baseline.
    if (audit.action === "store.data_imported") break;
    const before = settingsSnapshot(audit.beforeJson);
    const after = settingsSnapshot(audit.afterJson);
    if (!before || !after || !cashSettlementSettingsChanged(before.settings, after.settings))
      continue;
    const date = audit.businessDate
      ? dateOnly(new Date(audit.businessDate))
      : businessDateFor({ startAt: audit.createdAt, timezone: after.timezone ?? current.timezone });
    if (date <= businessDate) continue;
    const version = after.version ?? 0;
    if (
      !earliest ||
      date < earliest.date ||
      (date === earliest.date && version <= earliest.version)
    ) {
      earliest = { date, version, settings: before.settings };
    }
  }
  return earliest?.settings ?? current;
}
