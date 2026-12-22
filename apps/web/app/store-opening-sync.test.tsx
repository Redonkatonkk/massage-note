// @vitest-environment jsdom
// A page load reads the store once: the realtime socket opens with the store revision the page's own first read
// covers, so an unchanged store is confirmed with `store.synced` instead of an opening resync that read it all again.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { demoRequest } from "../demo/client";
import { apiRequest } from "../lib/api";
import type { MeResponse } from "../lib/types";
import { MassageNoteApp } from "./massage-note-app";

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  apiRequest: vi.fn(),
}));
vi.mock("./floating-ai-assistant", () => ({ FloatingAiAssistant: () => null }));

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
/** The room's verdict on connect: `store.synced` when the known revision is the head, a resync otherwise. */
function roomAnswer(socket: FakeSocket, head: number) {
  const known = new URL(socket.url, "https://fixture.test").searchParams.get("revision");
  socket.emit(
    known !== null && Number(known) === head
      ? { type: "store.synced", data: { revision: head } }
      : { type: "store.changed", data: { reason: "resync", revision: head } },
  );
}

const request = vi.mocked(apiRequest);
const me = demoRequest("/me") as MeResponse;
const firstStore = me.memberships[0]!.store.id;
const today = "2026-10-22";
let root: Root, container: HTMLDivElement;
let memberships: MeResponse["memberships"];
/** The store revision header each read answers with; `undefined` sends none (the NAS). */
let revisionFor: (method: string, path: string, call: number) => number | undefined;
let settled: boolean;
let applied: boolean;
const settle = async (ms = 50) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};
const count = (suffix: string) =>
  request.mock.calls.filter(([path, options]) => !options?.method && String(path).endsWith(suffix))
    .length;
const posts = (suffix: string) =>
  request.mock.calls.filter(
    ([path, options]) => options?.method === "POST" && String(path).endsWith(suffix),
  ).length;
const summary = () => ({
  board: count(`/boards/${today}`),
  apply: posts("/apply-weekly-dispatch"),
  catalog: count("/catalog"),
  members: count("/members"),
  day: count("/business-days/current"),
  lost: request.mock.calls.filter(([path]) => String(path).includes("/lost-customers")).length,
  deliveries: count("/deliveries"),
});

beforeEach(() => {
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
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = true;
      },
    },
    close: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = false;
      },
    },
  });
  Object.defineProperties(Element.prototype, {
    scrollTo: { configurable: true, value: () => {} },
    scrollIntoView: { configurable: true, value: () => {} },
  });
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  memberships = [me.memberships[0]!];
  revisionFor = () => 41;
  settled = true;
  applied = false;
  const calls = new Map<string, number>();
  request.mockReset().mockImplementation(async (path, options) => {
    const method = options?.method ?? "GET";
    if (String(path) === "/me") return { ...me, memberships };
    const call = (calls.get(`${method} ${String(path)}`) ?? 0) + 1;
    calls.set(`${method} ${String(path)}`, call);
    if (String(path).endsWith("/apply-weekly-dispatch")) return { applied };
    const body = demoRequest(String(path).replace("/stores/other-store", `/stores/${firstStore}`));
    const revision = revisionFor(method, String(path), call);
    const headers = new Headers();
    if (revision !== undefined) headers.set("X-Massage-Store-Revision", String(revision));
    if (settled && revision !== undefined && /\/boards\/[\d-]+$/.test(String(path)))
      headers.set("X-Massage-Weekly-Dispatch", "settled");
    options?.responseHeaders?.(headers);
    return body;
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("reads the store once on a page load: the socket carries the read's revision and the room confirms it", async () => {
  await act(async () => root.render(<MassageNoteApp />));
  await settle();
  const afterFirstRead = summary();
  // The board reported its weekly dispatch settled, so no apply was sent.
  expect(afterFirstRead).toMatchObject({ board: 1, apply: 0, catalog: 1, members: 1, day: 1 });
  expect(FakeSocket.instances).toHaveLength(1);
  expect(FakeSocket.instances[0]!.url).toContain(`/stores/${firstStore}/events?revision=41`);
  await act(async () => roomAnswer(FakeSocket.instances[0]!, 41));
  await settle(300);
  expect(summary()).toEqual(afterFirstRead);
  expect(container.querySelector(".sync-status")?.textContent).toBe("已同步");
});

it("connects with the oldest revision any applied response carried, so a commit between them is resynced", async () => {
  revisionFor = (_method, path) => (path.endsWith("/catalog") ? 40 : 41);
  await act(async () => root.render(<MassageNoteApp />));
  await settle();
  expect(FakeSocket.instances[0]!.url).toContain("?revision=40");
  const before = summary();
  await act(async () => roomAnswer(FakeSocket.instances[0]!, 41));
  await settle(300);
  expect(summary().board).toBe(before.board + 1);
  expect(summary().catalog).toBe(before.catalog + 1);
});

it("uses the revision of the board read again after an apply that changed it", async () => {
  settled = false;
  applied = true;
  revisionFor = (_method, path, call) =>
    path.endsWith(`/boards/${today}`) && call === 1 ? 41 : 43;
  await act(async () => root.render(<MassageNoteApp />));
  await settle();
  expect(summary()).toMatchObject({ board: 2, apply: 1 });
  expect(FakeSocket.instances[0]!.url).toContain("?revision=43");
});

it("keeps today's behaviour without revisions (the NAS): connect without one, apply, and read again on the resync", async () => {
  revisionFor = () => undefined;
  await act(async () => root.render(<MassageNoteApp />));
  await settle();
  const afterFirstRead = summary();
  expect(afterFirstRead).toMatchObject({ board: 1, apply: 1, catalog: 1, day: 1 });
  expect(FakeSocket.instances[0]!.url).not.toContain("revision=");
  await act(async () => roomAnswer(FakeSocket.instances[0]!, 41));
  await settle(300);
  expect(summary()).toMatchObject({
    board: 2,
    apply: 2,
    catalog: 2,
    day: 2,
    deliveries: afterFirstRead.deliveries + 1,
  });
});

it("connects without a revision when the first read failed, and recovers through the resync", async () => {
  const defaultRequest = request.getMockImplementation()!;
  let failCatalog = true;
  request.mockImplementation((path, options) => {
    if (failCatalog && String(path).endsWith("/catalog")) {
      failCatalog = false;
      return Promise.reject(new Error("offline"));
    }
    return defaultRequest(path, options);
  });
  await act(async () => root.render(<MassageNoteApp />));
  await settle();
  expect(FakeSocket.instances[0]!.url).not.toContain("revision=");
  await act(async () => roomAnswer(FakeSocket.instances[0]!, 41));
  await settle(300);
  expect(summary().catalog).toBe(2);
  expect(container.querySelector(".sync-status")?.textContent).toBe("已同步");
});

it("opens the store it switches to the same way", async () => {
  memberships = [
    me.memberships[0]!,
    {
      ...me.memberships[0]!,
      id: "other-membership",
      store: { ...me.memberships[0]!.store, id: "other-store", name: "Other shop" },
    },
  ];
  await act(async () => root.render(<MassageNoteApp />));
  await settle();
  await act(async () => roomAnswer(FakeSocket.instances[0]!, 41));
  await settle();
  revisionFor = () => 77;
  const select = container.querySelector<HTMLSelectElement>("select.store-switcher")!;
  await act(async () => {
    select.value = "other-store";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
  const switched = FakeSocket.instances.at(-1)!;
  expect(switched.url).toContain("/stores/other-store/events?revision=77");
  const before = request.mock.calls.filter(([path]) =>
    String(path).startsWith("/stores/other-store"),
  ).length;
  await act(async () => roomAnswer(switched, 77));
  await settle(300);
  expect(
    request.mock.calls.filter(([path]) => String(path).startsWith("/stores/other-store")).length,
  ).toBe(before);
  expect(container.querySelector(".sync-status")?.textContent).toBe("已同步");
});
