export interface OpenWorkDatesResponse {
  dates: string[];
  closedDates: Array<{
    date: string;
    discountedFeePerformanceCents: number;
    revenueCents: number;
    ownerIncomeCents?: number;
  }>;
}

/** Page-local memory only: survives board remounts, never persists business data. */
export function createBusinessDateCalendarCache() {
  const entries = new Map<
    string,
    { data?: OpenWorkDatesResponse; request: Promise<OpenWorkDatesResponse> }
  >();
  const keyFor = (storeId: string, month: string) => `${storeId}/${month}`;

  return {
    peek(storeId: string, month: string) {
      return entries.get(keyFor(storeId, month))?.data;
    },
    load(storeId: string, month: string, fetchDates: () => Promise<OpenWorkDatesResponse>) {
      const key = keyFor(storeId, month);
      const cached = entries.get(key);
      if (cached) return cached.request;

      const entry: { data?: OpenWorkDatesResponse; request: Promise<OpenWorkDatesResponse> } = {
        request: Promise.resolve()
          .then(fetchDates)
          .then((data) => {
            // Invalidated requests may finish, but cannot restore old cache entries.
            if (entries.get(key) === entry) entry.data = data;
            return data;
          })
          .catch((error) => {
            if (entries.get(key) === entry) entries.delete(key);
            throw error;
          }),
      };
      entries.set(key, entry);
      if (entries.size > 12) entries.delete(entries.keys().next().value!);
      return entry.request;
    },
    /**
     * Record that `date` now has an open (unclosed) non-placeholder record the viewer can see, without refetching the
     * month. Returns false when the month is cached but still loading: that response may predate the write, so the
     * caller should invalidate instead. A month that is not cached needs nothing; its next read is fresh.
     */
    markOpen(storeId: string, date: string): boolean {
      const key = keyFor(storeId, date.slice(0, 7));
      const entry = entries.get(key);
      if (!entry) return true;
      if (!entry.data) return false;
      const { data } = entry;
      if (data.dates.includes(date) || data.closedDates.some((closed) => closed.date === date))
        return true;
      const next = { ...data, dates: [...data.dates, date].sort() };
      entry.data = next;
      entry.request = Promise.resolve(next);
      return true;
    },
    invalidate() {
      entries.clear();
    },
  };
}

export type BusinessDateCalendarCache = ReturnType<typeof createBusinessDateCalendarCache>;
