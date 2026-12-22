import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiRateLimitRule,
  type ApiRateLimitRule,
} from "../../../packages/contracts/src/rate-limit.ts";
import { ApiRateLimit, countsInMemory, memoryRateLimitWindowSeconds } from "../src/rate-limit.ts";
import worker from "../src/worker.ts";

type Env = Parameters<typeof worker.fetch>[1];
const origin = "https://limit.test";
const store = "30000000-0000-4000-8000-000000000001";
const version = readFileSync(new URL("../../../VERSION", import.meta.url), "utf8").trim();

/** A Durable Object storage double that records every operation, so a test can tell durable counting from memory. */
function recordingState() {
  const values = new Map<string, unknown>();
  const operations: string[] = [];
  let alarm: number | null = null;
  const storage = {
    get: async (key: string) => {
      operations.push(`get:${key}`);
      return values.get(key);
    },
    put: async (key: string, value: unknown) => {
      operations.push(`put:${key}`);
      values.set(key, value);
    },
    delete: async (key: string) => {
      operations.push(`delete:${key}`);
      return values.delete(key);
    },
    setAlarm: async (at: number) => {
      operations.push("setAlarm");
      alarm = at;
    },
    getAlarm: async () => alarm,
    transaction: async <T>(body: (transaction: unknown) => Promise<T>) => {
      operations.push("transaction");
      return body(storage);
    },
  };
  return { state: { storage } as unknown as DurableObjectState, operations, values };
}

function ask(limiter: ApiRateLimit, rule: ApiRateLimitRule) {
  return limiter
    .fetch(
      new Request("https://rate-limit.internal/", { method: "POST", body: JSON.stringify(rule) }),
    )
    .then((response) => response.status);
}

async function statuses(limiter: ApiRateLimit, rule: ApiRateLimitRule, count: number) {
  const result: number[] = [];
  for (let index = 0; index < count; index += 1) result.push(await ask(limiter, rule));
  return result;
}

/** The rule each kind of request gets in production, taken from the shared contract rather than restated here. */
const rules = {
  mutation: apiRateLimitRule("POST", `/api/v1/stores/${store}/work-records`)!,
  agentClaim: apiRateLimitRule("POST", "/api/v1/dispatch-sms-agent/jobs/claim")!,
  events: apiRateLimitRule("GET", `/api/v1/stores/${store}/events`)!,
  ai: apiRateLimitRule("POST", `/api/v1/stores/${store}/ai/chat`)!,
  voice: apiRateLimitRule("POST", `/api/v1/stores/${store}/ai/work/transcribe-segment`)!,
  export: apiRateLimitRule("GET", `/api/v1/stores/${store}/finance/export.csv`)!,
  settlementShare: apiRateLimitRule("GET", "/api/v1/public/employee-settlements/abc")!,
  snapshotShare: apiRateLimitRule("GET", "/api/v1/public/daily-snapshots/abc")!,
  login: apiRateLimitRule("POST", "/api/v1/auth/session")!,
  accountStatus: apiRateLimitRule("POST", "/api/v1/auth/account-status")!,
  join: apiRateLimitRule("POST", "/api/v1/join-requests")!,
};
/** The high-volume rules that count in memory; every other rule, including the one-minute AI, export and share rules, stays durable. */
const memoryRules = [rules.mutation, rules.agentClaim, rules.events];
const durableRules = [
  rules.ai,
  rules.voice,
  rules.export,
  rules.settlementShare,
  rules.snapshotShare,
  rules.login,
  rules.accountStatus,
  rules.join,
];

afterEach(() => {
  vi.useRealTimers();
});

describe("the API rate limiter object", () => {
  it("counts only mutation and events in memory; AI, voice, export, the public shares, login, account status and join stay durable", () => {
    expect(new Set(memoryRules.map((rule) => rule.name))).toEqual(new Set(["mutation", "events"]));
    for (const rule of memoryRules) expect(countsInMemory(rule), rule.name).toBe(true);
    for (const rule of durableRules) expect(countsInMemory(rule), rule.name).toBe(false);
    // The one-minute rules that stay durable are exactly the ones a window test alone would have put in memory.
    expect(
      durableRules
        .filter((rule) => rule.windowSeconds <= memoryRateLimitWindowSeconds)
        .map((rule) => rule.name),
    ).toEqual(["ai", "ai-voice-segment", "export", "settlement-share", "daily-snapshot-share"]);
    // A memory-counted name with a longer window would no longer count in memory.
    expect(countsInMemory({ name: "mutation", maximum: 120, windowSeconds: 600 })).toBe(false);
  });

  it("limits a memory rule at the same threshold and window boundary without touching durable storage", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T10:00:00.000Z"), toFake: ["Date"] });
    const { state, operations } = recordingState();
    const limiter = new ApiRateLimit(state);
    const window = await statuses(limiter, rules.mutation, 125);
    expect(rules.mutation.maximum).toBe(120);
    expect(window.slice(0, 120).every((status) => status === 204)).toBe(true);
    expect(window.slice(120)).toEqual([429, 429, 429, 429, 429]);
    // Still the same fixed window one millisecond before the boundary; a fresh budget right after it.
    vi.setSystemTime(new Date("2026-12-17T10:00:59.999Z"));
    expect(await ask(limiter, rules.mutation)).toBe(429);
    vi.setSystemTime(new Date("2026-12-17T10:01:00.000Z"));
    expect(await statuses(limiter, rules.mutation, 121)).toEqual([
      ...Array<number>(120).fill(204),
      429,
    ]);
    expect(operations).toEqual([]);
  });

  it("does no storage operation for the mutation, agent claim and events rules, at or over their limits", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T10:00:30.000Z"), toFake: ["Date"] });
    for (const rule of memoryRules) {
      const { state, operations } = recordingState();
      const result = await statuses(new ApiRateLimit(state), rule, rule.maximum + 2);
      expect(result.slice(-3), rule.name).toEqual([204, 429, 429]);
      expect(operations, rule.name).toEqual([]);
    }
  });

  it("keeps every other rule's count in durable storage, so a restarted object still refuses a spent AI, export, share or login budget", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T10:00:00.000Z"), toFake: ["Date"] });
    for (const rule of durableRules) {
      const { state, operations, values } = recordingState();
      expect(await statuses(new ApiRateLimit(state), rule, rule.maximum), rule.name).toEqual(
        Array<number>(rule.maximum).fill(204),
      );
      expect(
        operations.filter((operation) => operation === "put:window"),
        rule.name,
      ).toHaveLength(rule.maximum);
      expect(
        operations.filter((operation) => operation === "setAlarm"),
        rule.name,
      ).toHaveLength(1);
      // A new instance over the same storage models an eviction, a hibernation or a deploy.
      expect(await statuses(new ApiRateLimit(state), rule, 2), rule.name).toEqual([429, 429]);
      expect(values.get("window"), rule.name).toMatchObject({ count: rule.maximum + 1 });
    }
  });

  it("does not let a burst, an idle hibernation and another burst exceed the AI or export budget, while a mutation count may start over", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T10:00:00.000Z"), toFake: ["Date"] });
    for (const rule of [rules.ai, rules.export]) {
      const { state } = recordingState();
      expect(await statuses(new ApiRateLimit(state), rule, rule.maximum), rule.name).toEqual(
        Array<number>(rule.maximum).fill(204),
      );
      // About 11 s idle: the object hibernates and drops its memory, but the window is still open.
      vi.setSystemTime(new Date("2026-12-17T10:00:11.000Z"));
      expect(await statuses(new ApiRateLimit(state), rule, rule.maximum), rule.name).toEqual(
        Array<number>(rule.maximum).fill(429),
      );
      vi.setSystemTime(new Date("2026-12-17T10:00:00.000Z"));
    }
    // The accepted cost for the high-volume mutation rule: its memory count starts over in a new instance.
    const { state } = recordingState();
    expect((await statuses(new ApiRateLimit(state), rules.mutation, 121)).at(-1)).toBe(429);
    expect(await ask(new ApiRateLimit(state), rules.mutation)).toBe(204);
  });

  it("clears a mutation window an earlier version stored once its alarm fires", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T10:01:03.000Z"), toFake: ["Date"] });
    const { state, values } = recordingState();
    values.set("window", { boundary: Date.parse("2026-12-17T10:01:00.000Z"), count: 7 });
    await new ApiRateLimit(state).alarm();
    expect(values.has("window")).toBe(false);
  });
});

describe("the Worker with the real limiter object", () => {
  function setup() {
    const objects = new Map<
      string,
      { limiter: ApiRateLimit; operations: string[]; state: DurableObjectState }
    >();
    const namespace = {
      getByName: (name: string) => {
        let entry = objects.get(name);
        if (!entry) {
          const { state, operations } = recordingState();
          entry = { limiter: new ApiRateLimit(state), operations, state };
          objects.set(name, entry);
        }
        const { limiter } = entry;
        return { fetch: (url: string, init: RequestInit) => limiter.fetch(new Request(url, init)) };
      },
    };
    const env = {
      DB: {} as D1Database,
      RATE_LIMIT: namespace,
      CLOSING_SCHEDULER: {},
    } as unknown as Env;
    const send = (path: string, init: RequestInit = {}) =>
      worker.fetch(new Request(`${origin}/api/v1${path}`, init), env);
    /** Every object leaves memory (hibernation after an idle pause, or a deploy) and comes back over the same storage. */
    const evictAll = () => {
      for (const entry of objects.values()) entry.limiter = new ApiRateLimit(entry.state);
    };
    return { objects, send, evictAll };
  }

  it("still answers 429 to an AI burst after a pause long enough for the limiter object to hibernate", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T10:00:00.000Z"), toFake: ["Date"] });
    const { objects, send, evictAll } = setup();
    // An unknown route under /ai/: the ai rule applies and the limiter runs before the 404.
    const turn = { method: "POST", headers: { Origin: origin, "CF-Connecting-IP": "203.0.113.9" } };
    for (let index = 0; index < 20; index += 1)
      expect((await send(`/stores/${store}/no-such/ai/chat`, turn)).status).toBe(404);
    expect((await send(`/stores/${store}/no-such/ai/chat`, turn)).status).toBe(429);
    vi.setSystemTime(new Date("2026-12-17T10:00:11.000Z"));
    evictAll();
    expect((await send(`/stores/${store}/no-such/ai/chat`, turn)).status).toBe(429);
    expect([...objects.keys()]).toEqual([expect.stringMatching(/^ai:/)]);
  });

  it("answers the 121st write in a minute from one address with the same 429 body, and writes no limiter storage", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T10:00:00.000Z"), toFake: ["Date"] });
    const { objects, send } = setup();
    // An unknown store route: the limiter runs before the 404, so no handler or database is involved.
    const write = {
      method: "POST",
      headers: { Origin: origin, "CF-Connecting-IP": "203.0.113.7" },
    };
    for (let index = 0; index < 120; index += 1)
      expect((await send(`/stores/${store}/no-such-route`, write)).status).toBe(404);
    const limited = await send(`/stores/${store}/no-such-route`, {
      ...write,
      headers: { ...write.headers, "X-Request-Id": "limit-request-0001" },
    });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({
      code: "RATE_LIMITED",
      messageZh: "操作过于频繁，请稍后再试",
      requestId: "limit-request-0001",
    });
    expect(limited.headers.get("X-Massage-Note-Version")).toBe(version);
    // Another address has its own budget.
    expect(
      (
        await send(`/stores/${store}/no-such-route`, {
          method: "POST",
          headers: { Origin: origin, "CF-Connecting-IP": "203.0.113.8" },
        })
      ).status,
    ).toBe(404);
    expect([...objects.keys()].every((name) => name.startsWith("mutation:"))).toBe(true);
    expect(objects.size).toBe(2);
    for (const { operations } of objects.values()) expect(operations).toEqual([]);
  });
});
