import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStoreChannel } from "./realtime-client";

class FakeSource extends EventTarget {
  static instances: FakeSource[] = [];
  onopen?: () => void;
  onerror?: () => void;
  closed = false;
  constructor(public url: string) {
    super();
    FakeSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: unknown = {}) {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
}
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
  emit(data: string | object) {
    this.onmessage?.(
      new MessageEvent("message", { data: typeof data === "string" ? data : JSON.stringify(data) }),
    );
  }
}
let win: EventTarget;
let doc: EventTarget & { visibilityState: string };
let network: { onLine: boolean };
const cleanups: Array<() => void> = [];
beforeEach(() => {
  vi.useFakeTimers();
  FakeSource.instances = [];
  FakeSocket.instances = [];
  win = Object.assign(new EventTarget(), { location: { href: "https://fixture.test/finance" } });
  doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  network = { onLine: true };
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("navigator", network);
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function subscribe(refresh = vi.fn().mockResolvedValue(undefined), websocket = false) {
  const state = vi.fn();
  const channel = createStoreChannel("/events", websocket);
  cleanups.push(channel.subscribe(refresh, state));
  return { channel, refresh, state, source: FakeSource.instances.at(-1)! };
}

it("shares a connection, coalesces writes, and requires REST success plus live events", async () => {
  const { channel, source, refresh, state } = subscribe();
  const other = vi.fn();
  cleanups.push(channel.subscribe(other, vi.fn()));
  expect(FakeSource.instances).toHaveLength(1);
  source.onopen?.();
  await vi.advanceTimersByTimeAsync(250);
  expect(state).not.toHaveBeenLastCalledWith("已同步");
  source.emit("store.changed", { reason: "resync" });
  source.emit("heartbeat");
  await vi.advanceTimersByTimeAsync(0);
  expect(state).toHaveBeenLastCalledWith("已同步");
  await vi.advanceTimersByTimeAsync(250);
  refresh.mockClear();
  other.mockClear();
  // The first change after a quiet window is read at once; the rest of the burst joins one trailing read.
  for (let i = 0; i < 10; i++)
    source.emit("store.changed", { entityType: "work_record", businessDate: "2026-09-17" });
  expect(refresh).toHaveBeenCalledOnce();
  expect(other).toHaveBeenCalledOnce();
  expect(refresh.mock.calls[0]![0]).toEqual({
    full: false,
    changes: [{ entityType: "work_record", businessDate: "2026-09-17" }],
  });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(other).toHaveBeenCalledTimes(2);
  expect(refresh.mock.calls[1]![0].full).toBe(false);
  expect(refresh.mock.calls[1]![0].changes).toHaveLength(9);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("uses a same-origin WebSocket, refreshes after reconnect and falls back to SSE if the upgrade fails", async () => {
  const { refresh, state } = subscribe(undefined, true);
  const socket = FakeSocket.instances[0]!;
  expect(socket.url).toBe("wss://fixture.test/events");
  socket.emit({ type: "store.changed", data: { reason: "resync" } });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(state).toHaveBeenLastCalledWith("已同步");
  expect(socket.send).toHaveBeenCalledWith("ping");
  socket.emit("pong");
  refresh.mockClear();
  socket.emit({
    type: "store.changed",
    data: { entityType: "work_record", businessDate: "2026-09-17" },
  });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenLastCalledWith({
    full: false,
    changes: [{ entityType: "work_record", businessDate: "2026-09-17" }],
  });
  socket.close();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(FakeSocket.instances).toHaveLength(2);
  expect(refresh).toHaveBeenLastCalledWith({ full: true, changes: [] });
  FakeSocket.instances[1]!.close();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(FakeSource.instances).toHaveLength(1);
  FakeSource.instances[0]!.emit("heartbeat");
  expect(state).toHaveBeenLastCalledWith("已同步");
});

it("tries the WebSocket again after returning to the foreground from an SSE fallback", async () => {
  subscribe(undefined, true);
  FakeSocket.instances[0]!.close();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(FakeSource.instances).toHaveLength(1);
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(FakeSource.instances[0]!.closed).toBe(true);
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(FakeSocket.instances).toHaveLength(2);
  expect(FakeSource.instances).toHaveLength(1);
});

it("suspends in background and offline, resumes with a full read", async () => {
  const { source, refresh, state } = subscribe();
  await vi.advanceTimersByTimeAsync(250);
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(source.closed).toBe(true);
  refresh.mockClear();
  await vi.advanceTimersByTimeAsync(60000);
  expect(refresh).not.toHaveBeenCalled();
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  win.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledOnce();
  expect(refresh).toHaveBeenLastCalledWith({ full: true, changes: [] });
  network.onLine = false;
  win.dispatchEvent(new Event("offline"));
  expect(state).toHaveBeenLastCalledWith("网络已断开");
  refresh.mockClear();
  await vi.advanceTimersByTimeAsync(60000);
  expect(refresh).not.toHaveBeenCalled();
  network.onLine = true;
  win.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledOnce();
});

it("date-panel subscriptions and remounts only initialize the new listener", async () => {
  const { channel, source, refresh, state } = subscribe();
  source.emit("store.changed", { reason: "resync" });
  await vi.advanceTimersByTimeAsync(250);
  refresh.mockClear();
  const panel = vi.fn().mockResolvedValue(undefined);
  const unsubscribe = channel.subscribe(panel, vi.fn());
  await vi.advanceTimersByTimeAsync(0);
  expect(panel).toHaveBeenCalledOnce();
  expect(panel).toHaveBeenLastCalledWith({ full: true, changes: [] });
  expect(refresh).not.toHaveBeenCalled();
  expect(state).toHaveBeenLastCalledWith("已同步");
  unsubscribe();
  cleanups.push(channel.subscribe(panel, vi.fn()));
  await vi.advanceTimersByTimeAsync(0);
  expect(panel).toHaveBeenCalledTimes(2);
  expect(refresh).not.toHaveBeenCalled();
  source.emit("store.changed", { entityType: "business_day_closing", businessDate: "2026-10-01" });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledOnce();
  expect(panel).toHaveBeenCalledTimes(3);
});

it("replaces a silently stalled connection after ten seconds with bounded fallback reads", async () => {
  const { source, refresh, state } = subscribe();
  source.emit("store.changed", { reason: "resync" });
  await vi.advanceTimersByTimeAsync(250);
  expect(state).toHaveBeenLastCalledWith("已同步");
  refresh.mockClear();
  await vi.advanceTimersByTimeAsync(10000);
  expect(source.closed).toBe(true);
  expect(FakeSource.instances).toHaveLength(2);
  expect(refresh).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(30000);
  expect(refresh).toHaveBeenCalledTimes(2);
  const latest = FakeSource.instances.at(-1)!;
  latest.emit("heartbeat");
  refresh.mockClear();
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(2000);
    latest.emit("heartbeat");
  }
  expect(refresh).not.toHaveBeenCalled();
});

it("slows repeated connection failures during hours of idle time and retries quickly after a healthy frame", async () => {
  const failures = setInterval(() => {
    const latest = FakeSource.instances.at(-1);
    if (latest && !latest.closed) latest.onerror?.();
  }, 1_000);
  subscribe();
  vi.advanceTimersByTime(3 * 60 * 60 * 1_000);
  clearInterval(failures);
  // At most one attempt every 30 seconds after the initial retries.
  expect(FakeSource.instances.length).toBeLessThan(380);
  const failed = FakeSource.instances.at(-1)!;
  await vi.advanceTimersByTimeAsync(30_000);
  const recovered = FakeSource.instances.at(-1)!;
  expect(recovered).not.toBe(failed);
  recovered.emit("heartbeat");
  recovered.onerror?.();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(FakeSource.instances.at(-1)).not.toBe(recovered);
});

it("rechecks a stale connection on focus after sleep without reloading a confirmed revision", async () => {
  const { source, refresh } = subscribe();
  source.emit("store.changed", { reason: "resync", revision: 7 });
  await vi.advanceTimersByTimeAsync(0);
  refresh.mockClear();
  win.dispatchEvent(new Event("focus"));
  expect(FakeSource.instances).toHaveLength(1);

  // The wall clock advances while the page's interval callbacks are suspended.
  vi.setSystemTime(Date.now() + 3 * 60 * 60 * 1_000);
  win.dispatchEvent(new Event("focus"));
  const resumed = FakeSource.instances.at(-1)!;
  expect(source.closed).toBe(true);
  expect(resumed.url).toBe("https://fixture.test/events?revision=7");
  resumed.emit("store.synced", { revision: 7 });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).not.toHaveBeenCalled();
});

it("serializes slow reads and keeps a trailing refresh after an intervening write", async () => {
  let release!: () => void;
  const refresh = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValue(undefined);
  const { source, state } = subscribe(refresh);
  source.emit("store.changed", { reason: "resync" });
  await vi.advanceTimersByTimeAsync(250);
  source.emit("store.changed", { entityType: "work_record" });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledOnce();
  expect(state).not.toHaveBeenLastCalledWith("已同步");
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(state).toHaveBeenLastCalledWith("已同步");
});

it("failed REST reads never report synced and retry while heartbeats are healthy", async () => {
  const refresh = vi
    .fn()
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValue(undefined);
  const { source, state } = subscribe(refresh);
  source.emit("store.changed", { reason: "resync" });
  await vi.advanceTimersByTimeAsync(250);
  expect(state).toHaveBeenLastCalledWith("连接中");
  for (let i = 0; i < 15; i++) {
    await vi.advanceTimersByTimeAsync(2000);
    source.emit("heartbeat");
  }
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(state).toHaveBeenLastCalledWith("已同步");
});

it("unknown events and bfcache restoration force full reads; cleanup stops everything", async () => {
  const { source, refresh } = subscribe();
  await vi.advanceTimersByTimeAsync(250);
  source.emit("store.changed", { reason: "resync" });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenLastCalledWith({ full: true, changes: [] });
  win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  expect(source.closed).toBe(true);
  await vi.advanceTimersByTimeAsync(250);
  cleanups.splice(0).forEach((fn) => fn());
  refresh.mockClear();
  await vi.advanceTimersByTimeAsync(60000);
  expect(refresh).not.toHaveBeenCalled();
  expect(FakeSource.instances.every((item) => item.closed)).toBe(true);
});

it("keeps loaded data when a reconnect confirms the revision and reloads when it changed", async () => {
  const { refresh, state } = subscribe(undefined, true);
  const first = FakeSocket.instances[0]!;
  expect(first.url).toBe("wss://fixture.test/events");
  first.emit({ type: "store.changed", data: { reason: "resync", revision: 7 } });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledOnce();
  refresh.mockClear();

  // The server closes every socket after five minutes so the page verifies its session again.
  first.close();
  await vi.advanceTimersByTimeAsync(1_000);
  const second = FakeSocket.instances.at(-1)!;
  expect(second.url).toBe("wss://fixture.test/events?revision=7");
  second.emit({ type: "store.synced", data: { revision: 7 } });
  // Stay connected past the 30-second fallback: nothing reloads while the socket answers.
  for (let elapsed = 0; elapsed < 32_000; elapsed += 4_000) {
    await vi.advanceTimersByTimeAsync(4_000);
    second.emit("pong");
  }
  expect(FakeSocket.instances.at(-1)).toBe(second);
  expect(refresh).not.toHaveBeenCalled();
  expect(state).toHaveBeenLastCalledWith("已同步");

  second.emit({
    type: "store.changed",
    data: { entityType: "work_record", businessDate: "2026-09-17", revision: 8 },
  });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledOnce();
  refresh.mockClear();
  second.close();
  await vi.advanceTimersByTimeAsync(1_000);
  const third = FakeSocket.instances.at(-1)!;
  expect(third.url).toBe("wss://fixture.test/events?revision=8");
  third.emit({ type: "store.changed", data: { reason: "resync", revision: 10 } });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledWith({ full: true, changes: [] });
});

it("reloads after a reconnect to a server that sends no revision confirmation", async () => {
  const { refresh, source } = subscribe();
  source.onopen?.();
  source.emit("store.changed", { reason: "resync", revision: 3 });
  await vi.advanceTimersByTimeAsync(250);
  refresh.mockClear();
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  const resumed = FakeSource.instances.at(-1)!;
  expect(resumed.url).toBe("https://fixture.test/events?revision=3");
  resumed.onopen?.();
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).not.toHaveBeenCalled();
  resumed.emit("heartbeat");
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledWith({ full: true, changes: [] });
});

it("runs a change queued just before the page was hidden once a reconnect confirms the revision", async () => {
  const { refresh, state } = subscribe(undefined, true);
  FakeSocket.instances[0]!.emit({ type: "store.changed", data: { reason: "resync", revision: 7 } });
  await vi.advanceTimersByTimeAsync(100);
  refresh.mockClear();
  const first = FakeSocket.instances[0]!;
  // Inside the window that the resync read opened, so this change waits for the window's end.
  first.emit({
    type: "store.changed",
    data: { entityType: "work_record", businessDate: "2026-09-17", revision: 8 },
  });
  // Hidden inside the 250 ms coalescing window, before the change was read.
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(refresh).not.toHaveBeenCalled();
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  const second = FakeSocket.instances.at(-1)!;
  expect(second.url).toBe("wss://fixture.test/events?revision=8");
  second.emit({ type: "store.synced", data: { revision: 8 } });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledWith({
    full: false,
    changes: [{ entityType: "work_record", businessDate: "2026-09-17", revision: 8 }],
  });
  expect(state).toHaveBeenLastCalledWith("已同步");
});

it("reconnects a dropped SSE stream with the latest revision instead of the URL it opened with", async () => {
  const { refresh, source } = subscribe();
  source.emit("store.changed", { reason: "resync", revision: 3 });
  await vi.advanceTimersByTimeAsync(250);
  source.emit("store.changed", {
    entityType: "work_record",
    businessDate: "2026-09-17",
    revision: 4,
  });
  await vi.advanceTimersByTimeAsync(250);
  refresh.mockClear();
  // The server ends the stream after five minutes.
  source.onerror?.();
  expect(source.closed).toBe(true);
  await vi.advanceTimersByTimeAsync(1_000);
  const next = FakeSource.instances.at(-1)!;
  expect(next).not.toBe(source);
  expect(next.url).toBe("https://fixture.test/events?revision=4");
  next.emit("store.synced", { revision: 4 });
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).not.toHaveBeenCalled();
});

it("waits for the server's first frame before the initial read and reads exactly once after it", async () => {
  const { source, refresh, state } = subscribe();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(refresh).not.toHaveBeenCalled();
  expect(state).toHaveBeenLastCalledWith("连接中");
  source.emit("store.changed", { reason: "resync", revision: 2 });
  await vi.advanceTimersByTimeAsync(0);
  expect(refresh).toHaveBeenCalledOnce();
  expect(refresh).toHaveBeenLastCalledWith({ full: true, changes: [] });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(refresh).toHaveBeenCalledOnce();
  expect(state).toHaveBeenLastCalledWith("已同步");
});

it("still reads when the first connection never answers or fails", async () => {
  const silent = subscribe();
  await vi.advanceTimersByTimeAsync(9_000);
  expect(silent.refresh).not.toHaveBeenCalled();
  // The ten-second stall check replaces the silent connection and reads.
  await vi.advanceTimersByTimeAsync(1_000);
  expect(silent.source.closed).toBe(true);
  expect(silent.refresh).toHaveBeenCalledOnce();
  cleanups.splice(0).forEach((fn) => fn());

  const failing = subscribe();
  failing.source.onerror?.();
  await vi.advanceTimersByTimeAsync(0);
  expect(failing.refresh).toHaveBeenCalledOnce();
  expect(failing.refresh).toHaveBeenLastCalledWith({ full: true, changes: [] });
});

it("does not seed a client resync for a listener that made its own first read", async () => {
  const selfLoaded = vi.fn().mockResolvedValue(undefined);
  const selfState = vi.fn();
  const channel = createStoreChannel("/events");
  cleanups.push(channel.subscribe(selfLoaded, selfState, { initialRead: false }));
  const source = FakeSource.instances.at(-1)!;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(selfLoaded).not.toHaveBeenCalled();
  // Without a baseline the server's opening resync still reaches it: the page's own read may predate the head the server read.
  source.emit("store.changed", { reason: "resync", revision: 1 });
  await vi.advanceTimersByTimeAsync(0);
  expect(selfLoaded).toHaveBeenCalledOnce();
  expect(selfState).toHaveBeenLastCalledWith("已同步");
  await vi.advanceTimersByTimeAsync(250);

  // A later opted-out subscriber is not drained at subscription but receives every later change.
  const panel = vi.fn().mockResolvedValue(undefined);
  const panelState = vi.fn();
  cleanups.push(channel.subscribe(panel, panelState, { initialRead: false }));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(panel).not.toHaveBeenCalled();
  expect(panelState).toHaveBeenLastCalledWith("已同步");
  source.emit("store.changed", {
    entityType: "lost_customer",
    businessDate: "2026-09-17",
    revision: 2,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(panel).toHaveBeenCalledWith({
    full: false,
    changes: [{ entityType: "lost_customer", businessDate: "2026-09-17", revision: 2 }],
  });

  // Connection loss, the reconnect's verdict and the fallback still apply to it.
  panel.mockClear();
  source.onerror?.();
  await vi.advanceTimersByTimeAsync(1_000);
  const next = FakeSource.instances.at(-1)!;
  expect(next.url).toBe("https://fixture.test/events?revision=2");
  next.emit("store.changed", { reason: "resync", revision: 5 });
  await vi.advanceTimersByTimeAsync(250);
  expect(panel).toHaveBeenCalledWith({ full: true, changes: [] });
});

it("reads the first change after a quiet window at once and starts at most one read per window", async () => {
  const { source, refresh } = subscribe();
  source.emit("store.changed", { reason: "resync", revision: 1 });
  await vi.advanceTimersByTimeAsync(1_000);
  refresh.mockClear();
  source.emit("store.changed", { entityType: "shift", businessDate: "2026-09-17", revision: 2 });
  expect(refresh).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(100);
  source.emit("store.changed", { entityType: "shift", businessDate: "2026-09-17", revision: 3 });
  await vi.advanceTimersByTimeAsync(100);
  expect(refresh).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(50);
  expect(refresh).toHaveBeenCalledTimes(2);
  // The trailing read opened a new window.
  source.emit("store.changed", { entityType: "shift", businessDate: "2026-09-17", revision: 4 });
  await vi.advanceTimersByTimeAsync(0);
  expect(refresh).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(250);
  expect(refresh).toHaveBeenCalledTimes(3);
});

it("does not treat a read that is still running as failed: no 30-second fallback resync for it", async () => {
  // A board read on a phone (including the wait behind the save's own read) takes well over the one-second tick.
  const page = vi.fn(
    (_change: { full: boolean }) => new Promise<void>((resolve) => setTimeout(resolve, 400)),
  );
  const lost = vi.fn().mockResolvedValue(undefined);
  const channel = createStoreChannel("/events", true);
  cleanups.push(channel.subscribe(page, vi.fn(), { initialRead: false }));
  cleanups.push(channel.subscribe(lost, vi.fn(), { initialRead: false }));
  const socket = FakeSocket.instances[0]!;
  socket.emit({ type: "store.changed", data: { reason: "resync", revision: 10 } });
  await vi.advanceTimersByTimeAsync(1_000);
  page.mockClear();
  lost.mockClear();
  for (let i = 0; i < 40; i++) {
    socket.emit("pong");
    await vi.advanceTimersByTimeAsync(1_000);
  }
  // More than 30 s after the last fallback mark, a change whose read spans the next tick.
  await vi.advanceTimersByTimeAsync(800);
  socket.emit("pong");
  socket.emit({
    type: "store.changed",
    data: { entityType: "work_record", businessDate: "2026-12-17", revision: 11 },
  });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(page.mock.calls.map(([change]) => change.full)).toEqual([false]);
  expect(lost.mock.calls.map(([change]) => (change as { full: boolean }).full)).toEqual([false]);
});

it("still runs the 30-second fallback for a listener whose last read failed while the socket stays healthy", async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  const channel = createStoreChannel("/events", true);
  cleanups.push(channel.subscribe(refresh, vi.fn(), { initialRead: false }));
  const socket = FakeSocket.instances[0]!;
  socket.emit({ type: "store.changed", data: { reason: "resync", revision: 10 } });
  await vi.advanceTimersByTimeAsync(1_000);
  refresh.mockClear().mockRejectedValueOnce(new Error("offline"));
  socket.emit({
    type: "store.changed",
    data: { entityType: "work_record", businessDate: "2026-12-17", revision: 11 },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(refresh).toHaveBeenCalledOnce();
  for (let i = 0; i < 31; i++) {
    socket.emit("pong");
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenLastCalledWith({ full: true, changes: [] });
});

describe("opening baseline", () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }
  /** The room's verdict on connect: `store.synced` when the known revision is the head, a resync otherwise. */
  function roomAnswer(socket: FakeSocket, head: number) {
    const known = new URL(socket.url).searchParams.get("revision");
    socket.emit(
      known !== null && Number(known) === head
        ? { type: "store.synced", data: { revision: head } }
        : { type: "store.changed", data: { reason: "resync", revision: head } },
    );
  }
  function page(baseline: Promise<number | undefined>) {
    const channel = createStoreChannel("/events", true);
    const refresh = vi.fn().mockResolvedValue(undefined);
    const state = vi.fn();
    cleanups.push(channel.subscribe(refresh, state, { initialRead: false, baseline }));
    return { channel, refresh, state };
  }

  it("connects with the revision the page's first read covers, and an unchanged store is confirmed without a read", async () => {
    const first = deferred<number | undefined>();
    const { channel, refresh, state } = page(first.promise);
    // A list that subscribes while the page's read runs does not connect early.
    const child = vi.fn().mockResolvedValue(undefined);
    cleanups.push(channel.subscribe(child, vi.fn(), { initialRead: false }));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(FakeSocket.instances).toHaveLength(0);
    first.resolve(41);
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.instances[0]!.url).toBe("wss://fixture.test/events?revision=41");
    roomAnswer(FakeSocket.instances[0]!, 41);
    for (let i = 0; i < 35; i++) {
      FakeSocket.instances[0]!.emit("pong");
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(refresh).not.toHaveBeenCalled();
    expect(child).not.toHaveBeenCalled();
    expect(state).toHaveBeenLastCalledWith("已同步");
    FakeSocket.instances[0]!.emit({
      type: "store.changed",
      data: { entityType: "work_record", businessDate: "2026-12-17", revision: 42 },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledWith({
      full: false,
      changes: [{ entityType: "work_record", businessDate: "2026-12-17", revision: 42 }],
    });
  });

  it("never misses a commit made after the page's read: the newer head is answered with a resync", async () => {
    const { refresh } = page(Promise.resolve(41));
    await vi.advanceTimersByTimeAsync(0);
    roomAnswer(FakeSocket.instances[0]!, 42);
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledWith({ full: true, changes: [] });
  });

  it.each([
    ["no revision (the NAS)", () => Promise.resolve(undefined)],
    ["a failed read", () => Promise.reject(new Error("offline"))],
  ])(
    "connects without a revision after %s and reads on the server's resync, as before",
    async (_label, baseline) => {
      const { refresh } = page(baseline());
      await vi.advanceTimersByTimeAsync(0);
      expect(FakeSocket.instances[0]!.url).toBe("wss://fixture.test/events");
      roomAnswer(FakeSocket.instances[0]!, 7);
      await vi.advanceTimersByTimeAsync(0);
      expect(refresh).toHaveBeenCalledWith({ full: true, changes: [] });
    },
  );

  it("connects without a revision once the wait is over, and visibility changes do not connect early", async () => {
    const { refresh } = page(new Promise(() => undefined));
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(9_000);
    expect(FakeSocket.instances).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(FakeSocket.instances[0]!.url).toBe("wss://fixture.test/events");
    roomAnswer(FakeSocket.instances[0]!, 3);
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledWith({ full: true, changes: [] });
  });

  it("still gives a subscriber that wants its own initial read that read while the connection waits", async () => {
    const first = deferred<number | undefined>();
    const { channel } = page(first.promise);
    const panel = vi.fn().mockResolvedValue(undefined);
    cleanups.push(channel.subscribe(panel, vi.fn()));
    await vi.advanceTimersByTimeAsync(0);
    expect(panel).toHaveBeenCalledWith({ full: true, changes: [] });
    expect(FakeSocket.instances).toHaveLength(0);
    first.resolve(3);
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.instances[0]!.url).toBe("wss://fixture.test/events?revision=3");
  });

  it("keeps the baseline for a page that is hidden while it loads, and resyncs if the store changed meanwhile", async () => {
    doc.visibilityState = "hidden";
    const { refresh, state } = page(Promise.resolve(7));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeSocket.instances).toHaveLength(0);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(FakeSocket.instances[0]!.url).toBe("wss://fixture.test/events?revision=7");
    roomAnswer(FakeSocket.instances[0]!, 7);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refresh).not.toHaveBeenCalled();
    expect(state).toHaveBeenLastCalledWith("已同步");
    cleanups.splice(0).forEach((fn) => fn());

    doc.visibilityState = "hidden";
    const changed = page(Promise.resolve(7));
    await vi.advanceTimersByTimeAsync(60_000);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    roomAnswer(FakeSocket.instances.at(-1)!, 9);
    await vi.advanceTimersByTimeAsync(0);
    expect(changed.refresh).toHaveBeenCalledWith({ full: true, changes: [] });
  });

  it("falls back to SSE with the same baseline and is still confirmed", async () => {
    const { refresh } = page(Promise.resolve(41));
    await vi.advanceTimersByTimeAsync(0);
    FakeSocket.instances[0]!.close();
    await vi.advanceTimersByTimeAsync(1_000);
    const sse = FakeSource.instances.at(-1)!;
    expect(sse.url).toBe("https://fixture.test/events?revision=41");
    sse.emit("store.synced", { revision: 41 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("is ignored when the subscriber does not open the channel", async () => {
    const opener = subscribe(undefined, true);
    const socket = FakeSocket.instances[0]!;
    expect(socket.url).toBe("wss://fixture.test/events");
    const late = vi.fn().mockResolvedValue(undefined);
    cleanups.push(
      opener.channel.subscribe(late, vi.fn(), {
        initialRead: false,
        baseline: Promise.resolve(99),
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeSocket.instances).toHaveLength(1);
  });
});
