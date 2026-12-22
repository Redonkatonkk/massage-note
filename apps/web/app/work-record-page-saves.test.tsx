// @vitest-environment jsdom
import { act, useEffect, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { demoRequest } from "../demo/client";
import { ApiError, apiRequest } from "../lib/api";
import type { BoardResponse, MeResponse, WorkRecord } from "../lib/types";
import type { RealtimeChange } from "../lib/realtime";
import type { WorkRecordSaveManager } from "../lib/work-record-saves";
import { useWorkRecordSaveManager } from "./work-record-save-provider";
import { MassageNoteApp } from "./massage-note-app";

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  apiRequest: vi.fn(),
}));
let realtimeHandler: ((change: RealtimeChange) => Promise<void> | void) | undefined;
vi.mock("../lib/realtime", () => ({
  useStoreRealtime: (
    _storeId: string | undefined,
    handler: (change: RealtimeChange) => Promise<void> | void,
  ) => {
    realtimeHandler = handler;
    return "已同步";
  },
}));
vi.mock("./floating-ai-assistant", () => ({ FloatingAiAssistant: () => null }));
vi.mock("./business-date-picker", () => ({
  BusinessDatePicker: ({ onChange }: { onChange: (date: string) => void }) => (
    <>
      <button onClick={() => onChange("2026-10-21")}>Earlier date</button>
      <button onClick={() => onChange("2026-10-24")}>Later date</button>
    </>
  ),
}));
let manager: WorkRecordSaveManager;
let boardAction: Promise<void> | undefined;
vi.mock("./today-board", () => ({
  TodayBoard: (props: {
    membership: MeResponse["memberships"][number];
    currentDay: { businessDate: string };
    storeSwitcher: ReactNode;
    dateControls: ReactNode;
    onSaveReload: () => Promise<void>;
    onBoardChanged: () => Promise<void>;
    onReload: () => Promise<void>;
    onRecordSaved: (record: WorkRecord) => boolean;
    board: BoardResponse;
    statisticsSyncing: boolean;
  }) => {
    manager = useWorkRecordSaveManager()!;
    const storeId = props.membership.store.id,
      date = props.currentDay.businessDate;
    useEffect(
      () =>
        manager.registerView({
          storeId,
          businessDate: date,
          refresh: props.onSaveReload,
          merge: props.onRecordSaved,
        }),
      [storeId, date, props.onSaveReload, props.onRecordSaved],
    );
    return (
      <div data-store={storeId} data-date={date} data-syncing={props.statisticsSyncing}>
        {props.storeSwitcher}
        {props.dateControls}
        {props.board.rows.map((row) => (
          <ol key={row.id} data-member={row.membershipId}>
            {row.workRecords.map((record) => (
              <li key={record.id}>{record.id}</li>
            ))}
          </ol>
        ))}
        <button
          onClick={() => {
            boardAction = props.onBoardChanged();
            boardAction.catch(() => undefined);
          }}
        >
          Board action
        </button>
        <button onClick={() => void props.onReload()}>Full reload</button>
        <button
          onClick={() =>
            manager.submit({
              id: crypto.randomUUID(),
              storeId,
              businessDate: date,
              storeName: props.membership.store.name,
              employeeName: "Alex",
              request: {
                path: `/stores/${storeId}/work-records`,
                method: "POST",
                body: { employeeMembershipId: "employee" },
              },
              draft: {
                kind: "quick",
                employeeId: "employee",
                serviceId: "service",
                mode: "NORMAL",
                startTime: "10:00",
              },
            })
          }
        >
          Submit
        </button>
      </div>
    );
  },
}));

const request = vi.mocked(apiRequest);
const me = demoRequest("/me") as MeResponse;
const firstStore = me.memberships[0]!.store.id;
const today = "2026-10-22";
let root: Root, container: HTMLDivElement;
let memberships: MeResponse["memberships"];
let resolveWrite: (record: WorkRecord) => void;
let rejectWrite: (error: unknown) => void;
const click = async (label: string) =>
  act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === label)!
      .click(),
  );
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  memberships = [
    me.memberships[0]!,
    {
      ...me.memberships[0]!,
      id: "other-membership",
      store: { ...me.memberships[0]!.store, id: "other-store", name: "Other shop" },
    },
  ];
  request.mockReset().mockImplementation(async (path, options) => {
    if (String(path) === "/me") return { ...me, memberships };
    if (options?.method === "POST" && String(path).endsWith("/work-records"))
      return new Promise((resolve, reject) => {
        resolveWrite = resolve;
        rejectWrite = reject;
      });
    if (String(path).endsWith("/apply-weekly-dispatch")) return {};
    const requestedPath = String(path);
    const originalPath = requestedPath
      .replace("/stores/other-store", `/stores/${firstStore}`)
      .replace(/2026-10-2[14]/, today);
    const response = demoRequest(originalPath);
    const boardScope = /^\/stores\/([^/]+)\/boards\/(\d{4}-\d{2}-\d{2})$/.exec(requestedPath);
    return boardScope
      ? { ...(response as BoardResponse), storeId: boardScope[1], businessDate: boardScope[2] }
      : response;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () =>
    root.render(
      <StrictMode>
        <MassageNoteApp />
      </StrictMode>,
    ),
  );
}
function storeSwitcher() {
  return container.querySelector<HTMLSelectElement>("select.store-switcher");
}
async function switchStore(storeId = "other-store") {
  const select = storeSwitcher()!;
  await act(async () => {
    select.value = storeId;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it.each([false, true])(
  "places the store switcher in the right header and opens the selected store on its current business day (wide: %s)",
  async (wideLayout) => {
    vi.stubGlobal("matchMedia", (query: string) =>
      Object.assign(new EventTarget(), { matches: wideLayout && query === "(min-width: 1200px)" }),
    );
    window.history.replaceState(null, "", `/?store=${firstStore}&date=2026-10-21`);
    await render();
    expect(container.querySelectorAll("select.store-switcher")).toHaveLength(1);
    if (wideLayout) expect(storeSwitcher()!.closest("main")).not.toBeNull();
    else
      expect(storeSwitcher()!.nextElementSibling).toBe(
        container.querySelector(".workspace-toolbar .workspace-language-button"),
      );
    expect([...storeSwitcher()!.options].map((option) => option.textContent)).toEqual([
      me.memberships[0]!.store.name,
      "Other shop",
    ]);
    expect(storeSwitcher()!.value).toBe(firstStore);
    await switchStore();
    expect(storeSwitcher()!.value).toBe("other-store");
    expect(
      container.querySelector(`[data-store="other-store"][data-date="${today}"]`),
    ).not.toBeNull();
    expect(window.location.search).toBe("?store=other-store");
  },
);

it("hides the store switcher for an account with one store", async () => {
  memberships = [me.memberships[0]!];
  await render();
  expect(container.querySelector(`[data-store="${firstStore}"]`)).not.toBeNull();
  expect(storeSwitcher()).toBeNull();
});

it.each(["setup", "error"])("can switch back from a store in the %s state", async (state) => {
  const defaultRequest = request.getMockImplementation()!;
  request.mockImplementation((path, options) => {
    if (String(path) !== "/stores/other-store/catalog") return defaultRequest(path, options);
    return state === "setup"
      ? Promise.resolve({ serviceItems: [], addonItems: [], discountItems: [] })
      : Promise.reject(new Error("Catalog unavailable"));
  });
  await render();
  await switchStore();
  expect(container.querySelector("h1")?.textContent).toBe(
    state === "setup" ? "设置店铺项目" : "暂时无法读取店铺",
  );
  expect(storeSwitcher()!.value).toBe("other-store");
  expect(storeSwitcher()!.closest(".workspace-toolbar")).not.toBeNull();
  await switchStore(firstStore);
  expect(container.querySelector(`[data-store="${firstStore}"]`)).not.toBeNull();
});

it("date/store changes keep page-owned saves and never refresh the wrong scope on late acknowledgment", async () => {
  await render();
  await click("Submit");
  await switchStore();
  await click("Earlier date");
  expect(
    container.querySelector('[data-store="other-store"][data-date="2026-10-21"]'),
  ).not.toBeNull();
  request.mockClear();
  await act(async () => resolveWrite({ id: "saved", version: 2 } as WorkRecord));
  expect(request).not.toHaveBeenCalled();
  expect(manager.getSnapshot().tasks[0]).toMatchObject({
    storeId: firstStore,
    businessDate: today,
    status: "saved",
  });
  expect(
    container.querySelector('[data-store="other-store"][data-date="2026-10-21"]'),
  ).not.toBeNull();
});

it("recovery waits for the current form before selecting the failed task's original store/date", async () => {
  await render();
  await click("Submit");
  await switchStore();
  await click("Earlier date");
  await act(async () =>
    rejectWrite(new ApiError(409, { code: "WORK_RECORD_VERSION_CONFLICT", messageZh: "Conflict" })),
  );
  await act(async () => manager.setRestoreBlocked(true));
  await click("恢复填写内容");
  expect(container.querySelector('[data-store="other-store"]')).not.toBeNull();
  await act(async () => manager.setRestoreBlocked(false));
  expect(
    container.querySelector(`[data-store="${firstStore}"][data-date="${today}"]`),
  ).not.toBeNull();
  expect(manager.getSnapshot().tasks[0]!.status).toBe("failed");
});

it("reads the board and store details while the server confirms the business day, and rereads a board the roster sync changed", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${today}T16:00:00Z`));
  try {
    memberships = [me.memberships[0]!];
    const defaultRequest = request.getMockImplementation()!;
    const confirmDays: Array<() => void> = [];
    const finishApplies: Array<() => void> = [];
    request.mockImplementation((path, options) => {
      if (String(path).endsWith("/apply-weekly-dispatch"))
        return new Promise((resolve) => finishApplies.push(() => resolve({ applied: true })));
      if (String(path).endsWith("/business-days/current")) {
        return new Promise((resolve) =>
          confirmDays.push(() => resolve(defaultRequest(path, options))),
        );
      }
      return defaultRequest(path, options);
    });
    await render();
    const paths = () => request.mock.calls.map(([path]) => String(path));
    const boardReads = () =>
      paths().filter((path) => path === `/stores/${firstStore}/boards/${today}`).length;
    expect(paths()).toEqual(
      expect.arrayContaining([
        `/stores/${firstStore}/boards/${today}/apply-weekly-dispatch`,
        `/stores/${firstStore}/boards/${today}`,
        `/stores/${firstStore}/catalog`,
        `/stores/${firstStore}`,
      ]),
    );
    expect(container.querySelector(`[data-store="${firstStore}"]`)).toBeNull();
    const readsBeforeSync = boardReads();
    await act(async () => {
      confirmDays.forEach((confirm) => confirm());
      finishApplies.forEach((finish) => finish());
    });
    expect(boardReads()).toBeGreaterThan(readsBeforeSync);
    expect(
      container.querySelector(`[data-store="${firstStore}"][data-date="${today}"]`),
    ).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("stops guessing a device date the server contradicted: refreshes read only the confirmed day's board", async () => {
  // The device clock runs a day fast; the server ignores it and answers its own day.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-23T16:00:00Z"));
  try {
    memberships = [me.memberships[0]!];
    const defaultRequest = request.getMockImplementation()!;
    request.mockImplementation(async (path, options) =>
      String(path).endsWith("/business-days/current")
        ? { ...((await defaultRequest(path, options)) as object), businessDate: today }
        : defaultRequest(path, options),
    );
    await render();
    expect(
      container.querySelector(`[data-store="${firstStore}"][data-date="${today}"]`),
    ).not.toBeNull();
    const paths = () =>
      request.mock.calls.map(([path, options]) => `${options?.method ?? "GET"} ${String(path)}`);
    for (let refresh = 0; refresh < 2; refresh++) {
      request.mockClear();
      await act(async () => {
        await realtimeHandler!({
          full: false,
          changes: [{ entityType: "work_record", businessDate: today }],
        });
      });
      // No board, weekly dispatch apply or store details for the device's (wrong) date: the day is confirmed serially.
      expect(paths().sort()).toEqual([
        `GET /stores/${firstStore}/boards/${today}`,
        `GET /stores/${firstStore}/business-days/current`,
      ]);
      expect(
        container.querySelector(`[data-store="${firstStore}"][data-date="${today}"]`),
      ).not.toBeNull();
    }
  } finally {
    vi.useRealTimers();
  }
});

describe("refreshes after writes", () => {
  const boardPath = `/stores/${firstStore}/boards/${today}`;
  const demoBoard = () => demoRequest(boardPath) as BoardResponse;
  const owner = me.memberships[0]!.id;
  const rowIds = (membershipId = owner) =>
    [...container.querySelectorAll(`[data-member="${membershipId}"] li`)].map(
      (item) => item.textContent,
    );
  const paths = () =>
    request.mock.calls.map(([path, options]) => `${options?.method ?? "GET"} ${String(path)}`);
  let boardReads: Array<{
    resolve: (board: BoardResponse) => void;
    reject: (error: unknown) => void;
  }>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${today}T16:00:00Z`));
    memberships = [me.memberships[0]!];
    await render();
    expect(
      container.querySelector(`[data-store="${firstStore}"][data-date="${today}"]`),
    ).not.toBeNull();
    const defaultRequest = request.getMockImplementation()!;
    boardReads = [];
    request
      .mockClear()
      .mockImplementation((path, options) =>
        String(path) === boardPath && !options?.method
          ? new Promise((resolve, reject) =>
              boardReads.push({ resolve: resolve as (board: BoardResponse) => void, reject }),
            )
          : defaultRequest(path, options),
      );
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const savedRecord = (): WorkRecord => {
    const [first] = demoBoard().rows[0]!.workRecords;
    return {
      ...first!,
      id: "50000000-0000-4000-8000-000000000027a",
      startAt: `${today}T13:30:00.000Z`,
      version: 1,
      employee: { id: owner, displayName: "Owner", role: "OWNER", isServiceProvider: true },
    } as WorkRecord;
  };

  it("shows the committed record at once, then re-reads only the board", async () => {
    await click("Submit");
    const saved = savedRecord();
    await act(async () => resolveWrite(saved));
    expect(rowIds()).toEqual([
      "50000000-0000-4000-8000-000000000027",
      saved.id,
      "50000000-0000-4000-8000-000000000028",
      "50000000-0000-4000-8000-000000000029",
    ]);
    expect(manager.getSnapshot().tasks[0]!.status).toBe("saved");
    expect(container.querySelector("[data-syncing]")!.getAttribute("data-syncing")).toBe("true");
    // No weekly dispatch apply, catalog, store, members or business-day confirmation for a save on today's board.
    expect(paths()).toEqual([`POST /stores/${firstStore}/work-records`, `GET ${boardPath}`]);
    const board = demoBoard();
    board.rows[0]!.workRecords.splice(1, 0, {
      ...saved,
      employee: { role: "OWNER" },
    } as WorkRecord);
    await act(async () => boardReads.shift()!.resolve(board));
    expect(rowIds()).toContain(saved.id);
    expect(container.querySelector("[data-syncing]")!.getAttribute("data-syncing")).toBe("false");
    expect(boardReads).toHaveLength(0);
  });

  it("never lets a read that started before the commit replace the merged record", async () => {
    await click("Board action");
    expect(boardReads).toHaveLength(1);
    await click("Submit");
    const saved = savedRecord();
    await act(async () => resolveWrite(saved));
    expect(rowIds()).toContain(saved.id);
    await act(async () => boardReads.shift()!.resolve(demoBoard()));
    expect(rowIds()).toContain(saved.id);
    // The earlier action is answered by the read that follows the save, not by the superseded one.
    expect(boardReads).toHaveLength(1);
    let actionDone = false;
    void boardAction!.then(() => {
      actionDone = true;
    });
    await act(async () => undefined);
    expect(actionDone).toBe(false);
    const board = demoBoard();
    board.rows[0]!.workRecords.splice(1, 0, saved);
    await act(async () => boardReads.shift()!.resolve(board));
    expect(actionDone).toBe(true);
    expect(rowIds()).toContain(saved.id);
  });

  it("keeps the read in flight when a realtime change arrives, and the action waits only for its own read", async () => {
    await click("Board action");
    let actionDone = false;
    void boardAction!.then(() => {
      actionDone = true;
    });
    await act(async () => {
      void realtimeHandler!({
        full: false,
        changes: [{ entityType: "daily_employee_row", businessDate: today }],
      });
    });
    const board = demoBoard();
    board.rows.reverse();
    await act(async () => boardReads.shift()!.resolve(board));
    expect(actionDone).toBe(true);
    expect(container.querySelector("ol")!.getAttribute("data-member")).toBe(
      board.rows[0]!.membershipId,
    );
    // The change still gets its own trailing read.
    expect(boardReads).toHaveLength(1);
    await act(async () => boardReads.shift()!.resolve(demoBoard()));
    expect(
      paths().filter((path) => path.includes("apply-weekly-dispatch") || path.endsWith("/catalog")),
    ).toEqual([]);
  });

  it("reports a failed board read to the waiting save when the record could not be placed", async () => {
    await click("Submit");
    await act(async () =>
      resolveWrite({ ...savedRecord(), employeeMembershipId: "employee-without-row" }),
    );
    expect(manager.getSnapshot().tasks[0]!.status).toBe("syncing");
    await act(async () => boardReads.shift()!.reject(new Error("Board unavailable")));
    expect(manager.getSnapshot().tasks[0]!.status).toBe("syncFailed");
    // The failed read leaves nothing pending: the next board-only refresh is still board-only.
    await click("Board action");
    expect(
      paths().filter((path) => path.includes("apply-weekly-dispatch") || path.endsWith("/catalog")),
    ).toEqual([]);
    await act(async () => boardReads.shift()!.resolve(demoBoard()));
  });

  it("does not fail a completed board action when its board read fails: the page shows the read error", async () => {
    await click("Board action");
    let outcome = "pending";
    boardAction!.then(
      () => {
        outcome = "resolved";
      },
      () => {
        outcome = "rejected";
      },
    );
    await act(async () => boardReads.shift()!.reject(new Error("Board unavailable")));
    expect(outcome).toBe("resolved");
  });

  it("upgrades the next board refresh to the full read a failed realtime resync still owes", async () => {
    await act(async () => {
      void Promise.resolve(realtimeHandler!({ full: true, changes: [] })).catch(() => undefined);
    });
    await act(async () => boardReads.shift()!.reject(new Error("offline")));
    request.mockClear();
    await click("Board action");
    expect(paths()).toEqual(
      expect.arrayContaining([`GET /stores/${firstStore}/catalog`, `GET ${boardPath}`]),
    );
    // A board that does not report its weekly dispatch settled (no header here) is followed by the apply.
    await act(async () => boardReads.forEach((read) => read.resolve(demoBoard())));
    expect(paths()).toContain(`POST ${boardPath}/apply-weekly-dispatch`);
  });

  it("re-applies the weekly dispatch after board actions on a future business day only", async () => {
    await click("Board action");
    expect(paths().some((path) => path.includes("apply-weekly-dispatch"))).toBe(false);
    await act(async () => boardReads.shift()!.resolve(demoBoard()));
    await click("Later date");
    expect(container.querySelector('[data-date="2026-10-24"]')).not.toBeNull();
    request.mockClear();
    await click("Board action");
    await act(async () => boardAction);
    expect(paths()).toEqual(
      expect.arrayContaining([
        `POST /stores/${firstStore}/boards/2026-10-24/apply-weekly-dispatch`,
        `GET /stores/${firstStore}/boards/2026-10-24`,
      ]),
    );
    expect(paths().some((path) => path.endsWith("/catalog") || path.endsWith("/members"))).toBe(
      false,
    );
  });

  it("skips the weekly dispatch apply for a past business day, and still applies today's", async () => {
    await click("Full reload");
    await act(async () => boardReads.forEach((read) => read.resolve(demoBoard())));
    expect(paths()).toContain(`POST ${boardPath}/apply-weekly-dispatch`);
    await click("Earlier date");
    expect(container.querySelector('[data-date="2026-10-21"]')).not.toBeNull();
    request.mockClear();
    await click("Full reload");
    expect(paths()).toContain(`GET /stores/${firstStore}/catalog`);
    expect(paths().some((path) => path.includes("apply-weekly-dispatch"))).toBe(false);
  });
});

describe("first load with the previous page's store", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${today}T16:00:00Z`));
    memberships = [me.memberships[0]!];
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const holdMe = () => {
    const defaultRequest = request.getMockImplementation()!;
    let releaseMe!: () => void;
    request.mockImplementation((path, options) =>
      String(path) === "/me"
        ? new Promise((resolve) => {
            releaseMe = () => resolve(defaultRequest(path, options));
          })
        : defaultRequest(path, options),
    );
    return () => releaseMe();
  };
  const count = (path: string) =>
    request.mock.calls.filter(([called]) => String(called) === path).length;

  it("starts the store reads beside /me and uses them once /me confirms the store and role", async () => {
    window.sessionStorage.setItem(
      "massage_note_store_boot_hint",
      JSON.stringify({ storeId: firstStore, role: me.memberships[0]!.role }),
    );
    const releaseMe = holdMe();
    await render();
    expect(count(`/stores/${firstStore}/boards/${today}/apply-weekly-dispatch`)).toBe(1);
    expect(count(`/stores/${firstStore}/catalog`)).toBe(1);
    expect(count(`/stores/${firstStore}/business-days/current`)).toBe(1);
    await act(async () => releaseMe());
    expect(
      container.querySelector(`[data-store="${firstStore}"][data-date="${today}"]`),
    ).not.toBeNull();
    // Taken over, not repeated.
    expect(count(`/stores/${firstStore}/boards/${today}/apply-weekly-dispatch`)).toBe(1);
    expect(count(`/stores/${firstStore}/catalog`)).toBe(1);
    expect(count(`/stores/${firstStore}/business-days/current`)).toBe(1);
  });

  it.each([false, true])(
    "reads a requested past date's board once, though the read starts before the server confirms the day (boot hint: %s)",
    async (withHint) => {
      const pastDate = "2026-10-21";
      window.history.replaceState(null, "", `/?store=${firstStore}&date=${pastDate}`);
      if (withHint)
        window.sessionStorage.setItem(
          "massage_note_store_boot_hint",
          JSON.stringify({ storeId: firstStore, role: me.memberships[0]!.role }),
        );
      await render();
      expect(
        container.querySelector(`[data-store="${firstStore}"][data-date="${pastDate}"]`),
      ).not.toBeNull();
      // The guessed read could not know the date is past, so it sent the (server-side no-op) apply; its board is kept.
      expect(count(`/stores/${firstStore}/boards/${pastDate}`)).toBe(1);
      expect(count(`/stores/${firstStore}/boards/${pastDate}/apply-weekly-dispatch`)).toBe(1);
      expect(count(`/stores/${firstStore}/business-days/current`)).toBe(1);
    },
  );

  it("reads again when /me selects another role than the hint", async () => {
    window.sessionStorage.setItem(
      "massage_note_store_boot_hint",
      JSON.stringify({ storeId: firstStore, role: "EMPLOYEE" }),
    );
    const releaseMe = holdMe();
    await render();
    expect(count(`/stores/${firstStore}/members`)).toBe(0);
    await act(async () => releaseMe());
    expect(container.querySelector(`[data-store="${firstStore}"]`)).not.toBeNull();
    expect(count(`/stores/${firstStore}/members`)).toBe(1);
    expect(count(`/stores/${firstStore}/catalog`)).toBe(2);
    expect(JSON.parse(window.sessionStorage.getItem("massage_note_store_boot_hint")!)).toEqual({
      storeId: firstStore,
      role: me.memberships[0]!.role,
    });
  });
});
