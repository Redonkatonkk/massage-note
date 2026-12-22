// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import { translateText } from "../../lib/i18n";
import type { AuditLogItem } from "../../lib/types";
import { auditFacts } from "./audit-details";
import { AuditPanel } from "./manage-page-client";

vi.mock("../../lib/api", () => ({
  apiRequest: vi.fn(),
  errorMessage: (error: Error) => error.message,
}));
vi.mock("../language-provider", () => ({
  useLanguage: () => ({ t: (text: string) => text, locale: "zh-CN" }),
}));
const request = vi.mocked(apiRequest);
const operation: AuditLogItem = {
  id: "operation",
  action: "work_record.updated",
  source: "api",
  entityType: "work_record",
  entityId: "record",
  businessDate: "2026-09-01",
  beforeJson: {},
  afterJson: {},
  reason: null,
  requestId: "request",
  createdAt: "2026-09-01T12:00:00Z",
  actor: null,
  undo: { available: false, undone: false, reason: "操作历史已停止撤销，请在对应业务页面修正" },
};
let root: Root;
let container: HTMLDivElement;
const buttons = (text: string) =>
  [...container.querySelectorAll("button")].filter((button) => button.textContent === text);
async function click(text: string) {
  await act(async () => buttons(text)[0]!.click());
}
async function render(items = [operation]) {
  request.mockResolvedValue({ items, nextCursor: null });
  await act(async () => root.render(<AuditPanel storeId="store" members={[]} />));
}
beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

it("shows read-only history and its correction guidance", async () => {
  await render();
  expect(
    [...container.querySelector(".audit-record-actions")!.children].map((node) => node.textContent),
  ).toEqual(["详情"]);
  await click("详情");
  expect(buttons("收起")[0]!.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelector(".audit-undo-reason")?.textContent).toContain(
    "请在对应业务页面修正",
  );
  expect(container.querySelector("#audit-details-operation .audit-snapshots")).not.toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it("retains the completed historical reversal as a status", async () => {
  await render([{ ...operation, undo: { available: false, undone: true, reason: null } }]);
  expect(container.querySelector(".audit-record-actions")?.textContent).toBe("已撤销详情");
  expect(buttons("已撤销")).toHaveLength(0);
  expect(translateText("已撤销", "en-US")).toBe("Undone");
});

it("describes cash settings with dates, cycle and exact money", () => {
  expect(
    auditFacts({
      cashSettlementEnabled: true,
      cashSettlementCycle: "WEEKLY",
      cashResetWeekday: 1,
      cashResetMonthDay: 31,
      cashResetAmountCents: "20001",
    }),
  ).toEqual([
    { label: "店内现金结算", value: "是" },
    { label: "结算周期", value: "按周结" },
    { label: "每周重置日", value: "周一" },
    { label: "每月重置日", value: "31" },
    { label: "重置为多少（美元）", value: "$200.01" },
  ]);
});

it("describes customer classification and keeps placeholders empty", () => {
  expect(auditFacts({ customerType: "NEW" })).toEqual([{ label: "客人类型", value: "新客" }]);
  expect(auditFacts({ customerType: "RETURNING" })).toEqual([{ label: "客人类型", value: "老客" }]);
  expect(auditFacts({ customerType: null })).toEqual([{ label: "客人类型", value: "未设置" }]);
  expect(auditFacts({ status: "PLACEHOLDER", customerType: null })).toEqual([
    { label: "状态", value: "占位" },
  ]);
});
