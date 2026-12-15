import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { apiRoutes } from "../apps/cloudflare/src/api-routes.mts";
import { controllerRoutes } from "./check-api-routes.mjs";

const root = resolve(import.meta.dirname, "..");
const files = globSync("apps/api/src/**/*.controller.ts", { cwd: root });
const nas = new Set(files.flatMap(file => controllerRoutes(readFileSync(resolve(root, file), "utf8"), file)));
const cloudflare = new Set(apiRoutes.keys());
const missing = [...nas].filter(route => !cloudflare.has(route)).sort();
const unexpected = [...cloudflare].filter(route => !nas.has(route)).sort();
console.log(`Cloudflare route coverage: ${nas.size - missing.length}/${nas.size}`);
for (const route of unexpected) console.error(`Unexpected Cloudflare route: ${route}`);
if (process.argv.includes("--list") || process.argv.includes("--require-parity")) {
  for (const route of missing) console.log(`Missing: ${route}`);
}
if (unexpected.length || (missing.length && process.argv.includes("--require-parity"))) process.exitCode = 1;
