import { apiRateLimitRule, type ApiRateLimitRule } from "../../../packages/contracts/src/rate-limit.ts";

export class ApiRateLimit {
  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const rule = await request.json<ApiRateLimitRule>();
    const windowMs = rule.windowSeconds * 1_000;
    const boundary = (Math.floor(Date.now() / windowMs) + 1) * windowMs;
    const count = await this.state.storage.transaction(async storage => {
      const current = await storage.get<{ boundary: number; count: number }>("window");
      if (current?.boundary === boundary && current.count > rule.maximum) return current.count;
      const next = current?.boundary === boundary ? current.count + 1 : 1;
      await storage.put("window", { boundary, count: next });
      if (next === 1) await storage.setAlarm(boundary + 2_000);
      return next;
    });
    return new Response(null, { status: count <= rule.maximum ? 204 : 429 });
  }

  async alarm(): Promise<void> {
    await this.state.storage.transaction(async storage => {
      const current = await storage.get<{ boundary: number }>("window");
      if (current && current.boundary <= Date.now()) await storage.delete("window");
    });
  }
}

export async function isRateLimited(request: Request, pathname: string, namespace: DurableObjectNamespace) {
  const rule = apiRateLimitRule(request.method, pathname);
  if (!rule) return false;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  const key = Array.from(new Uint8Array(digest).subarray(0, 12), byte => byte.toString(16).padStart(2, "0")).join("");
  const response = await namespace.getByName(`${rule.name}:${key}`).fetch("https://rate-limit.internal/", {
    method: "POST",
    body: JSON.stringify(rule),
  });
  if (response.status === 204) return false;
  if (response.status === 429) return true;
  throw new Error("Rate limiter unavailable");
}
