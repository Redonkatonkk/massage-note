"use client";

import { useEffect, useRef, useState } from "react";
import { apiBase } from "./api";
import { isPortfolioDemo } from "./demo-mode";
import {
  createStoreChannel,
  type RealtimeChange,
  type RealtimeState,
  type SubscribeOptions,
} from "./realtime-client";
export type { RealtimeChange, RealtimeState, SubscribeOptions } from "./realtime-client";

const channels = new Map<
  string,
  { channel: ReturnType<typeof createStoreChannel>; subscribers: number }
>();

/**
 * Pass `{ initialRead: false }` when the caller starts its own first read in the same render (declared before this
 * hook), so subscribing does not queue a duplicate client-side resync. Server resync frames, reconnects and the
 * fallback still call `onChange`.
 *
 * Such a caller may also pass `baseline`: a promise, stable per store id, of the store revision its first read covers
 * (see `SubscribeOptions.baseline`). When this hook opens the store's channel, the first connection waits for it and
 * the server answers `store.synced` instead of the opening resync that used to read everything a second time. It is
 * read when the subscription starts and is not an effect dependency, so a new promise never re-subscribes. Only the
 * subscriber that opens the channel is honoured, so any other `initialRead: false` listener of the same page must
 * start its own first read after the opening subscriber's first read applied (the today page's lists live inside the
 * board, which renders only after that read).
 */
export function useStoreRealtime(
  storeId: string | undefined,
  onChange: (change: RealtimeChange) => void | Promise<void>,
  { initialRead = true, baseline }: SubscribeOptions = {},
) {
  const handler = useRef(onChange);
  const baselineRef = useRef(baseline);
  const [state, setState] = useState<RealtimeState>(isPortfolioDemo ? "已同步" : "连接中");
  useEffect(() => {
    handler.current = onChange;
  }, [onChange]);
  // Runs before the subscription effect below, so a store switch subscribes with that store's baseline.
  useEffect(() => {
    baselineRef.current = baseline;
  });
  useEffect(() => {
    if (!storeId || isPortfolioDemo) return;
    let entry = channels.get(storeId);
    if (!entry) {
      entry = {
        channel: createStoreChannel(
          `${apiBase}/stores/${storeId}/events`,
          process.env.NEXT_PUBLIC_REALTIME_WEBSOCKET === "true",
        ),
        subscribers: 0,
      };
      channels.set(storeId, entry);
    }
    entry.subscribers++;
    const unsubscribe = entry.channel.subscribe((change) => handler.current(change), setState, {
      initialRead,
      baseline: baselineRef.current,
    });
    return () => {
      unsubscribe();
      if (--entry.subscribers === 0) channels.delete(storeId);
    };
  }, [storeId, initialRead]);
  return state;
}
