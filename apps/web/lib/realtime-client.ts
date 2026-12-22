/**
 * One connection per store per browser page. No account-level deduplication.
 * Each frame from the Worker carries the store's committed revision. Reconnects send the last one seen, and an unchanged
 * store answers `store.synced`, so routine reconnects (the five-minute session check, a page returning to the
 * foreground) keep the page's data instead of reloading it. The first connection sends the revision the first
 * subscriber's own first read covers (`SubscribeOptions.baseline`) when it has one, so a page load whose data is
 * still current is confirmed with `store.synced` instead of being read a second time. A server without revisions (the
 * NAS), or a first connection without a baseline, gets a resync, which reloads as before.
 */
export type RealtimeState = "连接中" | "已同步" | "网络已断开";
/** `revision` is the store revision the server committed this change at (absent on servers that send none). */
export interface StoreChange {
  entityType: string;
  businessDate?: string | null;
  revision?: number;
}
export interface RealtimeChange {
  full: boolean;
  changes: StoreChange[];
}
export const fullResync = (): RealtimeChange => ({ full: true, changes: [] });
export interface SubscribeOptions {
  /**
   * `false` for a listener whose caller already started its own first read when it subscribed. The listener then
   * starts loaded with nothing queued, so the channel does not seed a duplicate client-side resync for it. Server
   * resync frames, `store.synced` mismatches, connection loss, later resumes and the 30-second fallback still reach it.
   */
  initialRead?: boolean;
  /**
   * Honoured for the subscriber that opens the channel: a lower bound of the store revision its own first read
   * reflects (read with, or before, that read's data), or undefined when a response carried none (the NAS, the demo)
   * or the read failed. The first connection waits for it (at most `baselineTimeoutMs`) and sends it as `?revision=`,
   * so an unchanged store answers `store.synced` and nothing is read again; any commit after that read makes the head
   * newer and the server resyncs as before. Without a value the channel connects without a revision, exactly as
   * without this option. Other subscribers that join while it waits still get their own initial read.
   */
  baseline?: Promise<number | undefined> | undefined;
}
/** Reads start at most once per window per channel; the first change after a quiet window is read at once. */
const coalescingWindowMs = 250;
const maxReconnectDelayMs = 30_000;
/** The longest the first connection waits for the opening subscriber's baseline. */
export const baselineTimeoutMs = 10_000;

type Listener = {
  refresh: (change: RealtimeChange) => void | Promise<void>;
  state: (state: RealtimeState) => void;
  pending: RealtimeChange | undefined;
  running: boolean;
  loaded: boolean;
};

export function createStoreChannel(url: string, preferWebSocket = false) {
  const listeners = new Set<Listener>();
  let source: EventSource | WebSocket | undefined;
  let socket: WebSocket | undefined;
  let tryWebSocket = preferWebSocket;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let lastDrainStart = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastMessage = 0;
  let lastPing = 0;
  let lastFallback = 0;
  let reconnectAt = 0;
  let reconnectDelay = 0;
  let healthy = false;
  let degraded = false;
  let generation = 0;
  let revision: number | undefined;
  let awaitingSync = false;
  // Set while the first connection waits for the opening subscriber's baseline.
  let baselineWait: Promise<unknown> | undefined;
  const enabled = () => navigator.onLine && document.visibilityState !== "hidden";
  const publish = () =>
    listeners.forEach((listener) =>
      listener.state(
        !navigator.onLine
          ? "网络已断开"
          : healthy && listener.loaded && !listener.pending
            ? "已同步"
            : "连接中",
      ),
    );

  async function drain(listener: Listener) {
    if (listener.running || !enabled() || !listeners.has(listener)) return;
    listener.running = true;
    try {
      while (listener.pending && enabled() && listeners.has(listener)) {
        const change = listener.pending;
        listener.pending = undefined;
        listener.loaded = false;
        const current = generation;
        try {
          await listener.refresh(change);
          if (current === generation) listener.loaded = true;
        } catch {
          listener.loaded = false;
          // Retry failed REST reads even when SSE itself is still healthy.
        }
        publish();
      }
    } finally {
      listener.running = false;
    }
  }

  function schedule(change: RealtimeChange) {
    for (const listener of listeners) {
      listener.loaded = false;
      listener.pending =
        listener.pending?.full ||
        change.full ||
        (listener.pending?.changes.length ?? 0) + change.changes.length > 100
          ? fullResync()
          : {
              full: false,
              changes: [...(listener.pending?.changes ?? []), ...change.changes],
            };
    }
    publish();
    kick();
  }

  function drainAll() {
    lastDrainStart = Date.now();
    listeners.forEach((listener) => {
      void drain(listener);
    });
  }

  // Drains a queued refresh at once after a quiet window, otherwise when the current window ends (including a window
  // `close()` cancelled). A bounded window cannot be starved by continuous writes, and a read already running keeps
  // collecting later changes into one trailing read per listener.
  function kick() {
    if (debounce || !enabled() || ![...listeners].some((listener) => listener.pending)) return;
    const wait = lastDrainStart + coalescingWindowMs - Date.now();
    if (wait <= 0) {
      drainAll();
      return;
    }
    debounce = setTimeout(() => {
      debounce = undefined;
      drainAll();
    }, wait);
  }

  function close() {
    generation++;
    const previous = source;
    source = undefined;
    socket = undefined;
    previous?.close();
    healthy = false;
    if (debounce) clearTimeout(debounce);
    debounce = undefined;
    publish();
  }

  function connect() {
    if (source || baselineWait || !enabled() || Date.now() < reconnectAt) return;
    lastMessage = Date.now();
    const target = new URL(url, window.location.href);
    if (revision !== undefined) target.searchParams.set("revision", String(revision));
    awaitingSync = revision !== undefined;
    if (tryWebSocket && typeof WebSocket !== "undefined") {
      const address = new URL(target);
      address.protocol = address.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(address.href);
    }
    const ws = socket;
    const sse = ws ? undefined : new EventSource(target.href, { withCredentials: true });
    const connection = ws ?? sse!;
    source = connection;
    let connected = false;
    const received = () => {
      if (source !== connection) return false;
      lastMessage = Date.now();
      healthy = true;
      degraded = false;
      reconnectAt = reconnectDelay = 0;
      connected = true;
      return true;
    };
    // Both servers open every connection without a known revision (or with a stale one) with a resync frame, which
    // schedules the full read.
    const noteRevision = (data: Record<string, unknown> | null) => {
      if (data && typeof data.revision === "number" && Number.isSafeInteger(data.revision))
        revision = data.revision;
    };
    const changeReceived = (data: Record<string, unknown> | null) => {
      if (!received()) return;
      awaitingSync = false;
      noteRevision(data);
      schedule(
        data && typeof data.entityType === "string" && !data.reason
          ? {
              full: false,
              changes: [
                {
                  entityType: data.entityType,
                  businessDate: typeof data.businessDate === "string" ? data.businessDate : null,
                  ...(typeof data.revision === "number" && Number.isSafeInteger(data.revision)
                    ? { revision: data.revision }
                    : {}),
                },
              ],
            }
          : fullResync(),
      );
    };
    const synced = (data: Record<string, unknown> | null) => {
      if (!received()) return;
      // EventSource can reconnect on its own with the URL's older revision; the server confirmed that one.
      const matches = typeof data?.revision === "number" && data.revision === revision;
      noteRevision(data);
      awaitingSync = false;
      // A change queued before the reconnect (its window cancelled by `close()`) still runs.
      if (matches) {
        publish();
        kick();
      } else schedule(fullResync());
    };
    const heartbeat = () => {
      if (!received()) return;
      // A reconnect answered without a revision frame first comes from a server that cannot confirm the data is current.
      if (awaitingSync) {
        awaitingSync = false;
        schedule(fullResync());
      }
      publish();
    };
    connection.onerror = () => {
      if (source !== connection || !sse) return;
      // EventSource would reconnect by itself with the URL's original revision and get a needless resync after the
      // server's five-minute close. WebSocket handles loss in its close event.
      close();
      connectionLost();
    };
    if (ws) {
      ws.onclose = () => {
        if (source !== ws) return;
        source = undefined;
        socket = undefined;
        connectionLost(!connected);
      };
      ws.onmessage = (event) => {
        if (event.data === "pong") {
          heartbeat();
          return;
        }
        try {
          const frame = JSON.parse(event.data as string) as {
            type: string;
            data: Record<string, unknown>;
          };
          if (frame.type === "store.changed") changeReceived(frame.data);
          if (frame.type === "store.synced") synced(frame.data);
          if (frame.type === "session.ended" && source === ws) {
            close();
            connectionLost();
          }
        } catch {
          changeReceived(null);
        }
      };
    }
    sse?.addEventListener("heartbeat", heartbeat);
    sse?.addEventListener("store.changed", (event) => {
      try {
        changeReceived(JSON.parse((event as MessageEvent<string>).data));
      } catch {
        changeReceived(null);
      }
    });
    sse?.addEventListener("store.synced", (event) => {
      try {
        synced(JSON.parse((event as MessageEvent<string>).data));
      } catch {
        synced(null);
      }
    });
  }

  function connectionLost(failedUpgrade = false) {
    healthy = false;
    if (failedUpgrade) tryWebSocket = false;
    // Keep the first reconnect and the switch to SSE fast, including after the routine session check.
    // Only a server frame resets the delay during an outage.
    reconnectAt = failedUpgrade ? 0 : Date.now() + reconnectDelay;
    reconnectDelay = Math.min(maxReconnectDelayMs, Math.max(1_000, reconnectDelay * 2));
    if (!degraded) {
      degraded = true;
      lastFallback = Date.now();
      // With a known revision the reconnect decides whether anything changed; the 30-second fallback still reloads
      // if the connection stays down.
      if (revision === undefined) schedule(fullResync());
    }
    publish();
  }

  // `initial` is the call made by the first subscription (and by the end of its baseline wait). Its listener either
  // queues the first read, and both servers open every connection without a known revision with a resync frame, so
  // that frame (which follows the server's head read) starts the single initial read; or its caller made its own first
  // read, and a baseline covering that read lets the server answer `store.synced` instead. Connection loss, the
  // ten-second stall check and the 30-second fallback still read if no frame ever arrives.
  function resume(initial = false) {
    if (!enabled()) {
      close();
      return;
    }
    // The first connection waits for the baseline; the fallback clock starts now, as for a connect.
    if (!source && baselineWait) {
      lastFallback = Date.now();
      return;
    }
    if (!source) {
      // A page that fell back to SSE after one failed WebSocket tries the socket again when it returns to the foreground.
      tryWebSocket = preferWebSocket;
      reconnectAt = reconnectDelay = 0;
      connect();
      lastFallback = Date.now();
      if (revision !== undefined) kick();
      else if (!initial) schedule(fullResync());
    }
  }
  function waitForBaseline(baseline: Promise<number | undefined>) {
    let expire: ReturnType<typeof setTimeout> | undefined;
    const wait = Promise.race([
      baseline.catch(() => undefined),
      new Promise<undefined>((resolve) => {
        expire = setTimeout(() => resolve(undefined), baselineTimeoutMs);
      }),
    ]);
    baselineWait = wait;
    void wait.then((known) => {
      clearTimeout(expire);
      if (baselineWait !== wait) return;
      baselineWait = undefined;
      // The server confirms this revision with `store.synced` (a match) or answers a newer head with a resync.
      if (
        typeof known === "number" &&
        Number.isSafeInteger(known) &&
        known >= 0 &&
        revision === undefined
      )
        revision = known;
      if (listeners.size) resume(true);
    });
  }
  const resumeListener = () => resume();
  function pageShow(event: PageTransitionEvent) {
    if (event.persisted) {
      close();
      resume();
    }
  }
  function tick() {
    if (!enabled() || baselineWait) return;
    if (!source) connect();
    if (source && Date.now() - lastMessage >= 10_000) {
      const failedUpgrade = socket !== undefined && !healthy;
      close();
      connectionLost(failedUpgrade);
      connect();
    }
    if (socket && socket.readyState === WebSocket.OPEN && Date.now() - lastPing >= 4_000) {
      lastPing = Date.now();
      socket.send("ping");
    }
    // Only a listener whose last read failed (or was cut off) and that has nothing running or about to run: a read that
    // is merely in flight or queued for the coalescing window is not a failure and must not become a full resync.
    if (
      Date.now() - lastFallback >= 30_000 &&
      (!healthy ||
        [...listeners].some(
          (listener) => !listener.loaded && !listener.running && !(listener.pending && debounce),
        ))
    ) {
      lastFallback = Date.now();
      schedule(fullResync());
    }
  }

  return {
    subscribe(
      refresh: Listener["refresh"],
      state: Listener["state"],
      { initialRead = true, baseline }: SubscribeOptions = {},
    ) {
      const listener: Listener = {
        refresh,
        state,
        running: false,
        loaded: !initialRead,
        pending: initialRead ? fullResync() : undefined,
      };
      listeners.add(listener);
      if (listeners.size === 1) {
        window.addEventListener("online", resumeListener);
        window.addEventListener("offline", resumeListener);
        window.addEventListener("pageshow", pageShow);
        window.addEventListener("focus", tick);
        document.addEventListener("visibilitychange", resumeListener);
        timer = setInterval(tick, 1_000);
        if (baseline && revision === undefined) waitForBaseline(baseline);
        resume(true);
      } else if (initialRead) {
        // A remounted date panel needs its own initial read, not a page-wide resync.
        void drain(listener);
      }
      publish();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          baselineWait = undefined;
          close();
          clearInterval(timer);
          window.removeEventListener("online", resumeListener);
          window.removeEventListener("offline", resumeListener);
          window.removeEventListener("pageshow", pageShow);
          window.removeEventListener("focus", tick);
          document.removeEventListener("visibilitychange", resumeListener);
        }
      };
    },
  };
}
