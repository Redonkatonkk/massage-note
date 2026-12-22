#!/usr/bin/env node
// Warns on the Mac before a Workers Free daily quota runs out. Cloudflare rejects every D1 query for the rest of the
// UTC day once the account passes its row limits, so the alert leaves time to upgrade to Workers Paid.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Account-wide Workers Free limits that reset at 00:00 UTC. */
export const quotas = [
  {
    key: "d1RowsRead",
    label: "D1 读取行数",
    limit: 5_000_000,
    dataset: "d1AnalyticsAdaptiveGroups",
    field: "rowsRead",
  },
  {
    key: "d1RowsWritten",
    label: "D1 写入行数",
    limit: 100_000,
    dataset: "d1AnalyticsAdaptiveGroups",
    field: "rowsWritten",
  },
  {
    key: "workerRequests",
    label: "Worker 请求数",
    limit: 100_000,
    dataset: "workersInvocationsAdaptive",
    field: "requests",
  },
  {
    key: "durableObjectRequests",
    label: "Durable Object 请求数",
    limit: 100_000,
    dataset: "durableObjectsInvocationsAdaptiveGroups",
    field: "requests",
  },
];
export const thresholds = [60, 80, 95];
export const launchAgentLabel = "com.massagenote.cloudflare-quota";
const keychainService = "com.massagenote.cloudflare-analytics";

export function utcDate(now) {
  return now.toISOString().slice(0, 10);
}

/** Reads today's UTC totals, one query per dataset, so one unavailable dataset does not hide the others. */
export async function readUsage({ token, account, now, fetchImpl = fetch }) {
  const date = utcDate(now);
  const usage = {};
  const failures = [];
  for (const dataset of new Set(quotas.map((quota) => quota.dataset))) {
    const members = quotas.filter((quota) => quota.dataset === dataset);
    const query = `query Quota($account: string, $date: Date) { viewer { accounts(filter: {accountTag: $account}) {
      usage: ${dataset}(limit: 10000, filter: {date_geq: $date, date_leq: $date}) { sum { ${members.map((quota) => quota.field).join(" ")} } }
    } } }`;
    try {
      const response = await fetchImpl("https://api.cloudflare.com/client/v4/graphql", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables: { account, date } }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      // Keep only the provider's message: response bodies and headers never reach the log.
      if (payload.errors?.length)
        throw new Error(String(payload.errors[0]?.message ?? "unknown GraphQL error"));
      const rows = payload.data?.viewer?.accounts?.[0]?.usage;
      if (!Array.isArray(rows)) throw new Error("no authorized account");
      for (const quota of members)
        usage[quota.key] = rows.reduce(
          (total, row) => total + Number(row.sum?.[quota.field] ?? 0),
          0,
        );
    } catch (error) {
      failures.push(`${dataset}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { date, usage, failures };
}

/** Returns the alerts not yet sent today; each quota alerts once per threshold per UTC day. */
export function evaluate({ date, usage, failures }, previous) {
  const today = previous?.date === date ? previous : { date, notified: {}, problem: false };
  const notified = { ...today.notified };
  const alerts = [];
  for (const quota of quotas) {
    const used = usage[quota.key];
    if (used === undefined) continue;
    const percent = (used / quota.limit) * 100;
    const reached = thresholds.filter((threshold) => percent >= threshold).at(-1);
    if (reached && reached > (notified[quota.key] ?? 0)) {
      alerts.push({ quota, used, percent, threshold: reached });
      notified[quota.key] = reached;
    }
  }
  const problem = failures.length > 0 && !today.problem;
  return {
    alerts,
    problem,
    state: { date, notified, problem: today.problem || failures.length > 0 },
  };
}

function resetTime(now) {
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(reset);
}

export function alertMessage(alerts, now) {
  const lines = alerts.map(
    ({ quota, used, percent }) =>
      `${quota.label}已用 ${Math.floor(percent)}%（${used.toLocaleString("en-US")} / ${quota.limit.toLocaleString("en-US")}）`,
  );
  const exhausted = alerts.some((alert) => alert.percent >= 100);
  return `${lines.join("；")}。本地 ${resetTime(now)} 重置。${exhausted ? "已超额，线上暂停中；" : ""}需要时在 Cloudflare 控制台升级 Workers Paid。`;
}

function notify(title, message) {
  // AppleScript receives the text as arguments, never as source code.
  execFileSync("/usr/bin/osascript", [
    "-e",
    "on run argv",
    "-e",
    'display notification (item 1 of argv) with title (item 2 of argv) sound name "Glass"',
    "-e",
    "end run",
    message,
    title,
  ]);
}

function readToken() {
  const fromEnvironment = process.env.MASSAGE_NOTE_CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  if (fromEnvironment) return fromEnvironment;
  try {
    return execFileSync(
      "/usr/bin/security",
      ["find-generic-password", "-s", keychainService, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    return "";
  }
}

async function readState(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

async function writeState(path, state) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

function xml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

async function installLaunchAgent({ account, state, log }) {
  const plist = join(homedir(), "Library/LaunchAgents", `${launchAgentLabel}.plist`);
  const args = [
    process.execPath,
    resolve(process.argv[1]),
    "--account",
    account,
    "--state",
    resolve(state),
  ];
  await mkdir(dirname(resolve(log)), { recursive: true });
  await writeFile(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${launchAgentLabel}</string>
  <key>ProgramArguments</key><array>${args.map((arg) => `<string>${xml(arg)}</string>`).join("")}</array>
  <key>StartInterval</key><integer>900</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${xml(resolve(log))}</string>
  <key>StandardErrorPath</key><string>${xml(resolve(log))}</string>
</dict>
</plist>
`,
  );
  const domain = `gui/${process.getuid()}`;
  try {
    execFileSync("/bin/launchctl", ["bootout", `${domain}/${launchAgentLabel}`], {
      stdio: "ignore",
    });
  } catch {
    /* not loaded yet */
  }
  execFileSync("/bin/launchctl", ["bootstrap", domain, plist]);
  console.log(`Installed ${plist}; it runs every 15 minutes while the Mac is awake.`);
}

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(args) {
  const account = option(args, "--account") ?? process.env.MASSAGE_NOTE_CLOUDFLARE_ACCOUNT_ID;
  const state =
    option(args, "--state") ??
    join(homedir(), "Library/Application Support/MassageNote/cloudflare-quota.json");
  if (!/^[0-9a-f]{32}$/i.test(account ?? "")) {
    throw new Error(
      "Usage: node scripts/check-cloudflare-quota.mjs --account ACCOUNT_ID [--state STATE.json] [--dry-run] [--install-launch-agent LOG]",
    );
  }
  const install = option(args, "--install-launch-agent");
  if (install) return installLaunchAgent({ account, state, log: install });

  const now = new Date();
  const token = readToken();
  const result = token
    ? await readUsage({ token, account, now })
    : {
        date: utcDate(now),
        usage: {},
        failures: [
          `missing token: set ${keychainService} in Keychain or MASSAGE_NOTE_CLOUDFLARE_ANALYTICS_TOKEN`,
        ],
      };
  const { alerts, problem, state: next } = evaluate(result, await readState(state));
  const percents = Object.fromEntries(
    quotas
      .filter((quota) => result.usage[quota.key] !== undefined)
      .map((quota) => [quota.key, Math.round((result.usage[quota.key] / quota.limit) * 1000) / 10]),
  );
  console.log(
    JSON.stringify({
      at: now.toISOString(),
      date: result.date,
      usage: result.usage,
      percents,
      failures: result.failures,
    }),
  );
  if (args.includes("--dry-run")) return;
  if (alerts.length)
    notify(
      `Massage Note 免费额度 ${Math.max(...alerts.map((alert) => alert.threshold))}% 预警`,
      alertMessage(alerts, now),
    );
  if (problem)
    notify("Massage Note 额度预警未生效", `无法读取 Cloudflare 用量：${result.failures[0]}`);
  await writeState(state, next);
  if (result.failures.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
