// @vitest-environment jsdom
import { firstToLastDispatchRule, fullTimePartTimeDispatchRule } from "@massage-note/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import type { StoreDetails } from "../../lib/types";
import { translateText } from "../../lib/i18n";
import { cashSettlementDraft, cashSettlementPayload } from "./cash-settlement-settings";
import { StorePanel } from "./store-settings-panel";

vi.mock("../../lib/api", () => ({
  apiRequest: vi.fn(),
  errorMessage: (error: Error) => error.message,
}));
const confirm = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock("../decision-dialog", () => ({ useDecision: () => ({ confirm }) }));
const store: StoreDetails = {
  id: "store",
  storeCode: "123456",
  name: "Test store",
  timezone: "America/New_York",
  businessCutoffLocal: "22:00",
  status: "ACTIVE",
  version: 3,
  globalCommissionBps: 6000,
  mondayThursdayAutoDiscountEnabled: false,
  mondayThursdayAutoDiscountThresholdCents: 0,
  mondayThursdayAutoDiscountAmountCents: 0,
  giftCardAutoDiscountEnabled: false,
  giftCardAutoDiscountThresholdCents: 0,
  giftCardAutoDiscountBps: 0,
  closingDefaultLocale: "zh_CN",
  automaticDispatchEnabled: false,
  excludeHighlightedFromDispatch: false,
  dispatchRuleId: null,
  availableDispatchRules: [fullTimePartTimeDispatchRule],
  ownerMembershipId: "owner",
  ownerMembership: { id: "owner", displayName: "Owner", userId: "owner" },
  cashSettlementEnabled: false,
  cashSettlementCycle: "WEEKLY",
  cashResetWeekday: 1,
  cashResetMonthDay: 1,
  cashResetAmountCents: 0,
};
let root: Root, container: HTMLDivElement;
const reload = vi.fn(async () => {});
const onSaved = vi.fn<(details: StoreDetails) => void>();
const onDirtyChange = vi.fn<(dirty: boolean) => void>();
const request = vi.mocked(apiRequest);
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  request.mockReset().mockResolvedValue(null);
  reload.mockClear();
  onSaved.mockClear();
  onDirtyChange.mockClear();
  confirm.mockReset().mockResolvedValue(false);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
async function mount(
  role: "OWNER" | "EMPLOYEE" | "MANAGER" = "OWNER",
  busy = false,
  details = store,
) {
  await act(async () =>
    root.render(
      <StorePanel
        store={details}
        timezones={["UTC", "America/New_York", "America/Los_Angeles"]}
        membership={{
          id: "owner",
          role,
          displayName: "Owner",
          isServiceProvider: false,
          store: details,
        }}
        members={[]}
        busy={busy}
        run={async (action) => action()}
        reload={reload}
        onSaved={onSaved}
        onDirtyChange={onDirtyChange}
      />,
    ),
  );
}
const entry = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>(".store-settings-entry")].find(
    (button) => button.querySelector("strong")?.textContent === label,
  );
async function openSettings(label: string) {
  await act(async () => entry(label)!.click());
}
async function saveSettings() {
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('.store-settings-form button[type="submit"]')!
      .click(),
  );
}
const group = () => container.querySelector('[aria-label="店内现金余额"]')!;
async function select(index: number, value: string) {
  await act(async () => {
    const field = group().querySelectorAll("select")[index]!;
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function enable() {
  await act(async () => group().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
}

it("saves the highlighted rotation default independently of daily opening order", async () => {
  await mount("OWNER", false, { ...store, availableDispatchRules: [] });
  await openSettings("排工与通知");
  const toggle = checkbox("高亮记工默认不算排工");
  expect(toggle.checked).toBe(false);
  await act(async () => toggle.click());
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(),
  );
  expect(request).toHaveBeenCalledWith(
    "/stores/store",
    expect.objectContaining({
      method: "PATCH",
      body: expect.objectContaining({
        version: store.version,
        excludeHighlightedFromDispatch: true,
      }),
    }),
  );
});

it("defaults off, retains both reset days across cycle changes, and saves with the store version", async () => {
  await mount();
  await openSettings("工资与现金");
  expect(group().querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
  expect(group().querySelector("select")!.disabled).toBe(true);
  await enable();
  await select(1, "3");
  await select(0, "MONTHLY");
  expect(group().querySelectorAll("select")[1]!.options).toHaveLength(31);
  await select(1, "31");
  await select(0, "WEEKLY");
  expect(group().querySelectorAll("select")[1]!.value).toBe("3");
  await act(async () => {
    const amount = group().querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      amount,
      "200.01",
    );
    amount.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(request).toHaveBeenCalledWith(
    "/stores/store",
    expect.objectContaining({
      method: "PATCH",
      idempotent: true,
      body: {
        version: 3,
        cashSettlementEnabled: true,
        cashSettlementCycle: "WEEKLY",
        cashResetWeekday: 3,
        cashResetMonthDay: 31,
        cashResetAmountCents: 20001,
      },
    }),
  );
  expect(reload).toHaveBeenCalledOnce();
});
it("keeps settings read-only for employees and while saving", async () => {
  await mount("EMPLOYEE", false, { ...store, cashSettlementEnabled: true });
  await openSettings("工资与现金");
  expect(
    [...group().querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")].every(
      (field) => field.disabled,
    ),
  ).toBe(true);
  expect(container.querySelector('button[type="submit"]')).toBeNull();
  await openSettings("店铺资料");
  expect(container.querySelector<HTMLSelectElement>('select[name="timezone"]')!.disabled).toBe(
    true,
  );
  await openSettings("工资与现金");
  await mount("OWNER", true);
  expect(
    [...group().querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")].every(
      (field) => field.disabled,
    ),
  ).toBe(true);
});
it("keeps a saved time zone alias selected and saves the chosen time zone", async () => {
  await mount("OWNER", false, { ...store, timezone: "US/Eastern" });
  await openSettings("店铺资料");
  const field = container.querySelector<HTMLSelectElement>('select[name="timezone"]')!;
  expect(field.value).toBe("US/Eastern");
  await act(async () => {
    field.value = "America/Los_Angeles";
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () =>
    field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(request).toHaveBeenCalledWith(
    "/stores/store",
    expect.objectContaining({
      method: "PATCH",
      body: { version: 3, timezone: "America/Los_Angeles" },
    }),
  );
});
it("accepts zero and rejects negative, fractional-cent and unsafe reset amounts", () => {
  const draft = { enabled: true, cycle: "WEEKLY" as const, weekday: 1, monthDay: 1, amount: "0" };
  expect(cashSettlementPayload(draft).cashResetAmountCents).toBe(0);
  expect(
    cashSettlementDraft({ ...store, cashResetAmountCents: Number.MAX_SAFE_INTEGER }).amount,
  ).toBe("90071992547409.91");
  expect(
    cashSettlementPayload({ ...draft, amount: "90071992547409.90" }).cashResetAmountCents,
  ).toBe(9007199254740990);
  for (const amount of ["", "-1", "1.001", "90071992547410"])
    expect(() => cashSettlementPayload({ ...draft, amount })).toThrow();
});

it("translates reset settings, weekdays and missing-history guidance", () => {
  for (const text of [
    "店内现金结算",
    "按周结",
    "按月结",
    "每周重置日",
    "每月重置日",
    "重置为多少（美元）",
    "周一",
    "周日",
    "历史数据不足，请补充日结：",
    "每周一重置",
    "每月 31 日重置",
    "保存本组设置",
  ]) {
    expect(translateText(text, "en-US")).not.toMatch(/[\p{Script=Han}]/u);
  }
});

it("shows four individual wage rules and saves the store's cash and check settings together", async () => {
  await mount();
  await openSettings("工资与现金");
  const rows = [...container.querySelectorAll(".payroll-payout-row")];
  expect(rows.map((row) => row.querySelector("strong")?.textContent)).toEqual([
    "现金大费",
    "现金小费",
    "刷卡大费",
    "刷卡小费",
  ]);
  expect(rows.map((row) => row.querySelector("select")?.value)).toEqual([
    "DAILY",
    "DAILY",
    "PERIOD",
    "PERIOD",
  ]);
  expect(rows.map((row) => row.querySelector("input")?.value)).toEqual(["0", "0", "100", "100"]);
  expect(
    rows.flatMap((row) => [...row.querySelectorAll("option")].map((option) => option.textContent)),
  ).not.toContain("沿用原规则");
  expect(rows.map((row) => row.textContent?.match(/现金 (0|100)%/))).toEqual([
    null,
    null,
    null,
    null,
  ]);
  expect(
    [...container.querySelectorAll(".payroll-payout-example dd")].map(
      (amount) => amount.textContent,
    ),
  ).toEqual(["$60.00", "$70.00"]);
  expect(container.querySelector(".payroll-payout-status")?.textContent).toBe(
    "保存店铺设置后应用这组规则。",
  );
  const configured = [
    ["PERIOD", "70"],
    ["DIRECT", "0"],
    ["PERIOD", "70"],
    ["PERIOD", "100"],
  ];
  for (const [index, [timing, percent]] of configured.entries()) {
    const row = rows[index]!;
    await act(async () => {
      const select = row.querySelector("select")!;
      select.value = timing!;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      const input = row.querySelector("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        percent,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  expect(rows[3]!.querySelector("select")?.selectedOptions[0]?.textContent).toBe("随工资周期发");
  expect(
    [...container.querySelectorAll(".payroll-payout-example dd")].map(
      (amount) => amount.textContent,
    ),
  ).toEqual(["$10.00", "$30.00", "$90.00"]);
  await act(async () =>
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(request).toHaveBeenCalledWith(
    "/stores/store",
    expect.objectContaining({
      method: "PATCH",
      body: expect.objectContaining({
        payrollPayoutRules: {
          CASH_SERVICE: { cashTiming: "PERIOD", checkBps: 7000 },
          CASH_TIP: { cashTiming: "DIRECT", checkBps: 0 },
          NON_CASH_SERVICE: { cashTiming: "PERIOD", checkBps: 7000 },
          NON_CASH_TIP: { cashTiming: "PERIOD", checkBps: 10000 },
        },
      }),
    }),
  );
});

it("preserves saved rules while filling older unconfigured items with the new defaults", async () => {
  await mount("OWNER", false, {
    ...store,
    payrollPayoutSettings: {
      effectiveFrom: "2026-12-03",
      rules: {
        CASH_SERVICE: null,
        CASH_TIP: { cashTiming: "DIRECT", checkBps: 0 },
        NON_CASH_SERVICE: { cashTiming: "PERIOD", checkBps: 7000 },
        NON_CASH_TIP: null,
      },
    },
  });
  await openSettings("工资与现金");
  const rows = [...container.querySelectorAll(".payroll-payout-row")];
  expect(rows.map((row) => row.querySelector("select")?.value)).toEqual([
    "DAILY",
    "DIRECT",
    "PERIOD",
    "PERIOD",
  ]);
  expect(rows.map((row) => row.querySelector("input")?.value)).toEqual(["0", "0", "70", "100"]);
});

const smsGroup = () => container.querySelector('[role="group"][aria-label="自动发送明日排工"]');
const checkbox = (label: string) =>
  container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
async function fillInput(name: string, value: string) {
  await act(async () => {
    const field = container.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it.each([
  ["6465550123", fullTimePartTimeDispatchRule, "兼职先占位"],
  ["+1 (646) 555-0123", firstToLastDispatchRule, "上次缺席者按各自最近的出勤名次追加"],
] as const)(
  "shows dispatch SMS controls and saves %s with +1 for %s",
  async (phone, ruleId, description) => {
    await mount("OWNER", false, { ...store, availableDispatchRules: [ruleId] });
    await openSettings("排工与通知");
    expect(smsGroup()).toBeNull();
    await act(async () => checkbox("每日开门排位").click());
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(
      true,
    );
    const rule = container.querySelector<HTMLSelectElement>('select[name="dispatchRuleId"]')!;
    await act(async () => {
      rule.value = ruleId;
      rule.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain(description);
    expect(smsGroup()).not.toBeNull();
    expect(smsGroup()!.querySelector('input[type="tel"]')).toBeNull();
    await act(async () => checkbox("自动发送明日排工").click());
    expect(smsGroup()!.querySelector<HTMLInputElement>('input[type="time"]')!.value).toBe("21:00");
    const recipient = smsGroup()!.querySelector<HTMLInputElement>('input[type="tel"]')!;
    expect(recipient.checkValidity()).toBe(false);
    await fillInput("dispatchSmsPhone", "646555012");
    expect(recipient.checkValidity()).toBe(false);
    await fillInput("dispatchSmsPhone", phone);
    expect(recipient.value).toBe("6465550123");
    expect(recipient.checkValidity()).toBe(true);
    await fillInput("dispatchSmsTime", "19:45");
    await act(async () =>
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(request).toHaveBeenCalledWith(
      "/stores/store",
      expect.objectContaining({
        method: "PATCH",
        body: expect.objectContaining({
          version: 3,
          automaticDispatchEnabled: true,
          dispatchRuleId: ruleId,
          dispatchSms: { enabled: true, sendTimeLocal: "19:45", phoneE164: "+16465550123" },
        }),
      }),
    );
    expect(container.textContent).toContain("店铺设置已保存");
  },
);

it.each([
  ["+16465550123", "6465550123"],
  ["+442079460123", "+442079460123"],
])("preserves saved recipient %s when ranking is turned off", async (phoneE164, displayedPhone) => {
  const dispatchSms = { enabled: true, sendTimeLocal: "20:00", phoneE164 };
  request.mockImplementation(async (path) => {
    if (path.endsWith("/dispatch-sms/status"))
      return { status: "CANCELLED", targetDate: "2026-11-25", lastErrorCode: "RANKING_NOT_READY" };
    if (path.endsWith("/closing-delivery-agent/status"))
      return {
        tokenPrefix: "abc",
        lastSeenAt: new Date().toISOString(),
        revokedAt: null,
        lastStatusJson: { messagesAvailable: true },
      };
    return null;
  });
  await mount("OWNER", false, {
    ...store,
    automaticDispatchEnabled: true,
    dispatchRuleId: fullTimePartTimeDispatchRule,
    dispatchSms,
  });
  await openSettings("排工与通知");
  const recipient = smsGroup()!.querySelector<HTMLInputElement>('input[type="tel"]')!;
  expect(recipient.value).toBe(displayedPhone);
  expect(recipient.checkValidity()).toBe(true);
  expect(smsGroup()!.textContent).toContain("已跳过");
  expect(smsGroup()!.textContent).toContain("请在明日看板核对");
  expect(container.querySelector(".store-device")!.textContent).toContain("需升级代理");
  await act(async () => checkbox("每日开门排位").click());
  expect(smsGroup()).toBeNull();
  await act(async () =>
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(request).toHaveBeenCalledWith(
    "/stores/store",
    expect.objectContaining({
      method: "PATCH",
      body: expect.objectContaining({
        automaticDispatchEnabled: false,
        dispatchSms: { ...dispatchSms, enabled: false },
      }),
    }),
  );
});

it("hides recipient details and status requests from employees", async () => {
  await mount("EMPLOYEE", false, { ...store, automaticDispatchEnabled: true });
  await openSettings("排工与通知");
  expect(smsGroup()).toBeNull();
  expect(container.querySelector(".store-device")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("explains unavailable automatic ordering while allowing other store settings to be saved", async () => {
  await mount("OWNER", false, { ...store, availableDispatchRules: [] });
  await openSettings("排工与通知");
  const toggle = container.querySelector<HTMLInputElement>('input[aria-label="每日开门排位"]')!;
  expect(toggle.disabled).toBe(true);
  expect(toggle.checked).toBe(false);
  expect(container.textContent).toContain("当前店铺暂无可用的自动排位规则");
  expect(container.querySelector('select[name="dispatchRuleId"]')).toBeNull();
  await act(async () => checkbox("高亮记工默认不算排工").click());
  await saveSettings();
  const write = request.mock.calls.find(([, options]) => options?.method === "PATCH")!;
  expect(write[1]!.body).toEqual({ version: 3, excludeHighlightedFromDispatch: true });
});

it("previews the available ordering rules and follows the unsaved selection without submitting settings", async () => {
  await mount("OWNER", false, {
    ...store,
    automaticDispatchEnabled: true,
    availableDispatchRules: [fullTimePartTimeDispatchRule, firstToLastDispatchRule],
  });
  await openSettings("排工与通知");
  const field = container.querySelector<HTMLSelectElement>('select[name="dispatchRuleId"]')!;
  const trigger = container.querySelector<HTMLButtonElement>('[aria-label="查看排位规则说明"]')!;
  const dialog = container.querySelector<HTMLDialogElement>(".dispatch-rule-help-dialog")!;
  Object.defineProperties(dialog, {
    showModal: {
      value: () => {
        dialog.open = true;
      },
    },
    close: {
      value: () => {
        dialog.open = false;
      },
    },
  });
  const close = dialog.querySelector<HTMLButtonElement>(".close-button")!;
  const queues = () =>
    [...dialog.querySelectorAll("ol")].map((queue) =>
      [...queue.querySelectorAll("li")].map((item) => item.textContent),
    );
  expect(trigger.type).toBe("button");
  expect(field.value).toBe("");
  await act(async () => trigger.click());
  expect(dialog.open).toBe(true);
  expect(queues()).toHaveLength(8);
  await act(async () => close.click());
  expect(dialog.open).toBe(false);

  for (const [rule, title, lastOrder] of [
    [
      fullTimePartTimeDispatchRule,
      "全职／兼职轮转",
      ["1 凯文", "2 莉莉", "3 米娅", "4 安娜", "5 博文"],
    ],
    [firstToLastDispatchRule, "首位轮到队尾", ["1 安娜", "2 米娅", "3 凯文", "4 博文"]],
  ] as const) {
    await act(async () => {
      field.value = rule;
      field.dispatchEvent(new Event("change", { bubbles: true }));
      trigger.click();
    });
    expect(dialog.querySelector("h2")?.textContent).toBe(title);
    expect(queues()).toHaveLength(4);
    expect(queues().at(-1)).toEqual(lastOrder);
    await act(async () => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(dialog.open).toBe(false);
    expect(field.value).toBe(rule);
  }
  expect(request.mock.calls.some(([, options]) => options?.method === "PATCH")).toBe(false);
});

it("opens one group at a time and confirms before returning or switching with edits", async () => {
  await mount("OWNER", false, { ...store, cashSettlementEnabled: true });
  const payroll = entry("工资与现金")!;
  expect(payroll.textContent).toContain("每周一重置");
  expect(container.querySelector("form")).toBeNull();
  expect(entry("店主管理")).toBeDefined();
  await openSettings("工资与现金");
  expect(document.activeElement?.textContent).toBe("工资与现金");
  await select(1, "3");
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  await openSettings("店铺资料");
  expect(confirm).toHaveBeenCalledOnce();
  expect(group().querySelectorAll("select")[1]!.value).toBe("3");
  expect(payroll.textContent).toContain("每周一重置");
  confirm.mockResolvedValue(true);
  const back = container.querySelector<HTMLButtonElement>(".store-settings-detail > button")!;
  await act(async () => back.click());
  expect(container.querySelector("form")).toBeNull();
  expect(document.activeElement).toBe(payroll);
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  await openSettings("工资与现金");
  expect(group().querySelectorAll("select")[1]!.value).toBe("1");
  expect(request).not.toHaveBeenCalled();
});

it("keeps the draft and its original version after another edit, then reads back confirmed settings", async () => {
  const initial = { ...store, cashSettlementEnabled: true };
  await mount("MANAGER", false, initial);
  expect(entry("店主管理")).toBeUndefined();
  await openSettings("工资与现金");
  await select(1, "3");
  await mount("MANAGER", false, { ...initial, cashResetWeekday: 2, version: 4 });
  expect(group().querySelectorAll("select")[1]!.value).toBe("3");
  request.mockRejectedValueOnce(
    Object.assign(new Error("Settings changed"), { code: "STORE_VERSION_CONFLICT" }),
  );
  await saveSettings();
  expect(request).toHaveBeenLastCalledWith(
    "/stores/store",
    expect.objectContaining({
      body: expect.objectContaining({ version: 3, cashResetWeekday: 3 }),
    }),
  );
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Settings changed");
  expect(group().querySelectorAll("select")[1]!.value).toBe("3");
  confirm.mockResolvedValue(true);
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".store-settings-detail > button")!.click(),
  );
  await openSettings("工资与现金");
  expect(group().querySelectorAll("select")[1]!.value).toBe("2");
  await select(1, "3");
  const updated = { ...initial, cashResetWeekday: 3, version: 5 };
  request.mockResolvedValueOnce(updated);
  await saveSettings();
  expect(onSaved).toHaveBeenCalledWith(updated);
  await mount("MANAGER", false, updated);
  expect(entry("工资与现金")?.textContent).toContain("每周三重置");
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
});

it("saves the gift-card discount as one rule without rewriting other discounts", async () => {
  await mount("MANAGER", false, {
    ...store,
    mondayThursdayAutoDiscountEnabled: true,
    mondayThursdayAutoDiscountThresholdCents: 10000,
    mondayThursdayAutoDiscountAmountCents: 1000,
    giftCardAutoDiscountEnabled: true,
    giftCardAutoDiscountThresholdCents: 20000,
    giftCardAutoDiscountBps: 500,
  });
  await openSettings("自动优惠");
  await act(async () => checkbox("礼物卡自动折扣").click());
  await saveSettings();
  expect(request).toHaveBeenCalledWith(
    "/stores/store",
    expect.objectContaining({
      method: "PATCH",
      body: {
        version: 3,
        giftCardAutoDiscountEnabled: false,
        giftCardAutoDiscountThresholdCents: 0,
        giftCardAutoDiscountBps: 0,
      },
    }),
  );
});
