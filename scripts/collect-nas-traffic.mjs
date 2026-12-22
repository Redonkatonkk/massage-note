import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

const minute = 60_000;
const hour = 60 * minute;
const groups = {
  api: "/api/v1/%",
  login: "/api/v1/auth/%",
  workRecords: "/api/v1/stores/%/work-records%",
  finance: "/api/v1/stores/%/finance%",
  closing: "/api/v1/stores/%/closings%",
  deliveryAgents: "/api/v1/%-agent/%",
};

async function graphql(token, query, variables) {
  const result = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!result.ok) throw new Error(`Cloudflare Analytics HTTP ${result.status}`);
  const payload = await result.json();
  if (payload.errors?.length) {
    // The query requests aggregated fields only. Do not persist authentication
    // details or provider response bodies in the baseline directory.
    const message = String(payload.errors[0]?.message ?? "unknown GraphQL error");
    throw new Error(`Cloudflare Analytics: ${message}`);
  }
  if (!payload.data?.viewer?.zones?.[0])
    throw new Error("Cloudflare Analytics returned no authorized zone");
  return payload.data.viewer.zones[0];
}

const [baselineConfig, zoneId, output] = process.argv.slice(2);
if (!baselineConfig || !/^[0-9a-f]{32}$/i.test(zoneId ?? "") || !output) {
  throw new Error(
    "Usage: node scripts/collect-nas-traffic.mjs BASELINE_CONFIG.json ZONE_ID OUTPUT.json",
  );
}

const { origin, from, until } = JSON.parse(await readFile(baselineConfig, "utf8"));
const host = new URL(origin).hostname;
const start = Date.parse(from);
const stop = Math.min(Date.parse(until), Math.floor((Date.now() - 15 * minute) / hour) * hour);
if (!Number.isFinite(start) || !Number.isFinite(stop) || start >= stop)
  throw new Error("No settled baseline window is available yet");

const token =
  process.env.MASSAGE_NOTE_CLOUDFLARE_ANALYTICS_TOKEN?.trim() ||
  execFileSync(
    "/usr/bin/security",
    ["find-generic-password", "-s", "com.massagenote.cloudflare-analytics", "-w"],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  ).trim();
if (!token) throw new Error("Cloudflare Analytics credentials are missing");

const windows = [];
const query = `query NasBaseline($zone: string, $host: string, $path: string, $start: Time, $end: Time) {
  viewer {
    zones(filter: {zoneTag: $zone}) {
      volume: httpRequestsAdaptiveGroups(limit: 1500, orderBy: [datetimeHour_ASC], filter: {
        datetime_geq: $start, datetime_lt: $end, clientRequestHTTPHost: $host, clientRequestPath_like: $path, requestSource: "eyeball"
      }) { count dimensions { datetimeHour edgeResponseStatus } }
      latency: httpRequestsAdaptiveGroups(limit: 25, orderBy: [datetimeHour_ASC], filter: {
        datetime_geq: $start, datetime_lt: $end, clientRequestHTTPHost: $host, clientRequestPath_like: $path, requestSource: "eyeball"
      }) { count dimensions { datetimeHour } quantiles { edgeTimeToFirstByteMsP95 edgeTimeToFirstByteMsP99 } }
    }
  }
}`;

for (let cursor = start; cursor < stop;) {
  const end = Math.min((Math.floor(cursor / (24 * hour)) + 1) * 24 * hour, stop);
  const window = {
    from: new Date(cursor).toISOString(),
    until: new Date(end).toISOString(),
    groups: {},
  };
  for (const [group, path] of Object.entries(groups)) {
    const result = await graphql(token, query, {
      zone: zoneId,
      host,
      path,
      start: window.from,
      end: window.until,
    });
    if (
      !Array.isArray(result.volume) ||
      !Array.isArray(result.latency) ||
      result.volume.length >= 1500 ||
      result.latency.length >= 25
    ) {
      throw new Error(`Cloudflare Analytics returned an incomplete window for ${group}`);
    }
    window.groups[group] = result;
  }
  windows.push(window);
  cursor = end;
}

await writeFile(
  output,
  `${JSON.stringify({ source: "cloudflare-zone-adaptive", sampled: true, windows }, null, 2)}\n`,
  { flag: "wx", mode: 0o600 },
);
console.log(`Cloudflare traffic counts and edge TTFB saved for ${windows.length} windows`);
