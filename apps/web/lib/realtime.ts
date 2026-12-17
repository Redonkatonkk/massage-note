"use client";

import { useEffect, useRef, useState } from "react";
import { apiBase } from "./api";
import { isPortfolioDemo } from "./demo-mode";
import { createStoreChannel, type RealtimeChange, type RealtimeState, type SubscribeOptions } from "./realtime-client";
export type { RealtimeChange, RealtimeState, SubscribeOptions } from "./realtime-client";

const channels = new Map<string, { channel: ReturnType<typeof createStoreChannel>; subscribers: number }>();

/**
 * Pass `{ initialRead: false }` when the caller starts its own first read in the same render (declared before this
 * hook), so subscribing does not queue a duplicate client-side resync. Server resync frames, reconnects and the
 * fallback still call `onChange`.
 */
export function useStoreRealtime(
  storeId: string | undefined,
  onChange: (change: RealtimeChange) => void | Promise<void>,
  { initialRead = true }: SubscribeOptions = {},
) {
  const handler = useRef(onChange);
  const [state, setState] = useState<RealtimeState>(isPortfolioDemo ? "已同步" : "连接中");
  useEffect(() => { handler.current = onChange; }, [onChange]);
  useEffect(() => {
    if (!storeId || isPortfolioDemo) return;
    let entry = channels.get(storeId);
    if (!entry) {
      entry = {
        channel: createStoreChannel(`${apiBase}/stores/${storeId}/events`, process.env.NEXT_PUBLIC_REALTIME_WEBSOCKET === "true"),
        subscribers: 0,
      };
      channels.set(storeId, entry);
    }
    entry.subscribers++;
    const unsubscribe = entry.channel.subscribe(change => handler.current(change), setState, { initialRead });
    return () => {
      unsubscribe();
      if (--entry.subscribers === 0) channels.delete(storeId);
    };
  }, [storeId, initialRead]);
  return state;
}
