// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { demoRequest } from "../demo/client";
import { apiRequest } from "../lib/api";
import type { BoardResponse, MeResponse } from "../lib/types";
import { MassageNoteApp } from "./massage-note-app";

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  apiRequest: vi.fn(),
}));
vi.mock("../lib/realtime", () => ({ useStoreRealtime: () => "已同步" }));
vi.mock("./floating-ai-assistant", () => ({ FloatingAiAssistant: () => null }));
vi.mock("./board-weekly-dispatch", () => ({ BoardWeeklyDispatch: () => null }));

it("highlights the 20th after leaving the unclosed 19th on the work board", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (query: string) =>
    Object.assign(new EventTarget(), { matches: query === "(min-width: 1200px)" }),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T18:00:00Z"));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const me = demoRequest("/me") as MeResponse;
  const membership = me.memberships[0]!;
  const prefix = `/stores/${membership.store.id}`;
  const sample = demoRequest(`${prefix}/boards/2026-10-22`) as BoardResponse;
  const unclosedDate = "2026-12-19";
  const currentDate = "2026-12-20";
  const previousBoard = { ...sample, businessDate: unclosedDate, isClosed: false };
  const currentBoard = {
    ...sample,
    id: null,
    businessDate: currentDate,
    isClosed: false,
    rows: [],
    giftCardSales: [],
  };
  const request = vi.mocked(apiRequest);
  const currentDayPath = `${prefix}/business-days/current`;
  request.mockImplementation(async (path) => {
    const url = String(path);
    if (url === "/me") return { ...me, memberships: [membership] };
    if (url === currentDayPath)
      return {
        ...(demoRequest(currentDayPath) as object),
        businessDate: currentDate,
        serverTime: "2026-12-20T18:00:00Z",
      };
    if (url.includes("/open-work-dates?")) return { dates: [unclosedDate], closedDates: [] };
    if (url.endsWith("/apply-weekly-dispatch")) return { applied: false };
    if (url.endsWith(`/boards/${unclosedDate}`)) return previousBoard;
    if (url.endsWith(`/boards/${currentDate}`)) return currentBoard;
    if (url.endsWith("/deliveries")) return { deliveries: [] };
    return demoRequest(url);
  });
  const day = (number: number) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label^="2026 年 12 月 ${number} 日"]`)!;
  try {
    await act(async () =>
      root.render(
        <StrictMode>
          <MassageNoteApp />
        </StrictMode>,
      ),
    );
    expect(day(20).getAttribute("aria-pressed")).toBe("true");
    expect(day(19).classList.contains("has-open-work")).toBe(true);
    await act(async () => day(19).click());
    expect(day(19).getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector(".business-date")?.textContent).toContain("2026 年 12 月 19 日");
    expect(host.querySelector(".employee-row")).not.toBeNull();
    request.mockClear();
    await act(async () => day(20).click());
    expect(request.mock.calls.some(([path]) => path === `${prefix}/boards/${currentDate}`)).toBe(
      true,
    );
    expect(request.mock.calls.some(([path]) => path === currentDayPath)).toBe(false);
    expect(host.querySelector(".employee-row")).toBeNull();
    expect(host.querySelector(".business-date")?.textContent).toContain("2026 年 12 月 20 日");
    expect(day(20).getAttribute("aria-pressed")).toBe("true");
    expect(day(20).classList.contains("selected")).toBe(true);
    expect(day(19).getAttribute("aria-pressed")).toBe("false");
    expect(day(19).classList.contains("has-open-work")).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.history.replaceState(null, "", "/");
    request.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
