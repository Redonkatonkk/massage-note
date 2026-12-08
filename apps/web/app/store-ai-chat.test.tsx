// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { apiRequest } from "../lib/api";
import { StoreAiChat } from "./store-ai-chat";

vi.mock("../lib/api", () => ({ apiRequest: vi.fn(), errorMessage: (error: Error) => error.message }));
vi.mock("./use-ai-voice-input", () => ({ useAiVoiceInput: () => ({ recording: false }) }));

it("renders a saved Markdown reply in both floating and full-page chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const path = "/stores/store/ai/conversations";
  const calls = vi.mocked(apiRequest);
  const question = "**统计** 11 月日均客流、平均服务时长和平均单价";
  const answer = [
    "**2026 年 11 月（11 月 1 日至 30 日）**，门店共接待 **421 人次**。",
    "",
    "| 指标 | 结果 |",
    "|---|---:|",
    "| 日均客流 | **14.03 人次 / 天** |",
    "| 平均单价 | **$90.62 / 人次** |",
    "| 平均服务时长 | **暂无法核准**，服务明细返回不完整 |",
    "",
    "平均单价按折后实收计算。",
    "数据仅包括服务费。",
    "",
    "- 查看[计算口径](/help)",
    "- ![图表说明](https://example.com/report.png)",
    "- <b>原始 HTML</b>",
  ].join("\n");
  calls.mockImplementation(async (url) => {
    if (url === path) return [{ id: "shared", assistantType: "STORE", lastMessageAt: "2026-12-02T05:00:00.000Z" }];
    if (url === path + "/shared") return {
      turns: [{ id: "message", text: question, answer, outcome: "SUCCESS" }], nextBefore: null,
    };
    throw new Error("Unexpected request");
  });
  try {
    for (const entry of ["work", "finance"] as const) {
      await act(async () => root.render(<StoreAiChat key={entry} storeId="store" timezone="America/New_York" entry={entry} floating={entry === "work"} />));
      const reply = host.querySelector(".store-ai-reply");
      const tableRegion = reply?.querySelector<HTMLElement>('[role="region"][aria-label="回复表格"]');
      const table = tableRegion?.querySelector("table");
      expect(host.querySelector(".chat-message.user p")?.textContent).toBe(question);
      expect(reply?.querySelector("p strong")?.textContent).toBe("2026 年 11 月（11 月 1 日至 30 日）");
      expect(tableRegion?.tabIndex).toBe(0);
      expect(Array.from(table?.querySelectorAll("th") ?? [], cell => cell.textContent)).toEqual(["指标", "结果"]);
      expect(table?.querySelectorAll("tbody tr")).toHaveLength(3);
      expect(table?.tBodies[0]?.rows[1]?.cells[1]?.style.textAlign).toBe("right");
      expect(table?.querySelectorAll("td strong")[1]?.textContent).toBe("$90.62 / 人次");
      expect(table?.textContent).toContain("暂无法核准，服务明细返回不完整");
      expect(reply?.querySelector("p br")?.parentElement?.textContent).toContain("数据仅包括服务费。");
      expect(reply?.querySelector("li a")?.getAttribute("href")).toBe("/help");
      expect(reply?.textContent).toContain("图表说明");
      expect(reply?.querySelector("img, b")).toBeNull();
    }
    expect(calls.mock.calls.map(([url]) => url)).toEqual([path, path + "/shared", path, path + "/shared"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
