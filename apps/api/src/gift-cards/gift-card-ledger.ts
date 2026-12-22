import { compareSerialNumbers } from "@massage-note/domain";

export function normalizeGiftCardSerial(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toUpperCase();
}

export function compareGiftCardSerials(left: string, right: string): number {
  return compareSerialNumbers(left, right);
}

interface GiftCardUsage {
  id: string;
  businessDate: Date | string;
  startAt: Date | string;
  giftCardSerialNumber: string | null;
  giftCardIsOnline: boolean;
  giftCardServiceCents: bigint | null;
  giftCardTipCents: bigint | null;
  employee: { id: string; displayName: string };
  serviceSnapshot: { shortName: string } | null;
}

export function giftCardLedger<Sale extends { serialNumber: string; isOnline: boolean }>(
  nextSerialNumber: number,
  sales: Sale[],
  records: GiftCardUsage[],
) {
  const serializeUsageRecord = (record: (typeof records)[number]) => ({
    id: record.id,
    businessDate: record.businessDate,
    startAt: record.startAt,
    serviceShortName: record.serviceSnapshot?.shortName ?? null,
    employee: record.employee,
    serviceCents: record.giftCardServiceCents ?? 0n,
    tipCents: record.giftCardTipCents ?? 0n,
    amountCents: (record.giftCardServiceCents ?? 0n) + (record.giftCardTipCents ?? 0n),
  });
  const usageBySerial = new Map<string, typeof records>();
  const onlineAccounts = new Map<
    string,
    {
      username: string;
      sales: typeof sales;
      usageRecords: ReturnType<typeof serializeUsageRecord>[];
    }
  >();
  const onlineAccount = (username: string) => {
    const key = username.trim();
    let account = onlineAccounts.get(key);
    if (!account) {
      account = { username: key, sales: [], usageRecords: [] };
      onlineAccounts.set(key, account);
    }
    return account;
  };
  for (const record of records) {
    const serial = record.giftCardSerialNumber;
    if (!serial) continue;
    if (record.giftCardIsOnline) {
      onlineAccount(serial).usageRecords.push(serializeUsageRecord(record));
      continue;
    }
    const key = normalizeGiftCardSerial(serial);
    const matches = usageBySerial.get(key) ?? [];
    matches.push(record);
    usageBySerial.set(key, matches);
  }
  sales.sort((left, right) => compareGiftCardSerials(left.serialNumber, right.serialNumber));
  for (const sale of sales) {
    if (sale.isOnline) onlineAccount(sale.serialNumber).sales.push(sale);
  }
  const registeredSerials = new Set(
    sales
      .filter((sale) => !sale.isOnline)
      .map((sale) => normalizeGiftCardSerial(sale.serialNumber)),
  );
  const legacyUsages = [...usageBySerial.entries()]
    .filter(([serial]) => !registeredSerials.has(serial))
    .map(([, matchingRecords]) => ({
      serialNumber: matchingRecords[0]!.giftCardSerialNumber!.trim(),
      usageRecords: matchingRecords.map(serializeUsageRecord),
    }))
    .sort((left, right) => compareGiftCardSerials(left.serialNumber, right.serialNumber));
  return {
    nextSerialNumber: nextSerialNumber <= 9999 ? String(nextSerialNumber) : "",
    legacyUsages,
    onlineAccounts: [...onlineAccounts.values()].sort((left, right) =>
      compareGiftCardSerials(left.username, right.username),
    ),
    sales: sales.map((sale) => ({
      ...sale,
      usageRecords: sale.isOnline
        ? []
        : (usageBySerial.get(normalizeGiftCardSerial(sale.serialNumber)) ?? []).map(
            serializeUsageRecord,
          ),
    })),
  };
}
