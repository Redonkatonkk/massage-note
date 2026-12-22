import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import {
  businessDateFor,
  deviceNow,
  deviceTimezone,
  deviceTimeMiddleware,
} from "../src/common/device-time.js";

const input = { timezone: "America/New_York" };
function request(headers: Record<string, string>) {
  return { header: (name: string) => headers[name] } as Request;
}

describe("设备日期请求上下文", () => {
  afterEach(() => vi.useRealTimers());
  it("并行请求使用各自设备日期和时区，结束后不泄漏到后台", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-14T03:31:00Z") });
    const run = (timezone: string, instant: string) =>
      new Promise<string>((resolve, reject) => {
        deviceTimeMiddleware(
          request({ "X-Device-Timezone": timezone, "X-Device-Time": instant }),
          {} as Response,
          (error?: unknown) => {
            if (error) return reject(error);
            void Promise.resolve()
              .then(() => {
                expect(deviceTimezone(input.timezone)).toBe(timezone);
                resolve(businessDateFor({ ...input, startAt: deviceNow() }));
              })
              .catch(reject);
          },
        );
      });
    expect(
      await Promise.all([
        run("Asia/Tokyo", "2026-09-14T03:30:00Z"),
        run("America/Los_Angeles", "2026-09-14T03:30:00Z"),
      ]),
    ).toEqual(["2026-09-14", "2026-09-13"]);
    expect(deviceTimezone(input.timezone)).toBe(input.timezone);
    expect(businessDateFor({ ...input, startAt: "2026-09-14T03:30:00Z" })).toBe("2026-09-13");
  });

  it("设备时钟与服务器相差超过十分钟时改用服务器时间，保留设备时区", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-14T15:00:00Z") });
    const now = (instant: string) =>
      new Promise<{ at: string; timezone: string }>((resolve, reject) => {
        deviceTimeMiddleware(
          request({ "X-Device-Timezone": "Asia/Tokyo", "X-Device-Time": instant }),
          {} as Response,
          (error?: unknown) => {
            if (error) reject(error);
            else
              resolve({ at: deviceNow().toISOString(), timezone: deviceTimezone(input.timezone) });
          },
        );
      });
    expect(await now("2026-09-14T15:09:00.000Z")).toEqual({
      at: "2026-09-14T15:09:00.000Z",
      timezone: "Asia/Tokyo",
    });
    // A forged date three days back does not move "today".
    expect(await now("2026-09-11T15:00:00.000Z")).toEqual({
      at: "2026-09-14T15:00:00.000Z",
      timezone: "Asia/Tokyo",
    });
  });

  it.each([
    { "X-Device-Timezone": "Mars/Olympus", "X-Device-Time": "2026-09-14T03:30:00Z" },
    { "X-Device-Timezone": "Asia/Tokyo", "X-Device-Time": "invalid" },
    { "X-Device-Timezone": "Asia/Tokyo" },
  ])("拒绝无效或不完整设备上下文", (headers) => {
    let received: unknown;
    deviceTimeMiddleware(
      request(headers as Record<string, string>),
      {} as Response,
      (error?: unknown) => {
        received = error;
      },
    );
    expect(received).toBeInstanceOf(Error);
  });
});
