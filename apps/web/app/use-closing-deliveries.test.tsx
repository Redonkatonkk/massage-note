// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { apiRequest, refreshReadTimeoutMs } from "../lib/api";
import { useClosingDeliveries } from "./use-closing-deliveries";

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  apiRequest: vi.fn(),
}));
vi.mock("../lib/realtime", () => ({ useStoreRealtime: vi.fn() }));

it("隔离跨店和跨营业日的短信队列，忽略过期回调，支持失败后重读与停用", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let state!: ReturnType<typeof useClosingDeliveries>;
  function Harness({ store, date }: { store: string; date: string }) {
    state = useClosingDeliveries(store, date, true);
    return null;
  }
  const show = (store: string, date: string) =>
    act(async () => root.render(<Harness store={store} date={date} />));
  let finish!: (value: unknown) => void;
  const request = vi.mocked(apiRequest);
  request
    .mockResolvedValueOnce({ batchAllowed: true })
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ batchAllowed: false });
  try {
    await show("a", "2026-12-12");
    await act(state.refresh);
    expect(state.list?.batchAllowed).toBe(true);
    await show("a", "2026-12-13");
    expect(state.list).toBeNull();
    const oldRefresh = state.refresh;
    const pending = oldRefresh();
    await Promise.resolve();
    await show("b", "2026-12-13");
    await act(state.refresh);
    expect(state.failed).toBe(true);
    await act(state.refresh);
    expect(state.failed).toBe(false);
    expect(request).toHaveBeenLastCalledWith("/stores/b/closings/2026-12-13/deliveries", {
      timeoutMs: refreshReadTimeoutMs,
    });
    await act(async () => {
      finish({ batchAllowed: true });
      await pending;
      await oldRefresh();
    });
    expect(state.list?.batchAllowed).toBe(false);
    await show("", "2026-12-13");
    await act(state.refresh);
    expect(state.list).toBeNull();
    expect(request).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
