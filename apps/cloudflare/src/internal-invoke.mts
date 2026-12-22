import { findApiRoute } from "./api-routes.mts";
import { ApiHttpError, type ApiContext, type TrustedWorkBot } from "./api-http.mts";

export interface InternalApiCall {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** A path below `/api/v1`, such as `/stores/:storeId/work-records`, with parameters already substituted. */
  path: string;
  query?: Readonly<Record<string, string | readonly string[] | undefined>>;
  body?: unknown;
  idempotencyKey?: string;
  /**
   * The Firebase UID the server already authenticated for this call, such as the member bound to a LangBot sender.
   * Omit it to reuse the caller's session cookie, which the route verifies again.
   */
  actingUid?: string;
  /** Act as the member behind a verified LangBot binding, with NAS `WorkBotAccess` rules. Excludes `actingUid`. */
  actingWorkBot?: TrustedWorkBot;
}

export interface InternalApiResult {
  status: number;
  body: unknown;
  headers: Headers;
}

/**
 * Runs a registered API route in the same Worker invocation, with the same validation, permissions, idempotency and
 * transactions as a browser request. AI store actions and the work bot use it instead of calling D1 modules directly,
 * so they cannot bypass the rules of the workspace forms. Errors propagate as `ApiHttpError`.
 */
export async function invokeApiRoute(
  context: ApiContext,
  call: InternalApiCall,
): Promise<InternalApiResult> {
  if (call.actingUid && call.actingWorkBot)
    throw new Error("An internal call has one acting identity");
  const route = findApiRoute(call.method, call.path);
  if (!route) throw new ApiHttpError(404, "HTTP_404", "没有找到请求的内容");
  const origin = new URL(context.request.url).origin;
  const url = new URL(`/api/v1${call.path}`, origin);
  for (const [name, value] of Object.entries(call.query ?? {})) {
    if (value === undefined) continue;
    for (const item of typeof value === "string" ? [value] : value)
      url.searchParams.append(name, item);
  }
  const headers = new Headers({ Origin: origin, Accept: "application/json" });
  const cookie = context.request.headers.get("Cookie");
  if (!call.actingUid && !call.actingWorkBot && cookie) headers.set("Cookie", cookie);
  for (const name of ["X-Device-Timezone", "X-Device-Time", "Accept-Language"]) {
    const value = context.request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (call.idempotencyKey) headers.set("Idempotency-Key", call.idempotencyKey);
  const hasBody = call.body !== undefined && call.method !== "GET";
  if (hasBody) headers.set("Content-Type", "application/json");
  const request = new Request(url, {
    method: call.method,
    headers,
    ...(hasBody && { body: JSON.stringify(call.body) }),
  });
  const response = await route.handler({
    ...context,
    request,
    params: route.params,
    trustedIdentity: call.actingUid ? { uid: call.actingUid } : undefined,
    trustedWorkBot: call.actingWorkBot,
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!response.ok) {
    const error = (body && typeof body === "object" ? body : {}) as {
      code?: string;
      messageZh?: string;
      fieldErrors?: Record<string, string[]>;
      latestResource?: object;
    };
    throw new ApiHttpError(
      response.status,
      error.code ?? `HTTP_${response.status}`,
      error.messageZh ?? "请求失败",
      error.fieldErrors,
      error.latestResource,
    );
  }
  return { status: response.status, body, headers: response.headers };
}
