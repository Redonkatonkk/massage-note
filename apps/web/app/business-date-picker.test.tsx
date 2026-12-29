// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BusinessDatePicker } from "./business-date-picker";
import { LanguageProvider } from "./language-provider";
import { apiRequest } from "../lib/api";
import {
  createBusinessDateCalendarCache,
  type OpenWorkDatesResponse,
} from "../lib/business-date-calendar-cache";

vi.mock("../lib/api", () => ({ apiRequest: vi.fn() }));
const marks: OpenWorkDatesResponse = {
  dates: ["2026-11-16"],
  closedDates: [{ date: "2026-11-15", discountedFeePerformanceCents: 29500, revenueCents: 26500 }],
};
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.mocked(apiRequest).mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
function button(label: string) {
  return host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
}

it("keeps supplied inline calendar data visible, applies date bounds and avoids API and cache access", async () => {
  const cache = createBusinessDateCalendarCache();
  const peek = vi.spyOn(cache, "peek"),
    load = vi.spyOn(cache, "load");
  const change = vi.fn();
  await act(async () =>
    root.render(
      <BusinessDatePicker
        inline
        storeId="preview"
        value="2026-11-15"
        min="2026-11-12"
        max="2026-11-16"
        calendarData={marks}
        cache={cache}
        ariaLabel="记工日期"
        onChange={change}
      />,
    ),
  );
  expect(host.querySelector(".business-date-picker__trigger")).toBeNull();
  expect(host.querySelector('[role="group"]')!.getAttribute("aria-busy")).toBe("false");
  expect(button("上个月").disabled).toBe(true);
  expect(button("下个月").disabled).toBe(true);
  expect(button("2026 年 11 月 11 日").disabled).toBe(true);
  expect(button("2026 年 11 月 17 日").disabled).toBe(true);
  const selected = button("2026 年 11 月 15 日");
  expect(selected.getAttribute("aria-pressed")).toBe("true");
  expect(selected.querySelector("small")!.textContent).toBe("265");
  expect(button("2026 年 11 月 16 日，有记工但未日结").classList.contains("has-open-work")).toBe(
    true,
  );
  await act(async () => {
    button("2026 年 11 月 11 日").click();
    button("2026 年 11 月 14 日").click();
  });
  expect(change).toHaveBeenCalledExactlyOnceWith("2026-11-14");
  expect(host.querySelector(".business-date-picker__popover")).not.toBeNull();
  expect(apiRequest).not.toHaveBeenCalled();
  expect(peek).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});

it("localizes English and permits only months and dates within the supplied window", async () => {
  const change = vi.fn();
  await act(async () =>
    root.render(
      <BusinessDatePicker
        inline
        storeId="preview"
        value="2026-11-15"
        min="2026-10-30"
        max="2026-12-02"
        calendarData={marks}
        locale="en-US"
        ariaLabel="Work date"
        onChange={change}
      />,
    ),
  );
  expect(host.querySelector('[role="group"]')!.getAttribute("aria-label")).toBe(
    "Work date calendar",
  );
  expect(button("Choose year and month, November 2026")).toBeTruthy();
  expect(host.querySelector(".business-date-picker__weekdays")!.textContent).toBe(
    "SunMonTueWedThuFriSat",
  );
  expect(button("November 16, 2026, work recorded, not closed")).not.toBeNull();
  await act(async () => button("Previous month").click());
  expect(button("Choose year and month, October 2026")).toBeTruthy();
  expect(button("Previous month").disabled).toBe(true);
  expect(button("October 29, 2026").disabled).toBe(true);
  expect(button("October 30, 2026").disabled).toBe(false);
  await act(async () => button("Next month").click());
  await act(async () => button("Next month").click());
  expect(button("Choose year and month, December 2026")).toBeTruthy();
  expect(button("Next month").disabled).toBe(true);
  expect(button("December 3, 2026").disabled).toBe(true);
  await act(async () => button("December 2, 2026").click());
  expect(change).toHaveBeenCalledExactlyOnceWith("2026-12-02");
  expect(apiRequest).not.toHaveBeenCalled();
});

it.each([undefined, "店长个人总收入"])(
  "keeps owner earnings scoped to a picker with the owner income label %s",
  async (ownerIncomeLabel) => {
    await act(async () =>
      root.render(
        <BusinessDatePicker
          inline
          storeId="store"
          value="2026-11-15"
          calendarData={{
            ...marks,
            closedDates: [
              { date: "2026-11-15", revenueCents: 26500, ownerIncomeCents: 6035 },
              { date: "2026-11-17", revenueCents: 5000, ownerIncomeCents: 0 },
            ],
          }}
          ariaLabel="日期"
          {...(ownerIncomeLabel ? { ownerIncomeLabel } : {})}
          onChange={() => undefined}
        />,
      ),
    );
    const closed = button("2026 年 11 月 15 日");
    expect(closed.querySelector("small")?.textContent).toBe(ownerIncomeLabel ? "60.35" : "265");
    expect(closed.getAttribute("aria-description")).toBe(
      ownerIncomeLabel ? "店长个人总收入 $60.35" : null,
    );
    expect(button("2026 年 11 月 17 日").querySelector("small")?.textContent).toBe(
      ownerIncomeLabel ? "0" : "50",
    );
    expect(button("2026 年 11 月 16 日，有记工但未日结").querySelector("small")).toBeNull();
  },
);

it("retains the original API-backed Chinese calendar when no supplied data is provided", async () => {
  vi.mocked(apiRequest).mockResolvedValue(marks);
  await act(async () =>
    root.render(
      <BusinessDatePicker
        inline
        storeId="store"
        value="2026-11-15"
        max="2026-11-16"
        ariaLabel="日期"
        onChange={() => undefined}
      />,
    ),
  );
  expect(apiRequest).toHaveBeenCalledExactlyOnceWith(
    "/stores/store/business-days/open-work-dates?dateFrom=2026-11-01&dateTo=2026-11-30",
  );
  expect(button("选择年月，2026 年 11 月")).toBeTruthy();
  expect(button("上个月").disabled).toBe(false);
  expect(button("2026 年 11 月 15 日").querySelector("small")!.textContent).toBe("265");
  expect(button("2026 年 11 月 16 日，有记工但未日结").classList.contains("has-open-work")).toBe(
    true,
  );
});

it("jumps directly to an allowed month and loads only that month's dates", async () => {
  vi.mocked(apiRequest).mockResolvedValue(marks);
  const onChange = vi.fn();
  const onMonthChange = vi.fn();
  await act(async () =>
    root.render(
      <BusinessDatePicker
        inline
        storeId="store"
        value="2026-11-15"
        min="2024-02-12"
        max="2026-12-02"
        ariaLabel="日期"
        onChange={onChange}
        onMonthChange={onMonthChange}
      />,
    ),
  );
  const trigger = button("选择年月，2026 年 11 月");
  await act(async () => trigger.click());
  const options = [
    ...host.querySelectorAll<HTMLButtonElement>(".business-date-picker__month-options button"),
  ];
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(options[10]!.getAttribute("aria-pressed")).toBe("true");
  expect(button("下一年").disabled).toBe(true);
  await act(async () => button("上一年").click());
  const year = host.querySelector<HTMLInputElement>('input[aria-label="年份"]')!;
  expect(year.value).toBe("2025");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(year, "2024");
    year.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(button("上一年").disabled).toBe(true);
  expect(options[0]!.disabled).toBe(true);
  expect(apiRequest).toHaveBeenCalledTimes(1);
  await act(async () => options[1]!.click());
  expect(apiRequest).toHaveBeenCalledTimes(2);
  expect(apiRequest).toHaveBeenLastCalledWith(
    "/stores/store/business-days/open-work-dates?dateFrom=2024-02-01&dateTo=2024-02-29",
  );
  expect(onMonthChange.mock.calls).toEqual([["2026-11"], ["2024-02"]]);
  expect(onChange).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button("选择年月，2024 年 2 月"));
  expect(button("2024 年 2 月 11 日").disabled).toBe(true);
  await act(async () => button("2024 年 2 月 29 日").click());
  expect(onChange).toHaveBeenCalledExactlyOnceWith("2024-02-29");
});

it("closes the year and month chooser before the date popover on Escape", async () => {
  await act(async () =>
    root.render(
      <LanguageProvider initialLocale="en-US">
        <BusinessDatePicker
          storeId="store"
          value="2026-11-15"
          calendarData={marks}
          ariaLabel="查看营业日"
          onChange={vi.fn()}
        />
      </LanguageProvider>,
    ),
  );
  const trigger = button("View business date: November 15, 2026");
  await act(async () => trigger.click());
  const monthTrigger = button("Choose year and month, November 2026");
  await act(async () => monthTrigger.click());
  const year = host.querySelector<HTMLInputElement>('input[aria-label="Year"]')!;
  year.focus();
  const escape = (target: HTMLElement) =>
    act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
  await escape(year);
  expect(monthTrigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(monthTrigger);
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  await escape(monthTrigger);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("follows the displayed date across months while the popover is open", async () => {
  const onChange = vi.fn();
  const render = (value: string) =>
    root.render(
      <BusinessDatePicker
        storeId="store"
        value={value}
        calendarData={marks}
        ariaLabel="日期"
        onChange={onChange}
      />,
    );
  await act(async () => render("2026-11-15"));
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".business-date-picker__trigger")!.click(),
  );
  await act(async () => button("下个月").click());
  expect(host.querySelector('button[aria-pressed="true"]')).toBeNull();

  for (const [value, label] of [
    ["2026-12-02", "2026 年 12 月 2 日"],
    ["2026-12-05", "2026 年 12 月 5 日"],
    ["2026-11-15", "2026 年 11 月 15 日"],
  ] as const) {
    await act(async () => render(value));
    const selected = host.querySelectorAll('button[aria-pressed="true"]');
    expect(Array.from(selected)).toEqual([button(label)]);
    expect(selected[0]!.classList.contains("selected")).toBe(true);
  }
  expect(onChange).not.toHaveBeenCalled();
});

it("removes the popover without displaying a copy of the old selection", async () => {
  const onChange = vi.fn();
  await act(async () =>
    root.render(
      <BusinessDatePicker
        storeId="store"
        value="2026-11-15"
        calendarData={marks}
        ariaLabel="日期"
        onChange={onChange}
      />,
    ),
  );
  const trigger = host.querySelector<HTMLButtonElement>(".business-date-picker__trigger")!;
  await act(async () => trigger.click());
  const panel = host.querySelector<HTMLElement>('[role="dialog"]')!;
  vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 240));
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true })),
  );
  const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value: () => ({ finished }),
  });
  try {
    await act(async () => button("2026 年 11 月 14 日").click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("2026-11-14");
    expect(document.activeElement).toBe(trigger);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
  } finally {
    finish();
    if (originalAnimate) Object.defineProperty(Element.prototype, "animate", originalAnimate);
    else Reflect.deleteProperty(Element.prototype, "animate");
    vi.unstubAllGlobals();
  }
});
