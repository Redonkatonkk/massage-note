import { describe, expect, it, vi } from "vitest";
import { unchangedResponseHeader, type ApiContext } from "../src/api-http.mts";
import { verifiedIdentity } from "../src/identity-d1.mts";

// Every route resolves to a stub that verifies the session the way store routes do, so these tests see only the
// Worker's ordering of the rate limiter, the session verification and the realtime wake-up.
const handled = vi.hoisted(() => ({ unchanged: false, verify: true }));
vi.mock("../src/api-routes.mts", () => ({
  findApiRoute: (_method: string, path: string) => ({
    params: { storeId: path.split("/")[2] },
    handler: async (context: ApiContext) => {
      const identity = handled.verify ? await verifiedIdentity(context) : { uid: "none" };
      // A second verification in the same request (retry paths) reuses the prefetched one.
      if (handled.verify) await verifiedIdentity(context);
      return Response.json(identity, {
        headers: handled.unchanged ? { [unchangedResponseHeader]: "1" } : {},
      });
    },
  }),
}));
const { default: worker } = await import("../src/worker.ts");

type Env = Parameters<typeof worker.fetch>[1];
const origin = "https://prefetch.test";
const store = "20000000-0000-4000-8000-000000000001";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(
  limiter: () => Promise<Response>,
  auth: (operation: string) => Promise<Response> = async () => Response.json({ uid: "owner" }),
) {
  const events: string[] = [];
  const env = {
    DB: {} as D1Database,
    RATE_LIMIT: {
      getByName: () => ({
        fetch: async () => {
          events.push("limit:start");
          const result = await limiter();
          events.push("limit:end");
          return result;
        },
      }),
    },
    AUTH_PROCESSOR: {
      getByName: () => ({
        fetch: async (url: string) => {
          const operation = new URL(url).pathname;
          events.push(`auth:${operation}`);
          return auth(operation);
        },
      }),
    },
    REALTIME: {
      getByName: (name: string) => ({
        fetch: async () => {
          events.push(`notify:${name}`);
          return new Response(null);
        },
      }),
    },
  } as unknown as Env;
  const waits: Promise<unknown>[] = [];
  const execution = {
    waitUntil: (promise: Promise<unknown>) => {
      waits.push(promise);
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  const send = async (path: string, init: RequestInit = {}) => {
    const response = await worker.fetch(
      new Request(`${origin}/api/v1${path}`, {
        ...init,
        headers: { Cookie: "massage_note_session=session-cookie", ...init.headers },
      }),
      env,
      execution,
    );
    await Promise.all(waits);
    return response;
  };
  return { events, send };
}

const write = { method: "POST", headers: { Origin: origin } };

describe("session verification overlaps the rate limiter", () => {
  it("starts verify-session before the limiter answers and verifies only once", async () => {
    handled.verify = true;
    const gate = deferred<Response>();
    const { events, send } = setup(() => gate.promise);
    const pending = send(`/stores/${store}/work-records`, write);
    await vi.waitFor(() => expect(events).toContain("auth:/verify-session"));
    expect(events).not.toContain("limit:end");
    gate.resolve(new Response(null, { status: 204 }));
    const response = await pending;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ uid: "owner" });
    expect(events.filter((event) => event.startsWith("auth:"))).toEqual(["auth:/verify-session"]);
  });

  it("answers 429 and 503 from the limiter even when the session is invalid", async () => {
    const invalid = async () =>
      Response.json({ code: "INVALID_SESSION", messageZh: "请重新登录" }, { status: 401 });
    const limited = await setup(async () => new Response(null, { status: 429 }), invalid).send(
      `/stores/${store}/work-records`,
      write,
    );
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ code: "RATE_LIMITED" });
    const unavailable = await setup(async () => new Response(null, { status: 500 }), invalid).send(
      `/stores/${store}/work-records`,
      write,
    );
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: "RATE_LIMIT_UNAVAILABLE" });
    const rejected = await setup(async () => new Response(null, { status: 204 }), invalid).send(
      `/stores/${store}/work-records`,
      write,
    );
    expect(rejected.status).toBe(401);
    expect(await rejected.json()).toMatchObject({ code: "INVALID_SESSION" });
  });

  it("never spends a session verification on a realtime connect the limiter rejects", async () => {
    handled.verify = true;
    const gate = deferred<Response>();
    const { events, send } = setup(() => gate.promise);
    const pending = send(`/stores/${store}/events`, { headers: { Origin: origin } });
    await vi.waitFor(() => expect(events).toContain("limit:start"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(events).toEqual(["limit:start"]);
    gate.resolve(new Response(null, { status: 429 }));
    expect((await pending).status).toBe(429);
    expect(events.filter((event) => event.startsWith("auth:"))).toEqual([]);
  });

  it("never prefetches for auth, public, unlimited or cross-site requests", async () => {
    handled.verify = false;
    try {
      for (const [path, init] of [
        ["/auth/session", { method: "DELETE", headers: { Origin: origin } }],
        ["/auth/session", { method: "POST", headers: { Origin: origin } }],
        ["/public/daily-snapshots/abc", {}],
        [`/stores/${store}/board`, {}],
        [`/stores/${store}/events`, { headers: { Origin: "https://elsewhere.test" } }],
        [`/stores/${store}/events`, { headers: { "Sec-Fetch-Site": "cross-site" } }],
      ] as const) {
        const { events, send } = setup(async () => new Response(null, { status: 204 }));
        expect((await send(path, init)).status, path).toBe(200);
        expect(
          events.filter((event) => event.startsWith("auth:")),
          path,
        ).toEqual([]);
      }
    } finally {
      handled.verify = true;
    }
  });
});

describe("native App sessions", () => {
  it("prefetch the bearer session, never the cookie, with one verification and no D1 read", async () => {
    handled.verify = true;
    const verified: string[] = [];
    const env = {
      DB: new Proxy(
        {},
        {
          get: () => {
            throw new Error("D1 must not be read");
          },
        },
      ),
      RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
      AUTH_PROCESSOR: {
        getByName: () => ({
          fetch: async (_url: string, init: { body: string }) => {
            verified.push((JSON.parse(init.body) as { value: string }).value);
            return Response.json({ uid: "owner" });
          },
        }),
      },
    } as unknown as Env;
    const response = await worker.fetch(
      new Request(`${origin}/api/v1/stores/${store}/work-records`, {
        method: "POST",
        headers: {
          "X-Massage-Note-Client": "ios/1.0.0",
          Authorization: "Bearer app-session",
          Cookie: "massage_note_session=session-cookie",
        },
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(verified).toEqual(["app-session"]);
  });
});

describe("the internal unchanged marker", () => {
  it("skips the realtime wake-up and never reaches the client", async () => {
    handled.verify = true;
    handled.unchanged = true;
    try {
      const { events, send } = setup(async () => new Response(null, { status: 204 }));
      const response = await send(
        `/stores/${store}/boards/2026-12-16/apply-weekly-dispatch`,
        write,
      );
      expect(response.status).toBe(200);
      expect(response.headers.has(unchangedResponseHeader)).toBe(false);
      expect(response.headers.get("X-Massage-Note-Version")).toMatch(/^\d+\.\d+\.\d+$/);
      expect(events.some((event) => event.startsWith("notify:"))).toBe(false);
    } finally {
      handled.unchanged = false;
    }
    const { events, send } = setup(async () => new Response(null, { status: 204 }));
    expect(
      (await send(`/stores/${store}/boards/2026-12-16/apply-weekly-dispatch`, write)).status,
    ).toBe(200);
    expect(events).toContain(`notify:${store}`);
  });
});
