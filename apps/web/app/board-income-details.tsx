import type { ReactNode } from "react";
import { formatUsdPrecise, type MoneyLocale } from "../lib/money";
import { displayTime } from "../lib/time";
import type { BoardResponse } from "../lib/types";

export type IncomeMetric = "revenue" | "store" | "total";

const labels = {
  service: ["折后大费业绩", "Service fees after discounts"],
  sale: ["礼卡销售实收", "Gift card sale receipts"],
  giftService: ["礼卡支付的服务费", "Service fees paid with gift cards"],
  tips: ["全部小费", "All tips"],
  giftTip: ["礼卡支付的小费", "Tips paid with gift cards"],
  earnings: ["员工应得", "Worker earnings"],
  owner: ["店长收入", "Owner earnings"],
  manager: ["经理收入", "Manager earnings"],
  handoff: ["钱匣实付接手分成", "Handoff splits paid from the drawer"],
} as const;

type Part = { key: keyof typeof labels; cents: bigint };

function sumParts(parts: Part[]) {
  return parts.reduce((sum, part) => sum + part.cents, 0n);
}

export function BoardIncomeDetails({
  board,
  metric,
  label,
  totalCents,
  locale,
  timezone,
  syncing,
}: {
  board: BoardResponse;
  metric: IncomeMetric;
  label: string;
  totalCents: number;
  locale: MoneyLocale;
  timezone: string;
  syncing: boolean | undefined;
}) {
  const text = (zh: string, en: string) => (locale === "en-US" ? en : zh);
  const money = (cents: number | bigint) => formatUsdPrecise(cents, locale);
  const signed = (cents: bigint) => `${cents > 0n ? "+" : ""}${money(cents)}`;
  const records = [
    ...board.rows.flatMap(({ membership, workRecords }) =>
      workRecords.map((record) => ({
        record,
        employeeName: membership.displayName,
        role: membership.role,
      })),
    ),
    ...(board.statistics.unlistedIncomeRecords ?? []),
  ]
    .filter(({ record }) => record.status !== "PLACEHOLDER" && !record.deletedAt)
    .sort(
      (a, b) =>
        Date.parse(a.record.startAt) - Date.parse(b.record.startAt) ||
        a.record.id.localeCompare(b.record.id),
    );

  const services = records.map(({ record, employeeName, role }) => {
    const parts: Part[] = [{ key: "service", cents: BigInt(record.discountedFeePerformanceCents) }];
    if (record.giftCardServiceCents) {
      parts.push({ key: "giftService", cents: -BigInt(record.giftCardServiceCents) });
    }
    if (metric !== "revenue") {
      const tips = BigInt(record.totalTipCents ?? 0);
      const earnings = BigInt(record.totalLargeFeeWageCents) + tips;
      if (tips) parts.push({ key: "tips", cents: tips });
      if (record.giftCardTipCents) {
        parts.push({ key: "giftTip", cents: -BigInt(record.giftCardTipCents) });
      }
      if (earnings) {
        parts.push({ key: "earnings", cents: -earnings });
        if (metric === "total" && (role === "OWNER" || role === "MANAGER")) {
          parts.push({ key: role === "OWNER" ? "owner" : "manager", cents: earnings });
        }
      }
    }
    return { record, employeeName, parts };
  });
  const sales = board.giftCardSales
    .filter((sale) => !sale.deletedAt)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
  const handoffs = metric === "total" ? (board.statistics.drawerHandoffPayments ?? []) : [];
  const parts: Part[] = [
    ...services.flatMap((service) => service.parts),
    ...sales.map((sale): Part => ({ key: "sale", cents: BigInt(sale.amountCents) })),
    ...handoffs.map((payment): Part => ({ key: "handoff", cents: -BigInt(payment.amountCents) })),
  ];
  const reconciled =
    !syncing &&
    records.length === board.statistics.recordCount &&
    sales.length === board.statistics.giftCardSaleCount &&
    sumParts(parts) === BigInt(totalCents);
  const totals = new Map<Part["key"], bigint>();
  for (const part of parts) totals.set(part.key, (totals.get(part.key) ?? 0n) + part.cents);

  const amountRow = (label: string, value: string) => (
    <div key={label}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const partRow = (key: Part["key"], cents: bigint) => {
    const [zh, en] = labels[key];
    return amountRow(text(zh, en), signed(cents));
  };
  const section = (heading: string, entries: ReactNode) => (
    <section className="overview-income-details">
      <h3>{heading}</h3>
      <ul role="list">{entries}</ul>
    </section>
  );
  const entryHeading = (title: string, cents: bigint) => (
    <div className="overview-income-details__entry-heading">
      <h4>{title}</h4>
      <span>{signed(cents)}</span>
    </div>
  );

  return (
    <>
      <dl>
        {reconciled &&
          Object.keys(labels).map((key) => {
            const kind = key as Part["key"];
            const total = totals.get(kind);
            return total !== undefined && partRow(kind, total);
          })}
        {amountRow(label, money(totalCents))}
      </dl>
      {!reconciled ? (
        <p className="overview-income-details__message" role="status">
          {syncing
            ? text("正在同步收入明细…", "Syncing income details…")
            : text("暂时无法核对逐笔明细。", "Transaction details are temporarily unavailable.")}
        </p>
      ) : parts.length === 0 ? (
        <p className="overview-income-details__message">
          {text("该营业日没有收入明细。", "No income entries for this business day.")}
        </p>
      ) : (
        <>
          {services.length > 0 &&
            section(
              text("记工明细", "Work record details"),
              services.map(({ record, employeeName, parts }) => (
                <li key={record.id}>
                  {entryHeading(employeeName, sumParts(parts))}
                  <p>
                    <time dateTime={record.startAt}>
                      {displayTime(record.startAt, record.storeTimezoneSnapshot)}
                    </time>
                    {record.serviceSnapshot && ` · ${record.serviceSnapshot.name}`}
                    {record.status === "PENDING_PAYMENT" &&
                      ` · ${text("待结账", "Awaiting checkout")}`}
                  </p>
                  {record.giftCardSerialNumber &&
                  (record.giftCardServiceCents ||
                    (metric !== "revenue" && record.giftCardTipCents)) ? (
                    <p>
                      {text("礼卡", "Gift card")} {record.giftCardSerialNumber}
                    </p>
                  ) : null}
                  <dl>{parts.map(({ key, cents }) => partRow(key, cents))}</dl>
                </li>
              )),
            )}
          {sales.length > 0 &&
            section(
              text("礼卡销售明细", "Gift card sale details"),
              sales.map((sale) => (
                <li key={sale.id}>
                  {entryHeading(
                    `${text("礼卡", "Gift card")} ${sale.serialNumber}`,
                    BigInt(sale.amountCents),
                  )}
                  <p>
                    <time dateTime={sale.createdAt}>{displayTime(sale.createdAt, timezone)}</time>
                    {` · ${sale.operator.displayName}`}
                  </p>
                  <dl>
                    {amountRow(text("现金实收", "Cash receipts"), money(sale.cashCents))}
                    {amountRow(text("刷卡实收", "Card receipts"), money(sale.cardCents))}
                  </dl>
                </li>
              )),
            )}
          {handoffs.length > 0 &&
            section(
              text("钱匣实付接手分成明细", "Drawer handoff payment details"),
              handoffs.map((payment) => (
                <li key={payment.id}>
                  {entryHeading(
                    payment.recipientName ?? text("收款人未知", "Unknown recipient"),
                    -BigInt(payment.amountCents),
                  )}
                  <p>
                    {text("记工日", "Work date")}{" "}
                    <time dateTime={payment.workDate}>{payment.workDate}</time>
                  </p>
                </li>
              )),
            )}
        </>
      )}
    </>
  );
}
