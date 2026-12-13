"use client";

import { useEffect } from "react";
import { useScopedRead } from "./use-scoped-read";
import type { ClosingDeliveryList } from "../lib/types";

// Delivery responses contain employee contact details but no store or date.
export function useClosingDeliveries(storeId: string | undefined, businessDate: string, poll: boolean) {
  const path = storeId && businessDate ? `/stores/${storeId}/closings/${businessDate}/deliveries` : "";
  const { data: list, failed, refresh } = useScopedRead<ClosingDeliveryList>(path, { manual: true });

  useEffect(() => {
    if (!poll || !path) return;
    const timer = window.setInterval(refresh, 15_000);
    return () => window.clearInterval(timer);
  }, [path, poll, refresh]);

  return { list, failed, refresh };
}
