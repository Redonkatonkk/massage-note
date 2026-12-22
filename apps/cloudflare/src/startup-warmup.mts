/**
 * Startup warm-up: runs the busiest API requests once while the Worker module loads, against an in-memory replay of a
 * synthetic store (`startup-warmup-data.json`, no real data), so V8 compiles their code and collects type feedback
 * before a real request arrives.
 *
 * Why: Cloudflare spreads a small store's requests over many short-lived isolates, so most board reads and work-record
 * writes run on code that has never run in their isolate. That first run costs two to three times a warm one, and on
 * the Workers Free plan every request has 10 ms of CPU. Module loading counts against the separate one-second startup
 * limit, not against a request.
 *
 * The global scope allows no I/O, timers or random values, and its clock reads 0 (1970-01-01). So the replay answers
 * every D1 statement from the recording, the session check and the rate limiter answer in memory, `crypto.randomUUID`
 * returns numbered ids while the warm-up runs, and the synthetic store's business day is 1970-01-01. Nothing here reaches
 * a binding, and a failure is swallowed: a warm-up that breaks only leaves the code cold.
 *
 * `startup-warmup.test.ts` rebuilds the recording from a fresh database and fails when it is out of date.
 */
import recording from "./startup-warmup-data.json" with { type: "json" };

export const warmupOrigin = "https://warmup.massage-note.invalid";
export const warmupUid = "startup-warmup";
export const warmupStoreId = "00000000-0000-4000-8000-0000000000a1";
export const warmupMemberId = "00000000-0000-4000-8000-0000000000b1";
const sessionCookie = "massage_note_session=startup-warmup";

export type WarmupFetch = (request: Request, env: never) => Promise<Response>;
export type RecordedCall = [key: string, value: unknown];
export interface WarmupRecording {
  steps: Array<{ method: string; path: string; body?: string; status: number }>;
  calls: RecordedCall[];
}
export interface WarmupReport {
  statuses: number[];
  misses: string[];
  /** What the API logged while warming up: logging is I/O, which the global scope refuses, so the warm-up keeps it. */
  logs: string[];
  milliseconds?: number;
  error?: string;
}

/** The key of one D1 call: how it was read and the statement text (a batch joins its statements' texts). */
export function callKey(kind: string, sql: string | readonly string[]) {
  return `${kind}\n${typeof sql === "string" ? sql : sql.join("\n;\n")}`;
}

/** The parts of a D1 result the API reads; the rest (timings, sizes) differs between runs. */
export function recordedResult(result: D1Result) {
  return {
    success: result.success,
    results: result.results ?? [],
    meta: {
      changes: result.meta?.changes ?? 0,
      last_row_id: result.meta?.last_row_id ?? 0,
      changed_db: result.meta?.changed_db ?? false,
    },
  };
}

interface ReplayState {
  queues: Map<string, unknown[]>;
  misses: string[];
}

function replayed(state: ReplayState, key: string, empty: unknown) {
  const value = state.queues.get(key)?.shift();
  if (value !== undefined) return structuredClone(value);
  state.misses.push(key);
  return empty;
}

const emptyResult = () => ({
  success: true,
  results: [],
  meta: { changes: 0, last_row_id: 0, changed_db: false },
});

class ReplayStatement {
  constructor(
    private readonly state: ReplayState,
    readonly sql: string,
  ) {}
  bind() {
    return this;
  }
  async first(column?: string) {
    const key = callKey(column === undefined ? "first" : `first:${column}`, this.sql);
    return replayed(this.state, key, null);
  }
  async all() {
    return replayed(this.state, callKey("all", this.sql), emptyResult());
  }
  async run() {
    return replayed(this.state, callKey("run", this.sql), emptyResult());
  }
  async raw(options?: { columnNames?: boolean }) {
    return replayed(
      this.state,
      callKey(options?.columnNames ? "raw:columns" : "raw", this.sql),
      [],
    );
  }
}

/** A D1 binding that answers from the recording, in recorded order per statement; an unknown call reads as empty. */
export function replayDatabase(calls: readonly RecordedCall[], misses: string[]): D1Database {
  const state: ReplayState = { queues: new Map(), misses };
  for (const [key, value] of calls) {
    const queue = state.queues.get(key);
    if (queue) queue.push(value);
    else state.queues.set(key, [value]);
  }
  return {
    prepare: (sql: string) => new ReplayStatement(state, sql),
    batch: async (statements: ReplayStatement[]) => {
      const key = callKey(
        "batch",
        statements.map((statement) => statement.sql),
      );
      return replayed(state, key, statements.map(emptyResult));
    },
    exec: async () => ({ count: 0, duration: 0 }),
  } as unknown as D1Database;
}

/** The Worker environment of a warm-up: the given D1, an in-memory session check and rate limiter, and no realtime room. */
export function warmupEnv(database: D1Database) {
  return {
    DB: database,
    WEB_ORIGIN: warmupOrigin,
    RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
    AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid: warmupUid }) }) },
  };
}

/**
 * The warm-up's requests, the work page's busiest: a new record, an edit, a save with payment, then the board and the
 * business day that reload after them. The recorder sends them against a real database and writes down each request;
 * the replay sends the recorded requests in the same order.
 */
export async function warmupRequests(
  send: (method: string, path: string, body?: object) => Promise<Record<string, unknown>>,
) {
  const created = await send("POST", "/work-records", {
    employeeMembershipId: warmupMemberId,
    startAt: new Date().toISOString(),
    customService: { name: "Warm-up", shortName: "WU", amountCents: 5000, durationMinutes: 60 },
  });
  const id = created.id as string;
  const businessDate = (created.businessDate as string).slice(0, 10);
  const patched = (await send("PATCH", `/work-records/${id}`, {
    version: created.version,
    isHighlighted: true,
  })) as { version: number };
  await send("POST", `/work-records/${id}/save`, {
    details: { version: patched.version, isHighlighted: false },
    payment: { version: patched.version, cashServiceCents: 5000, cashTipCents: 1000 },
  });
  await send("GET", `/boards/${businessDate}`);
  await send("GET", "/business-days/current");
}

/**
 * A request whose body reads from memory. The global scope may not read a real Request or Response body (that is I/O
 * to workerd), so the replay hands the Worker this stand-in, which offers what the API reads: method, url, headers and
 * a body reader.
 */
function memoryRequest(method: string, url: string, headers: Headers, body?: string): Request {
  const bytes = body === undefined ? undefined : new TextEncoder().encode(body);
  return {
    method,
    url,
    headers,
    body: bytes && {
      getReader() {
        let sent = false;
        return {
          read: async () =>
            sent
              ? { done: true, value: undefined }
              : ((sent = true), { done: false, value: bytes }),
          cancel: async () => undefined,
          releaseLock: () => undefined,
        };
      },
    },
  } as unknown as Request;
}

/**
 * The global scope may not build a Response with a body either, and every API answer has one. While a replay runs,
 * `Response` is this stand-in: it keeps the body in memory and offers what the Worker and the API use of a response.
 */
class MemoryResponse {
  readonly status: number;
  readonly statusText = "";
  readonly headers: Headers;
  readonly webSocket = null;
  constructor(
    readonly body: unknown = null,
    init: ResponseInit = {},
  ) {
    this.status = init.status ?? 200;
    this.headers = new Headers(init.headers);
  }
  get ok() {
    return this.status >= 200 && this.status < 300;
  }
  static json(value: unknown, init: ResponseInit = {}) {
    const response = new MemoryResponse(JSON.stringify(value), init);
    if (!response.headers.has("Content-Type"))
      response.headers.set("Content-Type", "application/json");
    return response;
  }
  async text() {
    return typeof this.body === "string" ? this.body : "";
  }
  async json() {
    return JSON.parse(await this.text()) as unknown;
  }
  clone() {
    return new MemoryResponse(this.body, { status: this.status, headers: this.headers });
  }
}

/** Puts back a property the warm-up replaced: its own descriptor, or nothing when it came from the prototype. */
function restore(target: object, name: string, descriptor: PropertyDescriptor | undefined) {
  if (descriptor) Object.defineProperty(target, name, descriptor);
  else delete (target as Record<string, unknown>)[name];
}

/**
 * Sends warm-up requests through the Worker with `env`, numbering request ids, idempotency keys and new ids instead of
 * drawing random ones. With `recorded` it replays those steps through in-memory requests; without, it sends the live
 * script through real requests and returns the steps it took (the recorder).
 */
export async function runWarmupRequests(
  fetch: WarmupFetch,
  env: object,
  recorded?: WarmupRecording["steps"],
) {
  const steps: WarmupRecording["steps"] = [];
  let sequence = 0;
  const numbered = () => `00000000-0000-4000-8000-${(++sequence).toString(16).padStart(12, "0")}`;
  const headersFor = (method: string) => {
    const headers = new Headers({
      Cookie: sessionCookie,
      "X-Request-Id": `startup-warmup-${steps.length + 1}`,
      "X-Device-Timezone": "UTC",
      "X-Device-Time": new Date().toISOString(),
    });
    if (method !== "GET") {
      headers.set("Origin", warmupOrigin);
      headers.set("Content-Type", "application/json");
      headers.set("Idempotency-Key", numbered());
    }
    return headers;
  };
  const randomUUID = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
  const response = Object.getOwnPropertyDescriptor(globalThis, "Response");
  Object.defineProperty(crypto, "randomUUID", {
    value: numbered,
    configurable: true,
    writable: true,
  });
  if (recorded)
    Object.defineProperty(globalThis, "Response", {
      configurable: true,
      writable: true,
      value: MemoryResponse,
    });
  try {
    if (recorded) {
      for (const step of recorded) {
        const url = `${warmupOrigin}/api/v1/stores/${warmupStoreId}${step.path}`;
        const response = await fetch(
          memoryRequest(step.method, url, headersFor(step.method), step.body),
          env as never,
        );
        steps.push({ ...step, status: response.status });
      }
    } else {
      await warmupRequests(async (method, path, value) => {
        const body = value && JSON.stringify(value);
        const response = await fetch(
          new Request(`${warmupOrigin}/api/v1/stores/${warmupStoreId}${path}`, {
            method,
            headers: headersFor(method),
            ...(body && { body }),
          }),
          env as never,
        );
        steps.push({ method, path, ...(body && { body }), status: response.status });
        return (await response.json()) as Record<string, unknown>;
      });
    }
  } finally {
    restore(globalThis, "Response", response);
    restore(crypto, "randomUUID", randomUUID);
  }
  return steps;
}

/**
 * Builds the ICU collators the API sorts with. `text-order.ts` compares plain ASCII without ICU, but any other character
 * (a Chinese name, a full-width "。" in a gift card serial) still calls `localeCompare`, and the first such call in an
 * isolate spends about 5 ms setting up ICU. These are the locale and option sets the API passes.
 */
function warmCollation() {
  const sample = ["甲 1。", "乙 2"] as const;
  sample[0].localeCompare(sample[1]);
  sample[0].localeCompare(sample[1], "zh-CN", { numeric: true });
  sample[0].localeCompare(sample[1], "zh-CN", { numeric: true, sensitivity: "base" });
}

let lastReport: WarmupReport | undefined;

/** Keeps this isolate's warm-up report for tests and diagnostics. */
export function recordWarmup(report: WarmupReport) {
  lastReport = report;
}

export function warmupReport() {
  return lastReport;
}

/** Runs the recorded warm-up `rounds` times; later rounds let V8 settle the type feedback of the code the first compiled. */
export async function warmUp(fetch: WarmupFetch, rounds = 2): Promise<WarmupReport> {
  const misses: string[] = [];
  const statuses: number[] = [];
  const logs: string[] = [];
  const started = performance.now();
  const methods = ["log", "info", "warn", "error"] as const;
  const original = methods.map((method) => console[method]);
  for (const method of methods)
    console[method] = (...values: unknown[]) => {
      logs.push(values.map(String).join(" "));
    };
  try {
    warmCollation();
    const data = recording as WarmupRecording;
    for (let round = 0; round < rounds; round++) {
      const steps = await runWarmupRequests(
        fetch,
        warmupEnv(replayDatabase(data.calls, misses)),
        data.steps,
      );
      statuses.push(...steps.map((step) => step.status));
    }
    return { statuses, misses, logs, milliseconds: performance.now() - started };
  } catch (error) {
    return {
      statuses,
      misses,
      logs,
      error: error instanceof Error ? `${error.message}\n${error.stack}` : String(error),
    };
  } finally {
    methods.forEach((method, index) => {
      console[method] = original[index]!;
    });
  }
}
