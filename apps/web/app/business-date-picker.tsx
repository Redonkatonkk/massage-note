"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { apiRequest } from "../lib/api";
import type {
  BusinessDateCalendarCache,
  OpenWorkDatesResponse,
} from "../lib/business-date-calendar-cache";
import { translateText, type AppLocale } from "../lib/i18n";
import { useLanguage } from "./language-provider";

const emptyMarks: OpenWorkDatesResponse = { dates: [], closedDates: [] };
const monthNumbers = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0"));
const shortMonth = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
export type BusinessDateCalendarData = Pick<OpenWorkDatesResponse, "dates"> & {
  closedDates?: Array<
    Pick<OpenWorkDatesResponse["closedDates"][number], "date" | "revenueCents" | "ownerIncomeCents">
  >;
};

function monthBounds(month: string): { first: string; last: string } {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  const lastDay = date.getUTCDate();
  return { first: month + "-01", last: month + "-" + String(lastDay).padStart(2, "0") };
}

function shiftMonth(month: string, amount: number): string {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + amount);
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999 ? date.toISOString().slice(0, 7) : month;
}

function monthLabel(month: string, locale: AppLocale): string {
  if (locale === "en-US")
    return new Intl.DateTimeFormat(locale, {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(month + "-01T12:00:00Z"));
  const [year, monthNumber] = month.split("-");
  return year + " 年 " + Number(monthNumber) + " 月";
}

function dateLabel(value: string, locale: AppLocale): string {
  if (locale === "en-US")
    return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
      new Date(value + "T12:00:00Z"),
    );
  const [year, month, day] = value.split("-");
  return year + " 年 " + Number(month) + " 月 " + Number(day) + " 日";
}

export function BusinessDatePicker({
  storeId,
  value,
  min,
  max,
  onChange,
  ariaLabel,
  inline = false,
  refreshKey,
  cache,
  calendarData,
  calendarLoading = false,
  ownerIncomeLabel,
  locale: localeOverride,
  onMonthChange,
}: {
  storeId: string;
  value: string;
  min?: string | undefined;
  max?: string | undefined;
  onChange: (value: string) => void;
  ariaLabel: string;
  inline?: boolean;
  refreshKey?: string | undefined;
  cache?: BusinessDateCalendarCache;
  calendarData?: BusinessDateCalendarData;
  calendarLoading?: boolean;
  ownerIncomeLabel?: string;
  locale?: AppLocale;
  onMonthChange?: (month: string) => void;
}) {
  const { locale: appLocale } = useLanguage();
  const locale = localeOverride ?? appLocale;
  const calendarLabel = translateText(ariaLabel, locale);
  const en = locale === "en-US";
  const [open, setOpen] = useState(false);
  const expanded = inline || open;
  const selectedMonth = value.slice(0, 7);
  const [view, setView] = useState(() => ({ value, month: selectedMonth }));
  const [draftYear, setDraftYear] = useState<string | null>(null);
  // A committed date change brings that date into view in the same render.
  if (view.value !== value) {
    setView({ value, month: selectedMonth });
    setDraftYear(null);
  }
  const month = view.value === value ? view.month : selectedMonth;
  const minMonth = min?.slice(0, 7) ?? "0001-01";
  const maxMonth = max?.slice(0, 7) ?? "9999-12";
  const previousMonth = shiftMonth(month, -1);
  const nextMonth = shiftMonth(month, 1);
  const isAvailableMonth = (candidate: string) => candidate >= minMonth && candidate <= maxMonth;
  const moveMonth = (month: string) => {
    setView({ value, month });
    setDraftYear(null);
  };
  const choosingMonth = draftYear !== null;
  const minYear = Number(minMonth.slice(0, 4));
  const maxYear = Number(maxMonth.slice(0, 4));
  const validYear =
    draftYear?.length === 4 && Number(draftYear) >= minYear && Number(draftYear) <= maxYear;
  const stepYear = validYear ? Number(draftYear) : Number(month.slice(0, 4));
  const [marks, setMarks] = useState(() => ({
    storeId,
    month: value.slice(0, 7),
    data:
      calendarData === undefined
        ? (cache?.peek(storeId, value.slice(0, 7)) ?? emptyMarks)
        : emptyMarks,
  }));
  const data =
    calendarData ?? (marks.storeId === storeId && marks.month === month ? marks.data : emptyMarks);
  const markedDates = useMemo(() => new Set(data.dates), [data]);
  const closedDates = useMemo(
    () => new Map((data.closedDates ?? []).map((item) => [item.date, item])),
    [data],
  );
  const [loadingMarks, setLoadingMarks] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const monthTriggerRef = useRef<HTMLButtonElement>(null);
  const requestGeneration = useRef(0);
  const dialogId = useId();
  const monthChooserId = useId();
  const displayedMonthLabel = monthLabel(month, locale);
  const closeMonthChooser = () => {
    setDraftYear(null);
    monthTriggerRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (expanded) onMonthChange?.(month);
  }, [expanded, month, onMonthChange]);

  useEffect(() => {
    if (inline || !open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (rootRef.current?.contains(document.activeElement))
          triggerRef.current?.focus({ preventScroll: true });
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [inline, open]);

  useEffect(() => {
    if (!expanded || calendarData !== undefined) return;
    const generation = ++requestGeneration.current;
    const { first, last } = monthBounds(month);
    const cached = cache?.peek(storeId, month);
    if (cached) setMarks({ storeId, month, data: cached });
    setLoadingMarks(!cached);
    const fetchDates = () =>
      apiRequest<OpenWorkDatesResponse>(
        "/stores/" +
          storeId +
          "/business-days/open-work-dates?dateFrom=" +
          first +
          "&dateTo=" +
          last,
      );
    (cache ? cache.load(storeId, month, fetchDates) : fetchDates())
      .then((result) => {
        if (generation === requestGeneration.current) {
          setMarks({ storeId, month, data: { ...result, closedDates: result.closedDates ?? [] } });
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (generation === requestGeneration.current) setLoadingMarks(false);
      });
    return () => {
      requestGeneration.current += 1;
    };
  }, [month, expanded, storeId, refreshKey, cache, calendarData]);

  const calendar = useMemo(() => {
    const { first, last } = monthBounds(month);
    const leading = new Date(first + "T00:00:00.000Z").getUTCDay();
    const dayCount = Number(last.slice(-2));
    return {
      leading,
      days: Array.from({ length: dayCount }, (_, index) => {
        const day = String(index + 1).padStart(2, "0");
        return { day: index + 1, date: month + "-" + day };
      }),
    };
  }, [month]);

  return (
    <div
      className={`business-date-picker${inline ? " business-date-picker--inline" : ""}`}
      ref={rootRef}
      onKeyDown={(event) => {
        if (event.key === "Escape" && choosingMonth) {
          event.stopPropagation();
          closeMonthChooser();
        }
      }}
    >
      {!inline && (
        <button
          ref={triggerRef}
          className="business-date-picker__trigger"
          type="button"
          aria-label={calendarLabel + (en ? ": " : "：") + dateLabel(value, locale)}
          aria-expanded={open}
          aria-controls={dialogId}
          onClick={() => {
            setDraftYear(null);
            if (!open) setView({ value, month: selectedMonth });
            setOpen(!open);
          }}
        >
          <span>{value}</span>
          <span aria-hidden="true">▾</span>
        </button>
      )}
      {expanded && (
        <section
          className="business-date-picker__popover"
          id={dialogId}
          role={inline ? "group" : "dialog"}
          aria-label={calendarLabel + (en ? " calendar" : "日历")}
          aria-busy={calendarData !== undefined ? calendarLoading : loadingMarks}
        >
          <header>
            <button
              type="button"
              aria-label={en ? "Previous month" : "上个月"}
              disabled={previousMonth === month || previousMonth < minMonth}
              onClick={() => moveMonth(previousMonth)}
            >
              ‹
            </button>
            <button
              ref={monthTriggerRef}
              type="button"
              className="business-date-picker__month-trigger"
              aria-label={
                en
                  ? `Choose year and month, ${displayedMonthLabel}`
                  : `选择年月，${displayedMonthLabel}`
              }
              aria-expanded={choosingMonth}
              aria-controls={monthChooserId}
              onClick={() => setDraftYear(choosingMonth ? null : month.slice(0, 4))}
            >
              {displayedMonthLabel} <span aria-hidden="true">▾</span>
            </button>
            <button
              type="button"
              aria-label={en ? "Next month" : "下个月"}
              disabled={nextMonth === month || nextMonth > maxMonth}
              onClick={() => moveMonth(nextMonth)}
            >
              ›
            </button>
          </header>
          <div
            id={monthChooserId}
            className="business-date-picker__month-chooser"
            hidden={!choosingMonth}
          >
            {choosingMonth && (
              <>
                <div className="business-date-picker__year-controls">
                  <button
                    type="button"
                    aria-label={en ? "Previous year" : "上一年"}
                    disabled={stepYear <= minYear}
                    onClick={() => setDraftYear(String(stepYear - 1).padStart(4, "0"))}
                  >
                    ‹
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    aria-label={en ? "Year" : "年份"}
                    value={draftYear}
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => setDraftYear(event.currentTarget.value.replace(/\D/g, ""))}
                  />
                  <button
                    type="button"
                    aria-label={en ? "Next year" : "下一年"}
                    disabled={stepYear >= maxYear}
                    onClick={() => setDraftYear(String(stepYear + 1).padStart(4, "0"))}
                  >
                    ›
                  </button>
                </div>
                <div className="business-date-picker__month-options">
                  {monthNumbers.map((number) => {
                    const option = `${draftYear}-${number}`;
                    return (
                      <button
                        key={number}
                        type="button"
                        aria-pressed={option === month}
                        disabled={!validYear || !isAvailableMonth(option)}
                        onClick={() => {
                          moveMonth(option);
                          monthTriggerRef.current?.focus({ preventScroll: true });
                        }}
                      >
                        {en
                          ? shortMonth.format(new Date(`2000-${number}-01T00:00:00Z`))
                          : `${Number(number)} 月`}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
          <div className="business-date-picker__weekdays" aria-hidden="true" hidden={choosingMonth}>
            {(en
              ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
              : ["日", "一", "二", "三", "四", "五", "六"]
            ).map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div
            key={month}
            className="business-date-picker__days"
            data-motion-change
            hidden={choosingMonth}
          >
            {Array.from({ length: calendar.leading }, (_, index) => (
              <span key={"blank-" + index} />
            ))}
            {calendar.days.map(({ day, date }) => {
              const marked = markedDates.has(date);
              const closed = closedDates.get(date);
              const ownerIncome = ownerIncomeLabel ? closed?.ownerIncomeCents : undefined;
              const amountCents = ownerIncome ?? closed?.revenueCents;
              const amount =
                amountCents === undefined
                  ? undefined
                  : (amountCents / 100).toFixed(2).replace(/\.00$/, "");
              const description =
                ownerIncome === undefined ? undefined : `${ownerIncomeLabel} $${amount}`;
              return (
                <button
                  key={date}
                  type="button"
                  disabled={(min !== undefined && date < min) || (max !== undefined && date > max)}
                  className={
                    (date === value ? "selected" : "") +
                    (marked ? " has-open-work" : "") +
                    (amount !== undefined ? " has-closed-revenue" : "")
                  }
                  aria-pressed={date === value}
                  aria-label={
                    dateLabel(date, locale) +
                    (marked ? (en ? ", work recorded, not closed" : "，有记工但未日结") : "")
                  }
                  aria-description={description}
                  onClick={() => {
                    onChange(date);
                    setOpen(false);
                    if (!inline) triggerRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <span>{day}</span>
                  {amount !== undefined && (
                    <small className="business-date-picker__revenue" title={description}>
                      {amount}
                    </small>
                  )}
                  {marked && <i aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          {!inline && !choosingMonth && (
            <footer>
              <span className="business-date-picker__legend-dot" aria-hidden="true" />
              {en ? "Work recorded, not closed" : "有记工但未日结"}
              {calendarData === undefined && loadingMarks && (
                <em>{en ? "Updating…" : "正在更新…"}</em>
              )}
            </footer>
          )}
        </section>
      )}
    </div>
  );
}
