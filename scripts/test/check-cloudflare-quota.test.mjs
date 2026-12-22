import assert from "node:assert/strict";
import { test } from "node:test";
import { alertMessage, evaluate, readUsage } from "../check-cloudflare-quota.mjs";

const now = new Date("2026-12-17T21:00:00Z");

test("sums today's UTC usage per dataset and reports an unavailable dataset without hiding the rest", async () => {
  const requests = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    if (body.query.includes("durableObjectsInvocationsAdaptiveGroups")) {
      return new Response(JSON.stringify({ errors: [{ message: "unknown field" }] }));
    }
    const usage = body.query.includes("d1AnalyticsAdaptiveGroups")
      ? [
          { sum: { rowsRead: 3_000_000, rowsWritten: 1_000 } },
          { sum: { rowsRead: 1_200_000, rowsWritten: 500 } },
        ]
      : [{ sum: { requests: 46_000 } }];
    return new Response(JSON.stringify({ data: { viewer: { accounts: [{ usage }] } } }));
  };
  const result = await readUsage({ token: "token", account: "a".repeat(32), now, fetchImpl });
  assert.deepEqual(result.usage, {
    d1RowsRead: 4_200_000,
    d1RowsWritten: 1_500,
    workerRequests: 46_000,
  });
  assert.deepEqual(result.failures, ["durableObjectsInvocationsAdaptiveGroups: unknown field"]);
  assert.equal(requests.length, 3);
  assert.ok(requests.every((request) => request.variables.date === "2026-12-17"));
});

test("alerts once per threshold per UTC day", () => {
  const first = evaluate(
    { date: "2026-12-17", usage: { d1RowsRead: 3_100_000, workerRequests: 40_000 }, failures: [] },
    null,
  );
  assert.deepEqual(
    first.alerts.map((alert) => [alert.quota.key, alert.threshold]),
    [["d1RowsRead", 60]],
  );
  const repeat = evaluate(
    { date: "2026-12-17", usage: { d1RowsRead: 3_500_000 }, failures: [] },
    first.state,
  );
  assert.equal(repeat.alerts.length, 0);
  const higher = evaluate(
    { date: "2026-12-17", usage: { d1RowsRead: 4_900_000 }, failures: [] },
    repeat.state,
  );
  assert.deepEqual(
    higher.alerts.map((alert) => alert.threshold),
    [95],
  );
  const nextDay = evaluate(
    { date: "2026-12-18", usage: { d1RowsRead: 3_100_000 }, failures: [] },
    higher.state,
  );
  assert.deepEqual(
    nextDay.alerts.map((alert) => alert.threshold),
    [60],
  );
});

test("reports a broken monitor once per day", () => {
  const broken = evaluate({ date: "2026-12-17", usage: {}, failures: ["missing token"] }, null);
  assert.equal(broken.problem, true);
  assert.equal(
    evaluate({ date: "2026-12-17", usage: {}, failures: ["missing token"] }, broken.state).problem,
    false,
  );
  assert.equal(
    evaluate({ date: "2026-12-18", usage: {}, failures: ["missing token"] }, broken.state).problem,
    true,
  );
});

test("names the quota, its use and what to do", () => {
  const { alerts } = evaluate(
    { date: "2026-12-17", usage: { d1RowsWritten: 101_000 }, failures: [] },
    null,
  );
  const message = alertMessage(alerts, now);
  assert.match(
    message,
    /^D1 写入行数已用 101%（101,000 \/ 100,000）。本地 \d{2}:\d{2} 重置。已超额，线上暂停中；需要时在 Cloudflare 控制台升级 Workers Paid。$/,
  );
});
