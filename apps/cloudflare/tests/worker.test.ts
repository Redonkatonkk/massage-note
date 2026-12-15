import { describe, expect, it, vi } from "vitest";
import worker from "../src/worker";

type Env = Parameters<typeof worker.fetch>[1];

function run(path: string, options: RequestInit = {}) {
  const fetchAsset = vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    return new Response(request.method === "HEAD" ? null : pathname, { status: pathname.endsWith("/missing.html") ? 404 : 200 });
  });
  const assets = { fetch: fetchAsset } as unknown as Env["ASSETS"];
  const rateLimit = { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) } as unknown as Env["RATE_LIMIT"];
  const response = worker.fetch(new Request(`https://example.test${path}`, options), { ASSETS: assets, DB: {} as Env["DB"], RATE_LIMIT: rateLimit });
  return { response, fetchAsset };
}

describe("Cloudflare document routing", () => {
  it("selects a localized deep link and preserves the private share headers", async () => {
    const { response } = run("/share/daily-snapshot?ignored=private", { headers: { Cookie: "session=private; massage_note_locale=en-US" } });
    const html = await response;
    expect(await html.text()).toBe("/_mn-pages/en-US/share/daily-snapshot.html");
    expect(html.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(html.headers.get("Cache-Control")).toBe("no-store");
    expect(html.headers.get("Vary")).toBe("Cookie");
  });

  it("loads Next route payloads in the same language and never forwards cookies to assets", async () => {
    const { response, fetchAsset } = run("/finance/__next._tree.txt?_rsc=1", { headers: { Cookie: "massage_note_locale=en-US" } });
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

  it("blocks direct access to hidden documents and keeps unfinished API routes out of the static fallback", async () => {
    const direct = run("/_mn-pages/en-US/login.html");
    expect((await direct.response).status).toBe(404);
    expect(direct.fetchAsset).not.toHaveBeenCalled();
    const unsupported = run("/api/v1/stores", { method: "POST" });
    expect((await unsupported.response).status).toBe(404);
    expect(unsupported.fetchAsset).not.toHaveBeenCalled();
    expect((await run("/api/v1/health/ready").response).status).toBe(503);
  });
});
