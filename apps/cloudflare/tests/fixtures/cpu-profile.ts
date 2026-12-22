import type { unstable_startWorker } from "wrangler";

// V8 CPU profiling of a workerd isolate over Wrangler's inspector proxy, shared by the CPU budget tests.

export interface ProfileNode {
  id: number;
  callFrame: { functionName: string };
}
export interface Profile {
  nodes: ProfileNode[];
  samples: number[];
  timeDeltas: number[];
}
export type StartedWorker = Awaited<ReturnType<typeof unstable_startWorker>>;
export interface Step {
  name: string;
  request: () => Promise<{ path: string; init?: RequestInit }>;
}

/**
 * CPU milliseconds of each request. `starts` are the request start times in milliseconds after profiling started.
 * A busy sample belongs to the last request that started before it, so work after the response (waitUntil) counts
 * for that request, and leftover isolate start-up work before the first request counts for none. The two clocks
 * differ by the inspector round trip; requests are `gapMs * 2` apart, so a `gapMs / 2` allowance absorbs it.
 */
export function requestMilliseconds(profile: Profile, starts: number[], gapMs: number): number[] {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node.callFrame.functionName]));
  const deltas = [...profile.timeDeltas].sort((a, b) => a - b);
  const typical = deltas[Math.floor(deltas.length / 2)] ?? 50;
  const totals = starts.map(() => 0);
  let time = 0;
  profile.samples.forEach((sample, index) => {
    const delta = profile.timeDeltas[index] ?? 0;
    time += delta;
    if (nodes.get(sample) === "(idle)") return;
    let request = -1;
    while (request + 1 < starts.length && starts[request + 1]! - gapMs / 2 <= time / 1000)
      request += 1;
    // A sample after a pause carries the whole pause; count it as one ordinary interval.
    if (request >= 0) totals[request]! += Math.min(delta, 4 * typical) / 1000;
  });
  return totals;
}

export async function openInspector(url: URL) {
  const address = new URL("/ws", url);
  address.protocol = "ws:";
  // Wrangler's inspector proxy accepts only local origins; Node's WebSocket sends none unless told.
  const Socket = WebSocket as unknown as new (
    url: URL,
    init: { headers: Record<string, string> },
  ) => WebSocket;
  const socket = new Socket(address, { headers: { Origin: "http://localhost" } });
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const pending = new Map<number, (result: unknown) => void>();
  let next = 1;
  socket.onmessage = (event) => {
    // Wrangler's proxy answers commands without a value (Profiler.enable) with the command itself, not an empty result.
    const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown };
    if (message.id !== undefined) pending.get(message.id)?.(message.result);
  };
  return {
    send<T>(method: string, params: object = {}) {
      const id = next++;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out`));
        }, 30_000);
        pending.set(id, (result) => {
          clearTimeout(timer);
          pending.delete(id);
          resolve(result as T);
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close: () => socket.close(),
  };
}
