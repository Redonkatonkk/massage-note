"use client";

import { useEffect } from "react";
import { useScopedRead } from "./use-scoped-read";
import { refreshReadTimeoutMs } from "../lib/api";
import { messagesPollInterval } from "../lib/messages-delivery";
import { useStoreRealtime } from "../lib/realtime";
import { setVisibleInterval } from "../lib/visible-interval";
import type { ClosingDeliveryList } from "../lib/types";

// Delivery responses contain employee contact details but no store or date.
// Polls only while a task is in flight or awaiting its first-hour receipt; an open board otherwise read the queue
// every 15 seconds all day. Delivery events re-read only this list: the board no longer reloads for them. The caller
// re-reads it on full resyncs and closing changes (not on every board refresh, which cannot change the queue).
export function useClosingDeliveries(
  storeId: string | undefined,
  businessDate: string,
  poll: boolean,
) {
  const path =
    storeId && businessDate ? `/stores/${storeId}/closings/${businessDate}/deliveries` : "";
  const {
    data: list,
    failed,
    refresh,
  } = useScopedRead<ClosingDeliveryList>(path, { manual: true, timeoutMs: refreshReadTimeoutMs });
  const interval =
    poll && path && list ? messagesPollInterval(list.deliveries ?? [], 15_000) : null;

  useStoreRealtime(path ? storeId : undefined, async (change) => {
    if (
      !change.full &&
      change.changes.some(
        (item) =>
          item.entityType === "employee_closing_delivery" &&
          (!item.businessDate || item.businessDate.slice(0, 10) === businessDate),
      )
    )
      await refresh();
  });

  useEffect(() => {
    if (interval === null) return;
    const timer = setVisibleInterval(() => void refresh(), interval);
    return () => window.clearInterval(timer);
  }, [interval, refresh]);

  return { list, failed, refresh };
}
