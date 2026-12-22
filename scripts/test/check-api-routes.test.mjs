import assert from "node:assert/strict";
import { test } from "node:test";
import { compareRoutes, controllerRoutes } from "../check-api-routes.mjs";

test("checks both table formats, including multiple controllers, query examples and SSE", () => {
  const routes = controllerRoutes(`
    @Controller("stores") class Stores {
      @Get() list() {}
      @Post() create() {}
    }
    @Controller("stores/:id") class Store {
      @Sse("events") events() {}
      @Delete() remove() {}
    }
  `);
  const docs = [
    "| GET/POST | `/stores` | List or create |",
    "| GET | `/stores/:id/events?since=10` | SSE |",
    "| `DELETE /stores/:id` | Remove |",
  ].join("\n");
  assert.deepEqual(compareRoutes(routes, docs), []);
  assert.deepEqual(compareRoutes(routes, docs.replace("DELETE", "PATCH")), [
    "Missing: DELETE /stores/:id",
    "Unknown: PATCH /stores/:id",
  ]);
  assert.throws(() => compareRoutes([...routes, routes[0]], docs), /Duplicate/);
  assert.throws(() => compareRoutes(routes, "| GET | `relative` |"), /full route/);
  assert.throws(
    () => controllerRoutes('@Controller("test") class A { @Get(dynamic) read() {} }'),
    /literal route/,
  );
});
