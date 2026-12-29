#!/usr/bin/env node
// Deploys the Cloudflare Worker, its static Web assets and the D1 schema to the signed-in Cloudflare account.
//
//   node scripts/deploy-cloudflare.mjs [--build] [--web-env FILE] [--origin URL] [--route HOST] [--secrets FILE] [--enable-writes] [--dry-run]
//
// --build          rebuild apps/cloudflare/dist (both locales) before deploying.
// --web-env FILE   dotenv file with the public NEXT_PUBLIC_FIREBASE_* values for the production Firebase project.
// --origin URL     public Web origin used in daily-snapshot links (WEB_ORIGIN). Defaults to the custom domain or workers.dev.
// --route HOST     route every request for HOST (a proxied hostname in a zone of this account) to the Worker. The DNS
//                  record keeps pointing at the NAS. Later deployments keep the route and origin until --unroute.
// --unroute HOST   remove the Workers route for HOST (and nothing else), returning its traffic to the DNS origin.
// --secrets FILE   upload the known secret names found in a dotenv FILE (values never reach argv or logs).
// --enable-writes  open the D1 write fence after the data transfer has been verified.
// --dry-run        generate the production config and bundle without touching the account.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { productionWorkerConfig } from "./cloudflare-worker-config.mjs";

const root = resolve(import.meta.dirname, "..");
const app = resolve(root, "apps/cloudflare");
const productionConfig = resolve(app, "wrangler.production.jsonc");
const workerName = "massage-note";
const databaseName = "massage-note";
const secretNames = [
  "FIREBASE_PROJECT_ID",
  "FIREBASE_CLIENT_EMAIL",
  "FIREBASE_PRIVATE_KEY",
  "LANGBOT_WORK_TOKEN",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_TRANSCRIPTION_API_KEY",
  "AI_TRANSCRIPTION_PROVIDER",
  "MINIMAX_API_KEY",
  "MINIMAX_API_BASE_URL",
  "DISPATCH_ROTATION_STORE_ID",
  "OWNER_INCOME_CALENDAR_STORE_ID",
  "BACKUP_EXPORT_TOKEN",
];

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} needs a value`);
  return value;
};
const dryRun = flag("--dry-run");
const unroute = option("--unroute");
const domain = option("--route");
const secretsFile = option("--secrets");
if (domain && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) throw new Error("Invalid --route");

function wrangler(parameters, { capture = false, input } = {}) {
  const result = spawnSync("pnpm", ["exec", "wrangler", ...parameters], {
    cwd: root,
    encoding: "utf8",
    input,
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
    stdio: [input === undefined ? "inherit" : "pipe", capture ? "pipe" : "inherit", "inherit"],
  });
  if (result.status !== 0)
    throw new Error(`wrangler ${parameters[0]} ${parameters[1] ?? ""} failed`);
  return result.stdout;
}

function parseDotenv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    // Trailing spaces and ` # comments` are not part of the value; a secret uploaded with them would not match.
    let value = match[2].trim();
    const double = value.match(/^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/);
    const single = value.match(/^'([^']*)'\s*(?:#.*)?$/);
    if (double) {
      try {
        value = JSON.parse(`"${double[1]}"`);
      } catch {
        value = double[1];
      }
    } else if (single) value = single[1];
    else value = value.replace(/\s+#.*$/, "");
    values[match[1]] = value;
  }
  return values;
}

function databaseId() {
  if (dryRun) return "00000000-0000-0000-0000-000000000000";
  const list = JSON.parse(wrangler(["d1", "list", "--json"], { capture: true }));
  const existing = list.find((entry) => entry.name === databaseName);
  if (existing) return existing.uuid;
  // Eastern North America keeps the primary close to the stores' America/New_York operations.
  wrangler(["d1", "create", databaseName, "--location", "enam"]);
  const created = JSON.parse(wrangler(["d1", "list", "--json"], { capture: true })).find(
    (entry) => entry.name === databaseName,
  );
  if (!created) throw new Error("The D1 database was not created");
  return created.uuid;
}

if (!dryRun) {
  const identity = wrangler(["whoami"], { capture: true });
  if (/not authenticated/i.test(identity)) throw new Error("Run `pnpm exec wrangler login` first");
}

async function cloudflare(path, init = {}) {
  const { token } = JSON.parse(wrangler(["auth", "token", "--json"], { capture: true }));
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const body = await response.json();
  if (!body.success)
    throw new Error(`Cloudflare API ${path} failed: ${JSON.stringify(body.errors)}`);
  return body.result;
}

if (unroute) {
  // Wrangler never deletes routes, so the return path removes exactly this hostname's route through the API.
  const zoneName = unroute.split(".").slice(-2).join(".");
  const [zone] = await cloudflare(`/zones?name=${encodeURIComponent(zoneName)}`);
  if (!zone) throw new Error(`Zone ${zoneName} not found`);
  const routes = await cloudflare(`/zones/${zone.id}/workers/routes`);
  const matching = routes.filter(
    (route) => route.pattern === `${unroute}/*` && route.script === workerName,
  );
  for (const route of matching)
    await cloudflare(`/zones/${zone.id}/workers/routes/${route.id}`, { method: "DELETE" });
  // Forget the route so later deployments do not attach it again.
  try {
    const saved = JSON.parse(readFileSync(productionConfig, "utf8"));
    saved.routes = (saved.routes ?? []).filter((route) => route.pattern !== `${unroute}/*`);
    if (!saved.routes.length) delete saved.routes;
    if (saved.vars?.WEB_ORIGIN === `https://${unroute}`) delete saved.vars.WEB_ORIGIN;
    writeFileSync(productionConfig, `${JSON.stringify(saved, null, 2)}\n`);
  } catch {
    /* no generated configuration yet */
  }
  console.log(
    `Removed ${matching.length} route(s) for ${unroute}. Traffic now follows the DNS record.`,
  );
  process.exit(0);
}

const base = JSON.parse(readFileSync(resolve(app, "wrangler.jsonc"), "utf8"));
const id = databaseId();
// A routine redeploy keeps the previous origin and route, so daily-snapshot links never lose the production host.
let previous = {};
try {
  previous = JSON.parse(readFileSync(productionConfig, "utf8"));
} catch {
  /* first deployment */
}
const origin = option("--origin") ?? (domain ? `https://${domain}` : previous.vars?.WEB_ORIGIN);
const routes = domain
  ? [{ pattern: `${domain}/*`, zone_name: domain.split(".").slice(-2).join(".") }]
  : previous.routes;
const config = productionWorkerConfig(base, {
  workerName,
  databaseName,
  databaseId: id,
  origin,
  routes,
});
// A dry run never replaces the real configuration, which the nightly D1 backup also reads.
const configPath = dryRun ? resolve(app, "wrangler.dry-run.jsonc") : productionConfig;
writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`Generated configuration: ${configPath}`);

if (flag("--build")) {
  const webEnvFile = option("--web-env");
  const webEnv = webEnvFile
    ? Object.fromEntries(
        Object.entries(parseDotenv(readFileSync(webEnvFile, "utf8"))).filter(
          ([name, value]) => name.startsWith("NEXT_PUBLIC_FIREBASE_") && value.trim() !== "",
        ),
      )
    : {};
  // An empty value builds a login page that cannot reach Firebase (2.0.18 shipped one from the local .env).
  if (webEnvFile && Object.keys(webEnv).length !== 4) {
    throw new Error(
      `${webEnvFile} must set all four NEXT_PUBLIC_FIREBASE_* values; empty ones break sign-in`,
    );
  }
  if (Object.keys(webEnv).length !== 4 && !process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) {
    throw new Error("--build needs the four NEXT_PUBLIC_FIREBASE_* values (use --web-env FILE)");
  }
  execFileSync(process.execPath, [resolve(root, "scripts/build-cloudflare-web.mjs")], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...webEnv },
  });
}

if (dryRun) {
  const out = mkdtempSync(resolve(tmpdir(), "massage-note-worker-"));
  try {
    wrangler(["deploy", "--dry-run", "--outdir", out, "--config", configPath]);
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(configPath, { force: true });
  }
  process.exit(0);
}

wrangler(["d1", "migrations", "apply", databaseName, "--remote", "--config", productionConfig], {
  input: "y\n",
});
wrangler(["deploy", "--config", productionConfig]);

if (secretsFile) {
  const values = parseDotenv(readFileSync(secretsFile, "utf8"));
  const selected = Object.fromEntries(
    secretNames.filter((name) => values[name]).map((name) => [name, values[name]]),
  );
  const scratch = mkdtempSync(resolve(tmpdir(), "massage-note-secrets-"));
  const file = resolve(scratch, "secrets.json");
  try {
    writeFileSync(file, JSON.stringify(selected), { mode: 0o600 });
    wrangler(["secret", "bulk", file, "--config", productionConfig]);
    console.log(`Uploaded secrets: ${Object.keys(selected).join(", ") || "(none)"}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (flag("--enable-writes")) {
  wrangler([
    "d1",
    "execute",
    databaseName,
    "--remote",
    "--config",
    productionConfig,
    "--command",
    "UPDATE application_write_control SET enabled = 1 WHERE id = 1",
  ]);
  console.log("D1 business writes are enabled.");
}
