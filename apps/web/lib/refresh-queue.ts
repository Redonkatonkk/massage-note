/**
 * What one read reports back. `"superseded"` means the read finished but applied nothing because its target changed
 * (for example a newer local write or a date switch invalidated it); its own-read waiters then move to the next read.
 */
export type RefreshOutcome = void | "superseded";

interface Waiter {
  resolve: () => void;
  reject: (error: unknown) => void;
}

/** Serialize refreshes and collapse a burst into one trailing refresh.
 * A notification received during a read must still trigger a later read.
 */
export function createRefreshQueue(refresh: () => Promise<RefreshOutcome>) {
  let pending = false;
  let running: Promise<void> | undefined;
  let disposed = false;
  // Own-read waiters: `queued` wait for the next read to start, `reading` for the read in flight.
  let queued: Waiter[] = [];
  let reading: Waiter[] = [];
  const start = () => {
    pending = true;
    if (!running) {
      running = Promise.resolve().then(async () => {
        try {
          while (pending && !disposed) {
            pending = false;
            reading = queued;
            queued = [];
            let failure: { error: unknown } | undefined;
            let superseded = false;
            try {
              superseded = (await refresh()) === "superseded";
            } catch (error) {
              failure = { error };
            }
            const finished = reading;
            reading = [];
            if (disposed) {
              finished.forEach((waiter) => waiter.resolve());
              if (failure) throw failure.error;
              break;
            }
            if (superseded || (failure && pending)) {
              // This read answered nothing for its callers: the next read, which starts later still, answers them.
              queued = [...finished, ...queued];
              if (finished.length) pending = true;
            } else if (failure) {
              finished.forEach((waiter) => waiter.reject(failure.error));
            } else {
              finished.forEach((waiter) => waiter.resolve());
            }
            // A later request still needs its own read, even if the current one failed.
            if (failure && !pending) throw failure.error;
          }
        } finally {
          running = undefined;
        }
      });
    }
    return running;
  };
  return {
    /** Resolves when the queue drains: after every read requested so far, including trailing ones. */
    request(): Promise<void> {
      if (disposed) return Promise.resolve();
      return start();
    },
    /**
     * Resolves or rejects with the outcome of the first read that starts after this call and applies its result, so
     * a caller does not also wait for trailing reads that later notifications queue behind it. A failed read whose
     * caller already has a trailing read queued reports that read's result instead. Leaving the queue resolves it.
     */
    requestOwn(): Promise<void> {
      if (disposed) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        queued.push({ resolve, reject });
        // The waiter carries this read's error; the drain promise's copy would otherwise be unhandled.
        start().catch(() => undefined);
      });
    },
    /**
     * Resolves, never rejects, once the reads running or queued now (and trailing reads requested meanwhile) have
     * finished; at once when the queue is idle. It requests no read itself.
     */
    settled(): Promise<void> {
      return running
        ? running.then(
            () => undefined,
            () => undefined,
          )
        : Promise.resolve();
    },
    dispose() {
      disposed = true;
      pending = false;
      const waiters = [...reading, ...queued];
      reading = [];
      queued = [];
      waiters.forEach((waiter) => waiter.resolve());
    },
  };
}
