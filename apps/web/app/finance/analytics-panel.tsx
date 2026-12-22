"use client";

import { useContentMotion, useSelectionIndicator } from "../ui/interaction-motion";
import { useAutoDismissState } from "../use-auto-dismiss-state";

import { AnalyticsDailyReport } from "./analytics-daily-report";
import { AnalyticsOverview } from "./analytics-overview";
import { Chart } from "./analytics-chart";
import { AnalyticsIncomeBars } from "./analytics-income-bars";
import { AnalyticsWeekdayRevenue } from "./analytics-weekday-revenue";
import { visibleAnalyticsHours } from "./analytics-hours";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FinanceAnalyticsQuery, FinanceAnalyticsResponse } from "@massage-note/contracts";
import { apiRequest, errorMessage } from "../../lib/api";
import type { FinanceSummaryResponse } from "../../lib/types";
import { LatestRequest } from "../../lib/latest-request";
import { createRefreshQueue } from "../../lib/refresh-queue";
import { useLanguage } from "../language-provider";
import { formatUsdPrecise } from "../../lib/money";
import { shiftDate } from "./date-utils";

const heatColor = (ratio: number) =>
  `color-mix(in srgb, var(--brand) ${6 + ratio * 54}%, var(--surface))`;

export function AnalyticsPanel({ storeId, today }: { storeId: string; today: string }) {
  const { locale } = useLanguage();
  const en = locale === "en-US";
  const t = (zh: string, english: string) => (en ? english : zh);
  const [range, setRange] = useState({ from: "", to: "" });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [highlightFilter, setHighlightFilter] =
    useState<NonNullable<FinanceAnalyticsQuery["highlightFilter"]>>("ALL");
  const [result, setResult] = useState<{ scope: string; data: FinanceAnalyticsResponse } | null>(
    null,
  );
  const [error, setError] = useAutoDismissState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [cell, setCell] = useState<{ weekday: number; hour: number } | null>(null);
  const requests = useRef(new LatestRequest()).current;
  const scope = `${storeId}:${range.from}:${range.to}:${highlightFilter}`;
  const rangeIndicator = useSelectionIndicator<HTMLDivElement>(scope);
  requests.setScope(scope);
  const queue = useRef<ReturnType<typeof createRefreshQueue> | null>(null);
  // With explicit dates the daily-report summary's range is known before the analytics response (the server echoes
  // the requested dates), so it starts alongside it; the report uses it only for the same scope, at most once.
  const summaryPrefetch = useRef<{
    scope: string;
    promise: Promise<FinanceSummaryResponse>;
  } | null>(null);
  const takeSummaryPrefetch = useCallback((reportScope: string) => {
    const prefetched = summaryPrefetch.current;
    if (!prefetched || prefetched.scope !== reportScope) return null;
    summaryPrefetch.current = null;
    return prefetched.promise;
  }, []);
  useEffect(() => {
    const refresh = createRefreshQueue(async () => {
      const current = requests.begin();
      setLoading(true);
      setError("");
      setLoadFailed(false);
      let prefetch: { scope: string; promise: Promise<FinanceSummaryResponse> } | null = null;
      if (range.from && range.to) {
        const params = new URLSearchParams({
          dateFrom: range.from,
          dateTo: range.to,
          highlightFilter,
          paymentMethod: "ALL",
          amountType: "ALL",
        });
        const promise = apiRequest<FinanceSummaryResponse>(
          `/stores/${storeId}/finance/summary?${params}`,
        );
        // The report reports its own failure; an unused prefetch must not be an unhandled rejection.
        void promise.catch(() => undefined);
        prefetch = { scope: `${storeId}:${range.from}:${range.to}:${highlightFilter}`, promise };
        summaryPrefetch.current = prefetch;
      }
      let applied = false;
      try {
        const params = new URLSearchParams({ highlightFilter });
        if (range.from) params.set("dateFrom", range.from);
        if (range.to) params.set("dateTo", range.to);
        const data = await apiRequest<FinanceAnalyticsResponse>(
          `/stores/${storeId}/finance/analytics?${params}`,
        );
        if (current()) {
          setResult({ scope, data });
          applied = true;
        }
      } catch (caught) {
        if (current()) {
          setLoadFailed(true);
          setError(errorMessage(caught));
        }
      } finally {
        if (current()) setLoading(false);
        // Only the analytics response this prefetch started alongside hands it to the report. A failed or discarded
        // response leaves no new `data`, so drop it rather than let a later report retry reuse an old result.
        if (!applied && prefetch && summaryPrefetch.current === prefetch)
          summaryPrefetch.current = null;
      }
    });
    queue.current = refresh;
    setCell(null);
    void refresh.request();
    return () => {
      refresh.dispose();
      requests.begin();
      summaryPrefetch.current = null;
    };
  }, [storeId, range.from, range.to, highlightFilter, scope, requests]);
  const data = result?.scope === scope ? result.data : null;
  const heatMotion = useContentMotion<HTMLTableSectionElement>(
    data?.weekdays.map((day) => day.hours.join(",")).join(";"),
  );
  const money = (cents: string | null) => (cents === null ? "—" : formatUsdPrecise(cents, locale));
  const dollars = (cents: string | null) => (cents === null ? null : Number(cents) / 100);
  const names = en
    ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    : ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];
  const select = (start: string, end: string) => {
    setFrom(start);
    setTo(end);
    setRange({ from: start, to: end });
  };
  const count = (value: number) => t(`${value} 笔`, `${value} records`);
  const samples = (n: number) => t(`${n} 个已日结日`, `${n} closed days`);
  const visibleHours = visibleAnalyticsHours(data?.hours ?? []);
  const describeCell = (weekday: number, hour: number, starts: number, days: number) =>
    `${names[weekday]} ${hour}:00–${hour}:59 · ${count(starts)} · ${days} ${t("个自然日", "calendar days")}`;
  const selectedDay = cell && data?.weekdays.find((day) => day.weekday === cell.weekday);
  const activeCellText =
    cell && selectedDay && visibleHours.some(({ hour }) => hour === cell.hour)
      ? describeCell(
          cell.weekday,
          cell.hour,
          selectedDay.hours[cell.hour]!,
          selectedDay.calendarDayCount,
        )
      : "";
  const maxHeat = data ? Math.max(1, ...data.weekdays.flatMap((w) => w.hours)) : 1;
  return (
    <section className="finance-section analytics-panel" data-motion-content>
      <form
        className="filter-panel"
        onSubmit={(event) => {
          event.preventDefault();
          if (from && to) setRange({ from, to });
        }}
      >
        <div ref={rangeIndicator} className="quick-ranges">
          {[
            ["", "", t("全部", "All time")],
            [shiftDate(today, -6), today, t("最近7天", "Last 7 days")],
            [shiftDate(today, -29), today, t("最近30天", "Last 30 days")],
            [`${today.slice(0, 8)}01`, today, t("本月", "This month")],
          ].map(([start, end, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={range.from === start && range.to === end}
              onClick={() => select(start!, end!)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="analytics-date-fields">
          <label>
            {t("开始日期", "Start date")}
            <input
              type="date"
              required
              value={from}
              max={to || today}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label>
            {t("结束日期", "End date")}
            <input
              type="date"
              required
              value={to}
              min={from}
              max={today}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
        </div>
        <label>
          {t("高光记工", "Highlighted records")}
          <select
            value={highlightFilter}
            onChange={(event) =>
              setHighlightFilter(
                event.target.value as NonNullable<FinanceAnalyticsQuery["highlightFilter"]>,
              )
            }
          >
            <option value="ONLY_HIGHLIGHTED">{t("仅高光", "Highlighted only")}</option>
            <option value="EXCLUDE_HIGHLIGHTED">{t("排除高光", "Exclude highlighted")}</option>
            <option value="ALL">{t("全部", "All")}</option>
          </select>
        </label>
        <div className="analytics-filter-actions">
          <button className="primary-action" type="submit" disabled={!from || !to}>
            {t("应用日期段", "Apply dates")}
          </button>
          <button
            className="secondary-action"
            type="button"
            disabled={loading}
            onClick={() => void queue.current?.request()}
          >
            {t("刷新", "Refresh")}
          </button>
        </div>
      </form>
      {loading && <p role="status">{t("正在更新图表…", "Updating charts…")}</p>}
      {loadFailed && (
        <p className={error ? "form-error" : undefined} role={error ? "alert" : undefined}>
          {error}{" "}
          <button type="button" onClick={() => void queue.current?.request()}>
            {t("重试", "Retry")}
          </button>
        </p>
      )}
      {data && (
        <>
          <div className="analytics-context">
            <p>
              {data.dateFrom} — {data.dateTo} ·{" "}
              {highlightFilter === "ONLY_HIGHLIGHTED"
                ? t("仅高光", "Highlighted only")
                : highlightFilter === "EXCLUDE_HIGHLIGHTED"
                  ? t("排除高光", "Exclude highlighted")
                  : t("全部记工", "All records")}
            </p>
            <details>
              <summary>{t("统计口径", "Calculation details")}</summary>
              <p>
                {highlightFilter === "ONLY_HIGHLIGHTED"
                  ? t(
                      "仅高光；数量含待结账记工，营业额只计已日结日期，扣除礼卡大费，不含卖卡实收与小费。",
                      "Highlighted only; counts include pending payments. Revenue uses closed days, deducts gift-card service payments and excludes card sales and tips.",
                    )
                  : t(
                      "数量含待结账记工；营业额只计已日结日期，含卖卡实收、扣除礼卡大费，不含小费。",
                      "Counts include pending payments. Revenue uses closed days, includes card sales, deducts gift-card service payments and excludes tips.",
                    )}{" "}
                {t(
                  "跑客人数不受高光筛选影响。",
                  "Lost customer counts are unaffected by the highlight filter.",
                )}
              </p>
            </details>
          </div>
          {!data.hasData && (
            <p className="empty-state">
              {t("当前范围没有经营数据。", "No business data in this range.")}
            </p>
          )}
        </>
      )}
      <AnalyticsOverview trends={data?.trends ?? null} loading={loading} failed={loadFailed} />
      {data && (
        <AnalyticsDailyReport
          key={scope}
          storeId={storeId}
          data={data}
          highlightFilter={highlightFilter}
          takePrefetchedSummary={takeSummaryPrefetch}
        >
          {(income) => (
            <>
              {(data.hasData || data.weekdayComparison.hasData) && (
                <AnalyticsWeekdayRevenue data={data.weekdayComparison} />
              )}
              {data.hasData && (
                <>
                  <AnalyticsIncomeBars {...income} dateFrom={data.dateFrom} dateTo={data.dateTo} />
                  <Chart
                    className="analytics-daily-revenue"
                    title={t("每日营业额趋势", "Daily revenue trend")}
                    description={t(
                      "未日结留空；均线统计当日及此前6天内已日结日期。",
                      "Open days are gaps. The average uses closed days within each trailing 7-day window.",
                    )}
                    currency
                    legend={[
                      { label: t("营业额", "Revenue"), color: "var(--brand)" },
                      {
                        label: t("7日移动平均", "7-day moving average"),
                        color: "var(--chart-secondary)",
                        dash: "6 4",
                      },
                    ]}
                    points={data.days.map((d) => ({
                      label: d.businessDate,
                      value: dollars(d.revenueCents),
                      secondary: dollars(d.averageCents),
                      detail: `${d.businessDate} · ${t("营业额", "Revenue")} ${money(d.revenueCents)} · ${t("7日均线", "7-day average")} ${money(d.averageCents)} · ${samples(d.averageDayCount)}`,
                    }))}
                  />
                  <Chart
                    title={t("按小时上工数量", "Service starts by hour")}
                    points={visibleHours.map((h) => ({
                      label: `${h.hour}:00`,
                      value: h.count,
                      detail: `${h.hour}:00–${h.hour}:59 · ${count(h.count)}`,
                      dailyDetails: data.days.map((day) => ({
                        date: day.businessDate,
                        count: day.hours[h.hour] ?? 0,
                      })),
                    }))}
                  />
                  <Chart
                    title={t("每日记工数量", "Daily service count")}
                    legend={
                      data.days.some((d) => d.lostCustomerCount > 0)
                        ? [
                            { label: t("记工", "Service records"), color: "var(--brand)" },
                            { label: t("跑客", "Lost customers"), color: "var(--chart-loss)" },
                          ]
                        : undefined
                    }
                    bars
                    points={data.days.map((d) => ({
                      label: d.businessDate,
                      value: d.count,
                      lostCount: d.lostCustomerCount,
                      detail: `${d.businessDate} · ${t("记工", "Service records")} ${count(d.count)}${d.lostCustomerCount > 0 ? t(` · 跑客 ${d.lostCustomerCount} 位`, ` · ${d.lostCustomerCount} lost ${d.lostCustomerCount === 1 ? "customer" : "customers"}`) : ""}`,
                    }))}
                  />
                  <section className="analytics-card analytics-heatmap">
                    <h2>{t("星期 × 小时热力图", "Weekday × hour heatmap")}</h2>
                    {visibleHours.length === 0 ? (
                      <p className="empty-state">
                        {t("当前范围没有记工。", "No service records in this range.")}
                      </p>
                    ) : (
                      <>
                        <div className="analytics-heat-key">
                          <span>{t("上工笔数", "Service starts")}</span>
                          <span className="analytics-heat-scale">
                            <span>0</span>
                            {[0, 0.5, 1].map((ratio) => (
                              <i
                                key={ratio}
                                aria-hidden="true"
                                style={{ background: heatColor(ratio) }}
                              />
                            ))}
                            <span>{maxHeat}</span>
                          </span>
                        </div>
                        <div
                          className="analytics-scroll"
                          role="region"
                          tabIndex={0}
                          aria-label={t(
                            "各星期与小时的上工笔数",
                            "Service starts by weekday and hour",
                          )}
                        >
                          <table
                            className="analytics-heat-table"
                            style={{ minWidth: Math.max(300, 120 + visibleHours.length * 34) }}
                          >
                            <thead>
                              <tr>
                                <th scope="col">{t("星期／天数", "Weekday / days")}</th>
                                {visibleHours.map((h) => (
                                  <th key={h.hour} scope="col">
                                    {h.hour}:00
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody ref={heatMotion}>
                              {data.weekdays.map((w) => (
                                <tr key={w.weekday}>
                                  <th scope="row">
                                    {names[w.weekday]} <small>{w.calendarDayCount}</small>
                                  </th>
                                  {visibleHours.map(({ hour }) => {
                                    const n = w.hours[hour]!;
                                    const detail = describeCell(
                                      w.weekday,
                                      hour,
                                      n,
                                      w.calendarDayCount,
                                    );
                                    const selectCell = () => setCell({ weekday: w.weekday, hour });
                                    return (
                                      <td key={hour}>
                                        <button
                                          type="button"
                                          title={detail}
                                          aria-label={detail}
                                          aria-pressed={
                                            cell?.weekday === w.weekday && cell.hour === hour
                                          }
                                          onFocus={selectCell}
                                          onClick={selectCell}
                                          style={{ background: heatColor(n / maxHeat) }}
                                        >
                                          {n}
                                        </button>
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <p className="analytics-readout" aria-live="polite">
                          {activeCellText}
                        </p>
                      </>
                    )}
                  </section>
                </>
              )}
            </>
          )}
        </AnalyticsDailyReport>
      )}
    </section>
  );
}
