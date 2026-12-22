import { localMinuteReader } from "../../api/src/common/local-minute.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { closeDay } from "./closing-write.mts";
import { notifyRealtime } from "./realtime-routes.mts";
import { activeMembership, type StoreScope } from "./store-scope.mts";

const minuteMs = 60_000;
const lookAheadMinutes = 10;
const retryMs = 15_000;
const scheduleKey = "day-closing";
const jobPrefix = "close:";

interface StoreSchedule {
  storeId: string;
  timezone: string;
}

interface ClosingJob extends StoreSchedule {
  date: string;
  startsAt: number;
  retryAt: number | null;
}

const activeClosingOwner = `FROM stores s
  JOIN store_memberships m ON m.id = s.owner_membership_id AND m.store_id = s.id
  JOIN users u ON u.id = m.user_id
  WHERE m.role = 'OWNER' AND ${activeMembership}
    AND EXISTS (SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 1)`;

export function closingJobsForWindow(stores: readonly StoreSchedule[], time: number) {
  const firstMinute = Math.floor(time / minuteMs) * minuteMs;
  const byTimezone = new Map<string, Omit<ClosingJob, keyof StoreSchedule>[]>();
  for (const { timezone } of stores) {
    if (byTimezone.has(timezone)) continue;
    const matches: Omit<ClosingJob, keyof StoreSchedule>[] = [];
    byTimezone.set(timezone, matches);
    try {
      const local = localMinuteReader(timezone);
      for (let i = 0; i < lookAheadMinutes; i += 1) {
        const startsAt = firstMinute + i * minuteMs;
        const { date, time: localTime } = local(new Date(startsAt));
        if (localTime === "23:30") matches.push({ date, startsAt, retryAt: startsAt });
      }
    } catch {
      console.error("Could not schedule day closing for a store timezone");
    }
  }
  return stores.flatMap((store) =>
    (byTimezone.get(store.timezone) ?? []).map((match) => ({ ...store, ...match })),
  );
}

export async function scheduleClosings(namespace: DurableObjectNamespace) {
  const response = await namespace
    .getByName(scheduleKey)
    .fetch("https://closing-scheduler.internal/plan", { method: "POST" });
  if (!response.ok) throw new Error("Day closing schedule was not persisted");
}

async function runClosing(
  database: D1Database,
  job: ClosingJob,
  now: number,
  realtime?: DurableObjectNamespace,
): Promise<boolean> {
  const scope = await database
    .prepare(
      `SELECT s.id AS storeId, s.timezone, s.business_cutoff_local AS businessCutoffLocal,
    m.id, m.role, u.id AS actorId, u.firebase_uid AS firebaseUid ${activeClosingOwner} AND s.id = ? AND s.timezone = ?`,
    )
    .bind(job.storeId, job.timezone)
    .first<StoreScope>();
  if (!scope) return true;
  const context: ApiContext = {
    request: new Request("https://closing-scheduler.internal/close", {
      method: "POST",
      headers: { "Idempotency-Key": `automatic-closing:${job.date}` },
    }),
    requestId: `automatic-closing:${job.storeId}:${job.date}`,
    params: { storeId: job.storeId, businessDate: job.date },
    database,
    sessionCookieName: "massage_note_session",
    deviceTime: { now: new Date(now), timezone: scope.timezone },
  };
  try {
    await closeDay(context, scope, job.date, { force: false }, true);
    if (realtime) await notifyRealtime(realtime, job.storeId);
    return true;
  } catch (error) {
    if (error instanceof ApiHttpError) {
      // Warnings (unpaid work, cash discrepancies) need a person, as on the NAS: retrying them only re-read the whole
      // closing snapshot up to four times a minute.
      if (
        [
          "BUSINESS_DAY_ALREADY_CLOSED",
          "AUTOMATIC_CLOSING_ALREADY_PROCESSED",
          "ACTIVE_MEMBERSHIP_REQUIRED",
          "UPDATE_FENCED",
          "CLOSING_WARNINGS_REQUIRE_FORCE",
        ].includes(error.code)
      )
        return true;
      if (error.code === "SETTLEMENT_DATA_CHANGED") return false;
    }
    throw error;
  }
}

function expiry(job: ClosingJob) {
  return job.startsAt + minuteMs;
}

async function armNext(
  storage: DurableObjectTransaction,
  jobs: ReadonlyMap<string, ClosingJob>,
  now: number,
) {
  let next = Infinity;
  for (const job of jobs.values()) {
    if (job.retryAt !== null && expiry(job) > now) next = Math.min(next, job.retryAt);
  }
  const alarm = await storage.getAlarm();
  if (Number.isFinite(next)) {
    const target = Math.max(now, next);
    if (alarm !== target) await storage.setAlarm(target);
  } else if (alarm !== null) {
    await storage.deleteAlarm();
  }
}

export class ClosingScheduler {
  private processing?: Promise<void>;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: { DB: D1Database; REALTIME?: DurableObjectNamespace },
  ) {}

  protected now() {
    return Date.now();
  }

  async fetch(request: Request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/plan")
      return new Response(null, { status: 404 });
    const stores = await this.env.DB.prepare(
      `SELECT s.id AS storeId, s.timezone ${activeClosingOwner}`,
    ).all<StoreSchedule>();
    const now = this.now();
    const jobs = closingJobsForWindow(stores.results, now);
    await this.state.storage.transaction(async (storage) => {
      const current = await storage.list<ClosingJob>({ prefix: jobPrefix });
      for (const [key, job] of current) {
        if (expiry(job) <= now) {
          await storage.delete(key);
          current.delete(key);
        }
      }
      for (const job of jobs) {
        const key = `${jobPrefix}${job.startsAt}:${job.storeId}`;
        const old = current.get(key);
        if (old && old.timezone === job.timezone && old.date === job.date) continue;
        await storage.put(key, job);
        current.set(key, job);
      }
      await armNext(storage, current, now);
    });
    return new Response(null, { status: 204 });
  }

  alarm() {
    this.processing ??= this.drain().finally(() => {
      delete this.processing;
    });
    return this.processing;
  }

  private async drain() {
    const now = this.now();
    const scheduled = await this.state.storage.list<ClosingJob>({ prefix: jobPrefix });
    const due = [...scheduled].filter(
      ([, job]) => job.retryAt !== null && job.retryAt <= now && expiry(job) > now,
    );
    const results = new Map<string, ClosingJob>();
    // Bound parallel D1 calls without allowing one store failure to stop the others.
    for (let i = 0; i < due.length; i += 8) {
      await Promise.all(
        due.slice(i, i + 8).map(async ([key, job]) => {
          let done = false;
          try {
            const startedAt = this.now();
            done =
              startedAt >= expiry(job) ||
              (await runClosing(this.env.DB, job, startedAt, this.env.REALTIME));
          } catch {
            console.error(`Automatic closing failed for store ${job.storeId}`);
          }
          const next = this.now() + retryMs;
          results.set(key, { ...job, retryAt: done || next >= expiry(job) ? null : next });
        }),
      );
    }
    await this.state.storage.transaction(async (storage) => {
      const current = await storage.list<ClosingJob>({ prefix: jobPrefix });
      for (const [key, updated] of results) {
        const job = current.get(key);
        if (job?.timezone !== updated.timezone || job.date !== updated.date) continue;
        await storage.put(key, updated);
        current.set(key, updated);
      }
      await armNext(storage, current, this.now());
    });
  }
}
