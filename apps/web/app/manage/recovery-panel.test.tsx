// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import type { RealtimeChange } from "../../lib/realtime";
import { DecisionProvider } from "../decision-dialog";
import { RecoveryTab } from "./recovery-panel";

vi.mock("../../lib/api", () => ({
  apiRequest: vi.fn(),
  errorMessage: (error: Error) => error.message,
}));
const realtime = vi.hoisted(() => ({
  listener: undefined as ((change: RealtimeChange) => unknown) | undefined,
  options: undefined as unknown,
}));
vi.mock("../../lib/realtime", () => ({
  useStoreRealtime: (
    _storeId: string,
    listener: (change: RealtimeChange) => unknown,
    options: unknown,
  ) => {
    realtime.listener = listener;
    realtime.options = options;
    return "已同步";
  },
}));
const request = vi.mocked(apiRequest);
const records = "/stores/store/work-records/deleted";
const sales = "/stores/store/gift-card-sales/deleted";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  request.mockReset().mockResolvedValue([]);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const paths = () => request.mock.calls.map(([path]) => path);
const change = (entityType: string): RealtimeChange => ({
  full: false,
  changes: [{ entityType, businessDate: "2026-12-17" }],
});

it("reads the deleted lists on mount and refreshes only the list a realtime change touched", async () => {
  await act(async () =>
    root.render(
      <DecisionProvider>
        <RecoveryTab storeId="store" busy={false} run={async (action) => action()} />
      </DecisionProvider>,
    ),
  );
  expect(paths()).toEqual([records, sales]);
  expect(realtime.options).toEqual({ initialRead: false });
  expect(host.textContent).toContain("目前没有已删除的记工记录。");

  request.mockClear();
  await act(async () => {
    await realtime.listener!(change("shift"));
  });
  await act(async () => {
    await realtime.listener!(change("service_item"));
  });
  expect(paths()).toEqual([]);
  await act(async () => {
    await realtime.listener!(change("work_record"));
  });
  expect(paths()).toEqual([records]);
  await act(async () => {
    await realtime.listener!(change("gift_card_sale"));
  });
  expect(paths()).toEqual([records, sales]);
  request.mockClear();
  await act(async () => {
    await realtime.listener!(change("store"));
  });
  await act(async () => {
    await realtime.listener!({ full: true, changes: [] });
  });
  expect(paths()).toEqual([records, sales, records, sales]);
});

it("shows a loading state until the lists arrive and a read error afterwards", async () => {
  let fail!: (reason: unknown) => void;
  request.mockImplementation((path) =>
    path === records
      ? (new Promise((_resolve, reject) => {
          fail = reject;
        }) as never)
      : (Promise.resolve([]) as never),
  );
  await act(async () =>
    root.render(
      <DecisionProvider>
        <RecoveryTab storeId="store" busy={false} run={async (action) => action()} />
      </DecisionProvider>,
    ),
  );
  expect(host.querySelector('[role="status"]')?.textContent).toBe("正在读取…");
  await act(async () => fail(new Error("读取失败")));
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("读取失败");
});

it("offers a reload for a list whose read failed and clears the error once it loads", async () => {
  let failRecords = true;
  request.mockImplementation((path) =>
    path === records && failRecords
      ? (Promise.reject(new Error("读取失败")) as never)
      : (Promise.resolve([]) as never),
  );
  await act(async () =>
    root.render(
      <DecisionProvider>
        <RecoveryTab storeId="store" busy={false} run={async (action) => action()} />
      </DecisionProvider>,
    ),
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("读取失败");
  // The healthy list loaded; the failed one is not left "loading" with nothing that retries it.
  expect(host.textContent).toContain("目前没有已删除的礼物卡销售记录。");
  expect(host.textContent).not.toContain("正在读取…");
  const retry = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "重新加载",
  )!;
  failRecords = false;
  request.mockClear();
  await act(async () => retry.click());
  expect(paths()).toEqual([records]);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain("目前没有已删除的记工记录。");
});
