"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../lib/api";
import { createRefreshQueue } from "../lib/refresh-queue";

// The path owns the response even when the payload has no store or date fields.
// Background failures keep drafts mounted only when the caller explicitly opts in.
// `timeoutMs` (e.g. `refreshReadTimeoutMs`) lets a stalled read fail so it cannot hold the refresh queue forever.
export function useScopedRead<T>(
  path: string,
  {
    manual = false,
    retainOnError = false,
    timeoutMs,
  }: {
    manual?: boolean;
    retainOnError?: boolean;
    timeoutMs?: number;
  } = {},
) {
  const [result, setResult] = useState<{ path: string; data: T | null; failed: boolean } | null>(
    null,
  );
  const current = useRef<{ path: string; queue: ReturnType<typeof createRefreshQueue> } | null>(
    null,
  );

  useEffect(() => {
    setResult(null);
    if (!path) return;
    const queue = createRefreshQueue(async () => {
      try {
        const data =
          timeoutMs === undefined
            ? await apiRequest<T>(path)
            : await apiRequest<T>(path, { timeoutMs });
        if (current.current?.queue === queue) setResult({ path, data, failed: false });
      } catch {
        if (current.current?.queue !== queue) return;
        setResult((previous) => ({
          path,
          failed: true,
          data: retainOnError && previous?.path === path ? previous.data : null,
        }));
      }
    });
    current.current = { path, queue };
    if (!manual) void queue.request();
    return () => {
      current.current = null;
      queue.dispose();
    };
  }, [path, manual, retainOnError, timeoutMs]);

  const refresh = useCallback(async () => {
    if (current.current?.path === path) await current.current.queue.request();
  }, [path]);

  const scoped = result?.path === path ? result : null;
  return { data: scoped?.data ?? null, failed: scoped?.failed ?? false, refresh };
}
