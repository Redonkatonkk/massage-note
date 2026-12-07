// @vitest-environment jsdom
import { act, useEffect, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { demoRequest } from "../demo/client";
import { ApiError, apiRequest } from "../lib/api";
import type { MeResponse, WorkRecord } from "../lib/types";
import type { WorkRecordSaveManager } from "../lib/work-record-saves";
import { useWorkRecordSaveManager } from "./work-record-save-provider";
import { MassageNoteApp } from "./massage-note-app";

vi.mock("../lib/api", async original => ({ ...await original<typeof import("../lib/api")>(), apiRequest: vi.fn() }));
vi.mock("../lib/realtime", () => ({ useStoreRealtime: () => "已同步" }));
vi.mock("./floating-ai-assistant", () => ({ FloatingAiAssistant: () => null }));
vi.mock("./business-date-picker", () => ({ BusinessDatePicker: ({ onChange }: { onChange: (date: string) => void }) => <button onClick={() => onChange("2026-10-21")}>Earlier date</button> }));
let manager: WorkRecordSaveManager;
vi.mock("./today-board", () => ({ TodayBoard: (props: { membership: MeResponse["memberships"][number]; currentDay: { businessDate: string }; storeSwitcher: ReactNode; dateControls: ReactNode; onSaveReload: () => Promise<void> }) => {
  manager = useWorkRecordSaveManager()!;
  const storeId = props.membership.store.id, date = props.currentDay.businessDate;
  useEffect(() => manager.registerView({ storeId, businessDate: date, refresh: props.onSaveReload }), [storeId, date, props.onSaveReload]);
  return <div data-store={storeId} data-date={date}>{props.storeSwitcher}{props.dateControls}
    <button onClick={() => manager.submit({ id: crypto.randomUUID(), storeId, businessDate: date, storeName: props.membership.store.name, employeeName: "Alex",
      request: { path: `/stores/${storeId}/work-records`, method: "POST", body: { employeeMembershipId: "employee" } },
      draft: { kind: "quick", employeeId: "employee", serviceId: "service", mode: "NORMAL", startTime: "10:00" } })}>Submit</button>
  </div>;
} }));

const request = vi.mocked(apiRequest);
const me = demoRequest("/me") as MeResponse;
const firstStore = me.memberships[0]!.store.id;
const today = "2026-10-22";
let root: Root, container: HTMLDivElement;
let memberships: MeResponse["memberships"];
let resolveWrite: (record: WorkRecord) => void;
let rejectWrite: (error: unknown) => void;
const click = async (label: string) => act(async () => [...document.querySelectorAll("button")].find(button => button.textContent === label)!.click());
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  window.localStorage.clear(); window.history.replaceState(null, "", "/");
  memberships = [me.memberships[0]!, { ...me.memberships[0]!, id: "other-membership", store: { ...me.memberships[0]!.store, id: "other-store", name: "Other shop" } }];
  request.mockReset().mockImplementation(async (path, options) => {
    if (String(path) === "/me") return { ...me, memberships };
    if (options?.method === "POST" && String(path).endsWith("/work-records")) return new Promise((resolve, reject) => { resolveWrite = resolve; rejectWrite = reject; });
    if (String(path).endsWith("/apply-weekly-dispatch")) return {};
    const originalPath = String(path).replace("/stores/other-store", `/stores/${firstStore}`).replace("2026-10-21", today);
    return demoRequest(originalPath);
  });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function render() { await act(async () => root.render(<StrictMode><MassageNoteApp /></StrictMode>)); }
function storeSwitcher() {
  return container.querySelector<HTMLSelectElement>("select.store-switcher");
}
async function switchStore(storeId = "other-store") {
  const select = storeSwitcher()!;
  await act(async () => { select.value = storeId; select.dispatchEvent(new Event("change", { bubbles: true })); });
}

it.each([false, true])("places the store switcher in the right header and opens the selected store on its current business day (wide: %s)", async wideLayout => {
  vi.stubGlobal("matchMedia", (query: string) => Object.assign(new EventTarget(), { matches: wideLayout && query === "(min-width: 1200px)" }));
  window.history.replaceState(null, "", `/?store=${firstStore}&date=2026-10-21`);
  await render();
  expect(container.querySelectorAll("select.store-switcher")).toHaveLength(1);
  if (wideLayout) expect(storeSwitcher()!.closest("main")).not.toBeNull();
  else expect(storeSwitcher()!.nextElementSibling).toBe(container.querySelector(".workspace-toolbar .workspace-language-button"));
  expect([...storeSwitcher()!.options].map(option => option.textContent)).toEqual([me.memberships[0]!.store.name, "Other shop"]);
  expect(storeSwitcher()!.value).toBe(firstStore);
  await switchStore();
  expect(storeSwitcher()!.value).toBe("other-store");
  expect(container.querySelector(`[data-store="other-store"][data-date="${today}"]`)).not.toBeNull();
  expect(window.location.search).toBe("?store=other-store");
});

it("hides the store switcher for an account with one store", async () => {
  memberships = [me.memberships[0]!];
  await render();
  expect(container.querySelector(`[data-store="${firstStore}"]`)).not.toBeNull();
  expect(storeSwitcher()).toBeNull();
});

it.each(["setup", "error"])("can switch back from a store in the %s state", async state => {
  const defaultRequest = request.getMockImplementation()!;
  request.mockImplementation((path, options) => {
    if (String(path) !== "/stores/other-store/catalog") return defaultRequest(path, options);
    return state === "setup"
      ? Promise.resolve({ serviceItems: [], addonItems: [], discountItems: [] })
      : Promise.reject(new Error("Catalog unavailable"));
  });
  await render();
  await switchStore();
  expect(container.querySelector("h1")?.textContent).toBe(state === "setup" ? "设置店铺项目" : "暂时无法读取店铺");
  expect(storeSwitcher()!.value).toBe("other-store");
  expect(storeSwitcher()!.closest(".workspace-toolbar")).not.toBeNull();
  await switchStore(firstStore);
  expect(container.querySelector(`[data-store="${firstStore}"]`)).not.toBeNull();
});

it("date/store changes keep page-owned saves and never refresh the wrong scope on late acknowledgment", async () => {
  await render(); await click("Submit");
  await switchStore(); await click("Earlier date");
  expect(container.querySelector('[data-store="other-store"][data-date="2026-10-21"]')).not.toBeNull();
  request.mockClear();
  await act(async () => resolveWrite({ id: "saved", version: 2 } as WorkRecord));
  expect(request).not.toHaveBeenCalled();
  expect(manager.getSnapshot().tasks[0]).toMatchObject({ storeId: firstStore, businessDate: today, status: "saved" });
  expect(container.querySelector('[data-store="other-store"][data-date="2026-10-21"]')).not.toBeNull();
});

it("recovery waits for the current form before selecting the failed task's original store/date", async () => {
  await render(); await click("Submit"); await switchStore(); await click("Earlier date");
  await act(async () => rejectWrite(new ApiError(409, { code: "WORK_RECORD_VERSION_CONFLICT", messageZh: "Conflict" })));
  await act(async () => manager.setRestoreBlocked(true)); await click("恢复填写内容");
  expect(container.querySelector('[data-store="other-store"]')).not.toBeNull();
  await act(async () => manager.setRestoreBlocked(false));
  expect(container.querySelector(`[data-store="${firstStore}"][data-date="${today}"]`)).not.toBeNull();
  expect(manager.getSnapshot().tasks[0]!.status).toBe("failed");
});
