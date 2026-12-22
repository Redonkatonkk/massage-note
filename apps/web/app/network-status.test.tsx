// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "../lib/api";
import { translateText } from "../lib/i18n";
import {
  currentServicePause,
  formatResumeTime,
  reportServiceAvailable,
} from "../lib/service-pause";
import { NetworkStatus } from "./network-status";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  reportServiceAvailable();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const quotaResponse = (resumesAt: string) =>
  new Response(
    JSON.stringify({
      code: "DATABASE_QUOTA_EXHAUSTED",
      messageZh: "云端数据库今日免费额度已用完，恢复前无法读取或保存，请稍后再试",
      requestId: "r",
      resumesAt,
    }),
    { status: 503 },
  );

it("keeps one quota banner with the local reset time until a request succeeds", async () => {
  const resumesAt = new Date(Date.now() + 3_600_000).toISOString();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(quotaResponse(resumesAt))
    .mockResolvedValueOnce(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  act(() => root.render(<NetworkStatus />));
  expect(container.textContent).toBe("");

  await act(async () => {
    await expect(apiRequest("/me")).rejects.toMatchObject({
      status: 503,
      code: "DATABASE_QUOTA_EXHAUSTED",
    });
  });
  const time = formatResumeTime(new Date(resumesAt));
  expect(container.querySelector("[role=status]")?.textContent).toBe(
    `云端数据库今日免费额度已用完，预计 ${time} 自动恢复。期间不能查看或保存记录；请保留本页，恢复后刷新再提交。`,
  );
  expect(translateText(container.textContent ?? "", "en-US")).toContain(
    `Service resumes automatically at about ${time}.`,
  );

  await act(async () => {
    await apiRequest("/me");
  });
  expect(container.textContent).toBe("");
  expect(currentServicePause()).toBeNull();
});

it("clears the banner at the reset time and falls back to the next UTC midnight", async () => {
  vi.useFakeTimers({ now: new Date("2026-12-17T23:59:00Z") });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(quotaResponse("not a date")));
  act(() => root.render(<NetworkStatus />));
  await act(async () => {
    await apiRequest("/me").catch(() => undefined);
  });
  expect(currentServicePause()?.resumesAt.toISOString()).toBe("2026-12-18T00:00:00.000Z");
  expect(container.textContent).toContain("自动恢复");
  await act(async () => {
    vi.advanceTimersByTime(60_000);
  });
  expect(container.textContent).toBe("");
});
