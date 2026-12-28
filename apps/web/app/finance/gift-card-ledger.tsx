import { useState } from "react";
import type { GiftCardLedgerResponse, GiftCardSale } from "../../lib/types";
import { formatUsdPrecise } from "../../lib/money";
import { localDateTimeValue } from "../../lib/time";
import { dateOnly } from "./date-utils";
import { UiIcon } from "../ui/primitives";
import { MobileDataCard, RecordFacts, ResponsiveDataView } from "../ui/responsive-data-view";

const sortColumns = {
  identity: "序列号 / 用户名",
  businessDate: "售出日",
  faceValue: "礼物卡面值",
  discount: "折扣",
  amount: "实际收款",
  operator: "售出人",
  payment: "付款方式",
  usage: "使用记录",
} as const;

type SortColumn = keyof typeof sortColumns;
type SortDirection = "ascending" | "descending";
type SortValue = string | number | undefined;

const sortColumnKeys = Object.keys(sortColumns) as SortColumn[];
const ledgerCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const saleSortValue = {
  businessDate: (sale: GiftCardSale) => sale.businessDate,
  faceValue: (sale: GiftCardSale) => sale.faceValueCents,
  discount: (sale: GiftCardSale) => sale.discountCents,
  amount: (sale: GiftCardSale) => sale.amountCents,
  operator: (sale: GiftCardSale) => sale.operator.displayName,
  payment: (sale: GiftCardSale) => {
    if (sale.cashCents > 0 && sale.cardCents > 0) return 3;
    if (sale.cardCents > 0) return 2;
    return sale.cashCents > 0 ? 1 : undefined;
  },
} satisfies Record<Exclude<SortColumn, "identity" | "usage">, (sale: GiftCardSale) => SortValue>;

function compareSortValues(left: SortValue, right: SortValue, direction: SortDirection) {
  if (left === undefined) return right === undefined ? 0 : 1;
  if (right === undefined) return -1;
  const comparison =
    typeof left === "number" && typeof right === "number"
      ? left - right
      : ledgerCollator.compare(String(left), String(right));
  return direction === "ascending" ? comparison : -comparison;
}

function reverseDirection(direction: SortDirection): SortDirection {
  return direction === "ascending" ? "descending" : "ascending";
}

function money(cents: number): string {
  return formatUsdPrecise(cents);
}

function paymentMethod(cashCents: number, cardCents: number): string {
  const methods = [
    cashCents > 0 ? `现金 ${money(cashCents)}` : null,
    cardCents > 0 ? `刷卡 ${money(cardCents)}` : null,
  ].filter((value): value is string => Boolean(value));
  return methods.join("＋") || "—";
}

export function GiftCardLedger({ ledger }: { ledger: GiftCardLedgerResponse }) {
  const [sort, setSort] = useState<{ column: SortColumn; direction: SortDirection }>({
    column: "identity",
    direction: "ascending",
  });

  function selectSort(column: SortColumn) {
    setSort((current) => ({
      column,
      direction:
        current.column === column
          ? reverseDirection(current.direction)
          : column === "businessDate"
            ? "descending"
            : "ascending",
    }));
  }

  const { column, direction } = sort;
  const saleValue = column === "identity" || column === "usage" ? undefined : saleSortValue[column];
  const sortIcon = direction === "ascending" ? "arrow-up" : "arrow-down";

  function ledgerSortValue(identity: string, usageCount: number, sale?: GiftCardSale) {
    if (column === "identity") return identity;
    if (column === "usage") return usageCount;
    return sale && saleValue?.(sale);
  }

  const onlineAccounts = (ledger.onlineAccounts ?? [])
    .map((account) => {
      // Keep an account together and place it by its first purchase in the chosen order.
      const sales = saleValue
        ? [...account.sales].sort((left, right) =>
            compareSortValues(saleValue(left), saleValue(right), direction),
          )
        : account.sales;
      return {
        ...account,
        sales,
        sortValue: ledgerSortValue(account.username, account.usageRecords.length, sales[0]),
      };
    })
    .sort(
      (left, right) =>
        compareSortValues(left.sortValue, right.sortValue, direction) ||
        ledgerCollator.compare(left.username, right.username),
    );
  const ledgerRows = [
    ...ledger.sales
      .filter((sale) => !sale.isOnline)
      .map((sale) => ({
        kind: "sale" as const,
        serialNumber: sale.serialNumber,
        sale,
        sortValue: ledgerSortValue(sale.serialNumber, sale.usageRecords.length, sale),
      })),
    ...ledger.legacyUsages.map((card) => ({
      kind: "legacy" as const,
      serialNumber: card.serialNumber,
      card,
      sortValue: ledgerSortValue(card.serialNumber, card.usageRecords.length),
    })),
  ].sort(
    (left, right) =>
      compareSortValues(left.sortValue, right.sortValue, direction) ||
      ledgerCollator.compare(left.serialNumber, right.serialNumber),
  );
  const totalSoldCents = ledger.sales.reduce((sum, sale) => sum + sale.amountCents, 0);
  const totalUsedCents =
    ledger.sales.reduce(
      (sum, sale) =>
        sum + sale.usageRecords.reduce((usageSum, record) => usageSum + record.amountCents, 0),
      0,
    ) +
    ledger.legacyUsages.reduce(
      (sum, card) =>
        sum + card.usageRecords.reduce((usageSum, record) => usageSum + record.amountCents, 0),
      0,
    ) +
    onlineAccounts.reduce(
      (sum, account) =>
        sum + account.usageRecords.reduce((usageSum, record) => usageSum + record.amountCents, 0),
      0,
    );

  function usageDetails(records: GiftCardLedgerResponse["legacyUsages"][number]["usageRecords"]) {
    const usedCents = records.reduce((sum, record) => sum + record.amountCents, 0);
    const content = (
      <div className="gift-card-ledger__usage-list">
        {records.map((record) => {
          const usedAt = record.usedAt;
          return (
            <article key={record.id}>
              <div>
                <strong>
                  {usedAt ? (
                    <time dateTime={usedAt}>
                      {localDateTimeValue(usedAt, record.storeTimezoneSnapshot).replace("T", " ")}
                    </time>
                  ) : (
                    dateOnly(record.businessDate)
                  )}{" "}
                  · {record.employee.displayName}
                </strong>
                {!usedAt && <span>付款时间未记录</span>}
              </div>
              <div>
                <span>大费 {money(record.serviceCents)}</span>
                <span>小费 {money(record.tipCents)}</span>
                <strong>合计 {money(record.amountCents)}</strong>
              </div>
            </article>
          );
        })}
      </div>
    );
    return records.length === 1 ? (
      content
    ) : (
      <details>
        <summary>
          {records.length} 条 · 共 {money(usedCents)}
        </summary>
        {content}
      </details>
    );
  }

  function saleCells(sale: GiftCardSale) {
    return (
      <>
        <td className="gift-card-ledger__sale-date">{dateOnly(sale.businessDate)}</td>
        <td>{money(sale.faceValueCents)}</td>
        <td>
          {sale.discountCents > 0
            ? `${(sale.discountRateBps / 100).toFixed(2)}% · -${money(sale.discountCents)}`
            : "—"}
        </td>
        <td>{money(sale.amountCents)}</td>
        <td>{sale.operator.displayName}</td>
        <td>{paymentMethod(sale.cashCents, sale.cardCents)}</td>
      </>
    );
  }

  return (
    <section className="finance-section gift-card-ledger" data-motion-content>
      <div className="gift-card-ledger__summary">
        <article>
          <span>已售礼物卡</span>
          <strong>{ledger.sales.length} 张</strong>
        </article>
        <article>
          <span>售出总额</span>
          <strong>{money(totalSoldCents)}</strong>
        </article>
        <article>
          <span>已登记使用</span>
          <strong>{money(totalUsedCents)}</strong>
        </article>
        <article className="balance-card">
          <span>下一张序列号</span>
          <strong>{ledger.nextSerialNumber || "自动号码已用完"}</strong>
        </article>
      </div>
      {ledgerRows.length > 0 || onlineAccounts.length > 0 ? (
        <ResponsiveDataView
          desktop={
            <div className="table-scroll">
              <table className="data-table gift-card-ledger__table" aria-label="礼物卡台账">
                <thead>
                  <tr>
                    {sortColumnKeys.map((key) => (
                      <th key={key} scope="col" aria-sort={key === column ? direction : undefined}>
                        <button
                          type="button"
                          className="gift-card-ledger__sort-header"
                          onClick={() => selectSort(key)}
                        >
                          <UiIcon name={sortIcon} />
                          <span>{sortColumns[key]}</span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                {ledgerRows.length > 0 && (
                  <tbody aria-label="实体卡">
                    <tr>
                      <th
                        className="gift-card-ledger__section-heading"
                        colSpan={8}
                        scope="rowgroup"
                      >
                        实体卡 · 按序列号记录
                      </th>
                    </tr>
                    {ledgerRows.map((row) =>
                      row.kind === "sale" ? (
                        <tr key={row.sale.id}>
                          <td>
                            <strong className="gift-card-ledger__serial">
                              {row.sale.serialNumber}
                            </strong>
                          </td>
                          {saleCells(row.sale)}
                          <td className="gift-card-ledger__usage-cell">
                            {row.sale.usageRecords.length === 0 ? (
                              <span className="gift-card-ledger__unused">暂无使用记录</span>
                            ) : (
                              usageDetails(row.sale.usageRecords)
                            )}
                          </td>
                        </tr>
                      ) : (
                        <tr
                          key={`legacy-${row.card.serialNumber}`}
                          className="gift-card-ledger__legacy-row"
                        >
                          <td>
                            <strong className="gift-card-ledger__serial">
                              {row.card.serialNumber}
                            </strong>
                            <small>未登记销售</small>
                          </td>
                          <td colSpan={6}>
                            <span className="gift-card-ledger__unused">老卡使用记录</span>
                          </td>
                          <td className="gift-card-ledger__usage-cell">
                            {usageDetails(row.card.usageRecords)}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                )}
                {onlineAccounts.length > 0 && (
                  <tbody aria-label="网上卖卡">
                    <tr>
                      <th
                        className="gift-card-ledger__section-heading"
                        colSpan={8}
                        scope="rowgroup"
                      >
                        网上卖卡 · 按用户名记录
                      </th>
                    </tr>
                    {onlineAccounts.map((account) => {
                      const identity = (
                        <td
                          className="gift-card-ledger__account"
                          rowSpan={Math.max(1, account.sales.length)}
                        >
                          <strong className="gift-card-ledger__serial">
                            用户名 {account.username}
                          </strong>
                          {account.sales.length > 0 && (
                            <small>
                              {account.sales.length} 次购买 · 实收{" "}
                              {money(
                                account.sales.reduce((sum, sale) => sum + sale.amountCents, 0),
                              )}
                            </small>
                          )}
                        </td>
                      );
                      const usages = (
                        <td
                          className="gift-card-ledger__usage-cell"
                          rowSpan={Math.max(1, account.sales.length)}
                        >
                          {account.usageRecords.length ? (
                            usageDetails(account.usageRecords)
                          ) : (
                            <span className="gift-card-ledger__unused">暂无使用记录</span>
                          )}
                        </td>
                      );
                      return account.sales.length > 0 ? (
                        account.sales.map((sale, index) => (
                          <tr key={sale.id}>
                            {index === 0 && identity}
                            {saleCells(sale)}
                            {index === 0 && usages}
                          </tr>
                        ))
                      ) : (
                        <tr key={`online-${account.username}`}>
                          {identity}
                          <td colSpan={6}>
                            <span className="gift-card-ledger__unused">未登记销售</span>
                          </td>
                          {usages}
                        </tr>
                      );
                    })}
                  </tbody>
                )}
              </table>
            </div>
          }
        >
          <div className="gift-card-ledger__mobile-sort">
            <label>
              <span>排序依据</span>
              <select
                value={column}
                onChange={(event) => selectSort(event.currentTarget.value as SortColumn)}
              >
                {sortColumnKeys.map((key) => (
                  <option key={key} value={key}>
                    {sortColumns[key]}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="secondary-action"
              aria-label={direction === "ascending" ? "升序" : "降序"}
              title={direction === "ascending" ? "升序" : "降序"}
              onClick={() => selectSort(column)}
            >
              <UiIcon name={sortIcon} />
            </button>
          </div>
          {ledgerRows.length > 0 && (
            <section className="gift-card-ledger__mobile-section" aria-label="实体卡">
              <h3 className="table-title">实体卡 · 按序列号记录</h3>
              <ul className="mobile-data-list">
                {ledgerRows.map((row) => (
                  <li key={row.kind === "sale" ? row.sale.id : `legacy-${row.card.serialNumber}`}>
                    <MobileDataCard
                      title={`礼物卡 ${row.serialNumber}`}
                      subtitle={
                        row.kind === "sale"
                          ? `售出日 ${dateOnly(row.sale.businessDate)}`
                          : "未登记销售 · 老卡使用记录"
                      }
                    >
                      {row.kind === "sale" && (
                        <RecordFacts
                          items={[
                            { label: "礼物卡面值", value: money(row.sale.faceValueCents) },
                            { label: "实际收款", value: money(row.sale.amountCents) },
                            {
                              label: "折扣",
                              value:
                                row.sale.discountCents > 0
                                  ? `${(row.sale.discountRateBps / 100).toFixed(2)}% · -${money(row.sale.discountCents)}`
                                  : "—",
                            },
                            { label: "售出人", value: row.sale.operator.displayName },
                            {
                              label: "付款方式",
                              value: paymentMethod(row.sale.cashCents, row.sale.cardCents),
                              wide: true,
                            },
                          ]}
                        />
                      )}
                      <div className="mobile-card-usages">
                        <h4>使用记录</h4>
                        {(row.kind === "sale" ? row.sale.usageRecords : row.card.usageRecords)
                          .length ? (
                          usageDetails(
                            row.kind === "sale" ? row.sale.usageRecords : row.card.usageRecords,
                          )
                        ) : (
                          <p className="field-help">暂无使用记录</p>
                        )}
                      </div>
                    </MobileDataCard>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {onlineAccounts.length > 0 && (
            <section className="gift-card-ledger__mobile-section" aria-label="网上卖卡">
              <h3 className="table-title">网上卖卡 · 按用户名记录</h3>
              <ul className="mobile-data-list">
                {onlineAccounts.map((account) => (
                  <li key={account.username}>
                    <MobileDataCard
                      title={`用户名 ${account.username}`}
                      subtitle={
                        account.sales.length ? `${account.sales.length} 次购买` : "未登记销售"
                      }
                    >
                      <RecordFacts
                        items={[
                          {
                            label: "售出总额",
                            value: account.sales.length
                              ? money(
                                  account.sales.reduce((sum, sale) => sum + sale.amountCents, 0),
                                )
                              : "—",
                          },
                        ]}
                      />
                      {account.sales.length > 0 && (
                        <details className="mobile-data-card__details">
                          <summary>购买记录</summary>
                          <div className="gift-card-ledger__usage-list">
                            {account.sales.map((sale) => (
                              <article key={sale.id}>
                                <div>
                                  <strong>
                                    {dateOnly(sale.businessDate)} · {sale.operator.displayName}
                                  </strong>
                                  <span>面值 {money(sale.faceValueCents)}</span>
                                </div>
                                <div>
                                  <span>{paymentMethod(sale.cashCents, sale.cardCents)}</span>
                                  <strong>实际收款 {money(sale.amountCents)}</strong>
                                </div>
                              </article>
                            ))}
                          </div>
                        </details>
                      )}
                      <div className="mobile-card-usages">
                        <h4>使用记录</h4>
                        {account.usageRecords.length ? (
                          usageDetails(account.usageRecords)
                        ) : (
                          <p className="field-help">暂无使用记录</p>
                        )}
                      </div>
                    </MobileDataCard>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </ResponsiveDataView>
      ) : (
        <p className="empty-state">
          还没有售出或使用过的礼物卡。第一张销售卡会从序列号 1001 开始。
        </p>
      )}
    </section>
  );
}
