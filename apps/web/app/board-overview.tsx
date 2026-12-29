"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatUsd, formatUsdPrecise } from "../lib/money";
import type { BoardResponse, StoreDetails } from "../lib/types";
import { BoardIncomeDetails } from "./board-income-details";
import { CashBalanceMetric } from "./cash-balance-metric";
import { CustomerMixChart } from "./customer-mix-chart";
import { useLanguage } from "./language-provider";
import { OverviewMetric, OverviewMetricHelp } from "./ui/primitives";
import { useNativeDialog } from "./use-native-dialog";

type CalculationId = "revenue" | "average" | "discount" | "sales" | "store" | "total";

interface Calculation {
  label: string;
  formula: string;
  note: string;
  cents?: number | null | undefined;
  rows?: { label: string; value: string }[];
}

interface MetricFace {
  label: string;
  content: ReactNode;
  flipLabel: string;
}

function FlippableMetric({
  front,
  back,
  flipped,
  onFlip,
  className = "",
}: {
  front: MetricFace;
  back: MetricFace;
  flipped: boolean;
  onFlip: () => void;
  className?: string;
}) {
  const next = flipped ? front : back;

  return (
    <div
      className={`overview-metric overview-metric--flip ${className}`.trim()}
      data-flipped={flipped}
    >
      <button
        className="overview-metric__card-action"
        type="button"
        aria-label={next.flipLabel}
        onClick={onFlip}
      />
      <div className="overview-metric__turn">
        <div className="overview-metric__face" aria-hidden={flipped} inert={flipped}>
          <span className="overview-metric__label">{front.label}</span>
          {front.content}
        </div>
        <div
          className="overview-metric__face overview-metric__face--back"
          aria-hidden={!flipped}
          inert={!flipped}
        >
          <span className="overview-metric__label">{back.label}</span>
          {back.content}
        </div>
      </div>
    </div>
  );
}

export function BoardOverview({
  board,
  store,
  isCurrentBusinessDay,
  onSettingsSaved,
  onAdjustmentSaved,
  statisticsSyncing,
}: {
  board: BoardResponse;
  store: StoreDetails;
  isCurrentBusinessDay: boolean;
  onSettingsSaved: () => Promise<void>;
  onAdjustmentSaved: () => Promise<void>;
  statisticsSyncing: boolean | undefined;
}) {
  const { businessDate, statistics } = board;
  const { cashBalance, recentClosedRevenue } = statistics;
  const typeCounts = statistics.customerTypeCounts ?? {
    newCount: 0,
    returningCount: 0,
    unmarkedCount: statistics.recordCount,
  };
  const genderCounts = statistics.customerGenderCounts ?? {
    maleCount: 0,
    femaleCount: 0,
    unmarkedCount: statistics.recordCount,
  };
  const { locale } = useLanguage();
  const text = (zh: string, en: string) => (locale === "en-US" ? en : zh);
  const amount = (cents: number | null | undefined) =>
    cents == null ? text("未填写", "Not entered") : formatUsd(cents, locale);
  const precise = (cents: number) => formatUsdPrecise(cents, locale);
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [selected, setSelected] = useState<CalculationId | null>(null);
  const [discountFlipped, setDiscountFlipped] = useState(false);
  const [incomeFlipped, setIncomeFlipped] = useState(false);
  const [customerMixFlipped, setCustomerMixFlipped] = useState(false);
  const titleId = useId();
  useEffect(() => setPortalTarget(document.body), []);
  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [dialog, portalTarget, selected]);

  const calculations: Record<CalculationId, Calculation> = {
    revenue: {
      label: text("营业额（折扣后）", "Revenue after discounts"),
      cents: statistics.revenueCents,
      formula: text(
        "折后大费业绩＋礼卡销售实收－礼卡支付的服务费",
        "Service fees after discounts + actual gift card sale receipts − service fees paid with gift cards",
      ),
      note: text(
        "折后大费业绩包含项目和加项，扣除折扣。待结账记工按已录入业绩计入，小费另计。",
        "Service fees after discounts include services and add-ons. Recorded fees for work awaiting checkout count toward revenue. Tips are counted separately.",
      ),
    },
    average: {
      label: text("过去30天平均营业额", "30-day average revenue"),
      cents: recentClosedRevenue?.averageCents,
      formula: text("已日结营业额合计 ÷ 已日结天数", "Total revenue on closed days ÷ closed days"),
      note: text(
        "取所选营业日及之前29天。空白日结按零计入，未日结日期跳过，结果四舍五入到美分。",
        "The window includes the selected business day and the 29 days before it. Empty closed days count as zero, open days are skipped, and the result rounds to cents.",
      ),
      rows: recentClosedRevenue
        ? [
            {
              label: text("已日结天数", "Closed days"),
              value: String(recentClosedRevenue.dayCount),
            },
          ]
        : [],
    },
    discount: {
      label: text("折扣总额", "Total discounts"),
      cents: statistics.discountTotalCents,
      formula: text(
        "所有记工的手动折扣＋自动折扣",
        "Manual discounts + automatic discounts across work records",
      ),
      note: text(
        "统计所选营业日未删除的实际记工，待结账记工也计入。",
        "Includes all undeleted work records for the selected business day, including those awaiting checkout. Placeholders are excluded.",
      ),
    },
    sales: {
      label: text("礼卡销售额", "Gift card sales"),
      cents: statistics.giftCardSalesAmountCents,
      formula: text(
        "卖卡现金实收＋卖卡刷卡实收",
        "Cash receipts + card receipts from gift card sales",
      ),
      note: text(
        "只统计所选营业日未删除的销售，按实际收到的金额计算。礼卡面值和后续核销另行记录。",
        "Only undeleted sales on the selected business day count, at the amount actually collected. Face value and later redemptions are tracked separately.",
      ),
      rows: [
        {
          label: text("卖卡现金实收", "Cash receipts"),
          value: precise(statistics.giftCardCashCents),
        },
        {
          label: text("卖卡刷卡实收", "Card receipts"),
          value: precise(statistics.giftCardCardCents),
        },
      ],
    },
    store: {
      label: text("店铺收入", "Store income"),
      cents: statistics.storeIncomeCents,
      formula: text(
        "营业额＋现金小费＋刷卡小费－员工应得",
        "Revenue after discounts + cash tips + card tips − worker earnings",
      ),
      note: text(
        "员工应得含服务分成和全部小费，包括礼卡小费。营业额已扣除礼卡支付的服务费。",
        "Worker earnings include service commissions and all tips, including gift card tips. Service fees paid with gift cards are already deducted from revenue.",
      ),
    },
    total: {
      label: text("总收入", "Total income"),
      cents: statistics.totalIncomeCents,
      formula: text(
        "店铺收入＋店长收入＋经理收入－当日钱匣实付接手分成",
        "Store income + owner earnings + manager earnings − handoff splits paid from the drawer that day",
      ),
      note: text(
        "店长与经理收入含其服务分成及小费。刷卡手续费和支出账目另行统计。",
        "Owner and manager earnings include their service commissions and tips. Card processing fees and expense ledger entries are tracked separately.",
      ),
    },
  };

  function dismiss() {
    closeDialog();
    setSelected(null);
  }

  const help = (id: CalculationId) => (
    <OverviewMetricHelp
      label={text(
        `查看${calculations[id].label}怎么算`,
        `View calculation for ${calculations[id].label}`,
      )}
      disabled={!portalTarget}
      onClick={() => setSelected(id)}
    />
  );
  const metric = (id: CalculationId) => {
    const { label, cents, formula } = calculations[id];
    return (
      <OverviewMetric label={label} value={amount(cents)} title={formula}>
        {help(id)}
      </OverviewMetric>
    );
  };
  const flipFace = (label: string, content: ReactNode): MetricFace => ({
    label,
    content,
    flipLabel: text(`翻转卡片，查看${label}`, `Flip card to show ${label}`),
  });
  const face = (id: "discount" | "sales" | "total" | "store") => {
    const { label, cents } = calculations[id];
    return flipFace(
      label,
      <>
        <strong>{amount(cents)}</strong>
        {help(id)}
      </>,
    );
  };
  const customerFace = (
    label: string,
    marked: readonly { label: string; count: number; color: string }[],
    unmarkedCount: number,
  ) =>
    flipFace(
      label,
      <CustomerMixChart
        parts={[
          ...marked,
          { label: "未标记", count: unmarkedCount, color: "var(--customer-unmarked)" },
        ]}
      />,
    );
  const customerMix = (
    <FlippableMetric
      className="customer-mix-metric"
      front={customerFace(
        text("新老客占比", "Customer mix"),
        [
          { label: "新客", count: typeCounts.newCount, color: "var(--customer-new)" },
          { label: "老客", count: typeCounts.returningCount, color: "var(--customer-returning)" },
        ],
        typeCounts.unmarkedCount,
      )}
      back={customerFace(
        text("男女客占比", "Customer gender mix"),
        [
          { label: "男客", count: genderCounts.maleCount, color: "var(--customer-male)" },
          { label: "女客", count: genderCounts.femaleCount, color: "var(--customer-female)" },
        ],
        genderCounts.unmarkedCount,
      )}
      flipped={customerMixFlipped}
      onFlip={() => setCustomerMixFlipped((previous) => !previous)}
    />
  );
  const average = board.isClosed && recentClosedRevenue && metric("average");
  const discountSales = (
    <FlippableMetric
      front={face("discount")}
      back={face("sales")}
      flipped={discountFlipped}
      onFlip={() => setDiscountFlipped((previous) => !previous)}
    />
  );
  const income = (
    <FlippableMetric
      front={face("total")}
      back={face("store")}
      flipped={incomeFlipped}
      onFlip={() => setIncomeFlipped((previous) => !previous)}
    />
  );
  const cash = cashBalance?.enabled && (
    <CashBalanceMetric
      balance={cashBalance}
      businessDate={businessDate}
      store={store}
      canAdjust={cashBalance.canAdjust ?? isCurrentBusinessDay}
      onSettingsSaved={onSettingsSaved}
      onAdjustmentSaved={onAdjustmentSaved}
    />
  );
  const calculation = selected && calculations[selected];

  return (
    <section
      className="board-overview"
      aria-label="今日全店汇总"
      aria-busy={statisticsSyncing || undefined}
    >
      <header className="overview-heading">
        <h2>经营概览</h2>
        <span>当前查看的营业日</span>
      </header>
      <div className="summary-strip board-desktop-metrics">
        {metric("revenue")}
        {average}
        {discountSales}
        {customerMix}
        {cash}
        {income}
      </div>
      <div className="board-mobile-metrics">
        <div className="summary-strip board-key-metrics">
          {metric("revenue")}
          {income}
        </div>
        <details className="board-summary-details">
          <summary>更多汇总</summary>
          <div className="summary-strip board-extra-metrics">
            {customerMix}
            {average}
            {discountSales}
            {cash}
          </div>
        </details>
      </div>
      {portalTarget &&
        createPortal(
          <dialog
            ref={dialogRef}
            className="board-delivery-dialog overview-calculation-dialog"
            aria-labelledby={titleId}
            translate="no"
            onClose={(event) => {
              if (!event.currentTarget.open) setSelected(null);
            }}
            onCancel={(event) => {
              event.preventDefault();
              dismiss();
            }}
            onClick={(event) => {
              if (event.target === event.currentTarget) dismiss();
            }}
          >
            <header className="modal-heading">
              <div>
                <h2 id={titleId}>
                  {calculation &&
                    text(`${calculation.label}怎么算`, `${calculation.label} calculation`)}
                </h2>
                <time dateTime={businessDate}>{businessDate}</time>
              </div>
              <button className="close-button" type="button" onClick={dismiss}>
                {text("关闭", "Close")}
              </button>
            </header>
            {calculation && (
              <div className="overview-calculation-dialog__body">
                <p>
                  <strong>{calculation.formula}</strong>
                </p>
                <p>{calculation.note}</p>
                {calculation.cents != null &&
                  (selected === "revenue" || selected === "store" || selected === "total" ? (
                    <BoardIncomeDetails
                      board={board}
                      metric={selected}
                      label={calculation.label}
                      totalCents={calculation.cents}
                      locale={locale}
                      timezone={store.timezone}
                      syncing={statisticsSyncing}
                    />
                  ) : (
                    <dl>
                      {calculation.rows?.map(({ label, value }) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                      <div>
                        <dt>{calculation.label}</dt>
                        <dd>{precise(calculation.cents)}</dd>
                      </div>
                    </dl>
                  ))}
              </div>
            )}
          </dialog>,
          portalTarget,
        )}
    </section>
  );
}
