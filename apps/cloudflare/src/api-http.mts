import { jsonSafeInteger } from "../../api/src/common/json-money.ts";
import { isD1DailyQuotaError, nextD1QuotaReset } from "./d1-quota.mts";
import { trustedDeviceInstant } from "../../api/src/common/device-clock.ts";
import { isTimeZone } from "../../../packages/domain/src/zoned-time.ts";
import {
  nativeClientHeader,
  parseNativeClient,
  type NativeClient,
} from "../../api/src/auth/native-client.ts";
import type { FirebaseIdentity } from "./auth-processor.ts";

const bodyLimit = 100 * 1024;

export class ApiHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: Record<string, string[]> | undefined;
  readonly latestResource: object | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    fieldErrors?: Record<string, string[]>,
    latestResource?: object,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.latestResource = latestResource;
  }
}

export interface ApiContext {
  request: Request;
  requestId: string;
  params: Readonly<Record<string, string | undefined>>;
  database: D1Database;
  sessionCookieName: string;
  webOrigin?: string | undefined;
  realtime?: DurableObjectNamespace | undefined;
  notifyStore?: ((storeId: string) => void) | undefined;
  authProcessor?: DurableObjectNamespace | undefined;
  dispatchRotationStoreId?: string | undefined;
  deviceTime?: { timezone: string; now: Date } | undefined;
  /** Set only by `invokeApiRoute` for a caller the server already authenticated. Never read from a request. */
  trustedIdentity?: { uid: string } | undefined;
  /**
   * Set only by `invokeApiRoute` for the WeChat work bot: the route acts as the bound member (NAS `WorkBotAccess`), even
   * when that member has no login account. Never read from a request.
   */
  trustedWorkBot?: TrustedWorkBot | undefined;
  /** Secrets and configuration for the AI gateway, the LangBot integration and similar optional services. */
  env?: Readonly<Record<string, unknown>> | undefined;
  /**
   * Set only by the Worker: the `verify-session` call it started for this session cookie while the rate limiter ran.
   * `verifiedIdentity` reuses it only for the same cookie. Never read from a request.
   */
  sessionVerification?: { cookie: string; identity: Promise<FirebaseIdentity> } | undefined;
}

/**
 * Internal response header a store write sets when it is certain it committed nothing (for example applying an empty
 * weekly dispatch). The Worker then skips the realtime wake-up and always removes the header before the response leaves.
 */
export const unchangedResponseHeader = "X-Massage-Note-Unchanged";

export interface TrustedWorkBot {
  bindingId: string;
  membershipId: string;
  storeId: string;
}

export type ApiHandler = (context: ApiContext) => Response | Promise<Response>;

/** The native App a request names with `X-Massage-Note-Client: ios/x.y.z`; `undefined` (a web request) when missing or malformed. */
export function nativeClient(request: Request): NativeClient | undefined {
  return parseNativeClient(request.headers.get(nativeClientHeader));
}

export function readDeviceTime(request: Request) {
  const timezone = request.headers.get("X-Device-Timezone");
  const instant = request.headers.get("X-Device-Time");
  if (!timezone && !instant) return undefined;
  const invalid = () => new ApiHttpError(400, "HTTP_400", "设备日期或时区无效");
  if (!timezone || !instant || !/^\d{4}-\d{2}-\d{2}T/.test(instant)) throw invalid();
  const device = new Date(instant);
  if (!Number.isFinite(device.getTime())) throw invalid();
  if (!isTimeZone(timezone)) throw invalid();
  return { timezone, now: trustedDeviceInstant(device) };
}

function paramValues(params: URLSearchParams): Record<string, unknown> {
  return Object.fromEntries(
    Array.from(new Set(params.keys()), (key) => {
      const values = params.getAll(key);
      return [key, values.length === 1 ? values[0] : values];
    }),
  );
}

export function readQuery(request: Request) {
  return paramValues(new URL(request.url).searchParams);
}

export function validate<T>(
  result:
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> };
      },
): T {
  if (result.success) return result.data;
  const fields: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  for (const issue of result.error.issues) {
    const path = issue.path.length ? issue.path.map(String).join(".") : "_form";
    (fields[path] ??= []).push(issue.message);
  }
  throw new ApiHttpError(400, "VALIDATION_FAILED", "请检查填写内容后重试", fields);
}

function oversized(message: string): ApiHttpError {
  return new ApiHttpError(413, "REQUEST_BODY_TOO_LARGE", message);
}

export async function readForm(
  request: Request,
  maxBytes = bodyLimit,
  tooLarge = "请求文件过大，导入文件不能超过 50 MiB",
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json" && contentType !== "application/x-www-form-urlencoded")
    return {};
  const limit = contentType === "application/json" ? maxBytes : bodyLimit;
  const declared = Number(request.headers.get("Content-Length"));
  if (declared > limit) throw oversized(tooLarge);
  if (!request.body) return {};

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.byteLength + length > limit) {
        await reader.cancel();
        throw oversized(tooLarge);
      }
      chunks.push(value);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (length === 0) return {};
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  if (contentType === "application/x-www-form-urlencoded") {
    return paramValues(new URLSearchParams(text));
  }
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object") throw new Error("Expected a JSON object or array");
    return value as Record<string, unknown>;
  } catch {
    throw new ApiHttpError(400, "INVALID_JSON_BODY", "请求内容格式不正确，请检查 JSON 文件");
  }
}

export function apiResponse(value: object, status: number, headers?: HeadersInit) {
  return apiJsonResponse(serializeApiJson(value), status, headers);
}

export function serializeApiJson(value: object) {
  return JSON.stringify(value, (_key, field: unknown) =>
    typeof field === "bigint" ? jsonSafeInteger(field) : field,
  );
}

export function apiJsonResponse(body: string, status: number, headers?: HeadersInit) {
  const outputHeaders = new Headers(headers);
  outputHeaders.set("Content-Type", "application/json");
  return new Response(body, { status, headers: outputHeaders });
}

export function apiError(error: unknown, requestId: string) {
  if (error instanceof ApiHttpError) {
    try {
      return apiResponse(
        {
          code: error.code,
          messageZh: error.message,
          requestId,
          ...(error.fieldErrors && { fieldErrors: error.fieldErrors }),
          ...(error.latestResource && { latestResource: error.latestResource }),
        },
        error.status,
      );
    } catch {
      // An out-of-range resource must never leak rounded values in an error response.
    }
  } else if (isD1DailyQuotaError(error)) {
    // Every D1 query fails until the reset; the client keeps one visible notice instead of a generic 500 per request.
    const now = new Date();
    const resumesAt = nextD1QuotaReset(now);
    console.warn(`D1 daily free quota exhausted, request ${requestId}`);
    return apiResponse(
      {
        code: "DATABASE_QUOTA_EXHAUSTED",
        messageZh: "云端数据库今日免费额度已用完，恢复前无法读取或保存，请稍后再试",
        requestId,
        resumesAt: resumesAt.toISOString(),
      },
      503,
      { "Retry-After": String(Math.ceil((resumesAt.getTime() - now.getTime()) / 1000)) },
    );
  } else {
    // NAS logged every unhandled exception with its request ID; without this line a 500 leaves no trace in Workers logs.
    // Log only the error itself, never the request body, which can hold financial or recipient data.
    console.error(
      `Unhandled exception, request ${requestId}`,
      error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error),
    );
  }
  return apiResponse(
    { code: "HTTP_500", messageZh: "系统暂时出现问题，请稍后再试", requestId },
    500,
  );
}
