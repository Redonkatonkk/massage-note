import apiPackage from "../../api/package.json" with { type: "json" };
import {
  DEFAULT_LOCALE,
  isAppLocale,
  LOCALE_COOKIE,
  type AppLocale,
} from "../../web/lib/locale.ts";
import { shareSecurityHeaders, webSecurityHeaders } from "../../web/lib/security-headers.ts";
import { findApiRoute } from "./api-routes.mts";
import { apiRateLimitRule } from "../../../packages/contracts/src/rate-limit.ts";
import {
  ApiHttpError,
  apiError,
  nativeClient,
  readDeviceTime,
  unchangedResponseHeader,
} from "./api-http.mts";
import {
  clientUpgradeRequired,
  clientUpgradeRequiredError,
} from "../../api/src/auth/native-client.ts";
import { prefetchSessionVerification } from "./identity-d1.mts";
import { isRateLimited } from "./rate-limit.ts";
import { scheduleClosings } from "./closing-scheduler.mts";
import { prepareUpcomingDispatch, scheduleDispatchSms } from "./dispatch-scheduler.mts";
import { notifyRealtime } from "./realtime-routes.mts";
import { handleBackupExport } from "./backup-export.mts";
import { recordWarmup, warmUp } from "./startup-warmup.mts";
export { ApiRateLimit } from "./rate-limit.ts";
export { AuthProcessor } from "./auth-processor.ts";
export { ClosingScheduler } from "./closing-scheduler.mts";
export { DispatchScheduler } from "./dispatch-scheduler.mts";
export { StoreRealtime } from "./realtime-room.mts";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  RATE_LIMIT: DurableObjectNamespace;
  AUTH_PROCESSOR?: DurableObjectNamespace;
  CLOSING_SCHEDULER: DurableObjectNamespace;
  DISPATCH_SCHEDULER: DurableObjectNamespace;
  REALTIME?: DurableObjectNamespace;
  WEB_ORIGIN?: string;
  SESSION_COOKIE_NAME?: string;
  DISPATCH_ROTATION_STORE_ID?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_TRANSCRIPTION_API_KEY?: string;
  AI_TRANSCRIPTION_PROVIDER?: string;
  MINIMAX_API_KEY?: string;
  MINIMAX_API_BASE_URL?: string;
  LANGBOT_WORK_TOKEN?: string;
  BACKUP_EXPORT_TOKEN?: string;
  /** Oldest iOS App version (`x.y.z`) the API still serves; older native requests get 426. Unset: no check. */
  IOS_MIN_CLIENT_VERSION?: string;
}

/**
 * Every API response names the deployed release (the version `store-data.mts` writes into backups), so a client can
 * notice it runs an older bundle. The NAS server does not send it; clients treat a missing header as unknown.
 */
const appVersionHeader = "X-Massage-Note-Version";
const appVersion = apiPackage.version;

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
  const load = (asset: string) =>
    assets.fetch(
      new Request(new URL(`${directory}${asset}`, request.url), { method: request.method }),
    );
  const response = await load(file);
  const missing = response.status === 404;
  const content = missing ? await load("/404.html") : response;
  const headers = new Headers(content.headers);
  const socketOrigin = new URL(request.url);
  socketOrigin.protocol = socketOrigin.protocol === "https:" ? "wss:" : "ws:";
  for (const [name, value] of Object.entries(webSecurityHeaders(socketOrigin.origin, true)))
    headers.set(name, value);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Vary", "Cookie");
  if (isUnder(path, "/share")) {
    for (const [name, value] of Object.entries(shareSecurityHeaders)) headers.set(name, value);
  }
  return new Response(content.body, { status: missing ? 404 : content.status, headers });
}

/**
 * Whether the Worker may start the session verification while the rate limiter answers. Only rate-limited requests have
 * a limiter round trip to overlap, and only store and account routes always verify the browser's session cookie: never
 * the auth routes (login, logout and revocation use other AuthProcessor paths), public shares, health, or the bearer-only
 * agent and LangBot routes. A cross-site request is rejected by its handler before authentication, so it is left out too.
 * Realtime connects (`events`) are long-lived, so overlapping saves nothing that matters, while a limited client retries
 * them every second: a prefetch would spend an AuthProcessor request on each of those 429s.
 */
function prefetchesSession(request: Request, url: URL, path: string, agentRequest: boolean) {
  const rule = apiRateLimitRule(request.method, path);
  if (agentRequest || !rule || rule.name === "events") return false;
  if (!path.startsWith("/api/v1/stores/") && !path.startsWith("/api/v1/me/")) return false;
  const origin = request.headers.get("Origin");
  return (
    (!origin || origin === url.origin) && request.headers.get("Sec-Fetch-Site") !== "cross-site"
  );
}

async function handleApi(request: Request, url: URL, env: Env, execution?: ExecutionContext) {
  const supplied = request.headers.get("X-Request-Id");
  const requestId =
    supplied && /^[A-Za-z0-9._:-]{8,128}$/.test(supplied) ? supplied : crypto.randomUUID();
  const path = url.pathname.replace(/\/+$/, "");
  const notifyStore = (storeId: string) => {
    if (env.REALTIME && execution) execution.waitUntil(notifyRealtime(env.REALTIME, storeId));
  };
  let response: Response;
  try {
    // A native App request (see native-client.ts) is checked against the minimum version before anything else; no D1 read.
    const native = nativeClient(request);
    if (clientUpgradeRequired(native, env.IOS_MIN_CLIENT_VERSION)) {
      throw new ApiHttpError(
        clientUpgradeRequiredError.status,
        clientUpgradeRequiredError.code,
        clientUpgradeRequiredError.messageZh,
      );
    }
    const route = path.startsWith("/api/v1/")
      ? findApiRoute(request.method, path.slice("/api/v1".length))
      : undefined;
    const agentRequest =
      ((path.startsWith("/api/v1/closing-delivery-agent/") ||
        path.startsWith("/api/v1/employee-settlement-delivery-agent/") ||
        path.startsWith("/api/v1/dispatch-sms-agent/jobs/")) &&
        request.headers.get("Authorization")?.startsWith("Bearer mna_")) ||
      // LangBot sends no Origin header. These routes accept only the LANGBOT_WORK_TOKEN bearer and never a cookie.
      ((path === "/api/v1/integrations/langbot/work-context" ||
        path === "/api/v1/integrations/langbot/work-events") &&
        request.headers.get("Authorization")?.startsWith("Bearer "));
    const write = ["POST", "PUT", "PATCH", "DELETE"].includes(request.method);
    // A native request cannot be forged by another site (a custom header needs a preflight no route approves) and reads
    // its session only from Authorization, never the browser's cookie, so it needs no Origin.
    if (
      route &&
      write &&
      !agentRequest &&
      !native &&
      request.headers.get("Origin") !== url.origin
    ) {
      throw new ApiHttpError(403, "CSRF_ORIGIN_REJECTED", "请求来源不受信任，请刷新页面后重试");
    }
    const sessionCookieName = env.SESSION_COOKIE_NAME ?? "massage_note_session";
    // Starts no D1 read: the limiter still answers before any handler runs, and a 429 or 503 wins over the auth result.
    const sessionVerification =
      route && prefetchesSession(request, url, path, agentRequest === true)
        ? prefetchSessionVerification(request, sessionCookieName, env.AUTH_PROCESSOR)
        : undefined;
    const limited = await isRateLimited(request, path, env.RATE_LIMIT).catch(() => {
      throw new ApiHttpError(503, "RATE_LIMIT_UNAVAILABLE", "服务暂时不可用，请稍后再试");
    });
    if (limited) throw new ApiHttpError(429, "RATE_LIMITED", "操作过于频繁，请稍后再试");
    if (!route) throw new ApiHttpError(404, "HTTP_404", "没有找到请求的内容");
    response = await route.handler({
      request,
      requestId,
      params: route.params,
      database: env.DB,
      sessionCookieName,
      sessionVerification,
      webOrigin: env.WEB_ORIGIN,
      authProcessor: env.AUTH_PROCESSOR,
      dispatchRotationStoreId: env.DISPATCH_ROTATION_STORE_ID,
      realtime: env.REALTIME,
      notifyStore,
      deviceTime: readDeviceTime(request),
      env: env as unknown as Readonly<Record<string, unknown>>,
    });
    // A route that committed nothing marks its response; every other successful store write wakes the realtime room.
    if (
      response.ok &&
      write &&
      route.params.storeId &&
      !response.headers.has(unchangedResponseHeader)
    )
      notifyStore(route.params.storeId);
  } catch (error) {
    response = apiError(error, requestId);
  }
  const headers = new Headers(response.headers);
  headers.delete(unchangedResponseHeader);
  headers.set("X-Request-Id", requestId);
  headers.set(appVersionHeader, appVersion);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Permissions-Policy", "camera=(), geolocation=(), payment=(), usb=()");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if (!headers.has("Cache-Control"))
    headers.set("Cache-Control", path.includes("/health") ? "no-cache" : "no-store");
  if (
    isUnder(path, "/api/v1/public/employee-settlements") ||
    isUnder(path, "/api/v1/public/daily-snapshots")
  ) {
    headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  }
  return new Response(response.body, {
    status: response.status,
    headers,
    ...(response.webSocket && { webSocket: response.webSocket }),
  });
}

const worker = {
  async scheduled(_controller, env) {
    await Promise.all([
      scheduleClosings(env.CLOSING_SCHEDULER),
      scheduleDispatchSms(env.DISPATCH_SCHEDULER),
      prepareUpcomingDispatch(env.DISPATCH_SCHEDULER),
    ]);
  },
  async fetch(request: Request, env: Env, execution?: ExecutionContext) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (isUnder(pathname, "/api")) return handleApi(request, url, env, execution);
    if (isUnder(pathname, "/_mn-backup"))
      return handleBackupExport(request, env.DB, env.BACKUP_EXPORT_TOKEN);
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      return new Response(null, { status: 400 });
    }
    if (
      isUnder(decodedPath, "/_mn-pages") ||
      decodedPath.includes("\\") ||
      decodedPath.includes("\0") ||
      decodedPath.includes("/../")
    ) {
      return new Response(null, { status: 404 });
    }
    if (request.method !== "GET" && request.method !== "HEAD")
      return new Response(null, { status: 405 });
    // The recovery tool's approved OAuth information page; its other files are served as static assets.
    if (pathname === "/backup-info")
      return Response.redirect(new URL("/backup-info/", url).toString(), 308);
    if (pathname === "/backup-info/")
      return env.ASSETS.fetch(
        new Request(new URL("/backup-info/index.html", url), { method: request.method }),
      );
    return serveDocument(request, pathname, env.ASSETS);
  },
} satisfies ExportedHandler<Env>;

// Runs the busiest API requests against a synthetic replay while the module loads, so real requests find their code
// compiled; see startup-warmup.mts. Only in the Workers runtime: Node tests import this module too.
if (navigator.userAgent === "Cloudflare-Workers")
  recordWarmup(await warmUp((request, env) => worker.fetch(request, env)));

export default worker;
