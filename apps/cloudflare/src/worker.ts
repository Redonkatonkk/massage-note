import { DEFAULT_LOCALE, isAppLocale, LOCALE_COOKIE, type AppLocale } from "../../web/lib/locale.ts";
import { shareSecurityHeaders, webSecurityHeaders } from "../../web/lib/security-headers.ts";
import { apiResponse, apiRoutes } from "./api-routes.mts";
import { isRateLimited } from "./rate-limit.ts";
export { ApiRateLimit } from "./rate-limit.ts";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  RATE_LIMIT: DurableObjectNamespace;
}

function selectedLocale(request: Request): AppLocale {
  for (const cookie of request.headers.get("Cookie")?.split(";") ?? []) {
    const [name, ...parts] = cookie.trim().split("=");
    if (name !== LOCALE_COOKIE) continue;
    const value = parts.join("=");
    return isAppLocale(value) ? value : DEFAULT_LOCALE;
  }
  return DEFAULT_LOCALE;
}

function isUnder(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

async function serveDocument(request: Request, pathname: string, assets: Fetcher) {
  const path = pathname.replace(/\/+$/, "") || "/";
  const file = path === "/" ? "/index.html" : /\.[a-z0-9]+$/i.test(path) ? path : `${path}.html`;
  const directory = `/_mn-pages/${selectedLocale(request)}`;
  const load = (asset: string) => assets.fetch(new Request(new URL(`${directory}${asset}`, request.url), { method: request.method }));
  const response = await load(file);
  const missing = response.status === 404;
  const content = missing ? await load("/404.html") : response;
  const headers = new Headers(content.headers);
  for (const [name, value] of Object.entries(webSecurityHeaders("", true))) headers.set(name, value);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Vary", "Cookie");
  if (isUnder(path, "/share")) {
    for (const [name, value] of Object.entries(shareSecurityHeaders)) headers.set(name, value);
  }
  return new Response(content.body, { status: missing ? 404 : content.status, headers });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (isUnder(pathname, "/api")) {
      const handler = apiRoutes.get(`${request.method} ${pathname.replace(/^\/api\/v1(?=\/)/, "")}`);
      if (handler) return handler();
      try {
        if (await isRateLimited(request, pathname, env.RATE_LIMIT)) {
          return apiResponse({ code: "RATE_LIMITED", messageZh: "操作过于频繁，请稍后再试" }, 429);
        }
      } catch {
        return apiResponse({ code: "RATE_LIMIT_UNAVAILABLE" }, 503);
      }
      return apiResponse({ code: "NOT_FOUND" }, 404);
    }
    let decodedPath: string;
    try { decodedPath = decodeURIComponent(pathname); }
    catch { return new Response(null, { status: 400 }); }
    if (isUnder(decodedPath, "/_mn-pages") || decodedPath.includes("\\") || decodedPath.includes("\0") || decodedPath.includes("/../")) {
      return new Response(null, { status: 404 });
    }
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    return serveDocument(request, pathname, env.ASSETS);
  },
} satisfies ExportedHandler<Env>;
