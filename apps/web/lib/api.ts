import {
  isAppLocale,
  registerCatalogNamesFromPayload,
  translateApiError,
  translateText,
} from "./i18n";
import { isPortfolioDemo } from "./demo-mode";
import { reportDatabaseQuotaExhausted, reportServiceAvailable } from "./service-pause";
import { noteServerVersion, serverVersionHeader, trackPendingWrite } from "./version-reload";

export const apiBase = isPortfolioDemo
  ? "/__demo_api_disabled__"
  : (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1");

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly latestResource?: unknown;

  constructor(status: number, payload: unknown) {
    const body = payload as {
      messageZh?: string;
      message?: string;
      code?: string;
      latestResource?: unknown;
      resumesAt?: unknown;
    } | null;
    const code = body?.code ?? "REQUEST_FAILED";
    const message = body?.messageZh ?? body?.message ?? "请求失败，请稍后重试";
    const locale =
      typeof document !== "undefined" && isAppLocale(document.documentElement.lang)
        ? document.documentElement.lang
        : "zh-CN";
    super(translateApiError(code, message, locale));
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.latestResource = body?.latestResource;
    if (code === "DATABASE_QUOTA_EXHAUSTED") reportDatabaseQuotaExhausted(body?.resumesAt);
  }
}

interface ApiRequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  idempotent?: boolean;
  /**
   * Abort the request after this many milliseconds, including reading the response body, and reject with a
   * `RequestTimeoutError`. Used by background reads and repeatable server preparation that a refresh queue waits on.
   * User-submitted writes leave it unset so the client can report the actual outcome.
   */
  timeoutMs?: number;
  /**
   * Receives the headers of a successful response before it resolves. Opt-in for reads that use optional headers
   * (store revision, weekly dispatch state). The NAS, older Workers and the portfolio demo send none or never call it.
   */
  responseHeaders?: (headers: Headers) => void;
}

/** Default limit for background refresh reads, so one stalled fetch cannot freeze a serialized refresh queue. */
export const refreshReadTimeoutMs = 15_000;

export class RequestTimeoutError extends Error {
  constructor() {
    const locale =
      typeof document !== "undefined" && isAppLocale(document.documentElement.lang)
        ? document.documentElement.lang
        : "zh-CN";
    super(translateText("网络连接失败，请检查网络后重试", locale));
    this.name = "RequestTimeoutError";
  }
}

function timeoutSignal(
  timeoutMs: number | undefined,
  callerSignal: AbortSignal | null | undefined,
) {
  if (timeoutMs === undefined || !(timeoutMs > 0)) return undefined;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forward = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) forward();
  else callerSignal?.addEventListener("abort", forward, { once: true });
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose() {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", forward);
    },
  };
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  if (process.env.NEXT_PUBLIC_PORTFOLIO_DEMO === "true") {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const { demoRequest } = await import("../demo/client");
    try {
      const payload = demoRequest(path, options.method ?? "GET");
      registerCatalogNamesFromPayload(payload, path);
      return payload as T;
    } catch (error) {
      if (error instanceof Error && "status" in error && "code" in error) {
        throw new ApiError(Number(error.status), { code: error.code, message: error.message });
      }
      throw error;
    }
  }
  const { body, idempotent, timeoutMs, responseHeaders, ...requestOptions } = options;
  const headers = new Headers(requestOptions.headers);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (typeof document !== "undefined" && isAppLocale(document.documentElement.lang)) {
    headers.set("Accept-Language", document.documentElement.lang);
  }
  if (typeof window !== "undefined") {
    headers.set("X-Device-Timezone", Intl.DateTimeFormat().resolvedOptions().timeZone);
    headers.set("X-Device-Time", new Date().toISOString());
  }
  if (idempotent && !headers.has("Idempotency-Key"))
    headers.set("Idempotency-Key", crypto.randomUUID());
  const timeout = timeoutSignal(timeoutMs, requestOptions.signal);
  // A version reload waits for every write to settle, so its outcome is always shown.
  const method = (requestOptions.method ?? "GET").toUpperCase();
  const writeSettled = method === "GET" || method === "HEAD" ? undefined : trackPendingWrite();
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(`${apiBase}${path}`, {
      ...requestOptions,
      ...(timeout ? { signal: timeout.signal } : {}),
      headers,
      credentials: "include",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    payload = response.status === 204 ? null : await response.json().catch(() => null);
  } catch (error) {
    if (timeout?.timedOut()) throw new RequestTimeoutError();
    throw error;
  } finally {
    timeout?.dispose();
    writeSettled?.();
  }
  // An abort while reading the body leaves no payload; it must not resolve as an empty success.
  if (timeout?.signal.aborted)
    throw timeout.timedOut()
      ? new RequestTimeoutError()
      : new DOMException("Aborted", "AbortError");
  noteServerVersion(response.headers?.get(serverVersionHeader) ?? null);
  if (!response.ok) throw new ApiError(response.status, payload);
  reportServiceAvailable();
  registerCatalogNamesFromPayload(payload, path);
  if (responseHeaders && response.headers) responseHeaders(response.headers);
  return payload as T;
}

export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "操作失败，请稍后重试";
  const locale =
    typeof document !== "undefined" && isAppLocale(document.documentElement.lang)
      ? document.documentElement.lang
      : "zh-CN";
  return translateText(message, locale);
}
