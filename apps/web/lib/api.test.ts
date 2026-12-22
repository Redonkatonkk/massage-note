import { afterEach, expect, it, vi } from "vitest";
import { apiRequest, refreshReadTimeoutMs } from "./api";
import { createRefreshQueue } from "./refresh-queue";
import { loadBoardFor } from "./store-reads";

afterEach(() => vi.unstubAllGlobals());

it("重试保留调用方给出的幂等键", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  await apiRequest("/test", {
    method: "POST",
    idempotent: true,
    headers: { "Idempotency-Key": "stable-key" },
    body: {},
  });
  expect(new Headers(fetch.mock.calls[0]![1].headers).get("Idempotency-Key")).toBe("stable-key");
});

function hangingFetch() {
  return vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      }),
  );
}

it.each(["board read", "weekly dispatch apply"])(
  "unblocks a queued board refresh after a stalled %s",
  async (operation) => {
    vi.useFakeTimers();
    try {
      const fetch = hangingFetch();
      if (operation === "weekly dispatch apply") fetch.mockResolvedValueOnce(new Response("{}"));
      fetch.mockImplementationOnce(hangingFetch());
      fetch.mockResolvedValueOnce(
        new Response('{"rows":[]}', { headers: { "X-Massage-Weekly-Dispatch": "settled" } }),
      );
      vi.stubGlobal("fetch", fetch);
      const readBoard = vi.fn(async () => {
        await loadBoardFor("s", "2026-12-20", true);
      });
      const queue = createRefreshQueue(readBoard);
      const refresh = queue.requestOwn();
      await vi.advanceTimersByTimeAsync(0);
      const stalled = fetch.mock.calls.at(-1)![1];
      const retry = queue.requestOwn();
      await vi.advanceTimersByTimeAsync(refreshReadTimeoutMs);

      expect(stalled.signal?.aborted).toBe(true);
      expect(readBoard).toHaveBeenCalledTimes(2);
      await expect(refresh).resolves.toBeUndefined();
      await expect(retry).resolves.toBeUndefined();
      expect(fetch.mock.calls.at(-1)![1].method).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

it("times out an opted-in read so a stalled fetch cannot hold the refresh queue", async () => {
  vi.useFakeTimers();
  try {
    const fetch = hangingFetch();
    vi.stubGlobal("fetch", fetch);
    const read = apiRequest("/stores/s/lost-customers", { timeoutMs: 15_000 });
    const outcome = read.then(
      () => "resolved",
      (error: Error) => error.name,
    );
    await vi.advanceTimersByTimeAsync(14_999);
    await Promise.resolve();
    expect(fetch.mock.calls[0]![1].signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBe("RequestTimeoutError");
    await expect(read).rejects.toThrow("网络连接失败，请检查网络后重试");
  } finally {
    vi.useRealTimers();
  }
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
    const outcome = read.then(
      () => "resolved",
      (error: Error) => error.name,
    );
    controller.abort();
    expect(await outcome).toBe("AbortError");

    const ok = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify([{ id: "a" }]), { status: 200 }));
    vi.stubGlobal("fetch", ok);
    await expect(apiRequest("/test", { timeoutMs: 15_000 })).resolves.toEqual([{ id: "a" }]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("does not report a body read cut off by the timeout as an empty success", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            new Promise((_resolve, reject) => {
              init.signal?.addEventListener("abort", () =>
                reject(new DOMException("Aborted", "AbortError")),
              );
            }),
        } as unknown as Response),
      ),
    );
    const read = apiRequest("/test", { timeoutMs: 1_000 });
    const outcome = read.then(
      (value) => value,
      (error: Error) => error.name,
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await outcome).toBe("RequestTimeoutError");
  } finally {
    vi.useRealTimers();
  }
});

it("hands the headers of a successful response to an opted-in caller, and never those of an error", async () => {
  const headers = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response("{}", { status: 200, headers: { "X-Massage-Store-Revision": "41" } }),
      ),
  );
  await apiRequest("/stores/s/catalog", { responseHeaders: headers });
  expect(headers.mock.calls[0]![0].get("X-Massage-Store-Revision")).toBe("41");
  expect("responseHeaders" in vi.mocked(fetch).mock.calls[0]![1]!).toBe(false);
  headers.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: "STORE_NOT_FOUND" }), {
        status: 404,
        headers: { "X-Massage-Store-Revision": "41" },
      }),
    ),
  );
  await expect(apiRequest("/stores/s/catalog", { responseHeaders: headers })).rejects.toMatchObject(
    { status: 404 },
  );
  expect(headers).not.toHaveBeenCalled();
});

it("reports the server version of every response, errors included", async () => {
  const versions = await import("./version-reload");
  const note = vi.spyOn(versions, "noteServerVersion");
  try {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("{}", { status: 401, headers: { "X-Massage-Note-Version": "9.9.9" } }),
        ),
    );
    await expect(apiRequest("/me")).rejects.toMatchObject({ status: 401 });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })));
    await apiRequest("/me");
    expect(note.mock.calls).toEqual([["9.9.9"], [null]]);
  } finally {
    note.mockRestore();
  }
});
