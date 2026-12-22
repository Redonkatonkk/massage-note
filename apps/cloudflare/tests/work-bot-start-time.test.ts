import { expect, it } from "vitest";
import { workBotStartTime as nasStartTime } from "../../api/src/work-bot/work-bot-start-time.ts";
import { workBotStartTime } from "../src/work-bot-start-time.mts";

const texts = [
  "上工 大力",
  "1:00 上工 大力",
  "下午1:00 上工，大力60",
  "晚上11点 上工",
  "凌晨1点30分 上工",
  "12:30 上工",
  "中午12点 上工",
  "今天 下午3点 上工",
  "今天 1:30 上工",
  "2:30 上工",
  "1:30 上工",
  "早上7点半 上工",
  "两点 上工",
  "十一点 上工",
  "0:15 上工",
  "23:45 上工",
  "上午12点 上工",
  "1点 2点 上工",
  "昨天 3点 上工",
  "10分钟前 上工",
  "3点 上工 大力",
  "九点上工",
  "早上9点上工",
  "今天 0点 上工",
  "4:20 上工",
  "7点45 上工",
];
const zones = [
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Shanghai",
  "Asia/Kathmandu",
  "Australia/Lord_Howe",
  "Pacific/Chatham",
  "Europe/London",
];
// Ordinary days plus the 2026 daylight-saving changes in the United States, Europe and Australia.
const days = [
  "2026-12-16T00:00:00.000Z",
  "2026-03-08T00:00:00.000Z",
  "2026-11-01T00:00:00.000Z",
  "2026-03-29T00:00:00.000Z",
  "2026-10-25T00:00:00.000Z",
  "2026-04-05T00:00:00.000Z",
  "2026-10-04T00:00:00.000Z",
];

it("resolves the same start time as the NAS rule, including across daylight-saving changes", () => {
  let compared = 0;
  for (const zone of zones) {
    for (const day of days) {
      for (let minutes = 0; minutes < 48 * 60; minutes += 193) {
        const occurredAt = new Date(Date.parse(day) + minutes * 60_000 + 17_000).toISOString();
        for (const text of texts) {
          expect(
            workBotStartTime(text, occurredAt, zone)?.toISOString() ?? null,
            `${zone} ${occurredAt} ${text}`,
          ).toBe(nasStartTime(text, occurredAt, zone)?.toISOString() ?? null);
          compared++;
        }
      }
    }
  }
  expect(compared).toBeGreaterThan(10_000);
}, 180_000);

it("formats far fewer instants than one per minute of the look-back window", () => {
  const started = performance.now();
  for (let index = 0; index < 50; index++)
    workBotStartTime("晚上11点 上工", "2026-12-16T23:30:00.000Z", "America/New_York");
  // NAS needs about 4 ms per call for this message; the Worker must stay well inside its 10 ms CPU budget.
  expect((performance.now() - started) / 50).toBeLessThan(1);
});
