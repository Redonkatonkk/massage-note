/**
 * Production stops answering when Cloudflare's free daily D1 quota runs out, until 00:00 UTC. The API client reports
 * that state here so one persistent banner explains it, instead of a generic failure in every panel.
 */
export const SERVICE_PAUSE_EVENT = "massage-note:service-pause";

export type ServicePause = { resumesAt: Date } | null;

let current: ServicePause = null;

function publish(next: ServicePause) {
  current = next;
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent<ServicePause>(SERVICE_PAUSE_EVENT, { detail: next }));
}

export function reportDatabaseQuotaExhausted(resumesAt: unknown, now = new Date()) {
  const parsed = typeof resumesAt === "string" ? new Date(resumesAt) : null;
  const fallback = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
  const at = parsed && Number.isFinite(parsed.getTime()) && parsed > now ? parsed : fallback;
  if (current?.resumesAt.getTime() !== at.getTime()) publish({ resumesAt: at });
}

/** Any successful API response proves the quota is available again. */
export function reportServiceAvailable() {
  if (current) publish(null);
}

export function currentServicePause(): ServicePause {
  return current;
}

/** Local 24-hour time of the reset, so staff in any timezone read when to come back. */
export function formatResumeTime(resumesAt: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(resumesAt);
}

export function servicePauseMessage(resumesAt: Date) {
  return `云端数据库今日免费额度已用完，预计 ${formatResumeTime(resumesAt)} 自动恢复。期间不能查看或保存记录；请保留本页，恢复后刷新再提交。`;
}
