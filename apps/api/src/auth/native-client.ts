import { parseCookieHeader } from "./cookie.js";

/**
 * The native App names itself with this header. A browser cannot add a custom header to a cross-site request without a
 * CORS preflight, and neither server approves one for it, so a request that carries it was not forged by another site.
 * That is why a native request skips the `Origin` check, and why it reads its session only from `Authorization`.
 */
export const nativeClientHeader = "X-Massage-Note-Client";

export interface NativeClient {
  platform: "ios";
  version: string;
}

const nativeClientPattern = /^ios\/(\d{1,4}\.\d{1,4}\.\d{1,4})$/;
const versionPattern = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** The native client a header value names, or `undefined` for a missing or malformed value (a web request). */
export function parseNativeClient(value: string | null | undefined): NativeClient | undefined {
  const match = typeof value === "string" ? nativeClientPattern.exec(value) : null;
  return match ? { platform: "ios", version: match[1]! } : undefined;
}

/** The token after `Bearer ` in an `Authorization` header value. */
export function bearerToken(value: string | null | undefined): string | undefined {
  const match = typeof value === "string" ? /^Bearer +(\S+) *$/i.exec(value) : null;
  return match?.[1];
}

/**
 * The session string of a request. A native request reads it only from `Authorization: Bearer` and ignores cookies; any
 * other request reads it only from the session cookie and ignores `Authorization`. The two never fall back to each other.
 */
export function sessionCredential(
  headers: {
    client: string | null | undefined;
    authorization: string | null | undefined;
    cookie: string | null | undefined;
  },
  cookieName: string,
): string | undefined {
  if (parseNativeClient(headers.client)) return bearerToken(headers.authorization);
  return parseCookieHeader(headers.cookie ?? undefined).get(cookieName);
}

function versionParts(value: string) {
  return value.split(".").map(Number);
}

/**
 * Whether a native client is older than `IOS_MIN_CLIENT_VERSION`. The three numbers are compared in order. An unset or
 * malformed minimum turns the check off, and a web request is never affected. Reads nothing but the two values.
 */
export function clientUpgradeRequired(
  client: NativeClient | undefined,
  minimum: string | undefined,
): boolean {
  if (!client || !minimum || !versionPattern.test(minimum.trim())) return false;
  const current = versionParts(client.version);
  const required = versionParts(minimum.trim());
  for (let index = 0; index < 3; index++) {
    if (current[index]! !== required[index]!) return current[index]! < required[index]!;
  }
  return false;
}

export const clientUpgradeRequiredError = {
  status: 426,
  code: "CLIENT_UPGRADE_REQUIRED",
  messageZh: "当前 App 版本过旧，请更新后继续使用",
} as const;

export const appClientRequiredError = {
  status: 400,
  code: "APP_CLIENT_REQUIRED",
  messageZh: "此接口仅供 App 使用",
} as const;
