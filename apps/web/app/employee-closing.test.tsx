// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EmployeeClosingModal, EmployeeClosingSummary } from "./employee-closing";
import {
  generateEmployeeClosingImage,
  type GeneratedClosingImage,
} from "../lib/employee-closing-image";
import { apiRequest } from "../lib/api";
import type { EmployeeClosingPreview } from "../lib/types";
import type { RealtimeChange } from "../lib/realtime-client";

vi.mock("../lib/employee-closing-image", () => ({ generateEmployeeClosingImage: vi.fn() }));
vi.mock("../lib/api", () => ({
  apiRequest: vi.fn(),
  errorMessage: (error: Error) => error.message,
}));
const realtime = vi.hoisted(() => ({
  handler: undefined as ((change: RealtimeChange) => unknown) | undefined,
  options: undefined as unknown,
}));
vi.mock("../lib/realtime", () => ({
  useStoreRealtime: (
    _storeId: string,
    handler: (change: RealtimeChange) => unknown,
    options: unknown,
  ) => {
    realtime.handler = handler;
    realtime.options = options;
  },
}));
vi.mock("./language-provider", () => ({
  useLanguage: () => ({ locale: "zh-CN", t: (value: string) => value }),
}));
const preview: EmployeeClosingPreview = {
  storeId: "store",
  storeName: "门店",
  storeTimezone: "America/New_York",
  businessDate: "2026-10-12",
  isClosed: false,
  activeClosing: null,
  hasWarnings: false,
  warningCount: 0,
  warnings: [],
  cashSettlement: { status: "UNSETTLED", version: 0, settledAt: null },
  employee: {
    membershipId: "employee",
    displayName: "小美",
    role: "EMPLOYEE",
    recordCount: 0,
    grossFeeBaseCents: 0,
    discountTotalCents: 0,
    discountedFeePerformanceCents: 0,
    totalTipCents: 0,
    customerTotalPaidCents: 0,
    totalLargeFeeWageCents: 0,
    employeeIncomeCents: 0,
    incompleteRecordCount: 0,
    cashToSubmitToStoreCents: 0,
    cashLargeFeeDividendCents: 0,
    cardLargeFeeDividendCents: 0,
    cashTipDividendCents: 0,
    cardTipDividendCents: 0,
    confirmedLargeFeeWageCents: 0,
    confirmedTipWageCents: 0,
    confirmedIncomeCents: 0,
  },
  records: [],
};
const image: GeneratedClosingImage = {
  blob: new Blob(["png"], { type: "image/png" }),
  fileName: "closing.png",
  width: 1170,
  height: 1000,
  url: "blob:closing",
};
let root: Root, container: HTMLDivElement;
const revoke = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  URL.revokeObjectURL = revoke;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const render = async (
  value = preview,
  canSend = false,
  onSettlementChanged?: () => Promise<void>,
) => {
  await act(async () =>
    root.render(
      <EmployeeClosingSummary
        preview={value}
        canSend={canSend}
        onSettlementChanged={onSettlementChanged}
      />,
    ),
  );
};
const click = async (label: string) => {
  const button = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === label,
  )!;
  expect(button).toBeDefined();
  await act(async () => button.click());
};

it("模板之外保留生成、分享和管理者短信操作，预览更新后回收旧图片", async () => {
  vi.mocked(generateEmployeeClosingImage).mockResolvedValue(image);
  vi.mocked(apiRequest).mockResolvedValue({});
  await render(preview, true);
  expect(container.querySelector(".closing-template")).not.toBeNull();
  expect(container.querySelector(".closing-template button")).toBeNull();
  await click("生成日结图片");
  expect(generateEmployeeClosingImage).toHaveBeenCalledWith(preview, "zh-CN");
  expect(container.querySelector("img")!.getAttribute("src")).toBe(image.url);
  expect(container.textContent).toContain("保存到相册 / 分享");
  await click("短信发送给员工");
  expect(apiRequest).toHaveBeenCalledWith(
    "/stores/store/closings/2026-10-12/deliveries/members/employee",
    { method: "POST", idempotent: true },
  );
  await render(
    { ...preview, employee: { ...preview.employee, confirmedIncomeCents: 12345 } },
    true,
  );
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector(".closing-template-total")!.textContent).toBe("$123.45");
  expect(revoke).toHaveBeenCalledWith(image.url);
});

it("生成期间切换预览时丢弃过期图片，员工仍没有短信管理操作", async () => {
  let resolveImage!: (value: GeneratedClosingImage) => void;
  vi.mocked(generateEmployeeClosingImage).mockReturnValue(
    new Promise((resolve) => {
      resolveImage = resolve;
    }),
  );
  await render();
  expect(container.textContent).not.toContain("短信发送给员工");
  await click("生成日结图片");
  await render({ ...preview, businessDate: "2026-10-11" });
  await act(async () => resolveImage(image));
  expect(container.querySelector("img")).toBeNull();
  expect(revoke).toHaveBeenCalledWith(image.url);
});

it.each([
  { dailyCashCents: 13000, legacyDailyCashCents: 6000, amount: "$190.00" },
  { dailyCashCents: 0, legacyDailyCashCents: 0, amount: "$0.00" },
])(
  "个人日结待发 $amount 时可手动结清和撤销，并刷新主页状态",
  async ({ dailyCashCents, legacyDailyCashCents, amount }) => {
    const onSettlementChanged = vi.fn(async () => {});
    const payout = {
      revision: "r1",
      cashCents: dailyCashCents,
      dailyCashCents,
      checkCents: 0,
      directCents: 2000,
      legacyCents: legacyDailyCashCents,
      legacyDailyCashCents,
      cashHandoffCents: 10000,
    };
    const pending: EmployeeClosingPreview = {
      ...preview,
      payout,
      dailySettlementEnabled: true,
      records: [
        {
          id: "one",
          startAt: "2026-10-12T16:00:00Z",
          endAt: "2026-10-12T17:00:00Z",
          status: "CONFIRMED",
          serviceShortName: "全身",
          serviceName: "按摩",
          addons: [],
          isHighlighted: false,
          discountTotalCents: 0,
          grossFeeBaseCents: 10000,
          cashServiceCents: 10000,
          cardServiceCents: 0,
          giftCardServiceCents: 0,
          totalLargeFeeWageCents: 6000,
          totalTipCents: 2000,
          cashTipCents: 2000,
          cardTipCents: 0,
          giftCardTipCents: 0,
          employeeIncomeCents: 8000,
        },
      ],
    };
    const paid = {
      ...pending,
      cashSettlement: {
        status: "SETTLED",
        settledCashCents: dailyCashCents + legacyDailyCashCents,
        version: 1,
        settledAt: null,
      },
      payout: { ...payout, dailyCashCents: 0 },
    };
    vi.mocked(apiRequest)
      .mockResolvedValueOnce(paid.cashSettlement)
      .mockResolvedValueOnce(paid)
      .mockResolvedValueOnce(pending.cashSettlement)
      .mockResolvedValueOnce(pending);
    await render(pending, true, onSettlementChanged);
    expect(apiRequest).not.toHaveBeenCalled();
    expect(onSettlementChanged).not.toHaveBeenCalled();
    const section = container.querySelector(".employee-closing-handoff")!;
    expect(section.parentElement?.classList.contains("employee-closing-toolbar")).toBe(true);
    expect(section.nextElementSibling?.classList.contains("employee-closing-image-actions")).toBe(
      true,
    );
    const settlementPath = "/stores/store/cash-settlements/2026-10-12/employee";
    expect(section.textContent).toBe(`今日应发现金${amount}已结现金`);
    await click("已结现金");
    expect(apiRequest).toHaveBeenCalledWith(`${settlementPath}/settle`, {
      method: "POST",
      idempotent: true,
      body: { version: 0, dailySettlementEnabled: true, payoutRevision: "r1" },
    });
    expect(section.textContent).toBe(`已结现金${amount}取消已结现金`);
    expect(onSettlementChanged).toHaveBeenCalledTimes(1);
    await click("取消已结现金");
    expect(apiRequest).toHaveBeenCalledWith(`${settlementPath}/reopen`, {
      method: "POST",
      idempotent: true,
      body: { version: 1 },
    });
    expect(section.textContent).toBe(`今日应发现金${amount}已结现金`);
    expect(onSettlementChanged).toHaveBeenCalledTimes(2);
  },
);

it("个人日结切换营业日后隔离旧预览，加载失败后可以重试", async () => {
  const show = async (businessDate: string) => {
    await act(async () =>
      root.render(
        <EmployeeClosingModal
          storeId={preview.storeId}
          businessDate={businessDate}
          membershipId="employee"
          displayName="小美"
          onClose={() => {}}
        />,
      ),
    );
  };
  const next = { ...preview, businessDate: "2026-10-13" };
  vi.mocked(apiRequest)
    .mockResolvedValueOnce(preview)
    .mockRejectedValueOnce(new Error("读取失败"))
    .mockResolvedValueOnce(next);
  await show(preview.businessDate);
  expect(container.querySelector(".closing-template")).not.toBeNull();
  await show(next.businessDate);
  expect(container.querySelector(".closing-template")).toBeNull();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("读取失败");
  await click("重新加载");
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector(".closing-template")).not.toBeNull();
  expect(apiRequest).toHaveBeenLastCalledWith(
    "/stores/store/closings/2026-10-13/members/employee/preview",
    { timeoutMs: 15_000 },
  );
});

it("个人日结弹窗只在首次读取一次，短信回执等无关实时变化不重新读取预览", async () => {
  vi.mocked(apiRequest).mockResolvedValue(preview);
  await act(async () =>
    root.render(
      <EmployeeClosingModal
        storeId={preview.storeId}
        businessDate={preview.businessDate}
        membershipId="employee"
        displayName="小美"
        onClose={() => {}}
      />,
    ),
  );
  expect(apiRequest).toHaveBeenCalledOnce();
  expect(realtime.options).toEqual({ initialRead: false });
  const emit = async (change: RealtimeChange) => {
    await act(async () => {
      await realtime.handler!(change);
    });
  };
  for (const entityType of [
    "employee_closing_delivery",
    "employee_settlement_share",
    "lost_customer",
    "expense_item",
    "work_bot_alias",
  ]) {
    await emit({ full: false, changes: [{ entityType, businessDate: preview.businessDate }] });
  }
  expect(apiRequest).toHaveBeenCalledOnce();
  await emit({
    full: false,
    changes: [{ entityType: "work_record", businessDate: preview.businessDate }],
  });
  expect(apiRequest).toHaveBeenCalledTimes(2);
  await emit({
    full: false,
    changes: [{ entityType: "employee_closing_delivery" }, { entityType: "daily_cash_settlement" }],
  });
  expect(apiRequest).toHaveBeenCalledTimes(3);
  await emit({ full: true, changes: [] });
  expect(apiRequest).toHaveBeenCalledTimes(4);
});
