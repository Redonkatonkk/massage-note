import { afterEach, expect, it, vi } from "vitest";
import { apiRequest } from "./api";

afterEach(() => vi.unstubAllGlobals());

it("重试保留调用方给出的幂等键", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  await apiRequest("/test", { method: "POST", idempotent: true, headers: { "Idempotency-Key": "stable-key" }, body: {} });
  expect(new Headers(fetch.mock.calls[0]![1].headers).get("Idempotency-Key")).toBe("stable-key");
});

function hangingFetch() {
  return vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  }));
}

it("times out an opted-in read so a stalled fetch cannot hold the refresh queue", async () => {
  vi.useFakeTimers();
  try {
    const fetch = hangingFetch();
    vi.stubGlobal("fetch", fetch);
    const read = apiRequest("/stores/s/lost-customers", { timeoutMs: 15_000 });
    const outcome = read.then(() => "resolved", (error: Error) => error.name);
    await vi.advanceTimersByTimeAsync(14_999);
    await Promise.resolve();
    expect(fetch.mock.calls[0]![1].signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBe("RequestTimeoutError");
    await expect(read).rejects.toThrow("网络连接失败，请检查网络后重试");
  } finally { vi.useRealTimers(); }
});

it("never times out a request that did not opt in, such as a write", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  await apiRequest("/test", { method: "POST", idempotent: true, body: {} });
  expect(fetch.mock.calls[0]![1].signal).toBeUndefined();
  expect("timeoutMs" in fetch.mock.calls[0]![1]).toBe(false);
});

it("keeps the caller's abort as an abort and clears the timer after a response", async () => {
  vi.useFakeTimers();
  try {
    const fetch = hangingFetch();
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    const read = apiRequest("/test", { signal: controller.signal, timeoutMs: 15_000 });
    const outcome = read.then(() => "resolved", (error: Error) => error.name);
    controller.abort();
    expect(await outcome).toBe("AbortError");

    const ok = vi.fn().mockResolvedValue(new Response(JSON.stringify([{ id: "a" }]), { status: 200 }));
    vi.stubGlobal("fetch", ok);
    await expect(apiRequest("/test", { timeoutMs: 15_000 })).resolves.toEqual([{ id: "a" }]);
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

it("does not report a body read cut off by the timeout as an empty success", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => Promise.resolve({
      ok: true, status: 200,
      json: () => new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }),
    } as unknown as Response)));
    const read = apiRequest("/test", { timeoutMs: 1_000 });
    const outcome = read.then(value => value, (error: Error) => error.name);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await outcome).toBe("RequestTimeoutError");
  } finally { vi.useRealTimers(); }
});
