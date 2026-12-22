import { dispatchSmsText } from "../../api/src/boards/dispatch-sms-text.ts";
import {
  dispatchSmsClock,
  nextDispatchDate,
  upcomingDispatchDates,
} from "../../api/src/common/dispatch-sms-time.ts";
import { localMinuteReader } from "../../api/src/common/local-minute.ts";
import { selectedDispatchRule } from "../../api/src/stores/dispatch-rules.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { boardRowOrder } from "./board-d1.mts";
import { notUndone, rankingVersion, requireRankingVersion } from "./dispatch-ranking.mts";
import { epochPrecondition, writeEpoch } from "./identity-d1.mts";
import { notifyRealtime } from "./realtime-routes.mts";
import { assertOneChanged, writeAsStoreMember } from "./store-command.mts";
import { assertStoreScope, type StoreScope } from "./store-scope.mts";
import { prepareWeeklyDispatch } from "./weekly-dispatch-apply.mts";

const minute = 60_000;
const retryDelay = 15_000;
const lookAhead = 10;
const prefix = "dispatch:";
const upcomingPrefix = "upcoming:";
const active = `FROM stores s JOIN dispatch_sms_settings cfg ON cfg.store_id = s.id
  WHERE s.status = 'ACTIVE' AND s.deleted_at IS NULL AND s.automatic_dispatch_enabled = 1
    AND cfg.enabled = 1 AND cfg.start_on_date IS NOT NULL AND cfg.phone_e164 IS NOT NULL`;

export interface DispatchSchedule {
  storeId: string;
  timezone: string;
  sendTime: string;
  startOn: string;
  rule: string | null;
  epoch?: number;
}

interface DispatchJob extends DispatchSchedule {
  sendingDate: string;
  targetDate: string;
  startsAt: number;
  expiresAt: number;
  retryAt: number | null;
}

interface DispatchStore extends DispatchSchedule {
  phone: string;
  version: number;
  cutoff: string;
  ownerMembershipId: string | null;
  ownerId: string | null;
  ownerUid: string | null;
}
type Row = Record<string, unknown>;

const fields = `s.id AS storeId, s.timezone, cfg.send_time_local AS sendTime, cfg.start_on_date AS startOn, s.dispatch_rule_id AS rule`;

function activeRule(
  schedule: Pick<DispatchSchedule, "storeId" | "rule">,
  legacy: string | undefined,
) {
  return selectedDispatchRule(
    { id: schedule.storeId, automaticDispatchEnabled: true, dispatchRuleId: schedule.rule },
    legacy ?? "",
  );
}

function localDayEnd(read: ReturnType<typeof localMinuteReader>, start: number, date: string) {
  let before = 0;
  let after = 27 * 60;
  while (after - before > 1) {
    const probe = Math.floor((after + before) / 2);
    if (read(new Date(start + probe * minute)).date === date) before = probe;
    else after = probe;
  }
  return start + after * minute;
}

export function dispatchJobsForWindow(stores: readonly DispatchSchedule[], time: number) {
  const anchor = Math.floor(time / minute) * minute;
  const byTimezone = new Map<
    string,
    {
      read: ReturnType<typeof localMinuteReader>;
      minutes: ReturnType<ReturnType<typeof localMinuteReader>>[];
    }
  >();
  const deadlines = new Map<string, number>();
  return stores.flatMap((store) => {
    let zone = byTimezone.get(store.timezone);
    if (!zone) {
      const read = localMinuteReader(store.timezone);
      zone = {
        read,
        minutes: Array.from({ length: lookAhead }, (_, i) => read(new Date(anchor + i * minute))),
      };
      byTimezone.set(store.timezone, zone);
    }
    const seen = new Set<string>();
    const jobs: DispatchJob[] = [];
    for (const [offset, point] of zone.minutes.entries()) {
      if (seen.has(point.date) || point.date < store.startOn || point.time < store.sendTime)
        continue;
      seen.add(point.date);
      const startsAt = anchor + offset * minute;
      const deadline = `${store.timezone}:${point.date}`;
      const expiresAt = deadlines.get(deadline) ?? localDayEnd(zone.read, startsAt, point.date);
      deadlines.set(deadline, expiresAt);
      jobs.push({
        ...store,
        sendingDate: point.date,
        targetDate: nextDispatchDate(point.date),
        startsAt,
        expiresAt,
        retryAt: startsAt,
      });
    }
    return jobs;
  });
}

async function expireJobs(database: D1Database, stores: readonly DispatchSchedule[], time: number) {
  if (!stores.length) return;
  const dates = new Map<string, string>();
  const activeStores = stores.map((store) => {
    const target =
      dates.get(store.timezone) ?? dispatchSmsClock(new Date(time), store.timezone).targetDate;
    dates.set(store.timezone, target);
    return { id: store.storeId, timezone: store.timezone, target };
  });
  const epoch = await writeEpoch(database);
  await database.batch([
    epochPrecondition(database, epoch),
    database
      .prepare(
        `WITH active_jobs(store, timezone, target) AS (
      SELECT json_extract(value, '$.id'), json_extract(value, '$.timezone'), json_extract(value, '$.target') FROM json_each(?)
    )
    UPDATE dispatch_sms_deliveries AS d SET status = 'CANCELLED', last_error_code = 'EXPIRED', lease_token = NULL,
      lease_expires_at = NULL, updated_at = ?
    FROM active_jobs j JOIN stores s ON s.id = j.store AND s.timezone = j.timezone
      JOIN dispatch_sms_settings cfg ON cfg.store_id = s.id AND cfg.enabled = 1
    WHERE d.store_id = j.store AND s.status = 'ACTIVE' AND s.deleted_at IS NULL AND s.automatic_dispatch_enabled = 1
      AND d.target_date < j.target AND d.dispatch_started_at IS NULL AND d.status IN ('QUEUED', 'CLAIMED')`,
      )
      .bind(JSON.stringify(activeStores), new Date(time).toISOString()),
  ]);
}

export async function scheduleDispatchSms(namespace: DurableObjectNamespace) {
  const response = await namespace
    .getByName("dispatch-sms")
    .fetch("https://dispatch-scheduler.internal/plan", { method: "POST" });
  if (!response.ok) throw new Error("Dispatch SMS schedule was not persisted");
}

interface UpcomingStore {
  storeId: string;
  dates: string[];
  signature: string;
}

const internalPost = (namespace: DurableObjectNamespace, path: string, body?: object) =>
  namespace.getByName("dispatch-sms").fetch(`https://dispatch-scheduler.internal${path}`, {
    method: "POST",
    ...(body && { body: JSON.stringify(body) }),
  });

/**
 * Keeps the next three days' boards generated for every store with daily opening order. Each day is its own Durable
 * Object request, so one invocation never ranks more than one board. A store is marked prepared only after all its days
 * succeeded; otherwise the next Cron run tries again.
 */
export async function prepareUpcomingDispatch(namespace: DurableObjectNamespace) {
  const response = await internalPost(namespace, "/upcoming");
  if (!response.ok) throw new Error("Upcoming dispatch days were not listed");
  for (const { storeId, dates, signature } of await response.json<UpcomingStore[]>()) {
    let ready = true;
    for (const date of dates) {
      ready = (await internalPost(namespace, "/upcoming/day", { storeId, date })).ok;
      // A later day ranks from this one, so do not build on a day that was not generated.
      if (!ready) break;
    }
    if (ready) await internalPost(namespace, "/upcoming/done", { storeId, signature });
  }
}

type OwnedStore = Pick<
  DispatchStore,
  | "storeId"
  | "timezone"
  | "rule"
  | "cutoff"
  | "version"
  | "ownerMembershipId"
  | "ownerId"
  | "ownerUid"
>;

const upcomingStores = `SELECT s.id AS storeId, s.timezone, s.dispatch_rule_id AS rule, s.version, s.business_cutoff_local AS cutoff,
    member.id AS ownerMembershipId, account.id AS ownerId, account.firebase_uid AS ownerUid,
    COALESCE((SELECT version FROM store_ranking_versions WHERE store_id = s.id), 0) AS rankingVersion
  FROM stores s
    JOIN store_memberships member ON member.id = s.owner_membership_id AND member.store_id = s.id
      AND member.role = 'OWNER' AND member.status = 'ACTIVE' AND member.deleted_at IS NULL
    JOIN users account ON account.id = member.user_id AND account.status = 'ACTIVE'
  WHERE s.status = 'ACTIVE' AND s.deleted_at IS NULL AND s.automatic_dispatch_enabled = 1
    AND s.weekly_dispatch_effective_from IS NOT NULL
    AND EXISTS (SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 1)`;

async function prepareUpcomingDay(
  database: D1Database,
  store: OwnedStore,
  date: string,
  time: number,
  legacy: string | undefined,
  realtime?: DurableObjectNamespace,
) {
  const scope = registeredOwner(store)!;
  const context: ApiContext = {
    request: new Request("https://dispatch-scheduler.internal/prepare"),
    requestId: `dispatch-upcoming:${store.storeId}:${date}`,
    database,
    params: { storeId: store.storeId, businessDate: date },
    dispatchRotationStoreId: legacy,
    sessionCookieName: "massage_note_session",
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    const plan = await prepareWeeklyDispatch(
      context,
      scope,
      date,
      new Date(time).toISOString(),
      true,
      true,
    );
    if (!plan.statements.length) return true;
    if (await writeAsStoreMember(database, scope, plan.epoch!, plan.statements)) {
      if (realtime) await notifyRealtime(realtime, store.storeId);
      return true;
    }
  }
  return false;
}

function registeredOwner(store: Omit<OwnedStore, "rule" | "version">): StoreScope | null {
  if (!store.ownerMembershipId || !store.ownerId || !store.ownerUid) return null;
  return {
    id: store.ownerMembershipId,
    role: "OWNER",
    storeId: store.storeId,
    timezone: store.timezone,
    businessCutoffLocal: store.cutoff,
    actorId: store.ownerId,
    firebaseUid: store.ownerUid,
  };
}

// done: the delivery exists; retry: a concurrent change raced us; drop: writes are fenced or the store is not eligible right now,
// so forget the job and let the next plan recreate it once the store is eligible and writes are open.
type DispatchOutcome = "done" | "retry" | "drop";

async function runDispatchSms(
  database: D1Database,
  job: DispatchJob,
  time: number,
  legacy: string | undefined,
  realtime?: DurableObjectNamespace,
): Promise<DispatchOutcome> {
  const now = new Date(time);
  const timestamp = now.toISOString();
  const [configs, existing, boards, attendance, orders, revision] = await database.batch<Row>([
    database
      .prepare(
        `SELECT ${fields}, cfg.phone_e164 AS phone, s.version, s.business_cutoff_local AS cutoff,
      CASE WHEN member.id IS NOT NULL AND account.id IS NOT NULL THEN member.id ELSE NULL END AS ownerMembershipId,
      account.id AS ownerId, account.firebase_uid AS ownerUid
      FROM stores s JOIN dispatch_sms_settings cfg ON cfg.store_id = s.id
      LEFT JOIN store_memberships member ON member.id = s.owner_membership_id AND member.store_id = s.id
        AND member.role = 'OWNER' AND member.status = 'ACTIVE' AND member.deleted_at IS NULL
      LEFT JOIN users account ON account.id = member.user_id AND account.status = 'ACTIVE'
      WHERE s.id = ? AND s.status = 'ACTIVE' AND s.deleted_at IS NULL AND s.automatic_dispatch_enabled = 1
        AND cfg.enabled = 1 AND cfg.start_on_date IS NOT NULL AND cfg.phone_e164 IS NOT NULL`,
      )
      .bind(job.storeId),
    database
      .prepare("SELECT id FROM dispatch_sms_deliveries WHERE store_id = ? AND target_date = ?")
      .bind(job.storeId, job.targetDate),
    database
      .prepare(
        "SELECT id, ranked_at, ranking_pending FROM daily_boards WHERE store_id = ? AND business_date = ?",
      )
      .bind(job.storeId, job.targetDate),
    database
      .prepare(
        `SELECT m.display_name FROM daily_boards b JOIN daily_employee_rows r ON r.board_id = b.id AND r.store_id = b.store_id
      JOIN store_memberships m ON m.id = r.membership_id AND m.store_id = b.store_id
      WHERE b.store_id = ? AND b.business_date = ? AND r.is_hidden = 0 ORDER BY ${boardRowOrder}`,
      )
      .bind(job.storeId, job.targetDate),
    database
      .prepare(
        `SELECT a.action FROM audit_logs a WHERE a.store_id = ? AND a.business_date = ?
      AND a.entity_type = 'daily_board' AND a.action IN ('board.rows_ranked', 'board.rows_reordered') AND ${notUndone}
      AND a.entity_id = (SELECT id FROM daily_boards WHERE store_id = ? AND business_date = ?)
      AND json_type(a.after_json, '$.version') = 'integer'
      ORDER BY CAST(json_extract(a.after_json, '$.version') AS INTEGER) DESC, a.id DESC LIMIT 1`,
      )
      .bind(job.storeId, job.targetDate, job.storeId, job.targetDate),
    rankingVersion(database, job.storeId),
  ]);
  if (existing?.results.length) return "done";
  const config = configs?.results[0] as DispatchStore | undefined;
  if (!config || !activeRule(config, legacy) || config.timezone !== job.timezone) return "drop";
  const clock = dispatchSmsClock(now, config.timezone);
  if (
    clock.targetDate !== job.targetDate ||
    clock.date < config.startOn ||
    clock.time < config.sendTime
  )
    return "drop";
  const scope = registeredOwner(config);
  const context: ApiContext = {
    request: new Request("https://dispatch-scheduler.internal/prepare"),
    requestId: `dispatch-sms:${job.storeId}:${job.targetDate}`,
    database,
    params: { storeId: job.storeId, businessDate: job.targetDate },
    dispatchRotationStoreId: legacy,
    sessionCookieName: "massage_note_session",
  };
  const epoch = await writeEpoch(database);
  const plan = scope
    ? await prepareWeeklyDispatch(context, scope, job.targetDate, timestamp, true)
    : null;
  const board = boards?.results[0];
  const ranked =
    plan?.rankingReady ??
    Boolean(
      board &&
      !board.ranking_pending &&
      (board.ranked_at || orders?.results[0]?.action === "board.rows_reordered"),
    );
  const names =
    plan?.preparedNames ??
    (board ? attendance!.results.map((row) => row.display_name as string) : null);
  const body = ranked && names ? dispatchSmsText(job.targetDate, names) : null;
  const tooLong = body !== null && new TextEncoder().encode(body).byteLength > 4096;
  const status = tooLong ? "FAILED" : body ? "QUEUED" : "CANCELLED";
  const lastError = tooLong ? "TEXT_TOO_LONG" : body ? null : "RANKING_NOT_READY";
  try {
    await database.batch([
      epochPrecondition(database, epoch),
      requireRankingVersion(database, job.storeId, revision!.results[0]!.version as number),
      database
        .prepare(
          `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (
        SELECT 1 ${active} AND s.id = ? AND s.timezone = ? AND s.version = ? AND s.dispatch_rule_id IS ?
          AND cfg.send_time_local = ? AND cfg.start_on_date = ? AND cfg.phone_e164 = ?
      ) AND NOT EXISTS (SELECT 1 FROM dispatch_sms_deliveries WHERE store_id = ? AND target_date = ?))`,
        )
        .bind(
          job.storeId,
          config.timezone,
          config.version,
          config.rule,
          config.sendTime,
          config.startOn,
          config.phone,
          job.storeId,
          job.targetDate,
        ),
      ...(scope ? [assertStoreScope(database, scope)] : []),
      ...(plan?.statements ?? []),
      database
        .prepare(
          `INSERT INTO dispatch_sms_deliveries (id, store_id, target_date, recipient_phone_e164, body, status,
        last_error_code, next_attempt_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (store_id, target_date) DO NOTHING`,
        )
        .bind(
          crypto.randomUUID(),
          job.storeId,
          job.targetDate,
          config.phone,
          tooLong ? null : body,
          status,
          lastError,
          timestamp,
          timestamp,
          timestamp,
        ),
      assertOneChanged(database),
    ]);
    if (plan?.statements.length && realtime) await notifyRealtime(realtime, job.storeId);
    return "done";
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("MASSAGE_NOTE_WRITE_FENCED")) return "drop";
    if (/MASSAGE_NOTE_(VERSION|CLOSING|MEMBERSHIP)_CHANGED/.test(message)) return "retry";
    throw error;
  }
}

async function setNextAlarm(
  storage: DurableObjectTransaction,
  jobs: ReadonlyMap<string, DispatchJob>,
  time: number,
) {
  let next = Infinity;
  for (const job of jobs.values()) {
    if (job.retryAt !== null && job.expiresAt > time) next = Math.min(next, job.retryAt);
  }
  const current = await storage.getAlarm();
  if (Number.isFinite(next)) {
    const scheduled = Math.max(time, next);
    if (scheduled !== current) await storage.setAlarm(scheduled);
  } else if (current !== null) {
    await storage.deleteAlarm();
  }
}

interface DispatchEnvironment {
  DB: D1Database;
  REALTIME?: DurableObjectNamespace;
  DISPATCH_ROTATION_STORE_ID?: string;
}

export class DispatchScheduler {
  private processing?: Promise<void>;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: DispatchEnvironment,
  ) {}

  protected now() {
    return Date.now();
  }

  private async upcomingStores() {
    const { results } = await this.env.DB.prepare(upcomingStores).all<
      OwnedStore & { rankingVersion: number }
    >();
    return results.filter((store) => activeRule(store, this.env.DISPATCH_ROTATION_STORE_ID));
  }

  /** Stores whose local day, settings, staff or boards changed since their upcoming days were last prepared. */
  private async listUpcoming() {
    const now = new Date(this.now());
    const [stores, done] = await Promise.all([
      this.upcomingStores(),
      this.state.storage.list<string>({ prefix: upcomingPrefix }),
    ]);
    return stores.flatMap((store): UpcomingStore[] => {
      const dates = upcomingDispatchDates(now, store.timezone);
      const signature = `${dates[0]}:${store.version}:${store.rankingVersion}`;
      return done.get(`${upcomingPrefix}${store.storeId}`) === signature
        ? []
        : [{ storeId: store.storeId, dates, signature }];
    });
  }

  private async prepareDay(storeId: string, date: string) {
    const store = (await this.upcomingStores()).find((entry) => entry.storeId === storeId);
    if (!store) return false;
    try {
      return await prepareUpcomingDay(
        this.env.DB,
        store,
        date,
        this.now(),
        this.env.DISPATCH_ROTATION_STORE_ID,
        this.env.REALTIME,
      );
    } catch (error) {
      if (!(error instanceof ApiHttpError))
        console.error(`Upcoming dispatch preparation failed for store ${storeId}`);
      return false;
    }
  }

  async fetch(request: Request) {
    const { pathname } = new URL(request.url);
    if (request.method !== "POST") return new Response(null, { status: 404 });
    if (pathname === "/upcoming") return Response.json(await this.listUpcoming());
    if (pathname === "/upcoming/day") {
      const { storeId, date } = await request.json<{ storeId: string; date: string }>();
      return new Response(null, { status: (await this.prepareDay(storeId, date)) ? 204 : 409 });
    }
    if (pathname === "/upcoming/done") {
      const { storeId, signature } = await request.json<{ storeId: string; signature: string }>();
      await this.state.storage.put(`${upcomingPrefix}${storeId}`, signature);
      return new Response(null, { status: 204 });
    }
    if (pathname !== "/plan") return new Response(null, { status: 404 });
    const { DB, DISPATCH_ROTATION_STORE_ID } = this.env;
    const stores = await DB.prepare(
      `SELECT ${fields}, (SELECT epoch FROM application_write_control WHERE id = 1) AS epoch ${active}
      AND EXISTS (SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 1)`,
    ).all<DispatchSchedule>();
    const time = this.now();
    const activeStores = stores.results.filter((store) =>
      activeRule(store, DISPATCH_ROTATION_STORE_ID),
    );
    const jobs = dispatchJobsForWindow(activeStores, time);
    await this.state.storage.transaction(async (storage) => {
      const remaining = await storage.list<DispatchJob>({ prefix });
      for (const [key, job] of remaining) {
        if (job.expiresAt <= time) {
          await storage.delete(key);
          remaining.delete(key);
        }
      }
      for (const job of jobs) {
        const key = `${prefix}${job.storeId}:${job.targetDate}`;
        const old = remaining.get(key);
        if (
          old &&
          old.timezone === job.timezone &&
          old.sendTime === job.sendTime &&
          old.startOn === job.startOn &&
          old.rule === job.rule &&
          old.epoch === job.epoch
        )
          continue;
        await storage.put(key, job);
        remaining.set(key, job);
      }
      await setNextAlarm(storage, remaining, time);
    });
    try {
      await expireJobs(DB, activeStores, time);
    } catch (error) {
      if (
        !(error instanceof ApiHttpError && error.code === "UPDATE_FENCED") &&
        !(error instanceof Error && error.message.includes("MASSAGE_NOTE_WRITE_FENCED"))
      )
        throw error;
    }
    return new Response(null, { status: 204 });
  }

  alarm() {
    this.processing ??= this.drain().finally(() => {
      delete this.processing;
    });
    return this.processing;
  }

  private async drain() {
    const time = this.now();
    const pending = await this.state.storage.list<DispatchJob>({ prefix });
    const due = [...pending].filter(
      ([, job]) => job.retryAt !== null && job.retryAt <= time && job.expiresAt > time,
    );
    const results = new Map<string, { ran: DispatchJob; next: DispatchJob | null }>();
    for (let index = 0; index < due.length; index += 8) {
      await Promise.all(
        due.slice(index, index + 8).map(async ([key, job]) => {
          let outcome: DispatchOutcome = "retry";
          try {
            const started = this.now();
            outcome =
              started >= job.expiresAt
                ? "done"
                : await runDispatchSms(
                    this.env.DB,
                    job,
                    started,
                    this.env.DISPATCH_ROTATION_STORE_ID,
                    this.env.REALTIME,
                  );
          } catch (error) {
            if (error instanceof ApiHttpError && error.code === "UPDATE_FENCED") outcome = "drop";
            else if (!(
              error instanceof ApiHttpError && error.code === "ACTIVE_MEMBERSHIP_REQUIRED"
            )) {
              console.error(`Automatic dispatch SMS preparation failed for store ${job.storeId}`);
            }
          }
          const next = this.now() + retryDelay;
          results.set(key, {
            ran: job,
            next:
              outcome === "drop"
                ? null
                : { ...job, retryAt: outcome === "done" || next >= job.expiresAt ? null : next },
          });
        }),
      );
    }
    await this.state.storage.transaction(async (storage) => {
      const current = await storage.list<DispatchJob>({ prefix });
      for (const [key, { ran, next }] of results) {
        const job = current.get(key);
        if (
          !job ||
          job.timezone !== ran.timezone ||
          job.sendTime !== ran.sendTime ||
          job.startOn !== ran.startOn ||
          job.rule !== ran.rule ||
          job.epoch !== ran.epoch
        )
          continue;
        if (next) {
          await storage.put(key, next);
          current.set(key, next);
        } else {
          await storage.delete(key);
          current.delete(key);
        }
      }
      await setNextAlarm(storage, current, this.now());
    });
  }
}
