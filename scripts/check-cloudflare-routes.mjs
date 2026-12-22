import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { controllerRoutes } from "./check-api-routes.mjs";

const root = resolve(import.meta.dirname, "..");
const files = globSync("apps/api/src/**/*.controller.ts", { cwd: root });
const nas = new Set(
  files.flatMap((file) => controllerRoutes(readFileSync(resolve(root, file), "utf8"), file)),
);
const registry = resolve(root, "apps/cloudflare/src/api-routes.mts");
const tree = ts.createSourceFile(
  registry,
  readFileSync(registry, "utf8"),
  ts.ScriptTarget.Latest,
  true,
);
const declaration = tree.statements
  .filter(ts.isVariableStatement)
  .flatMap((statement) => [...statement.declarationList.declarations])
  .find((node) => node.name.getText() === "apiRoutes");
const initializer = declaration?.initializer;
const entries =
  initializer && ts.isNewExpression(initializer) ? initializer.arguments?.[0] : undefined;
if (!entries || !ts.isArrayLiteralExpression(entries))
  throw new Error("Cloudflare API routing must declare its route list explicitly");
const registered = entries.elements.map((entry) => {
  const path = ts.isArrayLiteralExpression(entry) ? entry.elements[0] : undefined;
  if (!path || !ts.isStringLiteralLike(path))
    throw new Error(`Expected a literal Cloudflare route: ${entry.getText()}`);
  return path.text;
});
const cloudflare = new Set(registered);
if (cloudflare.size !== registered.length) throw new Error("Duplicate Cloudflare API route");
const missing = [...nas].filter((route) => !cloudflare.has(route)).sort();
const unexpected = [...cloudflare].filter((route) => !nas.has(route)).sort();
console.log(`Cloudflare route coverage: ${nas.size - missing.length}/${nas.size}`);
for (const route of unexpected) console.error(`Unexpected Cloudflare route: ${route}`);
if (process.argv.includes("--list") || process.argv.includes("--require-parity")) {
  for (const route of missing) console.log(`Missing: ${route}`);
}
// A registered route that still points at a placeholder does not count as ported.
const pending = globSync("apps/cloudflare/src/**/*.{ts,mts}", { cwd: root })
  .filter((file) => readFileSync(resolve(root, file), "utf8").includes("CLOUDFLARE_ROUTE_PENDING"))
  .sort();
for (const file of pending) console.log(`Pending implementation: ${file}`);
if (
  unexpected.length ||
  ((missing.length || pending.length) && process.argv.includes("--require-parity"))
)
  process.exitCode = 1;
