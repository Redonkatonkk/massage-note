import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const root = resolve(import.meta.dirname, "..");
const verbs = new Set(["Get", "Post", "Put", "Patch", "Delete", "Head", "Options", "All", "Sse"]);

function routeDecorator(node, names) {
  const calls = (ts.getDecorators(node) ?? [])
    .map((d) => d.expression)
    .filter((e) => ts.isCallExpression(e) && names.has(e.expression.getText()));
  if (!calls.length) return;
  const call = calls[0];
  const [path] = call.arguments;
  if (calls.length !== 1 || (path && !ts.isStringLiteralLike(path))) {
    throw new Error(
      `Expected one literal route in ${node.getSourceFile().fileName}: ${call.getText()}`,
    );
  }
  return { name: call.expression.getText(), path: path?.text ?? "" };
}

export function controllerRoutes(source, file = "controller.ts") {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const routes = [];
  for (const node of tree.statements) {
    if (!ts.isClassDeclaration(node)) continue;
    const controller = routeDecorator(node, new Set(["Controller"]));
    if (!controller) continue;
    for (const member of node.members) {
      if (!ts.isMethodDeclaration(member)) continue;
      const handler = routeDecorator(member, verbs);
      if (!handler) continue;
      const method = handler.name === "Sse" ? "GET" : handler.name.toUpperCase();
      const path = [controller.path, handler.path].join("/").split("/").filter(Boolean).join("/");
      routes.push(`${method} /${path}`);
    }
  }
  if (!routes.length) throw new Error(`No HTTP routes in ${file}`);
  return routes;
}

// Read both the method/path tables and the single-column data transfer endpoints.
export function documentedRoutes(markdown) {
  const routes = new Set();
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("|")) continue;
    const [, first, second] = line.split("|").map((cell) => cell.trim());
    const endpoint = /^`([A-Z]+) (\/[^\x60]+)`$/.exec(first);
    const methods = endpoint?.[1] ?? first;
    if (!/^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ALL)(?:\/[A-Z]+)*$/.test(methods)) continue;
    const paths = endpoint
      ? [endpoint[2]]
      : Array.from(second.matchAll(/`([^`]+)`/g), (match) => match[1]);
    if (!paths.length) throw new Error(`Missing route path in ${line}`);
    for (const path of paths) {
      if (!path.startsWith("/")) throw new Error(`Use the full route path for ${path}`);
      for (const method of methods.split("/")) routes.add(`${method} ${path.split("?")[0]}`);
    }
  }
  return routes;
}

export function compareRoutes(routes, markdown) {
  const actual = new Set(routes);
  if (actual.size !== routes.length) throw new Error("Duplicate API route");
  const documented = documentedRoutes(markdown);
  return [
    ...[...actual].filter((route) => !documented.has(route)).map((route) => `Missing: ${route}`),
    ...[...documented].filter((route) => !actual.has(route)).map((route) => `Unknown: ${route}`),
  ];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = globSync("apps/api/src/**/*.controller.ts", { cwd: root }).sort();
  const routes = files.flatMap((file) =>
    controllerRoutes(readFileSync(resolve(root, file), "utf8"), file),
  );
  if (!routes.length) throw new Error("No API controllers found");
  for (const file of ["API.md", "API.zh-CN.md"]) {
    const issues = compareRoutes(
      routes,
      readFileSync(resolve(root, "docs/engineering", file), "utf8"),
    );
    if (issues.length) {
      console.error(file, issues.join("\n"));
      process.exitCode = 1;
    } else console.log(`${file} covers all ${routes.length} HTTP routes.`);
  }
}
