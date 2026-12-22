// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { demoRequest } from "../../demo/client";
import { apiRequest } from "../../lib/api";
import { FinancePageClient } from "./finance-page-client";

vi.mock("../../lib/api", async (original) => ({
  ...(await original<typeof import("../../lib/api")>()),
  apiBase: "/api/v1",
  apiRequest: vi.fn(),
  ApiError: class extends Error {},
  errorMessage: (error: Error) => error.message,
}));

class FakeSource extends EventTarget {
  static instances: FakeSource[] = [];
  onopen?: () => void;
  closed = false;
  constructor(_url: string) {
    super();
    FakeSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  change(entityType = "work_record", businessDate = "2026-10-22") {
    this.dispatchEvent(
      new MessageEvent("store.changed", { data: JSON.stringify({ entityType, businessDate }) }),
    );
  }
  resync() {
    this.dispatchEvent(
      new MessageEvent("store.changed", { data: JSON.stringify({ reason: "resync" }) }),
    );
  }
}

const request = vi.mocked(apiRequest);
let root: Root;
let container: HTMLDivElement;
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((item) => item.textContent === label)!;
const click = async (label: string) => act(async () => button(label).click());

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  FakeSource.instances = [];
  request.mockReset();
  request.mockImplementation(async (path) => demoRequest(String(path)));
  window.localStorage.clear();
  window.sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["summary", "analytics"])(
  "keeps %s stable across idle time and foreground/network recovery; refresh reloads the full report",
  async (tab) => {
    window.history.replaceState(null, "", `/finance?tab=${tab}`);
    await act(async () => root.render(<FinancePageClient />));
    expect(
      container.querySelector(tab === "summary" ? ".monthly-finance" : ".analytics-panel"),
    ).not.toBeNull();
    expect(container.querySelector(".sync-status")).toBeNull();
    expect(FakeSource.instances).toHaveLength(0);
    expect(container.querySelector(".form-error")).toBeNull();
    request.mockClear();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(request).not.toHaveBeenCalled();
    await click("刷新");
    expect(request).toHaveBeenCalledTimes(tab === "summary" ? 4 : 2);
    expect(
      request.mock.calls.filter(([path]) => String(path).includes("/finance/summary?")),
    ).toHaveLength(tab === "summary" ? 3 : 1);
    expect(
      request.mock.calls.filter(([path]) => String(path).includes("/finance/analytics?")),
    ).toHaveLength(1);
  },
);

it("keeps daily closing live and unsubscribes when returning to a report", async () => {
  window.history.replaceState(null, "", "/finance?tab=closing");
  await act(async () => root.render(<FinancePageClient />));
  const source = FakeSource.instances[0]!;
  expect(source).toBeDefined();
  expect(source.closed).toBe(false);
  request.mockClear();
  await act(async () => {
    source.change();
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(
    request.mock.calls.some(([path]) => String(path).includes("/closings/2026-10-22/preview")),
  ).toBe(true);
  await click("月度汇总");
  expect(source.closed).toBe(true);
  request.mockClear();
  await act(async () => {
    source.change();
    await vi.advanceTimersByTimeAsync(61_000);
  });
  expect(request).not.toHaveBeenCalled();
});

it("requires an explicit cash exception before closing from Finance", async () => {
  window.history.replaceState(null, "", "/finance?tab=closing");
  request.mockImplementation(async (path, options) => {
    if (options?.method === "POST") return {};
    const result = demoRequest(String(path));
    if (!String(path).endsWith("/closings/2026-10-22/preview")) return result;
    return {
      ...(result as object),
      hasWarnings: true,
      warningCount: 1,
      warnings: [
        {
          code: "CASH_UNSETTLED",
          labelZh: "员工现金尚未结清",
          blocking: true,
          count: 1,
          recordIds: [],
        },
      ],
    };
  });
  await act(async () => root.render(<FinancePageClient />));
  await click("确认日结");
  expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "还有员工没有结现金",
  );
  expect(request.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  await click("强制日结");
  expect(request.mock.calls.find(([, options]) => options?.method === "POST")?.[1]?.body).toEqual({
    force: false,
    confirmUnsettledCash: true,
  });
});

it("queries the selected highlights across the complete monthly report, details and export", async () => {
  window.history.replaceState(null, "", "/finance?tab=summary");
  await act(async () => root.render(<FinancePageClient />));
  const choices = [
    ...container.querySelectorAll<HTMLInputElement>(
      '.monthly-finance__filters input[type="checkbox"]',
    ),
  ];
  expect(choices.map((input) => input.checked)).toEqual([true, true]);
  for (const [nonHighlighted, highlighted, filter] of [
    [true, false, "EXCLUDE_HIGHLIGHTED"],
    [false, true, "ONLY_HIGHLIGHTED"],
    [true, true, "ALL"],
  ] as const) {
    request.mockClear();
    await act(async () => {
      if (choices[0]!.checked !== nonHighlighted) choices[0]!.click();
      if (choices[1]!.checked !== highlighted) choices[1]!.click();
    });
    expect(request).not.toHaveBeenCalled();
    await click("查询");
    const reports = request.mock.calls.filter(([path]) =>
      /\/finance\/(summary|analytics)\?/.test(String(path)),
    );
    expect(reports).toHaveLength(4);
    expect(
      reports.every(
        ([path]) =>
          new URL(String(path), "http://local").searchParams.get("highlightFilter") === filter,
      ),
    ).toBe(true);
    expect(container.querySelector(".form-error")).toBeNull();
    expect(
      new URL(container.querySelector<HTMLAnchorElement>(".export-link")!.href).searchParams.get(
        "highlightFilter",
      ),
    ).toBe(filter);
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".monthly-finance__metrics button")!.click(),
    );
    const detailsPath = request.mock.calls.find(([path]) =>
      String(path).includes("/finance/details?"),
    )![0];
    expect(new URL(String(detailsPath), "http://local").searchParams.get("highlightFilter")).toBe(
      filter,
    );
    expect(new URL(String(detailsPath), "http://local").searchParams.get("view")).toBe("compact");
    request.mockClear();
    await click("查询");
    expect(
      request.mock.calls.filter(([path]) => /\/finance\/(summary|analytics)\?/.test(String(path))),
    ).toHaveLength(4);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    request.mockClear();
    await click("刷新");
    expect(
      request.mock.calls.filter(([path]) => /\/finance\/(summary|analytics)\?/.test(String(path))),
    ).toHaveLength(4);
    expect(
      request.mock.calls.every(
        ([path]) =>
          new URL(String(path), "http://local").searchParams.get("highlightFilter") === filter,
      ),
    ).toBe(true);
  }
  request.mockClear();
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".employee-subtotal-card header button")!.click(),
  );
  const employeeDetailsPath = request.mock.calls.find(([path]) =>
    String(path).includes("/finance/details?"),
  )![0];
  expect(
    new URL(String(employeeDetailsPath), "http://local").searchParams.get("membershipIds"),
  ).toMatch(/^[^,]+$/);
  expect(new URL(String(employeeDetailsPath), "http://local").searchParams.get("view")).toBe(
    "compact",
  );
});

it("retries a failed monthly query using its applied highlight condition", async () => {
  window.history.replaceState(null, "", "/finance?tab=summary");
  await act(async () => root.render(<FinancePageClient />));
  await act(async () =>
    container
      .querySelector<HTMLInputElement>('.monthly-finance__filters input[type="checkbox"]')!
      .click(),
  );
  request.mockRejectedValueOnce(new Error("Summary offline"));
  await click("查询");
  expect(container.querySelector(".monthly-finance__metrics")!.textContent).not.toContain("$");
  expect(container.querySelector(".export-link")).toBeNull();
  expect(container.textContent).toContain("本月财务暂时无法读取");
  request.mockClear();
  await click("重新加载");
  const reports = request.mock.calls.filter(([path]) =>
    /\/finance\/(summary|analytics)\?/.test(String(path)),
  );
  expect(reports).toHaveLength(4);
  expect(
    reports.every(
      ([path]) =>
        new URL(String(path), "http://local").searchParams.get("highlightFilter") ===
        "ONLY_HIGHLIGHTED",
    ),
  ).toBe(true);
  expect(container.querySelector(".export-link")).not.toBeNull();
});

it.each([
  ["closing", "/closings/2026-10-22/preview"],
  ["payroll", "/payroll-settlements"],
  ["giftCards", "/gift-card-sales"],
])(
  "shows a retry for %s without presenting a failed read as an empty result",
  async (tab, endpoint) => {
    window.history.replaceState(null, "", `/finance?tab=${tab}`);
    let fail = true;
    request.mockImplementation(async (path) => {
      if (String(path).includes(endpoint) && fail) throw new Error("offline");
      return demoRequest(String(path));
    });
    await act(async () => root.render(<FinancePageClient />));
    expect(container.querySelector(".finance-read-error")?.textContent).toContain(
      "暂时无法读取财务数据",
    );
    expect(container.textContent).not.toContain("还没有工资结算记录");
    fail = false;
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".finance-read-error button")!.click(),
    );
    expect(container.querySelector(".finance-read-error")).toBeNull();
    expect(request.mock.calls.filter(([path]) => String(path).includes(endpoint))).toHaveLength(2);
  },
);

it("does not fetch unrelated ledgers when opening a monthly report", async () => {
  window.history.replaceState(null, "", "/finance?tab=summary");
  await act(async () => root.render(<FinancePageClient />));
  expect(
    request.mock.calls.some(([path]) =>
      /\/(closings|cash-settlements|payroll-settlements|gift-card-sales)\b/.test(String(path)),
    ),
  ).toBe(false);
});

it("ignores a late report detail error after moving to another tab", async () => {
  window.history.replaceState(null, "", "/finance?tab=summary");
  await act(async () => root.render(<FinancePageClient />));
  let reject!: (error: Error) => void;
  request.mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".monthly-finance__metrics button")!.click(),
  );
  await click("日结");
  await act(async () => reject(new Error("Old report error")));
  expect(container.textContent).not.toContain("Old report error");
  expect(container.querySelector(".closing-status")).not.toBeNull();
});

const paths = () => request.mock.calls.map(([path]) => String(path));
const count = (pattern: RegExp) => paths().filter((path) => pattern.test(path)).length;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("starts the monthly comparisons together with the main summary instead of after it", async () => {
  window.history.replaceState(null, "", "/finance?tab=summary");
  const main = deferred<unknown>();
  let held = false;
  request.mockImplementation(async (path) => {
    const result = demoRequest(String(path));
    if (
      !held &&
      String(path).includes("/finance/summary?") &&
      String(path).includes("dateFrom=2026-10-01")
    ) {
      held = true;
      await main.promise;
    }
    return result;
  });
  await act(async () => root.render(<FinancePageClient />));
  expect(held).toBe(true);
  // The main summary is still pending while both comparison summaries and the averages are already requested.
  expect(count(/\/finance\/summary\?/)).toBe(3);
  expect(count(/\/finance\/analytics\?/)).toBe(1);
  // The employee-subtotal SMS history is store-wide and does not wait for the summary either.
  expect(count(/\/employee-settlements\/summary-deliveries$/)).toBe(1);
  await act(async () => main.resolve(undefined));
  expect(container.querySelector(".employee-subtotal-section")).not.toBeNull();
  expect(count(/\/finance\/(summary|analytics)\?/)).toBe(4);
  expect(count(/\/employee-settlements\/summary-deliveries$/)).toBe(1); // Returning to the report reads it, its comparisons and the SMS history once more, not twice.
  await click("日结");
  request.mockClear();
  await click("月度汇总");
  expect(count(/\/finance\/summary\?/)).toBe(3);
  expect(count(/\/finance\/analytics\?/)).toBe(1);
  expect(count(/\/employee-settlements\/summary-deliveries$/)).toBe(1);
});

it("reads the business day and the manager's store data together after /me", async () => {
  window.history.replaceState(null, "", "/finance?tab=summary");
  const day = deferred<void>();
  request.mockImplementation(async (path) => {
    if (String(path).endsWith("/business-days/current")) await day.promise;
    return demoRequest(String(path));
  });
  await act(async () => root.render(<FinancePageClient />));
  expect(count(/\/business-days\/current$/)).toBe(1);
  expect(count(/\/stores\/[^/]+\/members$/)).toBe(1);
  expect(count(/\/stores\/[^/]+\/catalog$/)).toBe(1);
  expect(count(/\/stores\/[^/?]+$/)).toBe(1);
  expect(container.querySelector(".monthly-finance")).toBeNull();
  await act(async () => day.resolve());
  expect(container.querySelector(".monthly-finance")).not.toBeNull();
  expect(count(/\/business-days\/current$/)).toBe(1);
});

it("starts the previous page's store reads alongside /me and uses them only when /me confirms the store and role", async () => {
  window.history.replaceState(null, "", "/finance?tab=summary");
  const profile = demoRequest("/me") as { memberships: { store: { id: string }; role: string }[] };
  const selected = profile.memberships[0]!;
  // First visit: no hint yet; the page remembers only the store id and role.
  await act(async () => root.render(<FinancePageClient />));
  expect(JSON.parse(window.sessionStorage.getItem("massage_note_store_boot_hint")!)).toEqual({
    storeId: selected.store.id,
    role: selected.role,
  });
  await act(async () => root.unmount());
  root = createRoot(container);
  request.mockClear();
  const me = deferred<void>();
  request.mockImplementation(async (path) => {
    if (path === "/me") await me.promise;
    return demoRequest(String(path));
  });
  await act(async () => root.render(<FinancePageClient />));
  expect(paths()).toEqual(
    expect.arrayContaining([
      "/me",
      `/stores/${selected.store.id}/business-days/current`,
      `/stores/${selected.store.id}/members`,
      `/stores/${selected.store.id}/catalog`,
      `/stores/${selected.store.id}`,
    ]),
  );
  expect(container.querySelector(".monthly-finance")).toBeNull();
  await act(async () => me.resolve());
  expect(container.querySelector(".monthly-finance")).not.toBeNull();
  expect(count(/\/business-days\/current$/)).toBe(1);
  expect(count(/\/stores\/[^/]+\/members$/)).toBe(1);
});

it("discards speculative reads for another store, including their errors", async () => {
  window.history.replaceState(null, "", "/finance?tab=summary");
  window.sessionStorage.setItem(
    "massage_note_store_boot_hint",
    JSON.stringify({ storeId: "stale-store", role: "OWNER" }),
  );
  request.mockImplementation(async (path) => {
    if (String(path).startsWith("/stores/stale-store"))
      throw Object.assign(new Error("Forbidden"), { status: 403 });
    return demoRequest(String(path));
  });
  await act(async () => root.render(<FinancePageClient />));
  expect(count(/^\/stores\/stale-store/)).toBe(4);
  expect(container.querySelector(".monthly-finance")).not.toBeNull();
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).not.toContain("Forbidden");
});

it("reads closing data once on open and ignores events that no closing view reads", async () => {
  window.history.replaceState(null, "", "/finance?tab=closing");
  await act(async () => root.render(<FinancePageClient />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
  // Subscribing does not queue a second copy of the page's own first reads.
  expect(count(/\/closings\/2026-10-22\/preview$/)).toBe(1);
  expect(count(/\/cash-settlements\/2026-10-22$/)).toBe(1);
  expect(count(/\/closings\/2026-10-22\/deliveries$/)).toBe(1);
  const source = FakeSource.instances[0]!;
  for (const entityType of [
    "employee_closing_delivery",
    "employee_settlement_share",
    "lost_customer",
    "expense_item",
  ]) {
    request.mockClear();
    await act(async () => {
      source.change(entityType);
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(count(/\/(preview|cash-settlements\/)/)).toBe(0);
  }
  // A cash settlement re-reads cash and the closing preview but not the delivery queue.
  request.mockClear();
  await act(async () => {
    source.change("daily_cash_settlement");
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(count(/\/closings\/2026-10-22\/preview$/)).toBe(1);
  expect(count(/\/cash-settlements\/2026-10-22$/)).toBe(1);
  expect(count(/\/deliveries$/)).toBe(0);
  // Closings, unknown entities and full resyncs still refresh the delivery queue too.
  for (const send of [
    () => source.change("business_day_closing"),
    () => source.change("something_new"),
    () => source.resync(),
  ]) {
    request.mockClear();
    await act(async () => {
      send();
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(count(/\/closings\/2026-10-22\/preview$/)).toBe(1);
    expect(count(/\/closings\/2026-10-22\/deliveries$/)).toBe(1);
  }
});

it("re-reads the gift-card ledger for a work-record change: a record payment can use a gift card", async () => {
  window.history.replaceState(null, "", "/finance?tab=giftCards");
  await act(async () => root.render(<FinancePageClient />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
  const source = FakeSource.instances[0]!;
  request.mockClear();
  // An editor save with payment arrives as one coalesced work_record frame.
  await act(async () => {
    source.change("work_record");
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(count(/\/gift-card-sales$/)).toBe(1);
  request.mockClear();
  await act(async () => {
    source.change("lost_customer");
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(count(/\/gift-card-sales$/)).toBe(0);
});
