import { describe, expect, it } from "vitest";
import { createRefreshQueue } from "./refresh-queue";

it("collapses bursts, never overlaps reads, and rereads after a mid-flight change", async () => {
  const releases: Array<() => void> = [];
  let calls = 0;
  const queue = createRefreshQueue(() => {
    calls += 1;
    return new Promise<void>((resolve) => releases.push(resolve));
  });
  const first = queue.request();
  queue.request();
  await Promise.resolve();
  expect(calls).toBe(1);
  for (let i = 0; i < 20; i++) queue.request();
  expect(calls).toBe(1);
  releases.shift()!();
  await Promise.resolve();
  expect(calls).toBe(2);
  releases.shift()!();
  await first;
  expect(calls).toBe(2);
});

it("drops queued work when leaving a store", async () => {
  let release!: () => void;
  let calls = 0;
  const queue = createRefreshQueue(() => {
    calls++;
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  const done = queue.request();
  await Promise.resolve();
  queue.request();
  queue.dispose();
  release();
  await done;
  await queue.request();
  expect(calls).toBe(1);
});

it("allows retry after a failed read", async () => {
  let calls = 0;
  const queue = createRefreshQueue(async () => {
    if (++calls === 1) throw new Error("offline");
  });
  await expect(queue.request()).rejects.toThrow("offline");
  await queue.request();
  expect(calls).toBe(2);
});

it("runs a pending refresh after a failed read and reports the final result", async () => {
  let calls = 0;
  let fail!: (error: Error) => void;
  const queue = createRefreshQueue(async () => {
    if (++calls === 1)
      await new Promise<void>((_, reject) => {
        fail = reject;
      });
  });
  const first = queue.request();
  await Promise.resolve();
  const second = queue.request();
  fail(new Error("interrupted"));
  await Promise.all([first, second]);
  expect(calls).toBe(2);
});

describe("own-read requests", () => {
  function controlledQueue(outcomes: Array<"superseded" | Error | undefined> = []) {
    const releases: Array<() => void> = [];
    let calls = 0;
    const queue = createRefreshQueue(() => {
      const outcome = outcomes[calls++];
      return new Promise<"superseded" | void>((resolve, reject) =>
        releases.push(() => (outcome instanceof Error ? reject(outcome) : resolve(outcome))),
      );
    });
    return { queue, releases, calls: () => calls };
  }
  const settled = async (promise: Promise<unknown>) => {
    let done = false;
    void promise.then(
      () => {
        done = true;
      },
      () => {
        done = true;
      },
    );
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return done;
  };

  it("resolves on the first read that starts after the request, not on trailing reads", async () => {
    const { queue, releases, calls } = controlledQueue();
    const own = queue.requestOwn();
    await Promise.resolve();
    expect(calls()).toBe(1);
    void queue.request(); // A notification during the read queues one trailing read.
    releases.shift()!();
    expect(await settled(own)).toBe(true);
    expect(calls()).toBe(2);
    releases.shift()!();
  });

  it("a request made mid-flight waits for the trailing read, never the read already running", async () => {
    const { queue, releases, calls } = controlledQueue();
    void queue.request();
    await Promise.resolve();
    const own = queue.requestOwn();
    releases.shift()!();
    expect(await settled(own)).toBe(false);
    expect(calls()).toBe(2);
    releases.shift()!();
    expect(await settled(own)).toBe(true);
  });

  it("moves waiters of a superseded read to a later read", async () => {
    const { queue, releases, calls } = controlledQueue(["superseded", undefined]);
    const own = queue.requestOwn();
    await Promise.resolve();
    releases.shift()!();
    expect(await settled(own)).toBe(false);
    expect(calls()).toBe(2);
    releases.shift()!();
    expect(await settled(own)).toBe(true);
  });

  it("rejects only with its own read's error, and reports a trailing read when one is queued", async () => {
    const failing = controlledQueue([new Error("offline")]);
    const own = failing.queue.requestOwn();
    await Promise.resolve();
    failing.releases.shift()!();
    await expect(own).rejects.toThrow("offline");

    const recovering = controlledQueue([new Error("interrupted"), undefined]);
    const first = recovering.queue.requestOwn();
    await Promise.resolve();
    const second = recovering.queue.requestOwn();
    recovering.releases.shift()!();
    expect(await settled(first)).toBe(false);
    recovering.releases.shift()!();
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    expect(recovering.calls()).toBe(2);
  });

  it("settles outstanding waiters when the queue is disposed", async () => {
    const { queue, calls } = controlledQueue();
    const running = queue.requestOwn();
    await Promise.resolve();
    const queuedBehind = queue.requestOwn();
    queue.dispose();
    await expect(Promise.all([running, queuedBehind])).resolves.toEqual([undefined, undefined]);
    await queue.requestOwn();
    expect(calls()).toBe(1);
  });

  it("applies results in request order: reads never overlap", async () => {
    let active = 0,
      maxActive = 0;
    const applied: number[] = [];
    let sequence = 0;
    const queue = createRefreshQueue(async () => {
      const id = ++sequence;
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5 - id));
      applied.push(id);
      active--;
    });
    await Promise.all([
      queue.requestOwn(),
      queue.requestOwn(),
      queue.request(),
      queue.requestOwn(),
    ]);
    expect(maxActive).toBe(1);
    expect(applied).toEqual([...applied].sort());
  });
});

it("settled() waits for the reads in flight, including trailing ones, never rejects and requests nothing", async () => {
  const releases: Array<(failure?: Error) => void> = [];
  let calls = 0;
  const queue = createRefreshQueue(() => {
    calls += 1;
    return new Promise<void>((resolve, reject) =>
      releases.push((failure) => (failure ? reject(failure) : resolve())),
    );
  });
  await queue.settled();
  expect(calls).toBe(0);
  queue.request().catch(() => undefined);
  await Promise.resolve();
  queue.request().catch(() => undefined);
  let settled = false;
  void queue.settled().then(() => {
    settled = true;
  });
  releases.shift()!(new Error("offline"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(settled).toBe(false);
  expect(calls).toBe(2);
  releases.shift()!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(settled).toBe(true);
  expect(calls).toBe(2);
});
