import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/worker";

type Env = Parameters<typeof worker.fetch>[1];

function run(path: string, options: RequestInit = {}, database: Env["DB"] = {} as Env["DB"]) {
  const fetchAsset = vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    return new Response(request.method === "HEAD" ? null : pathname, {
      status: pathname.endsWith("/missing.html") ? 404 : 200,
    });
  });
  const assets = { fetch: fetchAsset } as unknown as Env["ASSETS"];
  const rateLimit = {
    getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
  } as unknown as Env["RATE_LIMIT"];
  const response = worker.fetch(new Request(`https://example.test${path}`, options), {
    ASSETS: assets,
    DB: database,
    RATE_LIMIT: rateLimit,
    CLOSING_SCHEDULER: {} as Env["CLOSING_SCHEDULER"],
  });
  return { response, fetchAsset };
}

describe("Cloudflare document routing", () => {
  it("selects a localized deep link and preserves the private share headers", async () => {
    const { response } = run("/share/daily-snapshot?ignored=private", {
      headers: { Cookie: "session=private; massage_note_locale=en-US" },
    });
    const html = await response;
    expect(await html.text()).toBe("/_mn-pages/en-US/share/daily-snapshot.html");
    expect(html.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(html.headers.get("Cache-Control")).toBe("no-store");
    expect(html.headers.get("Vary")).toBe("Cookie");
  });

  it("loads Next route payloads in the same language and never forwards cookies to assets", async () => {
    const { response, fetchAsset } = run("/finance/__next._tree.txt?_rsc=1", {
      headers: { Cookie: "massage_note_locale=en-US" },
    });
    expect(await (await response).text()).toBe("/_mn-pages/en-US/finance/__next._tree.txt");
    const assetRequest = fetchAsset.mock.calls[0]?.[0];
    expect(assetRequest?.headers.has("Cookie")).toBe(false);
    expect(assetRequest && new URL(assetRequest.url).search).toBe("");
  });

  it("defaults to Chinese for an unsupported cookie and serves localized missing pages", async () => {
    const { response } = run("/missing", { headers: { Cookie: "massage_note_locale=fr" } });
    const html = await response;
    expect(html.status).toBe(404);
    expect(await html.text()).toBe("/_mn-pages/zh-CN/404.html");
  });

  it("blocks direct access to hidden documents and keeps API routes out of the static fallback", async () => {
    const direct = run("/_mn-pages/en-US/login.html");
    expect((await direct.response).status).toBe(404);
    expect(direct.fetchAsset).not.toHaveBeenCalled();
    const unknown = run("/api/v1/stores/10000000-0000-4000-8000-000000000001/unknown", {
      method: "POST",
      headers: { Origin: "https://example.test" },
    });
    expect((await unknown.response).status).toBe(404);
    expect(unknown.fetchAsset).not.toHaveBeenCalled();
    const forged = run("/api/v1/stores/10000000-0000-4000-8000-000000000001/data/import/preview", {
      method: "POST",
    });
    expect((await forged.response).status).toBe(403);
    expect(forged.fetchAsset).not.toHaveBeenCalled();
  });

  it("serves the recovery tool's public information page at its approved path", async () => {
    const redirect = await run("/backup-info").response;
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get("Location")).toBe("https://example.test/backup-info/");
    const index = run("/backup-info/", { headers: { Cookie: "massage_note_locale=en-US" } });
    expect(await (await index.response).text()).toBe("/backup-info/index.html");
    expect(index.fetchAsset.mock.calls[0]?.[0].headers.has("Cookie")).toBe(false);
  });

  it("reports readiness from the database", async () => {
    const unavailable = await run("/api/v1/health/ready").response;
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: "DATABASE_NOT_READY" });
    const database = { prepare: () => ({ first: async () => ({ 1: 1 }) }) } as unknown as Env["DB"];
    const ready = await run("/api/v1/health/ready", {}, database).response;
    expect(ready.status).toBe(200);
    expect(await ready.json()).toMatchObject({
      status: "ready",
      service: "massage-note-api",
      database: "ok",
    });
    expect(ready.headers.get("Cache-Control")).toBe("no-cache");
  });

  it("reports an exhausted free D1 quota with its reset time instead of a generic failure", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T05:00:00Z"), toFake: ["Date"] });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const quota = new Error(
        "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.",
      );
      const database = {
        prepare: () => ({
          first: async () => {
            throw quota;
          },
        }),
      } as unknown as Env["DB"];
      const response = await run("/api/v1/health/ready", {}, database).response;
      expect(response.status).toBe(503);
      expect(response.headers.get("Retry-After")).toBe(String(19 * 3600));
      expect(await response.json()).toMatchObject({
        code: "DATABASE_QUOTA_EXHAUSTED",
        resumesAt: "2026-12-18T00:00:00.000Z",
      });
      const wrapped = new Error("batch failed", {
        cause: new Error("Your account has reached its daily D1 Free tier row write limit"),
      });
      const failing = {
        prepare: () => ({
          bind: () => ({
            first: async () => {
              throw wrapped;
            },
          }),
        }),
      } as unknown as Env["DB"];
      const login = await run(
        "/api/v1/auth/account-status",
        {
          method: "POST",
          body: JSON.stringify({ phoneE164: "+15551234567" }),
          headers: { "Content-Type": "application/json", Origin: "https://example.test" },
        },
        failing,
      ).response;
      expect(login.status).toBe(503);
      expect(await login.json()).toMatchObject({ code: "DATABASE_QUOTA_EXHAUSTED" });
      expect(error).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
      error.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("the deployed version header", () => {
  const version = readFileSync(new URL("../../../VERSION", import.meta.url), "utf8").trim();

  it("names the VERSION release on every API response, errors included, and never on documents", async () => {
    const database = { prepare: () => ({ first: async () => ({ 1: 1 }) }) } as unknown as Env["DB"];
    const limiterDown = {
      getByName: () => ({ fetch: async () => new Response(null, { status: 500 }) }),
    } as unknown as Env["RATE_LIMIT"];
    const responses = {
      ready: await run("/api/v1/health/ready", {}, database).response,
      notReady: await run("/api/v1/health/ready").response,
      csrf: await run("/api/v1/auth/csrf").response,
      missing: await run("/api/v1/stores/10000000-0000-4000-8000-000000000001/unknown", {
        method: "POST",
        headers: { Origin: "https://example.test" },
      }).response,
      forged: await run("/api/v1/stores/10000000-0000-4000-8000-000000000001/data/import/preview", {
        method: "POST",
      }).response,
      outsideV1: await run("/api/other").response,
      limiterDown: await worker.fetch(
        new Request(
          "https://example.test/api/v1/stores/10000000-0000-4000-8000-000000000001/work-records",
          {
            method: "POST",
            headers: { Origin: "https://example.test" },
          },
        ),
        { DB: database, RATE_LIMIT: limiterDown } as unknown as Env,
      ),
    };
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(
      Object.fromEntries(
        Object.entries(responses).map(([name, response]) => [
          name,
          [response.status, response.headers.get("X-Massage-Note-Version")],
        ]),
      ),
    ).toEqual({
      ready: [200, version],
      notReady: [503, version],
      csrf: [200, version],
      missing: [404, version],
      forged: [403, version],
      outsideV1: [404, version],
      limiterDown: [503, version],
    });
    // The header sits beside the existing ones without replacing them.
    expect(responses.ready.headers.get("Cache-Control")).toBe("no-cache");
    expect(responses.missing.headers.get("Cache-Control")).toBe("no-store");
    expect(responses.missing.headers.get("X-Request-Id")).toBeTruthy();
    const document = await run("/finance").response;
    expect(document.headers.has("X-Massage-Note-Version")).toBe(false);
  });
});

describe("Cloudflare auth entry points", () => {
  it("sets a ten-minute CSRF cookie that matches the response token", async () => {
    const response = await run("/api/v1/auth/csrf").response;
    const { csrfToken } = await response.json<{ csrfToken: string }>();
    expect(csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(response.headers.get("Set-Cookie")).toContain(
      `massage_csrf=${csrfToken}; Max-Age=600; Path=/`,
    );
    expect(response.headers.get("Set-Cookie")).toContain("Secure; SameSite=Lax");
  });

  it("queries account status using the normalized phone without returning the password hash", async () => {
    const first = vi.fn(async () => ({ hasPassword: 1 }));
    const bind = vi.fn(() => ({ first }));
    const prepare = vi.fn(() => ({ bind }));
    const database = { prepare } as unknown as Env["DB"];
    const response = await run(
      "/api/v1/auth/account-status",
      {
        method: "POST",
        body: JSON.stringify({ phoneE164: "+15551234567" }),
        headers: { "Content-Type": "application/json", Origin: "https://example.test" },
      },
      database,
    ).response;
    expect(response.status).toBe(201);
    expect(bind).toHaveBeenCalledWith("+15551234567");
    expect(await response.json()).toEqual({ exists: true, hasPassword: true });
  });

  it("rejects a forged origin before reading the database or expiring the session", async () => {
    const response = await run("/api/v1/auth/session", {
      method: "DELETE",
      headers: { Origin: "https://elsewhere.test", "X-Request-Id": "test-request-0001" },
    }).response;
    expect(response.status).toBe(403);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await response.json()).toMatchObject({
      code: "CSRF_ORIGIN_REJECTED",
      requestId: "test-request-0001",
    });
    const valid = await run("/api/v1/auth/session", {
      method: "DELETE",
      headers: { Origin: "https://example.test" },
    }).response;
    expect(await valid.json()).toEqual({ authenticated: false });
    expect(valid.headers.get("Set-Cookie")).toContain("massage_note_session=; Path=/");
  });
});

it("uses the server's time when the device clock is more than ten minutes off, keeping the device time zone", async () => {
  const { readDeviceTime } = await import("../src/api-http.mts");
  const { deviceClockPolicy } = await import("../../api/src/common/device-clock.ts");
  const relaxed = deviceClockPolicy.maxSkewMs;
  deviceClockPolicy.maxSkewMs = 10 * 60_000;
  try {
    const at = (offsetMs: number) =>
      readDeviceTime(
        new Request("https://worker.test/api/v1/me", {
          headers: {
            "X-Device-Timezone": "Asia/Tokyo",
            "X-Device-Time": new Date(Date.now() + offsetMs).toISOString(),
          },
        }),
      )!;
    expect(Math.abs(at(5 * 60_000).now.getTime() - (Date.now() + 5 * 60_000))).toBeLessThan(1_000);
    const forged = at(-3 * 24 * 60 * 60_000);
    expect(Math.abs(forged.now.getTime() - Date.now())).toBeLessThan(1_000);
    expect(forged.timezone).toBe("Asia/Tokyo");
  } finally {
    deviceClockPolicy.maxSkewMs = relaxed;
  }
});
