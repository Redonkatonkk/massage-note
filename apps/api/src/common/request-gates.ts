import type { NextFunction, Request, Response } from "express";
import {
  clientUpgradeRequired,
  clientUpgradeRequiredError,
  nativeClientHeader,
  parseNativeClient,
  sessionCredential,
} from "../auth/native-client.js";

const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** The native App a request names (see native-client.ts); `undefined` for a web request. */
export function requestNativeClient(request: Request) {
  return parseNativeClient(request.header(nativeClientHeader));
}

/** The request's session string: `Authorization: Bearer` for a native request, otherwise the session cookie. */
export function requestSessionCredential(request: Request, cookieName: string) {
  return sessionCredential(
    {
      client: request.header(nativeClientHeader),
      authorization: request.header("authorization"),
      cookie: request.headers.cookie,
    },
    cookieName,
  );
}

/**
 * Answers 426 CLIENT_UPGRADE_REQUIRED to a native request older than `IOS_MIN_CLIENT_VERSION`, before any route or
 * database work, as the Worker does. The minimum is read per request so an operator's change needs no code change.
 */
export function clientVersionGate(minimum: () => string | undefined) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!clientUpgradeRequired(requestNativeClient(request), minimum())) return next();
    response.status(clientUpgradeRequiredError.status).json({
      code: clientUpgradeRequiredError.code,
      messageZh: clientUpgradeRequiredError.messageZh,
      requestId: response.locals.requestId,
    });
  };
}

/**
 * Rejects a cross-site write: every unsafe request must come from the web origin, except the session bootstrap, the
 * Messages agent and LangBot bearer routes, and a native App request (which cannot be forged by another site and never
 * reads the browser's cookie).
 */
export function originGate(webOrigin: string) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!unsafeMethods.has(request.method)) return next();
    const isSessionBootstrap =
      request.path === "/api/v1/auth/session" || request.path === "/api/v1/auth/dev-session";
    const isMessagesAgent =
      (request.path.startsWith("/api/v1/closing-delivery-agent/") ||
        request.path.startsWith("/api/v1/employee-settlement-delivery-agent/") ||
        request.path.startsWith("/api/v1/dispatch-sms-agent/jobs/")) &&
      request.header("authorization")?.startsWith("Bearer mna_");
    const isLangBotWorkRequest =
      (request.path === "/api/v1/integrations/langbot/work-context" ||
        request.path === "/api/v1/integrations/langbot/work-events") &&
      request.header("authorization")?.startsWith("Bearer mnw_");
    const origin = request.header("origin");
    if (
      !isSessionBootstrap &&
      !isMessagesAgent &&
      !isLangBotWorkRequest &&
      !requestNativeClient(request) &&
      origin !== webOrigin
    ) {
      return response.status(403).json({
        code: "CSRF_ORIGIN_REJECTED",
        messageZh: "请求来源不受信任，请刷新页面后重试",
        requestId: response.locals.requestId,
      });
    }
    next();
  };
}
