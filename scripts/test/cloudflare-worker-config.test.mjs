import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { productionWorkerConfig } from "../cloudflare-worker-config.mjs";

const base = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../apps/cloudflare/wrangler.jsonc"), "utf8"),
);
const options = {
  workerName: "massage-note",
  databaseName: "massage-note",
  databaseId: "00000000-0000-0000-0000-000000000000",
};

test("every generated production config keeps Smart Placement", () => {
  // Rebuilt from the committed base on each deployment: the setting must not live only in the generated file.
  assert.deepEqual(productionWorkerConfig(base, options).placement, { mode: "smart" });
  const routes = [{ pattern: "example.com/*", zone_name: "example.com" }];
  const routed = productionWorkerConfig(base, {
    ...options,
    origin: "https://example.com",
    routes,
  });
  assert.deepEqual(routed.placement, { mode: "smart" });
  assert.deepEqual(routed.routes, routes);
  assert.deepEqual(routed.vars, { WEB_ORIGIN: "https://example.com" });
  assert.equal(productionWorkerConfig(base, options).routes, undefined);
});
