// @vitest-environment jsdom
// A board-only realtime change that the board read applied last already includes (by store revision) is not read
// again: the usual case is the echo of this page's own save, whose board read ran first.
import { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { demoRequest } from "../demo/client";
import { apiRequest } from "../lib/api";
import type { BoardResponse, MeResponse, WorkRecord } from "../lib/types";
import type { WorkRecordSaveManager } from "../lib/work-record-saves";
import { useWorkRecordSaveManager } from "./work-record-save-provider";
import { MassageNoteApp } from "./massage-note-app";

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  apiRequest: vi.fn(),
}));
vi.mock("./floating-ai-assistant", () => ({ FloatingAiAssistant: () => null }));
vi.mock("./business-date-picker", () => ({
  BusinessDatePicker: ({ onChange }: { onChange: (date: string) => void }) => (
    <button onClick={() => onChange("2026-10-21")}>Earlier date</button>
  ),
}));
let manager: WorkRecordSaveManager;
vi.mock("./today-board", () => ({
  TodayBoard: (props: {
    membership: MeResponse["memberships"][number];
    currentDay: { businessDate: string };
    dateControls: ReactNode;
    onSaveReload: () => Promise<void>;
    onBoardChanged: () => Promise<void>;
    onRecordSaved: (record: WorkRecord) => boolean;
    board: BoardResponse;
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
      <div data-date={date}>
        {props.dateControls}
        <button onClick={() => void props.onBoardChanged()}>Board action</button>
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

class FakeSocket {
  static OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = FakeSocket.OPEN;
  onopen?: () => void;
  onerror?: () => void;
  onclose?: () => void;
  onmessage?: (event: MessageEvent<string>) => void;
  send = vi.fn();
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  emit(data: object) {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(data) }));
  }
}

const request = vi.mocked(apiRequest);
const me = demoRequest("/me") as MeResponse;
const store = me.memberships[0]!.store.id;
const today = "2026-10-22";
const boardPath = `/stores/${store}/boards/${today}`;
let root: Root, container: HTMLDivElement;
/** The store revision the next board read answers with; undefined sends none (the NAS). */
let boardRevision: number | undefined;
let holdBoard: boolean;
let heldBoards: Array<() => void>;
let resolveWrite: (record: WorkRecord) => void;
const settle = async (ms = 50) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};
const boardReads = () =>
  request.mock.calls.filter(([path, options]) => !options?.method && String(path) === boardPath)
    .length;
const fullReads = () =>
  request.mock.calls.filter(([path]) => String(path).endsWith("/catalog")).length;
const socket = () => FakeSocket.instances.at(-1)!;
const frame = (revision: number | undefined, entityType = "work_record", businessDate = today) =>
  socket().emit({
    type: "store.changed",
    data: { entityType, businessDate, ...(revision === undefined ? {} : { revision }) },
  });

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_REALTIME_WEBSOCKET", "true");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${today}T16:00:00Z`));
  FakeSocket.instances = [];
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  boardRevision = 41;
  holdBoard = false;
  heldBoards = [];
  request.mockReset().mockImplementation(async (path, options) => {
    if (String(path) === "/me") return { ...me, memberships: [me.memberships[0]!] };
    if (options?.method === "POST" && String(path).endsWith("/work-records"))
      return new Promise((resolve) => {
        resolveWrite = resolve;
      });
    if (String(path).endsWith("/apply-weekly-dispatch")) return { applied: false };
    const isBoard = /\/boards\/[\d-]+$/.test(String(path));
    const revision = isBoard ? boardRevision : 41;
    if (isBoard && holdBoard) await new Promise<void>((resolve) => heldBoards.push(resolve));
    options?.responseHeaders?.(
      new Headers(revision === undefined ? {} : { "X-Massage-Store-Revision": String(revision) }),
    );
    return demoRequest(String(path));
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<MassageNoteApp />));
  await settle();
  await act(async () => socket().emit({ type: "store.synced", data: { revision: 41 } }));
  await settle(300);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const savedRecord = (): WorkRecord => {
  const [first] = (demoRequest(boardPath) as BoardResponse).rows[0]!.workRecords;
  return {
    ...first!,
    id: "50000000-0000-4000-8000-000000000027a",
    startAt: `${today}T13:30:00.000Z`,
    version: 1,
  } as WorkRecord;
};
async function save() {
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "Submit")!
      .click(),
  );
  await act(async () => resolveWrite(savedRecord()));
}

it("does not read the board again for the echo of its own save once the save's board read covers it", async () => {
  const reads = boardReads();
  boardRevision = 42;
  await save();
  await settle();
  expect(boardReads()).toBe(reads + 1);
  await act(async () => frame(42));
  await settle(300);
  expect(boardReads()).toBe(reads + 1);
});

it("waits for the board read in flight when the echo arrives first, then needs no read of its own", async () => {
  const reads = boardReads();
  boardRevision = 42;
  holdBoard = true;
  await save();
  expect(boardReads()).toBe(reads + 1);
  await act(async () => frame(42));
  await settle(300);
  expect(boardReads()).toBe(reads + 1);
  holdBoard = false;
  await act(async () => heldBoards.forEach((release) => release()));
  await settle(300);
  expect(boardReads()).toBe(reads + 1);
});

it("reads a change newer than the board shown, a change without a revision (the NAS), and every full change", async () => {
  let reads = boardReads();
  await act(async () => frame(42));
  await settle(300);
  expect(boardReads()).toBe(++reads);
  // That read reported 41: a server answering an older head than the frame never hides the change.
  await act(async () => frame(42));
  await settle(300);
  expect(boardReads()).toBe(++reads);

  boardRevision = undefined;
  await act(async () => frame(undefined));
  await settle(300);
  expect(boardReads()).toBe(++reads);
  await act(async () => frame(undefined));
  await settle(300);
  expect(boardReads()).toBe(++reads);

  // Not a board-only change: the whole store is read even when the revision is old.
  const full = fullReads();
  await act(async () => frame(1, "service_item", ""));
  await settle(300);
  expect(fullReads()).toBe(full + 1);
});

it("reads a change of the date on screen when the covering read was of another date", async () => {
  boardRevision = 50;
  await act(async () => frame(50));
  await settle(300);
  const earlierPath = `/stores/${store}/boards/2026-10-21`;
  const earlier = () =>
    request.mock.calls.filter(([path, options]) => !options?.method && String(path) === earlierPath)
      .length;
  // The switch's read of the earlier date fails, so the board read applied last is still today's (at 50).
  const defaultRequest = request.getMockImplementation()!;
  let failEarlier = true;
  request.mockImplementation((path, options) => {
    if (failEarlier && String(path) === earlierPath) {
      failEarlier = false;
      return Promise.reject(new Error("offline"));
    }
    return defaultRequest(path, options);
  });
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "Earlier date")!
      .click(),
  );
  await settle(300);
  expect(earlier()).toBe(1);
  await act(async () => frame(50, "work_record", "2026-10-21"));
  await settle(300);
  expect(earlier()).toBe(2);
  expect(container.querySelector('[data-date="2026-10-21"]')).not.toBeNull();
  // Now the earlier date's read (at 50) covers a change of it at 50, not one at 51.
  await act(async () => frame(50, "work_record", "2026-10-21"));
  await settle(300);
  expect(earlier()).toBe(2);
  await act(async () => frame(51, "work_record", "2026-10-21"));
  await settle(300);
  expect(earlier()).toBe(3);
});
