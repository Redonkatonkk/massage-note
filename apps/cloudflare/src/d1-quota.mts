/**
 * Cloudflare rejects every D1 query on the Workers Free plan once the account exceeds the daily row read or row write
 * limit, until the quota resets at 00:00 UTC. Its messages read, for example, "Your account has exceeded D1's free tier
 * daily row read limit" or "Your account has reached its daily D1 Free tier row read limit".
 */
const quotaMessage = /free tier (?:daily )?rows? (?:read|write|written) limit/i;

export function isD1DailyQuotaError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    const message =
      current instanceof Error ? current.message : typeof current === "string" ? current : "";
    if (quotaMessage.test(message)) return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

/** The next 00:00 UTC, when Cloudflare resets the free daily D1 quota. */
export function nextD1QuotaReset(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}
