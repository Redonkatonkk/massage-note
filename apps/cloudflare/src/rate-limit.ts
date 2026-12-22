import {
  apiRateLimitRule,
  type ApiRateLimitRule,
} from "../../../packages/contracts/src/rate-limit.ts";

/**
 * Only the high-volume rules count in the object's memory: `mutation` (every write, including the SMS agent's claim
 * polls, about 23.6k a day) and `events`. Each object is one rule for one client address (`isRateLimited` names it
 * `rule:address`), so one counter per object is enough. A durable write per request made every mutation wait for the
 * storage commit and cost one Durable Object row write (plus an alarm per window).
 *
 * The price is that a memory count does not survive the object leaving memory, and an object like this one (no
 * WebSocket, no timer, no pending await) can be hibernated about 10 s after its last request, well inside a 60 s
 * window. A client that bursts, pauses about 10 s and bursts again therefore gets a fresh memory budget. That is
 * acceptable for ordinary writes and the event stream, whose handlers are cheap and still authorised per request.
 * Every other rule keeps its count in durable storage: `ai` and `ai-voice-segment` are the only throttle on Workers AI
 * calls, `export` on full-store D1 reads (which could spend the daily D1 row-read quota), the public share rules are
 * unauthenticated, and login, account status and join guard brute-force budgets. They are low-volume, so their writes
 * are a negligible share of the daily Durable Object writes this saves.
 */
export const memoryCountedRuleNames: ReadonlySet<string> = new Set(["mutation", "events"]);

/** A memory-counted rule must also have a window no longer than this, so a longer window can never be reset early. */
export const memoryRateLimitWindowSeconds = 60;

export function countsInMemory(rule: ApiRateLimitRule) {
  return (
    memoryCountedRuleNames.has(rule.name) && rule.windowSeconds <= memoryRateLimitWindowSeconds
  );
}

type RateWindow = { boundary: number; count: number };

export class ApiRateLimit {
  private memoryWindow: RateWindow | undefined;

  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const rule = await request.json<ApiRateLimitRule>();
    const windowMs = rule.windowSeconds * 1_000;
    const boundary = (Math.floor(Date.now() / windowMs) + 1) * windowMs;
    const count = countsInMemory(rule)
      ? this.countInMemory(boundary, rule.maximum)
      : await this.countDurably(boundary, rule.maximum);
    return new Response(null, { status: count <= rule.maximum ? 204 : 429 });
  }

  /** The same fixed window as `countDurably`. No await runs between the read and the write, so requests cannot interleave. */
  private countInMemory(boundary: number, maximum: number) {
    const current = this.memoryWindow;
    if (current?.boundary === boundary && current.count > maximum) return current.count;
    const next = current?.boundary === boundary ? current.count + 1 : 1;
    this.memoryWindow = { boundary, count: next };
    return next;
  }

  private countDurably(boundary: number, maximum: number) {
    return this.state.storage.transaction(async (storage) => {
      const current = await storage.get<RateWindow>("window");
      if (current?.boundary === boundary && current.count > maximum) return current.count;
      const next = current?.boundary === boundary ? current.count + 1 : 1;
      await storage.put("window", { boundary, count: next });
      if (next === 1) await storage.setAlarm(boundary + 2_000);
      return next;
    });
  }

  /** Also clears a window an earlier version stored for a mutation or events rule before it counted in memory. */
  async alarm(): Promise<void> {
    await this.state.storage.transaction(async (storage) => {
      const current = await storage.get<{ boundary: number }>("window");
      if (current && current.boundary <= Date.now()) await storage.delete("window");
    });
  }
}

export async function isRateLimited(
  request: Request,
  pathname: string,
  namespace: DurableObjectNamespace,
) {
  const rule = apiRateLimitRule(request.method, pathname);
  if (!rule) return false;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  const key = Array.from(new Uint8Array(digest).subarray(0, 12), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const response = await namespace
    .getByName(`${rule.name}:${key}`)
    .fetch("https://rate-limit.internal/", {
      method: "POST",
      body: JSON.stringify(rule),
    });
  if (response.status === 204) return false;
  if (response.status === 429) return true;
  throw new Error("Rate limiter unavailable");
}
