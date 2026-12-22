import { performance } from "node:perf_hooks";
import { appendFile, readFile } from "node:fs/promises";
import { resolve } from "node:path";

const routes = ["/login", "/api/v1/health", "/api/v1/health/ready"];

async function observe(origin, path) {
  const start = performance.now();
  let status = null;
  let responseHeadersMs = null;
  try {
    const response = await fetch(new URL(path, origin), {
      redirect: "manual",
      headers: { "User-Agent": "MassageNote-NAS-Baseline/1" },
      signal: AbortSignal.timeout(10_000),
    });
    responseHeadersMs = Math.round(performance.now() - start);
    status = response.status;
    const body = await response.arrayBuffer();
    return {
      path,
      status,
      responseHeadersMs,
      durationMs: Math.round(performance.now() - start),
      bytes: body.byteLength,
    };
  } catch (error) {
    const failure =
      error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : "connection";
    return {
      path,
      status,
      responseHeadersMs,
      durationMs: Math.round(performance.now() - start),
      failure,
    };
  }
}

const configPath = process.argv[2];
if (!configPath) throw new Error("Usage: node scripts/collect-nas-baseline.mjs CONFIG.json");
const { origin, from, until, output } = JSON.parse(await readFile(configPath, "utf8"));
const endpoint = new URL(origin);
if (endpoint.protocol !== "https:" || endpoint.href !== `${endpoint.origin}/`)
  throw new Error("Expected an HTTPS NAS origin");
const start = Date.parse(from);
const end = Date.parse(until);
if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || typeof output !== "string")
  throw new Error("Invalid baseline configuration");

const now = Date.now();
if (now >= start && now < end) {
  const checks = await Promise.all(routes.map((path) => observe(endpoint, path)));
  await appendFile(
    resolve(output),
    `${JSON.stringify({ at: new Date(now).toISOString(), source: "public-probe", checks })}\n`,
    { mode: 0o600 },
  );
}
