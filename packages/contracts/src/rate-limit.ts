export type ApiRateLimitRule = { name: string; maximum: number; windowSeconds: number };

export function apiRateLimitRule(method: string, path: string): ApiRateLimitRule | null {
  if (
    method === "POST" &&
    (path.endsWith("/auth/session") ||
      path.endsWith("/auth/dev-session") ||
      path.endsWith("/auth/password") ||
      path.endsWith("/auth/app-session") ||
      path.endsWith("/auth/app-dev-session"))
  )
    return { name: "login", maximum: 10, windowSeconds: 600 };
  if (method === "POST" && path.endsWith("/auth/account-status"))
    return { name: "account-status", maximum: 30, windowSeconds: 600 };
  if (path.startsWith("/api/v1/public/employee-settlements/"))
    return { name: "settlement-share", maximum: 120, windowSeconds: 60 };
  if (
    path === "/api/v1/public/daily-snapshots" ||
    path.startsWith("/api/v1/public/daily-snapshots/")
  )
    return { name: "daily-snapshot-share", maximum: 120, windowSeconds: 60 };
  if (method === "POST" && path.endsWith("/ai/work/transcribe-segment"))
    return { name: "ai-voice-segment", maximum: 120, windowSeconds: 60 };
  if (path.includes("/ai/")) return { name: "ai", maximum: 20, windowSeconds: 60 };
  if (path.endsWith("/finance/export.csv") || path.endsWith("/data/export"))
    return { name: "export", maximum: 10, windowSeconds: 60 };
  if (path.endsWith("/join-requests") && method === "POST")
    return { name: "join", maximum: 10, windowSeconds: 3_600 };
  if (path.endsWith("/events")) return { name: "events", maximum: 60, windowSeconds: 60 };
  if (["POST", "PATCH", "DELETE", "PUT"].includes(method))
    return { name: "mutation", maximum: 120, windowSeconds: 60 };
  return null;
}
