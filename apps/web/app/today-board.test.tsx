// @vitest-environment jsdom
import { act, StrictMode, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatUsd } from "../lib/money";
import { ApiError, apiRequest } from "../lib/api";
import * as clipboard from "../lib/clipboard";
import type { BoardStatistics, StoreDetails, StoreMember, WorkRecord } from "../lib/types";
import { newWorkRecord } from "../lib/new-work-record";
import { TodayBoard } from "./today-board";
import { DecisionProvider } from "./decision-dialog";
import { respondToDecision } from "./test-helpers/dialogs";
import { WorkRecordFeedbackProvider } from "./work-record-feedback";
import {
  absorbWorkRecordDialog,
  beginWorkRecordSaveMotion,
  cancelWorkRecordSaveMotion,
  beginDetachedWorkRecordSaveMotion,
} from "../lib/work-record-save-motion";
import { beginWorkRecordDeleteMotion } from "../lib/work-record-delete-motion";

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  apiRequest: vi.fn(),
}));
vi.mock("../lib/time", async (original) => ({
  ...(await original<typeof import("../lib/time")>()),
  currentStoreTime: () => "10:00",
}));
vi.mock("../lib/realtime", async (original) => ({
  ...(await original<typeof import("../lib/realtime")>()),
  useStoreRealtime: vi.fn(() => "已同步"),
}));
const detached = vi.hoisted(() => ({
  complete: vi.fn(async (_id?: string) => {}),
  cancel: vi.fn(),
  setWaitingVisible: vi.fn(),
}));
vi.mock("../lib/work-record-save-motion", () => ({
  beginDetachedWorkRecordSaveMotion: vi.fn(() => detached),
  absorbWorkRecordDialog: vi.fn(async () => {}),
  beginWorkRecordSaveMotion: vi.fn(),
  cancelWorkRecordSaveMotion: vi.fn(),
  preloadWorkRecordSaveMotion: vi.fn(),
}));
vi.mock("../lib/work-record-delete-motion", () => ({
  beginWorkRecordDeleteMotion: vi.fn(),
  preloadWorkRecordDeleteMotion: vi.fn(),
}));
vi.mock("./record-track", () => ({
  RecordTrack: ({ children }: { children: ReactNode }) => (
    <div className="record-track">{children}</div>
  ),
}));
const editorRendering = vi.hoisted(() => ({ actual: false }));
vi.mock("./record-editor", async (original) => {
  const actual = await original<typeof import("./record-editor")>();
  return {
    RecordEditor: (props: ComponentProps<typeof actual.RecordEditor>) =>
      editorRendering.actual ? (
        <actual.RecordEditor {...props} />
      ) : (
        <div
          className="normal-record-editor"
          data-readonly={props.isClosed}
          data-new={props.isNew}
          data-service={props.initialServiceItemId}
          data-record={JSON.stringify(props.record)}
        >
          {props.isNew && <button onClick={props.onClose}>取消详细记工</button>}
        </div>
      ),
  };
});
const pickerRendering = vi.hoisted(() => ({ actual: false }));
vi.mock("./board-employee-picker", async (original) => {
  const actual = await original<typeof import("./board-employee-picker")>();
  return {
    BoardEmployeePicker: (props: ComponentProps<typeof actual.BoardEmployeePicker>) =>
      pickerRendering.actual ? <actual.BoardEmployeePicker {...props} /> : null,
  };
});
vi.mock("./board-weekly-dispatch", async (original) => {
  const actual = await original<typeof import("./board-weekly-dispatch")>();
  return {
    BoardWeeklyDispatch: (props: ComponentProps<typeof actual.BoardWeeklyDispatch>) =>
      pickerRendering.actual ? <actual.BoardWeeklyDispatch {...props} /> : null,
  };
});
vi.mock("./gift-card-sales", () => ({ GiftCardSales: () => null }));
vi.mock("./lost-customers", () => ({ LostCustomers: () => null }));
vi.mock("./employee-closing", () => ({ EmployeeClosingModal: () => null }));
vi.mock("./closing-delivery-queue", () => ({ ClosingDeliveryQueueButton: () => null }));
const explanationRendering = vi.hoisted(() => ({ actual: false }));
vi.mock("./ranking-explanation", async (original) => {
  const actual = await original<typeof import("./ranking-explanation")>();
  return {
    RankingExplanationButton: (props: ComponentProps<typeof actual.RankingExplanationButton>) =>
      explanationRendering.actual ? <actual.RankingExplanationButton {...props} /> : null,
  };
});
const request = vi.mocked(apiRequest);
const saveMotion = vi.mocked(absorbWorkRecordDialog);
const beginMotion = vi.mocked(beginWorkRecordSaveMotion);
const beginDetached = vi.mocked(beginDetachedWorkRecordSaveMotion);
const cancelMotion = vi.mocked(cancelWorkRecordSaveMotion);
const deleteMotion = vi.mocked(beginWorkRecordDeleteMotion);
const releaseDeleteMotion = vi.fn();
const language = vi.hoisted(() => ({ locale: "zh-CN" as "zh-CN" | "en-US" }));
vi.mock("./language-provider", () => ({
  LanguageSwitcher: () => null,
  useLanguage: () => ({ ...language, t: (text: string) => text }),
}));
const stats: BoardStatistics = {
  recordCount: 0,
  grossFeeBaseCents: 0,
  discountTotalCents: 0,
  discountedFeePerformanceCents: 0,
  totalTipCents: 0,
  totalLargeFeeWageCents: 0,
  employeeIncomeCents: 0,
  giftCardSaleCount: 0,
  giftCardCashCents: 0,
  giftCardCardCents: 0,
  giftCardSalesAmountCents: 0,
  giftCardRedemptionCents: 0,
  storeIncomeCents: 0,
};
const employee: StoreMember = {
  id: "employee",
  displayName: "Alexandria · 姓名很长的员工",
  role: "EMPLOYEE",
  isServiceProvider: true,
  employmentType: "PART_TIME",
  status: "ACTIVE",
  version: 1,
  defaultCommissionBps: 6000,
  closingDeliveryEnabled: false,
  closingDeliveryPhoneE164: null,
  closingImageLocale: null,
  deletedAt: null,
};
const store: StoreDetails = {
  id: "store",
  storeCode: "123456",
  name: "门店",
  timezone: "America/New_York",
  businessCutoffLocal: "04:00",
  status: "ACTIVE",
  globalCommissionBps: 6000,
  mondayThursdayAutoDiscountEnabled: false,
  mondayThursdayAutoDiscountThresholdCents: 6000,
  mondayThursdayAutoDiscountAmountCents: 1000,
  giftCardAutoDiscountEnabled: false,
  giftCardAutoDiscountThresholdCents: 10000,
  giftCardAutoDiscountBps: 1000,
  closingDefaultLocale: "zh_CN",
  version: 1,
  ownerMembershipId: "owner",
  ownerMembership: null,
  automaticDispatchEnabled: false,
  excludeHighlightedFromDispatch: false,
  dispatchRuleId: null,
  availableDispatchRules: [],
  cashSettlementEnabled: false,
  cashSettlementCycle: "WEEKLY",
  cashResetWeekday: 1,
  cashResetMonthDay: 1,
  cashResetAmountCents: 0,
};
const placeholder: WorkRecord = {
  id: "placeholder",
  employeeMembershipId: employee.id,
  businessDate: "2026-10-06",
  storeTimezoneSnapshot: store.timezone,
  businessCutoffSnapshot: "04:00",
  startAt: "2026-10-06T15:00:00.000Z",
  endAt: null,
  actualDurationMinutes: null,
  status: "PLACEHOLDER",
  mainServiceAmountCents: 0,
  addonTotalCents: 0,
  grossFeeBaseCents: 0,
  discountTotalCents: 0,
  discountedFeePerformanceCents: 0,
  cashServiceCents: null,
  cardServiceCents: null,
  giftCardSerialNumber: null,
  giftCardServiceCents: null,
  cashTipCents: null,
  cardTipCents: null,
  giftCardTipCents: null,
  totalTipCents: null,
  actualServiceCollectedCents: null,
  customerTotalPaidCents: null,
  paymentDifferenceCents: null,
  mainServiceWageCents: 0,
  addonWageCents: 0,
  totalLargeFeeWageCents: 0,
  employeeTotalIncomeCents: null,
  tipSettledManualFlag: false,
  largeFeeSettledManualFlag: false,
  automaticDiscountSuppressed: false,
  isHighlighted: false,
  isDispatchExcluded: false,
  note: "",
  version: 7,
  deletedAt: null,
  serviceSnapshot: null,
  addonSnapshots: [],
  discountSnapshots: [],
  payment: null,
};
const ordinary: WorkRecord = {
  ...placeholder,
  id: "ordinary",
  startAt: "2026-10-06T14:00:00.000Z",
  endAt: "2026-10-06T15:00:00.000Z",
  status: "CONFIRMED",
  serviceSnapshot: {
    sourceServiceItemId: "service",
    isCustom: false,
    name: "足疗",
    shortName: "足疗",
    amountCents: 6000,
    durationMinutes: 60,
    commissionBps: 6000,
    commissionSource: "STORE",
    wageCents: 3600,
  },
};
let root: Root;
let container: HTMLDivElement;
let props: ComponentProps<typeof TodayBoard>;
const reload = vi.fn(async () => {});

beforeEach(() => {
  language.locale = "zh-CN";
  editorRendering.actual = false;
  pickerRendering.actual = false;
  explanationRendering.actual = false;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  request.mockReset();
  request.mockResolvedValue({
    deliveries: [],
    batchAllowed: true,
    batchBlockedReason: null,
    agent: null,
  });
  reload.mockReset().mockResolvedValue(undefined);
  saveMotion.mockReset().mockResolvedValue(undefined);
  beginMotion.mockClear();
  cancelMotion.mockClear();
  beginDetached.mockClear();
  detached.complete.mockReset().mockResolvedValue(undefined);
  detached.cancel.mockClear();
  deleteMotion
    .mockReset()
    .mockReturnValue({ finished: Promise.resolve(), cancel: releaseDeleteMotion });
  releaseDeleteMotion.mockClear();
  props = {
    wideLayout: false,
    heading: "门店",
    dateControls: null,
    returnToToday: null,
    calendar: null,
    loadError: "",
    membership: { id: "owner", role: "OWNER", displayName: "店主", isServiceProvider: true, store },
    store,
    currentDay: {
      businessDate: "2026-10-06",
      timezone: store.timezone,
      businessCutoffLocal: "04:00",
      serverTime: "2026-10-06T16:00:00.000Z",
    },
    isCurrentBusinessDay: true,
    isFutureBusinessDay: false,
    board: {
      id: "board",
      storeId: store.id,
      businessDate: "2026-10-06",
      version: 1,
      isClosed: false,
      rows: [
        {
          id: "row",
          membershipId: employee.id,
          position: 0,
          isHidden: false,
          version: 1,
          membership: employee,
          shifts: [],
          workRecords: [],
          statistics: stats,
        },
      ],
      giftCardSales: [],
      nextGiftCardSerialNumber: "1",
      statistics: {
        ...stats,
        revenueCents: 0,
        totalIncomeCents: 0,
        cashChangeCents: null,
        recentClosedRevenue: null,
      },
      ranking: { enabled: false, rankedAt: null, explanation: null },
    },
    catalog: {
      serviceItems: [
        {
          id: "service",
          position: 0,
          fullName: "足部按摩",
          shortName: "足疗",
          priceOptions: [{ id: "option", durationMinutes: 60, priceCents: 6000, position: 0 }],
          defaultCommissionBps: null,
          isEnabled: true,
          deletedAt: null,
          version: 1,
        },
      ],
      addonItems: [],
      discountItems: [],
    },
    members: [employee],
    onReload: reload,
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});
async function render() {
  await act(async () =>
    root.render(
      <WorkRecordFeedbackProvider>
        <TodayBoard {...props} />
      </WorkRecordFeedbackProvider>,
    ),
  );
}
function button(text: string, scope: ParentNode = document): HTMLButtonElement {
  const found = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.getAttribute("aria-label") === text || node.textContent === text,
  );
  if (!found) throw new Error(`Missing button ${text}`);
  return found;
}
async function click(text: string, scope: ParentNode = document) {
  await act(async () => button(text, scope).click());
}
function writes() {
  return request.mock.calls.filter(
    ([, options]) => options?.method === "POST" || options?.method === "DELETE",
  );
}
function durationButton(minutes: number): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>(".duration-picker button")].find(
    (node) => node.querySelector("strong")?.textContent === `${minutes} 分钟`,
  )!;
}
async function chooseDuration(minutes: number) {
  await act(async () => durationButton(minutes).click());
}
function recordDurationSelect(section: Element) {
  return [...section.querySelectorAll("select")].find((select) =>
    select.parentElement?.textContent?.startsWith("项目时长与价格"),
  )!;
}
async function inputValue(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function pressEnter(target: Element, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: "Enter",
    bubbles: true,
    cancelable: true,
    ...options,
  });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}

it("keeps the desktop store switcher beside the Today heading", async () => {
  props.wideLayout = true;
  props.storeSwitcher = (
    <select aria-label="切换店铺">
      <option>门店</option>
    </select>
  );
  await render();
  expect(
    container.querySelector("header > .today-heading > select")?.previousElementSibling
      ?.textContent,
  ).toBe("门店");
});

it("shows availability, working and off-duty symbols beside the matching status", async () => {
  const row = props.board.rows[0]!;
  const symbol = () =>
    container.querySelector(".employee-status-symbol")?.getAttribute("data-work-status");
  await render();
  expect(container.querySelector(".off-duty")?.textContent).toBe("空闲");
  expect(symbol()).toBe("available");
  row.workRecords = [{ ...ordinary, status: "PENDING_PAYMENT", endAt: "2026-10-06T17:00:00.000Z" }];
  await render();
  expect(container.querySelector(".on-duty")?.textContent).toContain("1:00");
  expect(symbol()).toBe("working");
  row.workRecords = row.workRecords.map((record) => ({ ...record, status: "CONFIRMED" }));
  await render();
  expect(container.querySelector(".on-duty")?.textContent).toContain("1:00");
  expect(symbol()).toBe("working");
  props.currentDay = { ...props.currentDay, serverTime: "2026-10-06T17:00:00.000Z" };
  await render();
  expect(container.querySelector(".off-duty")?.textContent).toBe("空闲");
  expect(symbol()).toBe("available");
  row.cashSettled = true;
  await render();
  expect(container.querySelector(".employee-settled")?.textContent).toBe("已结");
  expect(container.querySelector(".on-duty, .off-duty")).toBeNull();
  expect(symbol()).toBe("off");
  row.cashSettled = false;
  row.shifts = [
    {
      id: "shift",
      membershipId: row.membershipId,
      clockInAt: "2026-10-06T14:00:00.000Z",
      clockOutAt: "2026-10-06T15:30:00.000Z",
      version: 2,
    },
  ];
  await render();
  expect(container.querySelector(".employee-inactive")?.textContent).toBe("已下班");
  expect(symbol()).toBe("off");
});

it("keeps closed rows gray except for payment differences or cash still due", async () => {
  const row = props.board.rows[0]!;
  row.workRecords = [{ ...ordinary, paymentDifferenceCents: -100 }];
  await render();
  const symbol = () =>
    container.querySelector(".employee-status-symbol")?.getAttribute("data-work-status");
  expect(symbol()).toBe("issue");
  expect(container.querySelector(".employee-status-issue")?.textContent).toBe("金额异常");

  props.board.isClosed = true;
  row.cashUnsettled = true;
  await render();
  const warning = container.querySelector(".employee-status-issue");
  expect(symbol()).toBe("issue");
  expect(warning?.textContent).toBe("金额异常 · 现金未结");
  expect(container.querySelector(".employee-toggle")?.getAttribute("aria-describedby")).toContain(
    warning!.id,
  );

  row.workRecords = [{ ...ordinary, paymentDifferenceCents: 0 }];
  await render();
  expect(symbol()).toBe("issue");
  expect(container.querySelector(".employee-status-issue")?.textContent).toBe("现金未结");

  row.cashUnsettled = false;
  await render();
  expect(symbol()).toBe("off");
  expect(container.querySelector(".employee-inactive")?.textContent).toBe("已下班");
  expect(container.querySelector(".employee-status-issue")).toBeNull();
});

it("asks before posting a cash-only forced closing and lets the manager cancel", async () => {
  await render();
  const preview = { isClosed: false, warnings: [{ code: "CASH_UNSETTLED", blocking: true }] };
  request.mockResolvedValueOnce(preview);
  await click("日结");
  const popup = container.querySelector('[role="alertdialog"]')!;
  expect(popup.textContent).toContain("还有员工没有结现金");
  expect(document.activeElement).toBe(button("取消", popup));
  await click("取消", popup);
  expect(writes()).toHaveLength(0);
  expect(document.activeElement).toBe(button("日结"));
  request.mockResolvedValueOnce(preview);
  await click("日结");
  await click("强制日结", container.querySelector('[role="alertdialog"]')!);
  expect(writes()).toEqual([
    [
      "/stores/store/closings/2026-10-06",
      {
        method: "POST",
        idempotent: true,
        body: { force: false, confirmUnsettledCash: true },
      },
    ],
  ]);
  expect(reload).toHaveBeenCalledOnce();
});

it("opens work-card shortcuts at the matching section below the sticky editor header", async () => {
  editorRendering.actual = true;
  props.board.rows[0]!.workRecords = [
    {
      ...ordinary,
      status: "PENDING_PAYMENT",
      addonSnapshots: [
        {
          id: "addon",
          sourceAddonItemId: null,
          isCustom: true,
          name: "热石",
          shortName: "热石",
          amountCents: 1000,
          durationMinutes: 0,
          commissionBps: 6000,
          commissionSource: "STORE",
          wageCents: 600,
          position: 0,
        },
      ],
      discountSnapshots: [
        {
          id: "discount",
          sourceDiscountItemId: null,
          isCustom: true,
          isAutomatic: false,
          name: "会员优惠",
          amountCents: 500,
          position: 0,
        },
      ],
    },
  ];
  const headingRows = new Map([
    ["record-addons-title", 410],
    ["record-discounts-title", 560],
    ["record-payment-title", 710],
  ]);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains("sticky-heading")) return new DOMRect(0, 0, 400, 90);
    return new DOMRect(0, headingRows.get(this.id) ?? 0, 100, 22);
  });
  await render();
  for (const [selector, id] of [
    [".record-service-amount b", "record-payment-title"],
    [".record-service-due", "record-payment-title"],
    [".record-payment-row", "record-payment-title"],
    [".record-pending-badge", "record-payment-title"],
    [".record-addon-badge", "record-addons-title"],
    [".record-discount-badge", "record-discounts-title"],
    [".record-card__open", ""],
  ] as const) {
    const shortcut = container.querySelector<HTMLElement>(selector)!;
    await act(async () => shortcut.click());
    const editor = container.querySelector<HTMLElement>(".record-editor")!;
    expect(editor.classList.contains("record-editor--card-detail")).toBe(true);
    expect(
      editor
        .querySelector(".record-editor-main")
        ?.firstElementChild?.getAttribute("aria-labelledby"),
    ).toBe("record-payment-title");
    const focusId = id === "record-payment-title" ? "record-card-service" : id;
    expect(document.activeElement).toBe(focusId ? editor.querySelector(`#${focusId}`) : editor);
    expect(editor.scrollTop).toBe(id ? headingRows.get(id)! - 102 : 0);
    expect(container.querySelectorAll(".record-editor")).toHaveLength(1);
    await click("关闭", editor);
    expect(document.activeElement).toBe(shortcut.closest("button"));
  }
  props.isCurrentBusinessDay = false;
  props.membership.role = "EMPLOYEE";
  await render();
  const actions = [...container.querySelectorAll<HTMLButtonElement>(".record-card button")];
  expect(actions).toHaveLength(4);
  expect(actions.every((action) => action.disabled)).toBe(true);
  expect(writes()).toHaveLength(0);
});

it("focuses and selects the restored card fee within a touch payment click", async () => {
  editorRendering.actual = true;
  props.board.rows[0]!.workRecords = [{ ...ordinary, cardServiceCents: 6000 }];
  const draftKey = `massage_note_record_draft_${ordinary.id}`;
  localStorage.setItem(
    draftKey,
    JSON.stringify({ recordVersion: ordinary.version, savedAt: Date.now(), cardService: "62.50" }),
  );
  const startViewTransition = vi.fn();
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: startViewTransition,
  });
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: true }));
  try {
    await render();
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".record-money")!.click();
      const field = container.querySelector<HTMLInputElement>(
        'input[aria-label="刷卡大费（美元）"]',
      )!;
      expect(document.activeElement).toBe(field);
      expect(field.value).toBe("62.50");
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    });
    expect(startViewTransition).not.toHaveBeenCalled();
  } finally {
    localStorage.removeItem(draftKey);
    Reflect.deleteProperty(document, "startViewTransition");
    vi.unstubAllGlobals();
  }
});

it.each([
  {
    status: "CONFIRMED",
    shortcutSelector: ".record-money",
    paymentLabel: "实收服务费",
    initialFocus: "record-card-service",
    finalFocus: "record-card-service",
  },
  {
    status: "PENDING_PAYMENT",
    shortcutSelector: ".record-discount-badge",
    paymentLabel: "折后应收",
    initialFocus: null,
    finalFocus: "record-discounts-title",
  },
] as const)(
  "pairs and reveals the matching $status record fields during the view transition",
  async ({ status, shortcutSelector, paymentLabel, initialFocus, finalFocus }) => {
    editorRendering.actual = true;
    props.board.rows[0]!.workRecords = [
      {
        ...ordinary,
        status,
        discountSnapshots: [
          {
            id: "discount",
            sourceDiscountItemId: null,
            isCustom: true,
            isAutomatic: false,
            name: "会员优惠",
            amountCents: 500,
            position: 0,
          },
        ],
      },
      { ...ordinary, id: "other" },
    ];
    let update!: ViewTransitionUpdateCallback;
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const startViewTransition = vi.fn((callback: ViewTransitionUpdateCallback) => {
      update = callback;
      return { finished, ready: Promise.resolve(), skipTransition: finish };
    });
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: startViewTransition,
    });
    const motionQuery = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal("matchMedia", (query: string) =>
      query === "(any-pointer: coarse)" ? { matches: false } : motionQuery,
    );
    try {
      await render();
      const card = container.querySelector<HTMLElement>('[data-work-record-id="ordinary"]')!;
      const shortcut = card.querySelector<HTMLButtonElement>(shortcutSelector)!;
      await act(async () => shortcut.click());
      expect(startViewTransition).toHaveBeenCalledOnce();
      expect(container.querySelectorAll("[data-record-detail-source]")).toHaveLength(1);
      expect(card.hasAttribute("data-record-detail-source")).toBe(true);
      expect(container.querySelector(".record-editor")).toBeNull();
      await act(async () => update());
      const editor = container.querySelector<HTMLElement>(".record-editor--card-detail")!;
      const parts = (node: HTMLElement) =>
        [...node.querySelectorAll<HTMLElement>("[data-record-detail-part]")]
          .map((part) => part.dataset.recordDetailPart)
          .sort();
      expect(parts(card)).toEqual(["gross", "payment", "service", "time", "tip"]);
      expect(parts(editor)).toEqual(parts(card));
      expect(editor.querySelector('[data-record-detail-part="service"]')?.id).toBe("record-title");
      expect(
        editor.querySelector('[data-record-detail-part="time"] .work-time-field'),
      ).toBeTruthy();
      expect(
        editor.querySelector('[data-record-detail-part="gross"]')?.previousElementSibling
          ?.textContent,
      ).toBe("折扣前大费");
      expect(
        editor.querySelector('[data-record-detail-part="payment"]')?.previousElementSibling
          ?.textContent,
      ).toBe(paymentLabel);
      expect(
        editor.querySelector('.payment-method-row--labels [data-record-detail-part="tip"]')
          ?.textContent,
      ).toBe("小费");
      expect(document.activeElement).toBe(
        initialFocus ? editor.querySelector(`#${initialFocus}`) : editor,
      );
      editor.scrollTo = vi.fn();
      await act(async () => finish());
      expect(card.hasAttribute("data-record-detail-source")).toBe(false);
      expect(document.activeElement).toBe(editor.querySelector(`#${finalFocus}`));
      if (!initialFocus)
        expect(editor.scrollTo).toHaveBeenCalledWith(
          expect.objectContaining({ behavior: "smooth" }),
        );
      await click("关闭", editor);

      motionQuery.matches = false;
      await act(async () => shortcut.click());
      expect(startViewTransition).toHaveBeenCalledOnce();
      expect(document.activeElement?.id).toBe(finalFocus);
    } finally {
      finish();
      Reflect.deleteProperty(document, "startViewTransition");
      vi.unstubAllGlobals();
    }
  },
);

it("applies board motion on first render and after remount", async () => {
  editorRendering.actual = true;
  const row = props.board.rows[0]!;
  const secondEmployee = { ...employee, id: "employee-two", displayName: "Morgan" };
  props.members = [...props.members, secondEmployee];
  props.board.rows = [
    { ...row, workRecords: [ordinary] },
    { ...row, id: "row-two", membershipId: secondEmployee.id, membership: secondEmployee },
  ];
  const board = () => container.querySelector(".board")!;
  const rows = () => [...board().querySelectorAll<HTMLElement>(".employee-row")];
  const delays = () => rows().map((node) => node.style.animationDelay);
  const editor = () => container.querySelector(".record-editor")!;
  const motion = "data-work-record-motion";
  try {
    await render();
    expect(board().hasAttribute(motion)).toBe(true);
    expect(delays()).toEqual(["0ms", "50ms"]);
    const firstRow = rows()[0];
    props.board = { ...props.board, rows: [...props.board.rows].reverse() };
    await render();
    expect(rows()[1]).toBe(firstRow);
    expect(delays()).toEqual(["50ms", "0ms"]);

    await click("新增记工");
    expect(document.querySelector(".quick-work-modal")?.hasAttribute(motion)).toBe(true);
    await click("详细记工");
    expect(editor().classList.contains("record-editor--card-detail")).toBe(false);
    await click("关闭", editor());

    const card = container.querySelector<HTMLElement>('[data-work-record-id="ordinary"]')!;
    const track = card.closest(".record-track")!;
    Object.defineProperties(card, {
      offsetParent: { value: track },
      offsetLeft: { value: 16 },
      offsetTop: { value: 16 },
      offsetWidth: { value: 177 },
      offsetHeight: { value: 132 },
    });
    const motionQuery = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal("matchMedia", (query: string) =>
      query.includes("any-hover") ? motionQuery : undefined,
    );
    const hover = (type: string, pointerType: string, y: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: 72, clientY: y });
      card.dispatchEvent(Object.defineProperty(event, "pointerType", { value: pointerType }));
    };
    const tilt = () => card.style.getPropertyValue("--record-card-hover");
    hover("pointermove", "touch", 60);
    expect(tilt()).toBe("");
    hover("pointermove", "mouse", 60);
    expect(tilt()).toContain("translateY(-4.00px) rotateX(3.33deg) rotateY(-3.67deg)");
    hover("pointermove", "mouse", 148);
    expect(tilt()).toContain("translateY(0.00px) rotateX(0.00deg) rotateY(0.00deg)");
    hover("pointercancel", "mouse", 60);
    expect(tilt()).toBe("");
    motionQuery.matches = false;
    hover("pointermove", "mouse", 60);
    expect(tilt()).toBe("");

    await act(async () => card.querySelector<HTMLButtonElement>(".record-card__open")!.click());
    expect(editor().classList.contains("record-editor--card-detail")).toBe(true);
    await click("关闭", editor());

    await act(async () => root.render(null));
    await render();
    expect(board().hasAttribute(motion)).toBe(true);
    expect(delays()).toEqual(["0ms", "50ms"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("member management from weekly scheduling", () => {
  it.each([false, true])(
    "opens members over the current board when closed is %s",
    async (closed) => {
      pickerRendering.actual = true;
      explanationRendering.actual = true;
      props.board.isClosed = closed;
      props.board.ranking.enabled = true;
      props.board.ranking.rankedAt = "2026-10-06T16:00:00.000Z";
      const href = window.location.href;
      request.mockImplementation(async (path) => {
        if (path.endsWith("/join-requests")) return [];
        if (path.endsWith("/catalog?includeDeleted=true")) return props.catalog;
        return { deliveries: [] };
      });
      await act(async () =>
        root.render(
          <DecisionProvider>
            <WorkRecordFeedbackProvider>
              <TodayBoard {...props} />
            </WorkRecordFeedbackProvider>
          </DecisionProvider>,
        ),
      );
      expect(request.mock.calls.some(([path]) => path.endsWith("/join-requests"))).toBe(false);
      const panel = container.querySelector(".add-employee-panel")!;
      const controls = panel.querySelector(".add-employee-panel__controls")!;
      expect(panel.firstElementChild).toBe(controls);
      expect(controls.firstElementChild).toBe(button("每周排工", controls));
      expect(controls.querySelector(".ranking-help-button")).not.toBeNull();
      if (!closed) {
        expect(controls.querySelector("select")).not.toBeNull();
        expect(button("添加员工", controls)).toBeDefined();
        expect(button("重新生成今日顺序", controls)).toBeDefined();
      }
      expect(panel.lastElementChild).toBe(button("成员管理", panel));
      await click("成员管理", panel);

      const dialog = container.querySelector<HTMLDialogElement>(".member-management-dialog[open]")!;
      expect(dialog.querySelector(".members-roster")?.textContent).toContain(employee.displayName);
      expect(dialog.querySelector(".member-detail")).toBeNull();
      await act(async () =>
        dialog.querySelector<HTMLButtonElement>(".members-roster-item")!.click(),
      );
      const name = dialog.querySelector<HTMLInputElement>(".member-detail input")!;
      expect(name.value).toBe(employee.displayName);
      await inputValue(name, "Edited name");
      await click("关闭", dialog);
      await respondToDecision(container, false);
      expect(dialog.open).toBe(true);
      expect(name.value).toBe("Edited name");

      await act(async () => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
      await respondToDecision(container, true);
      expect(container.querySelector(".member-management-dialog")).toBeNull();
      expect(window.location.href).toBe(href);
      expect(writes()).toEqual([]);
    },
  );

  it("keeps the member management trigger off the employee view", async () => {
    pickerRendering.actual = true;
    props.membership.role = "EMPLOYEE";
    await render();
    expect(container.querySelector(".weekly-dispatch-members")).toBeNull();
  });
});

describe("历史排序依据入口", () => {
  beforeEach(() => {
    pickerRendering.actual = true;
    explanationRendering.actual = true;
    props.isCurrentBusinessDay = false;
    props.isFutureBusinessDay = false;
    props.board.ranking = {
      enabled: true,
      rankedAt: "2026-10-06T10:00:00.000Z",
      explanation: {
        schemaVersion: 2,
        generatedAt: "2026-10-06T10:00:00.000Z",
        fullTimeOrder: [employee.id],
        entries: [
          {
            membershipId: employee.id,
            displayName: employee.displayName,
            employmentType: "FULL_TIME",
            lastPosition: 2,
            lastBusinessDate: "2026-10-05",
            generatedPosition: 1,
            fullTimePosition: 1,
            targetPosition: null,
            ties: [],
          },
        ],
      },
    };
  });

  it.each([false, true])(
    "历史日期已日结=%s 时直接打开保存的解释，不需要重新生成",
    async (isClosed) => {
      props.board.isClosed = isClosed;
      await render();
      expect(container.querySelectorAll(".ranking-action-group .ranking-help-button")).toHaveLength(
        1,
      );
      await click("查看所选日期排序依据");
      const dialog = container.querySelector<HTMLDialogElement>(".ranking-explanation-dialog")!;
      expect(dialog.open).toBe(true);
      expect(dialog.textContent).toContain("全职内部第 1 位");
      expect(dialog.textContent).toContain("2026-10-06");
      expect(
        [...container.querySelectorAll("button")].some((node) =>
          /^重新生成|^生成今日|^生成所选/.test(node.textContent ?? ""),
        ),
      ).toBe(false);
      expect(writes()).toHaveLength(0);
      expect(reload).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    "历史日期已日结=%s 且没有快照时说明缺失，不提示改写历史",
    async (isClosed) => {
      props.board.isClosed = isClosed;
      props.board.ranking.explanation = null;
      await render();
      await click("查看所选日期排序依据");
      const dialog = container.querySelector<HTMLDialogElement>(".ranking-explanation-dialog")!;
      expect(dialog.textContent).toContain("该日期没有保存排序依据，无法还原当时的内部顺序。");
      expect(dialog.textContent).not.toContain("重新生成顺序后即可查看");
      expect(button("保存图片").disabled).toBe(true);
      expect(writes()).toHaveLength(0);
    },
  );

  it.each([false, true])(
    "普通员工查看历史日期已日结=%s 时不显示管理者排序依据",
    async (isClosed) => {
      props.membership.role = "EMPLOYEE";
      props.board.isClosed = isClosed;
      await render();
      expect(container.querySelector(".ranking-help-button")).toBeNull();
    },
  );

  it("关闭当天日结后仍可查看中英文只读解释", async () => {
    language.locale = "en-US";
    props.isCurrentBusinessDay = true;
    props.board.isClosed = true;
    await render();
    await click("View selected date's ranking explanation");
    expect(container.querySelector(".ranking-explanation-dialog")?.textContent).toContain(
      "Full-time internal position 1",
    );
    expect(writes()).toHaveLength(0);
  });
});

describe("未来排工顺序复制", () => {
  beforeEach(() => {
    pickerRendering.actual = true;
    props.isCurrentBusinessDay = false;
    props.isFutureBusinessDay = true;
    props.board.ranking = {
      enabled: true,
      rankedAt: "2026-10-05T16:00:00.000Z",
      explanation: null,
    };
  });

  it("在重新生成后提供复制，使用最新日期、手动顺序并排除已展开的隐藏员工", async () => {
    const copy = vi.spyOn(clipboard, "copyText").mockResolvedValue(undefined);
    const row = props.board.rows[0]!;
    props.board.rows = [
      {
        ...row,
        id: "second",
        membershipId: "second",
        membership: { ...employee, id: "second", displayName: "小明" },
      },
      {
        ...row,
        id: "hidden",
        membershipId: "hidden",
        isHidden: true,
        membership: { ...employee, id: "hidden", displayName: "隐藏员工" },
      },
      row,
    ];
    await render();
    expect(button("复制排工顺序").previousElementSibling?.textContent).toBe("重新生成顺序");
    await click("查看隐藏内容");
    await click("复制排工顺序");
    expect(copy).toHaveBeenLastCalledWith(
      `2026-10-06排工顺序\n第一：小明\n第二：${employee.displayName}`,
    );
    expect(document.querySelector(".screen-feedback[role=status]")?.textContent).toContain(
      "排工顺序已复制",
    );
    props.currentDay = { ...props.currentDay, businessDate: "2026-10-07" };
    props.board = { ...props.board, businessDate: "2026-10-07", rows: [row, props.board.rows[0]!] };
    await render();
    await click("复制排工顺序");
    expect(copy).toHaveBeenLastCalledWith(
      `2026-10-07排工顺序\n第一：${employee.displayName}\n第二：小明`,
    );
    expect(writes()).toHaveLength(0);
    expect(reload).not.toHaveBeenCalled();
  });

  it("复制过程中禁用操作，失败时提示并允许重试", async () => {
    let rejectCopy!: (reason: Error) => void;
    const copy = vi.spyOn(clipboard, "copyText").mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectCopy = reject;
        }),
    );
    await render();
    await click("复制排工顺序");
    expect(button("复制排工顺序").disabled).toBe(true);
    expect(button("重新生成顺序").disabled).toBe(true);
    await act(async () => rejectCopy(new Error("Clipboard denied")));
    expect(document.querySelector(".screen-feedback[role=alert]")?.textContent).toBe(
      "复制排工顺序失败，请重试。",
    );
    expect(document.querySelector(".screen-feedback[role=status]")).toBeNull();
    expect(button("复制排工顺序").disabled).toBe(false);
    copy.mockResolvedValueOnce(undefined);
    await click("复制排工顺序");
    expect(document.querySelector(".screen-feedback[role=status]")?.textContent).toContain(
      "排工顺序已复制",
    );
    expect(writes()).toHaveLength(0);
  });

  it.each(["current", "history", "employee", "disabled-ranking", "empty", "closed"])(
    "%s 不显示复制入口",
    async (state) => {
      if (state === "current") {
        props.isCurrentBusinessDay = true;
        props.isFutureBusinessDay = false;
      }
      if (state === "history") props.isFutureBusinessDay = false;
      if (state === "employee") props.membership.role = "EMPLOYEE";
      if (state === "disabled-ranking") props.board.ranking.enabled = false;
      if (state === "empty") props.board.rows = [];
      if (state === "closed") props.board.isClosed = true;
      await render();
      expect(container.textContent).not.toContain("复制排工顺序");
      if (state === "current") expect(button("重新生成今日顺序")).toBeDefined();
    },
  );
});

it("主表操作与读取失败都使用中央浮层，提示不插入页面布局", async () => {
  props.isCurrentBusinessDay = false;
  props.board.isClosed = true;
  await render();
  const layout = [...container.children].map((node) => [node.tagName, node.className]);
  request.mockResolvedValueOnce({ removed: false });
  await click("隐藏");
  expect(document.querySelector(".screen-feedback[role=status]")!.textContent).toContain("已隐藏");
  expect(container.querySelector(".success-banner, .screen-feedback, .form-error")).toBeNull();
  expect([...container.children].map((node) => [node.tagName, node.className])).toEqual(layout);
  props.loadError = "读取失败，请刷新后重试";
  await render();
  expect(document.querySelectorAll(".screen-feedback")).toHaveLength(1);
  expect(document.querySelector(".screen-feedback[role=alert]")!.textContent).toBe(props.loadError);
  expect([...container.children].map((node) => [node.tagName, node.className])).toEqual(layout);
});

it.each([true, false])("总收入读取服务端结果并注明钱匣分成扣款，宽屏=%s", async (wideLayout) => {
  props.wideLayout = wideLayout;
  props.board.statistics = { ...props.board.statistics, totalIncomeCents: -1234 };
  await render();
  const metric = button("查看总收入怎么算", container).closest(".overview-metric__face")!;
  expect(metric.querySelector("strong")?.textContent).toBe(formatUsd(-1234));
  await click("查看总收入怎么算", metric);
  const dialog = document.querySelector(".overview-calculation-dialog[open]")!;
  expect(dialog.querySelector("strong")?.textContent).toBe(
    "店铺收入＋店长收入＋经理收入－当日钱匣实付接手分成",
  );
  await click("关闭", dialog);
  props.membership.role = "EMPLOYEE";
  props.membership.id = employee.id;
  props.board.rows[0]!.statistics = { ...stats, employeeIncomeCents: 4500 };
  await render();
  expect(metric.isConnected).toBe(false);
  const employeeTotal = container.querySelector(".employee-totals > div:last-child");
  expect(employeeTotal?.querySelector("dt")?.textContent).toBe("总收入");
  expect(employeeTotal?.querySelector("dd")?.textContent).toBe(formatUsd(4500));
});

describe("员工小卡直接操作", () => {
  it.each([false, true])("隐藏入口根据服务端 removed=%s 提示结果并刷新员工行", async (removed) => {
    await render();
    request.mockResolvedValueOnce({ removed });
    await click("隐藏", container.querySelector(".row-actions")!);
    expect(request).toHaveBeenLastCalledWith("/stores/store/boards/2026-10-06/rows/row", {
      method: "PATCH",
      idempotent: true,
      body: { version: 1, isHidden: true },
    });
    expect(document.querySelector(".screen-feedback[role=status]")!.textContent).toContain(
      removed ? `已移除 ${employee.displayName} 的当天上班记录` : `已隐藏 ${employee.displayName}`,
    );
    expect(reload).toHaveBeenCalledOnce();
    props.board = {
      ...props.board,
      rows: removed ? [] : props.board.rows.map((row) => ({ ...row, isHidden: true, version: 2 })),
    };
    await render();
    expect(container.querySelector(".employee-row")).toBeNull();
    expect(Boolean(container.querySelector(".hidden-rows-panel"))).toBe(!removed);
  });

  it.each([false, true])(
    "自动排工=%s 时直接展示上下移图标和隐藏，保留排序与隐藏写入",
    async (rankingEnabled) => {
      props.board.ranking.enabled = rankingEnabled;
      props.board.rows.push({
        ...props.board.rows[0]!,
        id: "second-row",
        membershipId: "second-employee",
        membership: { ...employee, id: "second-employee", displayName: "Sara" },
      });
      await render();
      const [first, second] = container.querySelectorAll<HTMLElement>(".row-actions");
      expect(first!.closest("details")).toBeNull();
      expect(first!.querySelectorAll("button")).toHaveLength(3);
      expect(first!.textContent).toBe("隐藏");
      expect(first!.getAttribute("aria-label")).toContain(employee.displayName);
      for (const label of ["上移", "下移"]) {
        const action = button(label, first!);
        expect(action.textContent).toBe("");
        expect(action.title).toBe(label);
        expect(action.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      }
      expect(button("上移", first!).disabled).toBe(true);
      expect(button("下移", second!).disabled).toBe(true);
      await click("下移", first!);
      expect(request).toHaveBeenCalledWith("/stores/store/boards/2026-10-06/reorder", {
        method: "POST",
        idempotent: true,
        body: { version: props.board.version, rowIds: ["second-row", "row"] },
      });
      await click("上移", second!);
      expect(request.mock.calls.filter(([path]) => path.endsWith("/reorder"))).toHaveLength(2);
      request.mockResolvedValueOnce({ removed: false });
      await click("隐藏", first!);
      expect(request).toHaveBeenLastCalledWith("/stores/store/boards/2026-10-06/rows/row", {
        method: "PATCH",
        idempotent: true,
        body: { version: 1, isHidden: true },
      });
      expect(reload).toHaveBeenCalledTimes(3);
    },
  );

  it("收起和展开保留同一身份按钮及操作区，状态和可访问名称随点击更新", async () => {
    await render();
    const toggle = container.querySelector<HTMLButtonElement>(".employee-toggle")!;
    const hint = toggle.querySelector(".chevron")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-label")).toBe(`${employee.displayName} · 收起`);
    expect(hint.getAttribute("aria-hidden")).toBe("true");
    await act(async () => toggle.click());
    expect(container.querySelector(".employee-toggle")).toBe(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-label")).toBe(`${employee.displayName} · 展开`);
    expect(container.querySelector(".employee-content")).toBeNull();
    expect(container.querySelectorAll(".row-actions button")).toHaveLength(3);
    await act(async () => toggle.click());
    expect(container.querySelector(".employee-toggle")).toBe(toggle);
    expect(toggle.querySelector(".chevron")).toBe(hint);
    expect(container.querySelector(".employee-content")).not.toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it.each([320, 390, 760, 761, 1200, 1440])(
    "%i px 隐藏展开提示但保留其布局与身份按钮触控区域",
    async (width) => {
      await render();
      const { readFile } = await import("node:fs/promises");
      const { resolve } = await import("node:path");
      const { pathToFileURL } = await import("node:url");
      const { JSDOM } = await import("jsdom");
      const checker = pathToFileURL(
        resolve(process.cwd(), "../../scripts/check-mobile-ui.mjs"),
      ).href;
      const { stylesAtWidth, rootStyleFiles } = await import(/* @vite-ignore */ checker);
      const sources = await Promise.all(
        rootStyleFiles.map(async (name: string) => ({
          name,
          css: await readFile(resolve(process.cwd(), "app", name), "utf8"),
        })),
      );
      const dom = new JSDOM(
        `<html><head><style>${stylesAtWidth(sources, width)}</style></head><body>${container.innerHTML}</body></html>`,
      );
      try {
        const style = (selector: string) =>
          dom.window.getComputedStyle(dom.window.document.querySelector(selector)!);
        expect(style(".employee-toggle .chevron").visibility).toBe("hidden");
        expect(style(".employee-toggle .chevron").display).not.toBe("none");
        expect(style(".employee-toggle").visibility).toBe("visible");
        expect(parseFloat(style(".employee-toggle").minHeight)).toBeGreaterThanOrEqual(44);
        expect(parseFloat(style(".row-move-action").minHeight)).toBeGreaterThanOrEqual(44);
        expect(parseFloat(style(".row-move-action").minWidth)).toBeGreaterThanOrEqual(44);
        if (width > 760) {
          expect(style(".row-actions").gridColumn).toBe("1 / -1");
          expect(style(".row-closing-action").gridColumn).toBe("2");
        }
      } finally {
        dom.window.close();
      }
    },
  );

  it("排序请求等待时禁用全部员工操作，成功后恢复按钮", async () => {
    props.board.rows.push({
      ...props.board.rows[0]!,
      id: "second-row",
      membershipId: "second-employee",
    });
    await render();
    let finish!: (value: unknown) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await click("下移", container.querySelector(".row-actions")!);
    expect(
      [...container.querySelectorAll<HTMLButtonElement>(".row-actions button")].every(
        (action) => action.disabled,
      ),
    ).toBe(true);
    await act(async () => finish({}));
    expect(button("隐藏", container.querySelector(".row-actions")!).disabled).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe("历史员工出勤隐藏", () => {
  it.each(["OWNER", "MANAGER"] as const)(
    "%s 可在已日结历史隐藏、恢复员工，记工仍只读",
    async (role) => {
      props.membership.role = role;
      props.isCurrentBusinessDay = false;
      props.board.isClosed = true;
      props.board.rows[0]!.workRecords = [ordinary];
      await render();
      expect(document.querySelector(".closed-banner")!.textContent).toContain("仅可隐藏或恢复员工");
      expect(document.querySelector(".row-actions")!.textContent).toBe("隐藏");
      expect(
        document.querySelector(
          '.row-actions [aria-label="上移"], .row-actions [aria-label="下移"]',
        ),
      ).toBeNull();
      expect(document.querySelector(".add-record")).toBeNull();
      await act(async () =>
        document.querySelector<HTMLButtonElement>(".record-card__open")!.click(),
      );
      expect(document.querySelector(".normal-record-editor")!.getAttribute("data-readonly")).toBe(
        "true",
      );
      request.mockResolvedValueOnce({ removed: false });
      await click("隐藏");
      expect(request).toHaveBeenCalledWith("/stores/store/boards/2026-10-06/rows/row", {
        method: "PATCH",
        idempotent: true,
        body: { version: 1, isHidden: true },
      });
      expect(reload).toHaveBeenCalledTimes(1);
      props.board = {
        ...props.board,
        rows: props.board.rows.map((row) => ({ ...row, isHidden: true, version: 2 })),
      };
      await render();
      const panel = document.querySelector(".hidden-rows-panel")!;
      expect(panel.textContent).toContain("排工视为该日未上班");
      expect(button("恢复显示", panel).disabled).toBe(false);
      request.mockResolvedValueOnce({ removed: false });
      await click("恢复显示", panel);
      expect(request).toHaveBeenLastCalledWith("/stores/store/boards/2026-10-06/rows/row", {
        method: "PATCH",
        idempotent: true,
        body: { version: 2, isHidden: false },
      });
      expect(reload).toHaveBeenCalledTimes(2);
    },
  );

  it.each(["current", "future", "employee"])("%s 的已日结表格保留权限边界", async (kind) => {
    props.board.isClosed = true;
    props.isCurrentBusinessDay = kind === "current";
    props.isFutureBusinessDay = kind === "future";
    if (kind === "employee") props.membership.role = "EMPLOYEE";
    await render();
    expect(document.querySelector(".row-actions")).toBeNull();
    props.board = {
      ...props.board,
      rows: props.board.rows.map((row) => ({ ...row, isHidden: true })),
    };
    await render();
    if (kind === "employee") expect(document.querySelector(".hidden-rows-panel")).toBeNull();
    else expect(button("恢复显示").disabled).toBe(true);
    expect(request.mock.calls.filter(([, options]) => options?.method === "PATCH")).toHaveLength(0);
  });

  it("历史隐藏遇到版本冲突时保留员工行并显示错误", async () => {
    props.isCurrentBusinessDay = false;
    props.board.isClosed = true;
    await render();
    request.mockRejectedValueOnce(
      new ApiError(409, {
        code: "BOARD_ROW_VERSION_CONFLICT",
        messageZh: "员工行已被其他设备修改，请刷新后重试",
      }),
    );
    await click("隐藏");
    expect(document.querySelector(".screen-feedback[role=alert]")!.textContent).toContain(
      "请刷新后重试",
    );
    expect(document.querySelector(".employee-row")).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("项目时长默认值", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  function priceOptions(durations: number[]) {
    return durations.map((durationMinutes, position) => ({
      id: `option-${position}`,
      durationMinutes,
      priceCents: durationMinutes * 100 + 1000,
      position,
    }));
  }
  it.each([
    [30, 60, 90],
    [90, 30],
    [30, 60, 90, 120],
  ])("快速记工展示全部 %j 分钟档位及价格，点击直接保存，只有三档采用三列", async (...durations) => {
    props.catalog.serviceItems[0]!.priceOptions = priceOptions(durations);
    await render();
    await click("新增记工");
    const modal = document.querySelector(".quick-work-modal")!;
    expect(modal.querySelectorAll(".save-record")).toHaveLength(0);
    expect(modal.querySelectorAll("[role=radio][aria-checked=true]")).toHaveLength(1);
    expect(button("正常排工").getAttribute("aria-checked")).toBe("true");
    const select = modal.querySelector<HTMLSelectElement>("#quick-service")!;
    expect(select.value).toBe("service");
    expect(select.previousElementSibling?.textContent).toBe("选择项目");
    const switches = select.nextElementSibling!;
    expect(switches.classList.contains("customer-switches")).toBe(true);
    expect([...switches.querySelectorAll("button")].map((node) => node.textContent)).toEqual([
      "新客",
      "老客",
      "男客",
      "女客",
    ]);
    const durationLabel = switches.nextElementSibling!;
    expect(durationLabel.textContent).toBe("选择时长与价格");
    const picker = modal.querySelector(".duration-picker")!;
    expect(durationLabel.parentElement?.nextElementSibling).toBe(picker);
    expect(picker.getAttribute("aria-labelledby")).toBe(durationLabel.id);
    expect(writes()).toHaveLength(0);
    expect(picker.classList.contains("duration-picker--three-options")).toBe(
      durations.length === 3,
    );
    expect(
      [...modal.querySelectorAll(".duration-picker strong")].map((node) => node.textContent),
    ).toEqual([...durations].sort((a, b) => a - b).map((value) => `${value} 分钟`));
    expect(
      [...modal.querySelectorAll(".duration-picker__price")].map((node) => node.textContent),
    ).toEqual([...durations].sort((a, b) => a - b).map((value) => `$${value + 10}.00`));
    await chooseDuration(durations[0]!);
    expect(writes()[0]![1]!.body).toMatchObject({
      serviceItemId: "service",
      serviceDurationMinutes: durations[0],
    });
    expect(document.querySelector(".quick-work-modal")).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("同一时长的两个价格各自可直接保存，单价时长也显示价格", async () => {
    props.catalog.serviceItems[0]!.priceOptions = [
      {
        id: "long-foot",
        durationMinutes: 90,
        priceCents: 12_000,
        position: 0,
        priceOptionLabel: "60 分钟脚＋30 分钟身体",
      },
      { id: "short-foot", durationMinutes: 90, priceCents: 11_000, position: 1 },
      { id: "hour", durationMinutes: 60, priceCents: 9_000, position: 2 },
    ];
    await render();
    await click("新增记工");
    const picker = document.querySelector(".duration-picker")!;
    const choices = [...picker.querySelectorAll("button")];
    expect(choices.map((option) => option.textContent)).toEqual([
      "60 分钟$90.00",
      "90 分钟$110.00",
      "90 分钟$120.0060 分钟脚＋30 分钟身体",
    ]);
    expect(choices.map((option) => option.getAttribute("aria-label"))).toEqual([
      "60 分钟, $90.00",
      "90 分钟, $110.00",
      "90 分钟, $120.00, 60 分钟脚＋30 分钟身体",
    ]);
    await act(async () => choices[2]!.click());
    expect(writes()).toHaveLength(1);
    expect(writes()[0]![1]!.body).toMatchObject({
      serviceItemId: "service",
      servicePriceOptionId: "long-foot",
      serviceDurationMinutes: 90,
    });
  });

  it("按店铺顺序默认首个可用项目，切换时长并保存对应项目，再打开恢复默认", async () => {
    const service = props.catalog.serviceItems[0]!;
    service.priceOptions = priceOptions([60, 90]);
    props.catalog.serviceItems.push(
      {
        ...service,
        id: "body",
        position: -1,
        fullName: "全身按摩",
        priceOptions: priceOptions([30, 60, 120]).map((option) => ({
          ...option,
          priceCents: option.priceCents + 5000,
        })),
      },
      { ...service, id: "disabled", isEnabled: false, priceOptions: priceOptions([15]) },
      { ...service, id: "deleted", deletedAt: "2026-10-01", priceOptions: priceOptions([180]) },
    );
    await render();
    await click("新增记工");
    const select = document.querySelector<HTMLSelectElement>("#quick-service")!;
    expect([...select.options].map((option) => option.value)).toEqual(["body", "service"]);
    expect(select.value).toBe("body");
    expect(
      [...document.querySelectorAll(".duration-picker strong")].map((node) => node.textContent),
    ).toEqual(["30 分钟", "60 分钟", "120 分钟"]);
    expect(document.querySelectorAll(".duration-picker small")).toHaveLength(0);
    await chooseDuration(30);
    expect(writes().at(-1)![1]!.body).toMatchObject({
      serviceItemId: "body",
      serviceDurationMinutes: 30,
    });
    await click("新增记工");
    const reopened = document.querySelector<HTMLSelectElement>("#quick-service")!;
    await act(async () => {
      reopened.value = "service";
      reopened.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(
      [...document.querySelectorAll(".duration-picker strong")].map((node) => node.textContent),
    ).toEqual(["60 分钟", "90 分钟"]);
    await chooseDuration(90);
    expect(writes().at(-1)![1]!.body).toMatchObject({
      serviceItemId: "service",
      serviceDurationMinutes: 90,
    });
    await click("新增记工");
    expect(document.querySelector<HTMLSelectElement>("#quick-service")!.value).toBe("body");
    await chooseDuration(120);
    expect(writes().at(-1)![1]!.body).toMatchObject({
      serviceItemId: "body",
      serviceDurationMinutes: 120,
    });
    for (const [, options] of writes()) {
      expect(options!.body).not.toHaveProperty("durationMinutes");
      expect(options!.body).not.toHaveProperty("customService");
    }
  });

  it("打开后项目被停用时回退到首个可用项目及其时长", async () => {
    const service = props.catalog.serviceItems[0]!;
    props.catalog.serviceItems.push({
      ...service,
      id: "body",
      position: 1,
      priceOptions: priceOptions([90]),
    });
    await render();
    await click("新增记工");
    props.catalog = {
      ...props.catalog,
      serviceItems: props.catalog.serviceItems.map((item) =>
        item.id === "service" ? { ...item, isEnabled: false } : item,
      ),
    };
    await render();
    expect(document.querySelector<HTMLSelectElement>("#quick-service")!.value).toBe("body");
    expect(
      [...document.querySelectorAll(".duration-picker strong")].map((node) => node.textContent),
    ).toEqual(["90 分钟"]);
    await chooseDuration(90);
    expect(writes()[0]![1]!.body).toMatchObject({
      serviceItemId: "body",
      serviceDurationMinutes: 90,
    });
  });

  it("无效时间不写入；失败保留选择入口和标记，提交中阻止重复写入", async () => {
    await render();
    await click("新增记工");
    await click("★高亮标记");
    const hour = document.querySelector<HTMLInputElement>("#start-time")!;
    await inputValue(hour, "99");
    await chooseDuration(60);
    expect(writes()).toHaveLength(0);
    expect(beginMotion).not.toHaveBeenCalled();
    expect(document.querySelector(".screen-feedback[role=alert]")!.textContent).toContain(
      "有效的开始时间",
    );
    await inputValue(hour, "10");
    request.mockRejectedValueOnce(
      new ApiError(409, { code: "BUSINESS_DAY_CLOSED", messageZh: "已经日结" }),
    );
    await chooseDuration(60);
    expect(document.querySelector(".work-save-results")!.textContent).toContain("已经日结");
    await click("恢复填写内容");
    expect(button("★高亮标记").getAttribute("aria-checked")).toBe("true");
    let resolveSave!: (value: unknown) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    await act(async () => {
      durationButton(60).click();
      durationButton(60).click();
    });
    expect(writes()).toHaveLength(2);
    expect(document.querySelector(".quick-work-modal")).toBeNull();
    expect(document.body.style.overflow).not.toBe("hidden");
    await act(async () => resolveSave({}));
    expect(document.querySelector(".quick-work-modal")).toBeNull();
    expect(writes().at(-1)![1]!.body).toMatchObject({ isHighlighted: true });
  });

  it.each([
    {
      label: "保留已有时长和实际结束时间",
      durations: [90, 30, 60],
      isNew: false,
      manualDuration: null,
      expected: 30,
      initialEnd: "14:35",
      expectedEnd: "14:35",
    },
    {
      label: "保留编辑时手动选择的时长",
      durations: [30, 60, 90],
      isNew: false,
      manualDuration: 90,
      expected: 90,
      initialEnd: "14:30",
      expectedEnd: "15:30",
    },
    {
      label: "保留新建时手动选择的时长",
      durations: [30, 60, 90],
      isNew: true,
      manualDuration: 90,
      expected: 90,
      initialEnd: "14:30",
      expectedEnd: "15:30",
    },
    {
      label: "没有匹配时长时回退到60分钟",
      durations: [90, 60],
      isNew: false,
      manualDuration: null,
      expected: 60,
      initialEnd: "14:30",
      expectedEnd: "15:00",
    },
    {
      label: "没有匹配时长和60分钟时回退到首档",
      durations: [90, 120],
      isNew: false,
      manualDuration: null,
      expected: 90,
      initialEnd: "14:30",
      expectedEnd: "15:30",
    },
  ])(
    "详情切换项目：$label，并同步新项目价格",
    async ({ durations, isNew, manualDuration, expected, initialEnd, expectedEnd }) => {
      const { RecordEditor } =
        await vi.importActual<typeof import("./record-editor")>("./record-editor");
      props.catalog.serviceItems[0]!.priceOptions = priceOptions([30, 60, 90]);
      props.catalog.serviceItems.push({
        ...props.catalog.serviceItems[0]!,
        id: "body",
        fullName: "全身按摩",
        priceOptions: priceOptions([...durations]),
      });
      const record = isNew
        ? newWorkRecord({
            employeeMembershipId: employee.id,
            startAt: ordinary.startAt,
            businessDate: "2026-10-06",
            storeTimezoneSnapshot: store.timezone,
            businessCutoffSnapshot: "04:00",
            isHighlighted: false,
            isDispatchExcluded: false,
          })
        : {
            ...ordinary,
            status: "PENDING_PAYMENT" as const,
            endAt: `2026-10-06T${initialEnd}:00.000Z`,
            serviceSnapshot: {
              ...ordinary.serviceSnapshot!,
              durationMinutes: 30,
              amountCents: 3500,
            },
          };
      await act(async () =>
        root.render(
          <RecordEditor
            storeId="store"
            timezone={store.timezone}
            businessDate="2026-10-06"
            autoDiscountSettings={store}
            record={record}
            isNew={isNew}
            initialServiceItemId="service"
            catalog={props.catalog}
            members={props.members}
            canManage
            isClosed={false}
            onClose={vi.fn()}
            onSaved={vi.fn()}
            onChanged={reload}
          />,
        ),
      );
      const fields = document.querySelector(".record-service-section")!;
      const service = fields.querySelector<HTMLSelectElement>("select")!;
      const duration = recordDurationSelect(fields);
      expect(duration.selectedOptions[0]!.textContent?.trim()).toMatch(
        isNew ? /^60 分钟/ : /^30 分钟/,
      );
      if (manualDuration !== null) {
        await act(async () => {
          duration.value = [...duration.options].find((option) =>
            option.textContent?.startsWith(`${manualDuration} 分钟`),
          )!.value;
          duration!.dispatchEvent(new Event("change", { bubbles: true }));
        });
      }
      await act(async () => {
        service!.value = "body";
        service!.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(duration.selectedOptions[0]!.textContent).toMatch(new RegExp(`^${expected} 分钟`));
      expect(fields.querySelector<HTMLInputElement>("input[inputmode=decimal]")!.value).toBe(
        String(expected + 10),
      );
      expect(
        document.querySelector('.record-editor :is(input[type="date"], [aria-label="结束时间"])'),
      ).toBeNull();
      request.mockResolvedValue(record);
      await click("保存");
      if (isNew) {
        expect(writes()[0]![1]!.body).toMatchObject({
          create: { serviceItemId: "body", serviceDurationMinutes: expected },
          details: {
            mainServiceAmountCents: (expected + 10) * 100,
            endAt: `2026-10-06T${expectedEnd}:00.000Z`,
          },
        });
      } else {
        const payload = request.mock.calls.find(([, options]) => options?.method === "PATCH")![1]!
          .body;
        expect(payload).toMatchObject({
          serviceItemId: "body",
          serviceDurationMinutes: expected,
          mainServiceAmountCents: (expected + 10) * 100,
        });
        expect(payload).not.toHaveProperty("startAt");
        if (expectedEnd === initialEnd) expect(payload).not.toHaveProperty("endAt");
        else expect(payload).toHaveProperty("endAt", `2026-10-06T${expectedEnd}:00.000Z`);
      }
    },
  );
});

describe("保存后收进记工卡片", () => {
  it("删除成功后关闭弹窗并焚烧对应小卡，刷新与动画均完成后清理", async () => {
    const { RecordEditor } =
      await vi.importActual<typeof import("./record-editor")>("./record-editor");
    const closed = vi.fn();
    const saved = vi.fn();
    const deleted = vi.fn();
    let finishBurn!: () => void;
    deleteMotion.mockReturnValueOnce({
      finished: new Promise((resolve) => {
        finishBurn = resolve;
      }),
      cancel: releaseDeleteMotion,
    });
    let finishWrite!: () => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = () => resolve(undefined);
        }),
    );
    let finishRefresh!: () => void;
    reload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
    );
    const confirm = vi.spyOn(window, "confirm");
    await act(async () =>
      root.render(
        <RecordEditor
          storeId="store"
          timezone={store.timezone}
          businessDate="2026-10-06"
          autoDiscountSettings={store}
          record={ordinary}
          catalog={props.catalog}
          members={props.members}
          canManage
          isClosed={false}
          onClose={closed}
          onSaved={saved}
          onDeleted={deleted}
          onChanged={reload}
        />,
      ),
    );
    await click("删除记录");
    expect(writes()).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
    expect(button("确认删除").classList.contains("delete-record--confirming")).toBe(true);
    await click("确认删除");
    expect(button("确认删除").disabled).toBe(true);
    await click("确认删除");
    expect(writes()).toHaveLength(1);
    expect(deleteMotion).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    await act(async () => finishWrite());
    expect(closed).toHaveBeenCalledOnce();
    expect(saveMotion).not.toHaveBeenCalled();
    expect(deleted).toHaveBeenCalledOnce();
    expect(saved).not.toHaveBeenCalled();
    expect(deleteMotion).toHaveBeenCalledExactlyOnceWith(ordinary.id);
    expect(releaseDeleteMotion).not.toHaveBeenCalled();
    await act(async () => finishRefresh());
    expect(releaseDeleteMotion).not.toHaveBeenCalled();
    await act(async () => finishBurn());
    expect(releaseDeleteMotion).toHaveBeenCalledOnce();
  });
  it("删除失败不焚烧、不关闭编辑器，并恢复为需要再次确认的删除按钮", async () => {
    const { RecordEditor } =
      await vi.importActual<typeof import("./record-editor")>("./record-editor");
    const closed = vi.fn();
    const confirm = vi.spyOn(window, "confirm");
    await act(async () =>
      root.render(
        <RecordEditor
          storeId="store"
          timezone={store.timezone}
          businessDate="2026-10-06"
          autoDiscountSettings={store}
          record={ordinary}
          catalog={props.catalog}
          members={props.members}
          canManage
          isClosed={false}
          onClose={closed}
          onSaved={vi.fn()}
          onChanged={reload}
        />,
      ),
    );
    await click("删除记录");
    expect(writes()).toEqual([]);
    request.mockRejectedValueOnce(
      new ApiError(409, { code: "WORK_RECORD_VERSION_CONFLICT", messageZh: "版本冲突" }),
    );
    await click("确认删除");
    expect(deleteMotion).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(button("删除记录").classList.contains("delete-record--confirming")).toBe(false);
    await click("删除记录");
    expect(writes()).toHaveLength(1);
    expect(document.querySelector('[role="alert"]')!.textContent).toBe("版本冲突");
  });
  it("删除确认失焦或按 Escape 后撤回，重新打开仍须点两次", async () => {
    const { RecordEditor } =
      await vi.importActual<typeof import("./record-editor")>("./record-editor");
    const closed = vi.fn();
    const editor = (
      <RecordEditor
        storeId="store"
        timezone={store.timezone}
        businessDate="2026-10-06"
        autoDiscountSettings={store}
        record={ordinary}
        catalog={props.catalog}
        members={props.members}
        canManage
        isClosed={false}
        onClose={closed}
        onSaved={vi.fn()}
        onChanged={reload}
      />
    );
    await act(async () => root.render(editor));
    await act(async () => button("删除记录").focus());
    await click("删除记录");
    await act(async () => button("保存").focus());
    expect(button("删除记录").classList.contains("delete-record--confirming")).toBe(false);
    await click("删除记录");
    await act(async () =>
      button("确认删除").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
    );
    expect(button("删除记录").classList.contains("delete-record--confirming")).toBe(false);
    await click("删除记录");
    await act(async () => root.render(<div />));
    await act(async () => root.render(editor));
    expect(button("删除记录").classList.contains("delete-record--confirming")).toBe(false);
    expect(writes()).toEqual([]);
    expect(closed).not.toHaveBeenCalled();
  });
  it.each(["service", "placeholder"])(
    "%s 保存释放弹窗，旧请求和动画不会关闭下一笔表单",
    async (kind) => {
      await render();
      await click("新增记工");
      if (kind === "placeholder") await click("占位");
      const saved = { ...ordinary, id: "saved-record" };
      let finishWrite!: (value: WorkRecord) => void;
      let finishRefresh!: () => void;
      request.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishWrite = resolve;
          }),
      );
      reload.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRefresh = resolve;
          }),
      );
      let finishMotion!: () => void;
      detached.complete.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishMotion = resolve;
          }),
      );
      const modal = document.querySelector<HTMLElement>(".quick-work-modal")!;
      await act(async () => {
        const submit = kind === "placeholder" ? button("确认") : durationButton(60);
        submit.click();
        submit.click();
      });
      expect(beginDetached).toHaveBeenCalledWith(modal);
      expect(writes()).toHaveLength(1);
      expect(reload).not.toHaveBeenCalled();
      expect(document.querySelector(".quick-work-modal")).toBeNull();
      expect(document.body.style.overflow).not.toBe("hidden");
      expect(button("日结").disabled).toBe(true);
      await click("新增记工");
      const nextModal = document.querySelector(".quick-work-modal");
      await act(async () => finishWrite(saved));
      expect(reload).toHaveBeenCalledOnce();
      expect(detached.complete).not.toHaveBeenCalled();
      await act(async () => finishRefresh());
      expect(detached.complete).toHaveBeenCalledWith(saved.id);
      expect(document.querySelector(".quick-work-modal")).toBe(nextModal);
      expect(button("关闭").disabled).toBe(false);
      await act(async () => finishMotion());
      expect(document.querySelector(".quick-work-modal")).toBe(nextModal);
    },
  );

  it.each([true, false])("详细记工新建=%s 等待保存动画再关闭，失败保持表单", async (isNew) => {
    const { RecordEditor } =
      await vi.importActual<typeof import("./record-editor")>("./record-editor");
    const value = { ...ordinary, status: "PENDING_PAYMENT" as const };
    const closed = vi.fn();
    const saved = vi.fn();
    await act(async () =>
      root.render(
        <RecordEditor
          storeId="store"
          timezone={store.timezone}
          businessDate="2026-10-06"
          autoDiscountSettings={store}
          record={value}
          isNew={isNew}
          catalog={props.catalog}
          members={props.members}
          canManage
          isClosed={false}
          onClose={closed}
          onSaved={saved}
          onChanged={reload}
        />,
      ),
    );
    request.mockRejectedValueOnce(
      new ApiError(409, { code: "WORK_RECORD_VERSION_CONFLICT", messageZh: "版本冲突" }),
    );
    await click("保存");
    expect(saveMotion).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    expect(beginMotion).toHaveBeenCalledOnce();
    expect(cancelMotion).toHaveBeenCalledWith(document.querySelector(".record-editor"));
    beginMotion.mockClear();
    let finishWrite!: (value: WorkRecord) => void;
    let finishRefresh!: () => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = resolve;
        }),
    );
    reload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
    );
    let finishMotion!: () => void;
    saveMotion.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishMotion = resolve;
        }),
    );
    await click("保存");
    expect(beginMotion).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    expect(saveMotion).not.toHaveBeenCalled();
    await act(async () => finishWrite({ ...value, id: "saved-record" }));
    expect(reload).toHaveBeenCalledOnce();
    expect(saveMotion).not.toHaveBeenCalled();
    await act(async () => finishRefresh());
    expect(saveMotion).toHaveBeenCalledWith(
      document.querySelector(".record-editor"),
      "saved-record",
    );
    expect(closed).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    expect(button("关闭").disabled).toBe(true);
    await act(async () => finishMotion());
    expect(saved).toHaveBeenCalledOnce();
    expect(closed).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("离开快速记工页面会清理等待动画", async () => {
    await render();
    await click("新增记工");
    const dialog = document.querySelector<HTMLElement>(".quick-work-modal")!;
    let finishWrite!: (value: WorkRecord) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = resolve;
        }),
    );
    await act(async () => durationButton(60).click());
    expect(beginDetached).toHaveBeenCalledWith(dialog);
    await act(async () => root.render(null));
    expect(detached.cancel).toHaveBeenCalled();
    await act(async () => finishWrite(ordinary));
  });
});

describe("快速记工占位", () => {
  it.each(["正常排工", "不算排工", "★高亮标记"])(
    "切换到 %s 只保存对应模式，取消后重新打开恢复正常",
    async (mode) => {
      await render();
      await click("新增记工");
      await click("★高亮标记");
      await click("不算排工");
      await click("占位");
      await click(mode);
      expect(document.querySelectorAll('.quick-mode-switch [aria-checked="true"]')).toHaveLength(1);
      expect(document.querySelector(".quick-work-modal")!.getAttribute("data-quick-mode")).toBe(
        mode === "正常排工" ? "NORMAL" : mode === "不算排工" ? "DISPATCH_EXCLUDED" : "HIGHLIGHTED",
      );
      await chooseDuration(60);
      const body = writes()[0]![1]!.body;
      expect(body).toHaveProperty("isHighlighted", mode === "★高亮标记");
      if (mode === "★高亮标记") expect(body).not.toHaveProperty("isDispatchExcluded");
      else expect(body).toHaveProperty("isDispatchExcluded", mode === "不算排工");
      await click("新增记工");
      await click("★高亮标记");
      await click("关闭");
      await click("新增记工");
      expect(button("正常排工").getAttribute("aria-checked")).toBe("true");
    },
  );
  it("占位校验时间，失败保留模式，保存时禁用模式并阻止重复写入", async () => {
    await render();
    await click("新增记工");
    await click("占位");
    await inputValue(document.querySelector<HTMLInputElement>("#start-time")!, "99");
    await click("确认");
    expect(writes()).toHaveLength(0);
    await inputValue(document.querySelector<HTMLInputElement>("#start-time")!, "10");
    request.mockRejectedValueOnce(
      new ApiError(409, { code: "BUSINESS_DAY_CLOSED", messageZh: "已经日结" }),
    );
    await click("确认");
    expect(document.querySelector(".work-save-results")!.textContent).toContain("已经日结");
    await click("恢复填写内容");
    expect(button("占位").getAttribute("aria-checked")).toBe("true");
    expect(document.querySelector(".quick-work-modal")!.getAttribute("data-quick-mode")).toBe(
      "PLACEHOLDER",
    );
    let finish!: (result: unknown) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(async () => {
      button("确认").click();
      button("确认").click();
    });
    expect(writes()).toHaveLength(2);
    expect(document.querySelector(".quick-work-modal")).toBeNull();
    await act(async () => finish({}));
    expect(document.querySelector(".quick-work-modal")).toBeNull();
  });
  it("四种模式互斥，占位需单独保存且不提交服务或其他标记", async () => {
    await render();
    await click("新增记工");
    const modal = document.querySelector(".quick-work-modal")!;
    expect(
      [...modal.querySelectorAll(".modal-heading__actions button")].map((node) => node.textContent),
    ).toEqual(["正常排工", "占位", "不算排工", "★高亮标记"]);
    await click("★高亮标记");
    await click("不算排工");
    await click("占位");
    expect(writes()).toHaveLength(0);
    expect(modal.querySelectorAll("[role=radio][aria-checked=true]")).toHaveLength(1);
    expect(button("占位").getAttribute("aria-checked")).toBe("true");
    expect(button("详细记工").disabled).toBe(true);
    expect(modal.querySelector("#quick-service, .duration-picker")).toBeNull();
    const content = modal.querySelector(".quick-modal-content")!;
    expect([...content.querySelectorAll(".field-label")].map((label) => label.textContent)).toEqual(
      ["开始时间"],
    );
    expect(content.querySelectorAll(".work-time-field")).toHaveLength(1);
    expect([...content.querySelectorAll("button")].map((control) => control.textContent)).toEqual([
      "确认",
    ]);
    await inputValue(content.querySelector<HTMLInputElement>("#start-time")!, "11");
    expect(writes()).toHaveLength(0);
    await click("确认");
    expect(writes()).toEqual([
      [
        "/stores/store/work-records",
        {
          method: "POST",
          idempotent: true,
          headers: { "Idempotency-Key": expect.any(String) },
          body: {
            employeeMembershipId: "employee",
            startAt: "2026-10-06T15:00:00.000Z",
            isPlaceholder: true,
          },
        },
      ],
    ]);
    expect(document.querySelector(".quick-work-modal")).toBeNull();
    await click("新增记工");
    expect(button("★高亮标记").getAttribute("aria-checked")).toBe("false");
    expect(button("不算排工").getAttribute("aria-checked")).toBe("false");
    expect(button("正常排工").getAttribute("aria-checked")).toBe("true");
  });
  it("没有项目也能点击占位，创建只提交员工、时间和占位标记", async () => {
    props.catalog.serviceItems = [];
    await render();
    await click("新增记工");
    expect(document.querySelectorAll(".duration-picker button")).toHaveLength(0);
    expect(document.querySelector<HTMLSelectElement>("#quick-service")!.disabled).toBe(true);
    expect(document.querySelector(".duration-picker .empty-note")!.textContent).toContain(
      "没有可用时长",
    );
    await click("占位");
    await click("确认");
    expect(writes()).toEqual([
      [
        "/stores/store/work-records",
        {
          method: "POST",
          idempotent: true,
          headers: { "Idempotency-Key": expect.any(String) },
          body: {
            employeeMembershipId: "employee",
            startAt: "2026-10-06T14:00:00.000Z",
            isPlaceholder: true,
          },
        },
      ],
    ]);
    expect(document.querySelector(".quick-work-modal")).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".work-record-toast")!.textContent).toContain("记工已保存");
  });
  it.each([false, true])(
    "员工小卡宽布局=%s 统计左侧普通记工、高亮与占位，跳过不算排工",
    async (wideLayout) => {
      props.wideLayout = wideLayout;
      const rightRecords = [
        { ...ordinary, id: "excluded", isDispatchExcluded: true },
        { ...ordinary, id: "both", isHighlighted: true, isDispatchExcluded: true },
      ];
      for (const [records, count] of [
        [[], 0],
        [[placeholder], 1],
        [rightRecords, 0],
        [
          [
            ordinary,
            { ...ordinary, id: "pending", status: "PENDING_PAYMENT" },
            { ...ordinary, id: "highlight", isHighlighted: true },
            placeholder,
            ...rightRecords,
          ],
          4,
        ],
      ] as Array<[WorkRecord[], number]>) {
        props.board.rows[0]!.workRecords = records;
        await render();
        const badge = container.querySelector(".row-work-count")!;
        expect(badge.querySelector("strong")!.textContent).toBe(String(count));
        expect(badge.getAttribute("aria-label")).toBe(`${count} 条记工`);
        expect(badge.getAttribute("title")).toBe("左侧记工数（含占位）");
      }
    },
  );
  it("普通、占位与高亮混排，占位卡显示所选时间和整卡对角线", async () => {
    props.board.rows[0]!.workRecords = [
      ordinary,
      placeholder,
      { ...ordinary, id: "highlight", isHighlighted: true },
    ];
    await render();
    const card = container.querySelector<HTMLElement>(".record-card--placeholder")!;
    expect(card.getAttribute("aria-label")).toBe("占位");
    const time = card.querySelector("time.record-time.record-placeholder-time")!;
    expect(time.textContent).toBe("11:00 AM");
    expect(time.getAttribute("datetime")).toBe(placeholder.startAt);
    expect(time.id).toBe("placeholder-time-placeholder");
    expect(card.getAttribute("aria-describedby")).toBe(time.id);
    const svg = card.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 100 100");
    expect(svg.getAttribute("preserveAspectRatio")).toBe("none");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(
      [...svg.querySelectorAll("line")].map((line) => [
        line.getAttribute("x1"),
        line.getAttribute("y1"),
        line.getAttribute("x2"),
        line.getAttribute("y2"),
        line.getAttribute("stroke-width"),
        line.getAttribute("vector-effect"),
      ]),
    ).toEqual([
      ["0", "0", "100", "100", "2", "non-scaling-stroke"],
      ["100", "0", "0", "100", "2", "non-scaling-stroke"],
    ]);
    expect(
      [...container.querySelector(".record-track")!.children].map((node) => node.className),
    ).toEqual([
      "record-card",
      "record-card record-card--placeholder",
      "record-card record-card--highlighted",
      "add-record",
    ]);
    expect(container.querySelector(".row-work-count strong")!.textContent).toBe("3");
    props.board.rows = [{ ...props.board.rows[0]!, isHidden: true }];
    await render();
    expect(container.querySelector(".hidden-rows-panel small")!.textContent).toBe("2 条记工");
  });
  it("在占位卡内二次确认删除，保留版本及删除动画", async () => {
    props.board.rows[0]!.workRecords = [placeholder];
    await render();
    const card = container.querySelector<HTMLElement>(".record-card--placeholder")!;
    await act(async () => card.click());
    const action = button("删除占位", card);
    await click("删除占位", card);
    expect(button("确认删除", card)).toBe(action);
    expect(action.classList.contains("delete-record--confirming")).toBe(true);
    expect(writes()).toEqual([]);
    expect(document.querySelector(".placeholder-delete-dialog, .normal-record-editor")).toBeNull();
    await act(async () =>
      action.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
    );
    expect(button("删除占位", card)).toBe(action);
    await click("删除占位", card);
    request.mockResolvedValueOnce({ ...placeholder, version: 8 });
    await click("确认删除", card);
    expect(writes()).toEqual([
      [
        "/stores/store/work-records/placeholder",
        { method: "DELETE", idempotent: true, body: { version: 7 } },
      ],
    ]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(card.dataset.placeholderDeleted).toBe("true");
    expect(deleteMotion).toHaveBeenCalledExactlyOnceWith(placeholder.id);
    expect(releaseDeleteMotion).toHaveBeenCalledOnce();
    const toast = document.querySelector(".work-record-toast")!;
    expect(toast.textContent).toContain("占位已删除");
    await click("撤销", toast);
    expect(writes().at(-1)).toEqual([
      "/stores/store/work-records/placeholder/restore",
      { method: "POST", idempotent: true, body: { version: 8, undoDelete: true } },
    ]);
    expect(reload).toHaveBeenCalledTimes(2);
    props.board.rows[0]!.workRecords = [{ ...placeholder, version: 9 }];
    await render();
    expect(card.dataset.placeholderDeleted).toBeUndefined();
  });
  it("历史员工不能操作占位，日结后禁用删除；冲突不覆盖旧版本", async () => {
    props.board.rows[0]!.workRecords = [placeholder];
    props.isCurrentBusinessDay = false;
    props.membership.role = "EMPLOYEE";
    await render();
    expect(button("删除占位").disabled).toBe(true);
    props.membership.role = "OWNER";
    props.board.isClosed = true;
    await render();
    expect(button("删除占位").disabled).toBe(true);
    props.board.isClosed = false;
    await render();
    await click("删除占位");
    request.mockRejectedValue(
      new ApiError(409, { code: "WORK_RECORD_VERSION_CONFLICT", messageZh: "版本冲突" }),
    );
    await click("确认删除");
    expect(document.querySelector(".screen-feedback[role=alert]")!.textContent).toBe("版本冲突");
    await click("删除占位");
    await click("确认删除");
    expect(writes().map(([, options]) => options!.body)).toEqual([{ version: 7 }, { version: 7 }]);
    expect(reload).not.toHaveBeenCalled();
    expect(deleteMotion).not.toHaveBeenCalled();
  });
  it("占位实时更新后需重新确认，删除请求处理中只提交一次", async () => {
    props.board.rows[0]!.workRecords = [placeholder];
    await render();
    await click("删除占位");
    props.board.rows[0]!.workRecords = [{ ...placeholder, version: 8 }];
    await render();
    await click("删除占位");
    expect(writes()).toEqual([]);
    let finish!: (value: WorkRecord) => void;
    request.mockImplementationOnce(
      () =>
        new Promise<WorkRecord>((resolve) => {
          finish = resolve;
        }),
    );
    await click("确认删除");
    expect(button("处理中…").disabled).toBe(true);
    await click("处理中…");
    expect(writes().map(([, options]) => options!.body)).toEqual([{ version: 8 }]);
    await act(async () => finish({ ...placeholder, version: 9 }));
  });
});

describe("不算排工", () => {
  it("快速记工选择排工模式，点击时长提交新标记并在再次打开时重置", async () => {
    await render();
    await click("新增记工");
    await click("不算排工");
    expect(button("不算排工").getAttribute("aria-checked")).toBe("true");
    expect(button("★高亮标记").getAttribute("aria-checked")).toBe("false");
    await chooseDuration(60);
    expect(writes()[0]![1]!.body).toMatchObject({
      isDispatchExcluded: true,
      isHighlighted: false,
      serviceItemId: "service",
      serviceDurationMinutes: 60,
    });
    await click("新增记工");
    expect(button("不算排工").getAttribute("aria-checked")).toBe("false");
    expect(button("正常排工").getAttribute("aria-checked")).toBe("true");
  });
  it("普通样式的小卡与高亮混排，取消标记回左侧，历史只读保持分组", async () => {
    props.board.rows[0]!.workRecords = [
      ordinary,
      { ...ordinary, id: "excluded", isDispatchExcluded: true },
      { ...ordinary, id: "highlight", isHighlighted: true, isDispatchExcluded: true },
    ];
    await render();
    const cards = () => [
      ...container.querySelectorAll<HTMLElement>(".record-track > :is(.record-card, .add-record)"),
    ];
    expect(cards().map((card) => card.className)).toEqual([
      "record-card",
      "add-record",
      "record-card record-card--right-group record-card--highlighted",
      "record-card record-card--right-group",
    ]);
    expect(cards().map((card) => card.style.getPropertyValue("--record-stack-layer"))).toEqual([
      "",
      "",
      "2",
      "1",
    ]);
    expect(container.querySelector(".row-work-count strong")!.textContent).toBe("1");
    props.isCurrentBusinessDay = false;
    props.membership.role = "EMPLOYEE";
    await render();
    expect(cards().at(-1)!.querySelector<HTMLButtonElement>(".record-card__open")!.disabled).toBe(
      true,
    );
    expect(cards().at(-1)!.classList.contains("record-card--highlighted")).toBe(false);
    props.board.rows[0]!.workRecords[2]!.isDispatchExcluded = false;
    await render();
    expect(cards().map((card) => card.className)).toEqual([
      "record-card",
      "record-card record-card--highlighted",
      "record-card record-card--right-group",
    ]);
    expect(container.querySelector(".row-work-count strong")!.textContent).toBe("2");
  });
  it("详情入口在高亮左侧，草稿恢复后保存，冲突不覆盖旧版本", async () => {
    const { RecordEditor } =
      await vi.importActual<typeof import("./record-editor")>("./record-editor");
    const record = { ...ordinary, status: "PENDING_PAYMENT" as const };
    const renderEditor = async () => {
      await act(async () =>
        root.render(
          <RecordEditor
            storeId="store"
            timezone={store.timezone}
            businessDate="2026-10-06"
            autoDiscountSettings={store}
            record={record}
            catalog={props.catalog}
            members={props.members}
            canManage
            isClosed={false}
            onClose={vi.fn()}
            onSaved={vi.fn()}
            onChanged={reload}
          />,
        ),
      );
    };
    await renderEditor();
    expect(
      [...document.querySelectorAll(".record-editor .sticky-heading button")].map(
        (node) => node.textContent,
      ),
    ).toEqual(["不算排工", "★高亮标记", "关闭"]);
    await click("不算排工");
    const draftKey = `massage_note_record_draft_${record.id}`;
    expect(JSON.parse(localStorage.getItem(draftKey)!).dispatchExclusionOverride).toBe(true);
    await act(async () => root.render(null));
    await renderEditor();
    expect(button("不算排工").getAttribute("aria-pressed")).toBe("true");
    expect(button("★高亮标记").getAttribute("aria-pressed")).toBe("false");
    request.mockRejectedValueOnce(
      new ApiError(409, { code: "WORK_RECORD_VERSION_CONFLICT", messageZh: "版本冲突" }),
    );
    await click("保存");
    expect(document.querySelector(".record-error-toast[role=alert]")!.textContent).toContain(
      "版本冲突",
    );
    request.mockResolvedValue({ ...record, isDispatchExcluded: true, version: record.version + 1 });
    await click("保存");
    const changes = request.mock.calls.filter(([, options]) => options?.method === "PATCH");
    expect(changes).toHaveLength(2);
    for (const [, options] of changes) {
      expect(options!.body).toMatchObject({ version: record.version, isDispatchExcluded: true });
      expect(options!.body).not.toHaveProperty("isHighlighted");
    }
    expect(localStorage.getItem(draftKey)).toBeNull();
  });
});

describe("详情回车保存", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());
  async function renderEditor(
    isClosed = false,
    record: WorkRecord = { ...ordinary, status: "PENDING_PAYMENT" },
  ) {
    const { RecordEditor } =
      await vi.importActual<typeof import("./record-editor")>("./record-editor");
    request.mockResolvedValue(record);
    await act(async () =>
      root.render(
        <RecordEditor
          storeId="store"
          timezone={store.timezone}
          businessDate="2026-10-06"
          autoDiscountSettings={store}
          record={record}
          catalog={props.catalog}
          members={props.members}
          canManage
          isClosed={isClosed}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onChanged={reload}
        />,
      ),
    );
  }
  it("打开后即可按回车保存详情，付款全空仍待结账", async () => {
    await renderEditor();
    expect(document.activeElement).toBe(document.querySelector(".record-editor"));
    const event = await pressEnter(document.activeElement!);
    expect(event.defaultPrevented).toBe(true);
    expect(request).toHaveBeenCalledWith(
      "/stores/store/work-records/ordinary",
      expect.objectContaining({
        method: "PATCH",
        body: expect.objectContaining({ version: ordinary.version }),
      }),
    );
    expect(writes()).toHaveLength(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it("把中午 12:00 改为 11:50 时保存上午时间并重新计算结束时间", async () => {
    await renderEditor(false, {
      ...ordinary,
      status: "PENDING_PAYMENT",
      startAt: "2026-10-06T16:00:00.000Z",
      endAt: "2026-10-06T17:00:00.000Z",
    });
    const hour = document.querySelector<HTMLInputElement>('.record-editor [aria-label="小时"]')!;
    const minute = document.querySelector<HTMLInputElement>('.record-editor [aria-label="分钟"]')!;
    const period = document.querySelector<HTMLSelectElement>(
      '.record-editor [aria-label="AM/PM"]',
    )!;
    expect([hour.value, minute.value, period.value]).toEqual(["12", "00", "PM"]);

    await inputValue(hour, "11");
    await inputValue(minute, "50");
    expect(period.value).toBe("AM");
    await pressEnter(minute);
    expect(request).toHaveBeenCalledWith(
      "/stores/store/work-records/ordinary",
      expect.objectContaining({
        method: "PATCH",
        body: expect.objectContaining({
          startAt: "2026-10-06T15:50:00.000Z",
          endAt: "2026-10-06T16:50:00.000Z",
        }),
      }),
    );
  });
  it("付款拒绝非数字输入，合法金额按回车与详情同时保存", async () => {
    await renderEditor();
    const input = document.querySelector<HTMLInputElement>('[aria-label="现金大费（美元）"]')!;
    await inputValue(input, "-1");
    expect(input.value).toBe("");
    expect(request).not.toHaveBeenCalled();
    await inputValue(input, "60");
    await pressEnter(input);
    expect(request).toHaveBeenCalledWith(
      "/stores/store/work-records/ordinary/save",
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({
          details: expect.objectContaining({ version: ordinary.version }),
          payment: expect.objectContaining({
            version: ordinary.version,
            cashServiceCents: 6000,
            cashTipCents: 0,
          }),
        }),
      }),
    );
  });
  it("备注、控件和输入法保留原回车行为，重复键及组合键不保存", async () => {
    await renderEditor();
    const input = document.querySelector<HTMLInputElement>('[aria-label="现金大费（美元）"]')!;
    for (const selector of [
      "textarea",
      "select",
      "button.delete-record",
      'input[type="checkbox"]',
    ]) {
      expect((await pressEnter(document.querySelector(selector)!)).defaultPrevented).toBe(false);
    }
    for (const options of [
      { isComposing: true },
      { keyCode: 229 },
      { repeat: true },
      { shiftKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
    ]) {
      expect((await pressEnter(input, options)).defaultPrevented).toBe(false);
    }
    expect(request).not.toHaveBeenCalled();
  });
  it("日结及保存进行中不能按回车重复写入", async () => {
    await renderEditor(true);
    await pressEnter(document.querySelector<HTMLInputElement>('[aria-label="现金大费（美元）"]')!);
    expect(request).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    await renderEditor();
    let resolveSave!: (value: unknown) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const input = document.querySelector<HTMLInputElement>('[aria-label="现金大费（美元）"]')!;
    await pressEnter(input);
    await pressEnter(input);
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => resolveSave({ ...ordinary, version: ordinary.version + 1 }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("未选项目的记工详情", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());
  it.each([30, 120])(
    "只记 %i 分钟时不伪装自定义项目，补选后保留匹配时长且不覆盖提成",
    async (durationMinutes) => {
      const { RecordEditor } =
        await vi.importActual<typeof import("./record-editor")>("./record-editor");
      props.catalog.serviceItems[0]!.priceOptions = [30, 60, 120].map((minutes) => ({
        id: String(minutes),
        durationMinutes: minutes,
        priceCents: minutes * 100,
        position: minutes,
      }));
      const record = {
        ...ordinary,
        status: "PENDING_PAYMENT" as const,
        serviceSnapshot: null,
        actualDurationMinutes: durationMinutes,
        mainServiceAmountCents: 0,
        grossFeeBaseCents: 0,
        endAt: new Date(Date.parse(ordinary.startAt) + durationMinutes * 60000).toISOString(),
      };
      props.board.rows[0]!.workRecords = [record];
      await render();
      const card = container.querySelector(".record-card")!;
      expect(card.textContent).toContain("待选项目");
      expect(card.querySelector(".record-service-due")!.textContent).toBe("未填写");
      await act(async () =>
        root.render(
          <RecordEditor
            storeId="store"
            timezone={store.timezone}
            businessDate="2026-10-06"
            autoDiscountSettings={store}
            record={record}
            catalog={props.catalog}
            members={props.members}
            canManage
            isClosed={false}
            onClose={vi.fn()}
            onSaved={vi.fn()}
            onChanged={reload}
          />,
        ),
      );
      const fields = document.querySelector(".record-service-section")!;
      const selection = fields.querySelector<HTMLSelectElement>("select")!;
      expect(selection.value).toBe("__unassigned__");
      expect(fields.querySelector<HTMLInputElement>("input[readonly]")!.value).toBe(
        String(durationMinutes),
      );
      expect(fields.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe("");
      request.mockClear();
      request.mockResolvedValue({ ...record, version: record.version });
      await pressEnter(document.activeElement!);
      expect(request).toHaveBeenCalledWith(
        "/stores/store/work-records/ordinary",
        expect.objectContaining({
          method: "PATCH",
          body: expect.objectContaining({ version: record.version }),
        }),
      );
      expect(request.mock.calls.at(-1)![1]!.body).not.toHaveProperty("serviceItemId");
      await act(async () => {
        selection.value = "service";
        selection.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(recordDurationSelect(fields).value).toBe(String(durationMinutes));
      request.mockClear();
      request.mockResolvedValue({ ...record, version: 2 });
      await pressEnter(fields.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!);
      const payload = request.mock.calls.find(([, options]) => options?.method === "PATCH")![1]!
        .body;
      expect(payload).toMatchObject({
        serviceItemId: "service",
        serviceDurationMinutes: durationMinutes,
        mainServiceAmountCents: durationMinutes * 100,
      });
      expect(payload).not.toHaveProperty("mainServiceCommissionBps");
    },
  );
});

describe("详情折扣数值输入", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it.each([
    { type: "fixed", amount: "2.75", amountCents: 275, rateBps: null },
    { type: "percentage", amount: "15.25%", amountCents: 0, rateBps: 1525 },
  ])(
    "已有百分比折扣在同一输入框改为 $type，并正确保存",
    async ({ amount, amountCents, rateBps }) => {
      const { RecordEditor } =
        await vi.importActual<typeof import("./record-editor")>("./record-editor");
      const record: WorkRecord = {
        ...ordinary,
        status: "PENDING_PAYMENT",
        discountSnapshots: [
          {
            id: "discount",
            sourceDiscountItemId: null,
            isCustom: true,
            isAutomatic: false,
            name: "会员优惠",
            amountCents: 750,
            rateBps: 1250,
            position: 0,
          },
        ],
      };
      request.mockResolvedValue(record);
      await act(async () =>
        root.render(
          <RecordEditor
            storeId="store"
            timezone={store.timezone}
            businessDate="2026-10-06"
            autoDiscountSettings={store}
            record={record}
            catalog={props.catalog}
            members={props.members}
            canManage
            isClosed={false}
            onClose={vi.fn()}
            onSaved={vi.fn()}
            onChanged={reload}
          />,
        ),
      );
      const field = document.querySelector<HTMLInputElement>('[aria-label="折扣金额或百分比"]')!;
      expect(document.querySelector('[aria-label="折扣类型"]')).toBeNull();
      expect(field.value).toBe("12.5%");
      expect(field.inputMode).toBe("text");
      await inputValue(field, "20%%");
      expect(field.value).toBe("12.5%");
      await inputValue(field, amount);
      await click("保存");
      expect(request).toHaveBeenCalledWith(
        "/stores/store/work-records/ordinary",
        expect.objectContaining({
          method: "PATCH",
          body: expect.objectContaining({
            discounts: [{ isCustom: true, name: "会员优惠", amountCents, rateBps }],
          }),
        }),
      );
    },
  );
});

describe("快速记工进入详细记工", () => {
  it.each([false, true])(
    "开启店铺默认排除后，详细记工预选不算排工，手动取消=%s",
    async (override) => {
      editorRendering.actual = true;
      props.store = { ...store, excludeHighlightedFromDispatch: true };
      await render();
      await click("新增记工");
      await click("★高亮标记");
      await click("详细记工");
      expect(button("不算排工").getAttribute("aria-pressed")).toBe("true");
      if (override) await click("不算排工");
      await click("保存");
      const body = writes()[0]![1]!.body;
      expect(body).toHaveProperty("create.isHighlighted", true);
      if (override) expect(body).toHaveProperty("create.isDispatchExcluded", false);
      else expect(body).not.toHaveProperty("create.isDispatchExcluded");
      expect(body).not.toHaveProperty("details.isDispatchExcluded");
    },
  );

  it("关闭位于详细记工右侧同排，沿用时间和标记，打开或取消均不写入", async () => {
    await render();
    await click("新增记工");
    await click("★高亮标记");
    await click("不算排工");
    const heading = document.querySelector(".quick-work-modal > .modal-heading")!;
    const actions = heading.querySelector(".modal-heading__actions")!;
    const close = button("关闭", heading);
    const detailed = button("详细记工", heading);
    expect(close.parentElement).toBe(heading);
    expect(detailed.parentElement).toBe(heading);
    expect(detailed.nextElementSibling).toBe(close);
    expect(close.nextElementSibling).toBe(actions);
    await inputValue(document.querySelector<HTMLInputElement>("#start-time")!, "11");
    await click("详细记工");
    expect(document.querySelector(".quick-work-modal")).toBeNull();
    const editor = document.querySelector<HTMLElement>(".normal-record-editor")!;
    expect(editor.dataset.new).toBe("true");
    expect(editor.dataset.service).toBe("service");
    expect(JSON.parse(editor.dataset.record!)).toMatchObject({
      employeeMembershipId: "employee",
      startAt: "2026-10-06T15:00:00.000Z",
      isHighlighted: false,
      isDispatchExcluded: true,
      serviceSnapshot: null,
    });
    expect(writes()).toHaveLength(0);
    await click("取消详细记工");
    expect(document.querySelector(".normal-record-editor")).toBeNull();
    expect(writes()).toHaveLength(0);
  });
  it("时间无效时保留快速记工并提示错误", async () => {
    await render();
    await click("新增记工");
    await inputValue(document.querySelector<HTMLInputElement>("#start-time")!, "99");
    await click("详细记工");
    expect(document.querySelector(".normal-record-editor")).toBeNull();
    expect(document.querySelector(".screen-feedback[role=alert]")!.textContent).toContain(
      "有效的开始时间",
    );
    expect(writes()).toHaveLength(0);
  });
});

describe("详细记工新建与零实收", () => {
  it("在礼物卡后展开接手分成，与刷卡大费及现金小费一并保存", async () => {
    const { RecordEditor } =
      await vi.importActual<typeof import("./record-editor")>("./record-editor");
    const manager: StoreMember = {
      ...employee,
      id: "manager",
      role: "MANAGER",
      displayName: "经理",
    };
    const record = newWorkRecord({
      employeeMembershipId: manager.id,
      startAt: ordinary.startAt,
      businessDate: "2026-10-06",
      storeTimezoneSnapshot: store.timezone,
      businessCutoffSnapshot: "04:00",
      isHighlighted: false,
      isDispatchExcluded: false,
    });
    await act(async () =>
      root.render(
        <RecordEditor
          storeId="store"
          timezone={store.timezone}
          businessDate="2026-10-06"
          autoDiscountSettings={store}
          record={record}
          isNew
          initialServiceItemId="service"
          catalog={props.catalog}
          members={[manager, employee]}
          canManage
          isClosed={false}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onChanged={reload}
        />,
      ),
    );
    const options = [
      ...document.querySelectorAll<HTMLLabelElement>(".record-payment-section .gift-card-toggle"),
    ];
    expect(options.map((option) => option.textContent?.trim())).toEqual([
      "使用礼物卡付款",
      "接手分成",
    ]);
    expect(document.querySelector("#record-handoff-fields")).toBeNull();
    await act(async () => {
      options[0]!.querySelector("input")!.click();
      options[1]!.querySelector("input")!.click();
    });
    expect(document.querySelector(".editor-grid--gift-card")?.nextElementSibling).toBe(options[1]);
    expect(document.querySelector("#record-handoff-fields")?.textContent).toContain(
      "实付后扣店内现金余额",
    );
    await act(async () => options[0]!.querySelector("input")!.click());
    const recipient = document.querySelector<HTMLSelectElement>("#record-handoff-fields select")!;
    expect([...recipient.options].map((option) => option.value)).toEqual(["", "employee"]);
    await act(async () => {
      recipient.value = "employee";
      recipient.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await inputValue(document.querySelector<HTMLInputElement>("#record-card-service")!, "100");
    await inputValue(
      document.querySelector<HTMLInputElement>('[aria-label="现金小费（美元）"]')!,
      "10",
    );
    await inputValue(
      document.querySelector<HTMLInputElement>("#record-handoff-fields input")!,
      "25.50",
    );
    await click("保存");
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.[1]?.body).toMatchObject({
      create: { employeeMembershipId: "manager" },
      payment: { cardServiceCents: 10000, cashTipCents: 1000 },
      handoffSplit: { recipientMembershipId: "employee", amountCents: 2550 },
    });
  });

  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());
  it("带入快速记工项目，按目录默认档位同步报价及结束时间，保存一次写入", async () => {
    const { RecordEditor } =
      await vi.importActual<typeof import("./record-editor")>("./record-editor");
    props.catalog.serviceItems[0]!.priceOptions = [
      { id: "90", durationMinutes: 90, priceCents: 8500, position: 0 },
    ];
    const record = newWorkRecord({
      employeeMembershipId: "employee",
      startAt: ordinary.startAt,
      businessDate: "2026-10-06",
      storeTimezoneSnapshot: store.timezone,
      businessCutoffSnapshot: "04:00",
      isHighlighted: false,
      isDispatchExcluded: false,
    });
    await act(async () =>
      root.render(
        <RecordEditor
          storeId="store"
          timezone={store.timezone}
          businessDate="2026-10-06"
          autoDiscountSettings={store}
          record={record}
          isNew
          initialServiceItemId="service"
          catalog={props.catalog}
          members={props.members}
          canManage
          isClosed={false}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onChanged={reload}
        />,
      ),
    );
    const fields = document.querySelector(".record-service-section")!;
    expect(fields.querySelector<HTMLSelectElement>("select")!.value).toBe("service");
    expect(fields.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe("85");
    expect(document.querySelector(".record-editor-main")?.firstElementChild).toBe(fields);
    expect(writes()).toHaveLength(0);
    await click("保存");
    expect(writes()).toHaveLength(1);
    expect(writes()[0]![1]!.body).toMatchObject({
      create: { serviceItemId: "service", serviceDurationMinutes: 90 },
      details: { mainServiceAmountCents: 8500 },
    });
    expect(writes()[0]![1]!.body).not.toHaveProperty("payment");
  });
  async function editor(isNew: boolean) {
    const { RecordEditor } =
      await vi.importActual<typeof import("./record-editor")>("./record-editor");
    const record = isNew
      ? newWorkRecord({
          employeeMembershipId: "employee",
          startAt: ordinary.startAt,
          businessDate: "2026-10-06",
          storeTimezoneSnapshot: store.timezone,
          businessCutoffSnapshot: "04:00",
          isHighlighted: true,
          isDispatchExcluded: true,
        })
      : {
          ...ordinary,
          cashServiceCents: 6000,
          cardServiceCents: 0,
          cashTipCents: 0,
          cardTipCents: 0,
        };
    await act(async () =>
      root.render(
        <RecordEditor
          storeId="store"
          timezone={store.timezone}
          businessDate="2026-10-06"
          autoDiscountSettings={store}
          record={record}
          isNew={isNew}
          catalog={props.catalog}
          members={props.members}
          canManage
          isClosed={false}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onChanged={reload}
        />,
      ),
    );
    return record;
  }
  it.each(["", "0"])("新建完整表单只在保存时写入一次，实收 %j 保存待结账", async (amount) => {
    await editor(true);
    expect(writes()).toHaveLength(0);
    expect(document.querySelector(".delete-record")).toBeNull();
    const service = document.querySelector<HTMLSelectElement>(".record-service-section select")!;
    await act(async () => {
      service.value = "service";
      service.dispatchEvent(new Event("change", { bubbles: true }));
    });
    for (const input of document.querySelectorAll<HTMLInputElement>(".payment-method-rows input"))
      await inputValue(input, amount);
    await pressEnter(document.querySelector<HTMLInputElement>('[aria-label="现金大费（美元）"]')!);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toEqual([
      "/stores/store/work-records/detailed",
      expect.objectContaining({
        method: "POST",
        idempotent: true,
        body: expect.objectContaining({
          create: expect.objectContaining({
            employeeMembershipId: "employee",
            serviceItemId: "service",
            serviceDurationMinutes: 60,
            isHighlighted: true,
          }),
          details: expect.objectContaining({ version: 1 }),
        }),
      }),
    ]);
    expect(writes()[0]![1]!.body).not.toHaveProperty("payment");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("massage_note_record_draft_new")).toBeNull();
  });
  it.each(["", "0"])("未选项目且实收 %j 也能保存，保留预填 60 分钟", async (amount) => {
    await editor(true);
    const fields = document.querySelector(".record-service-section")!;
    expect(fields.querySelector<HTMLSelectElement>("select")!.value).toBe("__unassigned__");
    expect(fields.querySelector<HTMLInputElement>("input[readonly]")!.value).toBe("60");
    expect(fields.querySelector('[aria-label="开始时间"]')).not.toBeNull();
    for (const input of document.querySelectorAll<HTMLInputElement>(".payment-method-rows input"))
      await inputValue(input, amount);
    await pressEnter(document.activeElement!);
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toEqual([
      "/stores/store/work-records/detailed",
      expect.objectContaining({
        body: expect.objectContaining({
          create: expect.objectContaining({ durationMinutes: 60 }),
          details: expect.objectContaining({ version: 1 }),
        }),
      }),
    ]);
    expect(writes()[0]![1]!.body).not.toHaveProperty("payment");
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it("新表单可取消已选项目，保留 60 分钟并清空报价后保存待结账", async () => {
    await editor(true);
    const select = document.querySelector<HTMLSelectElement>(".record-service-section select")!;
    for (const value of ["service", "__unassigned__"])
      await act(async () => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    expect(
      document.querySelector<HTMLInputElement>(
        '.record-service-section input[inputmode="decimal"]',
      )!.value,
    ).toBe("");
    await click("保存");
    expect(writes()[0]![1]!.body).toMatchObject({ create: { durationMinutes: 60 } });
    expect(writes()[0]![1]!.body).not.toHaveProperty("payment");
  });
  it("未选项目时实收为正仍阻止保存", async () => {
    await editor(true);
    await inputValue(
      document.querySelector<HTMLInputElement>('[aria-label="现金大费（美元）"]')!,
      "60",
    );
    await click("保存");
    expect(writes()).toHaveLength(0);
    expect(document.querySelector(".record-error-toast")!.textContent).toContain("请先选择项目");
  });
  it("已结账记录四项清零后走原子保存并清除旧付款", async () => {
    await editor(false);
    expect(document.querySelector(".record-save-status")?.textContent).toBe("保存后已结账");
    for (const input of document.querySelectorAll<HTMLInputElement>(".payment-method-rows input"))
      await inputValue(input, "0");
    expect(document.querySelector(".record-save-status")?.textContent).toBe("保存后待结账");
    await click("保存");
    expect(writes()).toEqual([
      [
        "/stores/store/work-records/ordinary/save",
        expect.objectContaining({
          body: expect.objectContaining({
            payment: {
              version: ordinary.version,
              cashServiceCents: 0,
              cardServiceCents: 0,
              cashTipCents: 0,
              cardTipCents: 0,
              giftCardServiceCents: 0,
              giftCardTipCents: 0,
              giftCardSerialNumber: null,
            },
          }),
        }),
      ],
    ]);
  });
  it("完整表单新建可直接录入付款", async () => {
    await editor(true);
    const service = document.querySelector<HTMLSelectElement>(".record-service-section select")!;
    await act(async () => {
      service.value = "service";
      service.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await inputValue(
      document.querySelector<HTMLInputElement>('[aria-label="现金大费（美元）"]')!,
      "60",
    );
    await click("保存");
    expect(writes()[0]).toEqual([
      "/stores/store/work-records/detailed",
      expect.objectContaining({
        body: expect.objectContaining({
          payment: expect.objectContaining({ cashServiceCents: 6000, cashTipCents: 0 }),
        }),
      }),
    ]);
  });
  it("保留应收和实收金额，并允许保存有差额的记工", async () => {
    await editor(false);
    await inputValue(
      document.querySelector<HTMLInputElement>('[aria-label="现金大费（美元）"]')!,
      "10",
    );
    const payment = document.querySelector(".record-payment-section")!;
    expect(
      [...payment.querySelectorAll("dd")].slice(0, 2).map((value) => value.textContent),
    ).toEqual(["$60", "$10"]);
    expect(payment.textContent).not.toContain("系统允许确认，但会保留这条异常");
    await click("保存");
    expect(writes()[0]).toEqual([
      "/stores/store/work-records/ordinary/save",
      expect.objectContaining({
        body: expect.objectContaining({
          payment: expect.objectContaining({ cashServiceCents: 1000 }),
        }),
      }),
    ]);
  });
});

describe("经营概览的计算说明", () => {
  it("逐笔核对营业额、店铺收入和总收入，礼卡及跨日钱匣实付只扣一次", async () => {
    const row = props.board.rows[0]!;
    row.isHidden = true;
    row.workRecords = [
      placeholder,
      { ...ordinary, id: "deleted", deletedAt: ordinary.startAt },
      {
        ...ordinary,
        discountedFeePerformanceCents: 8005,
        giftCardSerialNumber: "A123",
        giftCardServiceCents: 2005,
        giftCardTipCents: 310,
        totalTipCents: 1210,
        totalLargeFeeWageCents: 4800,
      },
    ];
    props.board.giftCardSales = [
      {
        id: "sale",
        businessDate: props.board.businessDate,
        serialNumber: "A456",
        faceValueCents: 8000,
        discountThresholdCents: 0,
        discountRateBps: 0,
        discountCents: 0,
        cashCents: 3505,
        cardCents: 2500,
        amountCents: 6005,
        operatorMembershipId: employee.id,
        operator: employee,
        version: 1,
        deletedAt: null,
        deletedBy: null,
        deleteReason: null,
        createdAt: ordinary.startAt,
        updatedAt: ordinary.startAt,
      },
    ];
    Object.assign(props.board.statistics, {
      recordCount: 2,
      giftCardSaleCount: 1,
      giftCardSalesAmountCents: 6005,
      revenueCents: 16050,
      storeIncomeCents: 8435,
      totalIncomeCents: -1110,
      drawerHandoffPayments: [
        { id: "split", workDate: "2026-10-05", recipientName: "Robin", amountCents: 12050 },
      ],
      unlistedIncomeRecords: [
        {
          employeeName: "店主",
          role: "OWNER",
          record: {
            ...ordinary,
            id: "owner-work",
            employeeMembershipId: "owner",
            startAt: "2026-10-06T16:00:00.000Z",
            status: "PENDING_PAYMENT",
            discountedFeePerformanceCents: 4045,
            totalTipCents: 505,
            giftCardTipCents: 505,
            totalLargeFeeWageCents: 2000,
          },
        },
      ],
    });
    await render();
    const metrics = container.querySelector(".board-mobile-metrics")!;
    const open = async (label: string) => {
      await click(`查看${label}怎么算`, metrics);
      return document.querySelector(".overview-calculation-dialog[open]")!;
    };
    const summary = (dialog: Element) =>
      dialog.querySelector(".overview-calculation-dialog__body > dl")!;
    const entries = (dialog: Element) => [
      ...dialog.querySelectorAll(".overview-income-details li"),
    ];

    const revenue = await open("营业额（折扣后）");
    expect(summary(revenue).lastElementChild?.textContent).toContain("$160.50");
    expect(entries(revenue)).toHaveLength(3);
    expect(entries(revenue)[0]!.textContent).toContain(`${employee.displayName}+$60.00`);
    expect(entries(revenue)[0]!.textContent).toContain("礼卡支付的服务费-$20.05");
    expect(entries(revenue)[0]!.textContent).not.toContain("礼卡支付的小费");
    expect(entries(revenue)[1]!.textContent).toContain("待结账");
    expect(entries(revenue)[2]!.textContent).toContain("礼卡 A456+$60.05");
    expect(entries(revenue)[2]!.textContent).toContain("现金实收$35.05刷卡实收$25.00");
    await click("关闭", revenue);

    const total = await open("总收入");
    expect(summary(total).lastElementChild?.textContent).toContain("-$11.10");
    expect(summary(total).textContent).toContain("礼卡支付的小费-$8.15");
    expect(entries(total)[0]!.textContent).toContain("礼卡支付的小费-$3.10");
    expect(entries(total)[1]!.textContent).toContain("店长收入+$25.05");
    expect(entries(total)[3]!.textContent).toContain("Robin-$120.50记工日 2026-10-05");
    props.statisticsSyncing = true;
    await render();
    expect(total.textContent).toContain("正在同步收入明细");
    expect(entries(total)).toHaveLength(0);
    await click("关闭", total);

    props.statisticsSyncing = false;
    await render();
    await click("翻转卡片，查看店铺收入", metrics);
    const storeIncome = await open("店铺收入");
    expect(summary(storeIncome).lastElementChild?.textContent).toContain("$84.35");
    expect(entries(storeIncome)[0]!.textContent).toContain(`${employee.displayName}+$8.90`);
    expect(entries(storeIncome)[0]!.textContent).toContain("员工应得-$60.10");
    expect(entries(storeIncome)).toHaveLength(3);
  });

  it.each([".board-desktop-metrics", ".board-mobile-metrics"])(
    "点卡面翻转，问号留在对应的卡面并打开该面的说明：%s",
    async (selector) => {
      props.board.isClosed = true;
      Object.assign(props.board.statistics, {
        recentClosedRevenue: { dayCount: 5, averageCents: 42850 },
        discountTotalCents: 2125,
        giftCardSalesAmountCents: 14075,
        giftCardCashCents: 5025,
        giftCardCardCents: 9050,
        totalIncomeCents: 7654,
        storeIncomeCents: 5432,
      });
      await render();
      const section = container.querySelector(selector)!;
      const details = section.querySelector("details");
      if (details) details.open = true;
      const discount = button("翻转卡片，查看礼卡销售额", section).parentElement!;
      const income = button("翻转卡片，查看店铺收入", section).parentElement!;
      const visibleFace = (card: Element) =>
        card.querySelector(".overview-metric__face:not([inert])")!;
      expect(visibleFace(discount).querySelector("strong")?.textContent).toBe("$21");
      expect(visibleFace(income).querySelector("strong")?.textContent).toBe("$77");
      expect(section.querySelectorAll(".summary-strip > .overview-metric")).toHaveLength(5);
      expect(
        section.querySelector(".customer-mix-metric")!.querySelectorAll("button"),
      ).toHaveLength(1);
      for (const card of [discount, income]) {
        const action = card.querySelector(".overview-metric__card-action")!;
        expect(action.childElementCount).toBe(0);
        expect(
          card.querySelectorAll(".overview-metric__turn > .overview-metric__face button"),
        ).toHaveLength(2);
        expect(
          card.querySelector(".overview-metric__face[inert]")?.getAttribute("aria-hidden"),
        ).toBe("true");
      }

      for (const [label, formula] of [
        ["营业额（折扣后）", "折后大费业绩＋礼卡销售实收－礼卡支付的服务费"],
        ["过去30天平均营业额", "已日结营业额合计 ÷ 已日结天数"],
        ["折扣总额", "所有记工的手动折扣＋自动折扣"],
        ["总收入", "店铺收入＋店长收入＋经理收入－当日钱匣实付接手分成"],
      ]) {
        await click(`查看${label}怎么算`, section);
        const dialog = document.querySelector(".overview-calculation-dialog[open]")!;
        expect(dialog.querySelector("h2")?.textContent).toBe(`${label}怎么算`);
        expect(dialog.querySelector("time")?.textContent).toBe(props.board.businessDate);
        expect(dialog.querySelector("strong")?.textContent).toBe(formula);
        await act(async () => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
        expect(dialog.hasAttribute("open")).toBe(false);
      }

      await click("翻转卡片，查看礼卡销售额", discount);
      expect(discount.getAttribute("data-flipped")).toBe("true");
      expect(income.getAttribute("data-flipped")).toBe("false");
      expect(
        container.querySelectorAll('.overview-metric--flip[data-flipped="true"]'),
      ).toHaveLength(2);
      expect(visibleFace(discount).querySelector("strong")?.textContent).toBe("$141");
      await click("查看礼卡销售额怎么算", visibleFace(discount));
      const dialog = document.querySelector(".overview-calculation-dialog[open]")!;
      expect(dialog.querySelector("h2")?.textContent).toBe("礼卡销售额怎么算");
      expect([...dialog.querySelectorAll("dd")].map((node) => node.textContent)).toEqual([
        "$50.25",
        "$90.50",
        "$140.75",
      ]);
      await click("关闭", dialog);
      expect(discount.getAttribute("data-flipped")).toBe("true");
      await click("翻转卡片，查看折扣总额", discount);
      expect(visibleFace(discount).querySelector("strong")?.textContent).toBe("$21");

      await click("翻转卡片，查看店铺收入", income);
      expect(visibleFace(income).querySelector("strong")?.textContent).toBe("$54");
      await click("查看店铺收入怎么算", visibleFace(income));
      expect(dialog.querySelector("h2")?.textContent).toBe("店铺收入怎么算");
      expect(dialog.querySelector("strong")?.textContent).toBe(
        "营业额＋现金小费＋刷卡小费－员工应得",
      );
      expect(dialog.querySelector("dd")?.textContent).toBe("$54.32");
      await click("关闭", dialog);
      expect(income.getAttribute("data-flipped")).toBe("true");
      await click("翻转卡片，查看总收入", income);
      expect(visibleFace(income).querySelector("strong")?.textContent).toBe("$77");
    },
  );

  it("切换营业日时复位翻转，并为英文界面显示礼卡销售零元", async () => {
    language.locale = "en-US";
    await render();
    const desktop = container.querySelector(".board-desktop-metrics")!;
    await click("Flip card to show Customer gender mix", desktop);
    await click("Flip card to show Store income", desktop);
    await click("Flip card to show Gift card sales", desktop);
    await click("View calculation for Gift card sales", desktop);
    const dialog = document.querySelector(".overview-calculation-dialog[open]")!;
    expect(dialog.querySelector("h2")?.textContent).toBe("Gift card sales calculation");
    expect(dialog.querySelector("dl > div:last-child > dd")?.textContent).toBe("$0.00");
    props.board = { ...props.board, businessDate: "2026-10-07" };
    await render();
    expect(desktop.isConnected).toBe(false);
    expect(
      container.querySelectorAll('.board-desktop-metrics [data-flipped="false"]'),
    ).toHaveLength(3);
    expect(document.querySelector(".overview-calculation-dialog[open]")).toBeNull();
  });
});

describe("经营概览的现金余额", () => {
  const balance = {
    enabled: true,
    resetDate: "2026-10-05",
    balanceCents: 12345,
    missingClosingDates: [],
  };
  it("在现金卡弹窗编辑设置，只保存现金字段", async () => {
    props.store = { ...store, cashSettlementEnabled: true, cashResetAmountCents: 50000 };
    props.board.statistics.cashBalance = balance;
    await render();
    await click("店铺现金设置", container.querySelector(".board-desktop-metrics")!);
    const dialog = document.querySelector(".cash-balance-edit-dialog[open]")!;
    expect(dialog.querySelector("h2")?.textContent).toBe("店铺现金设置");
    expect(dialog.textContent).not.toContain("按重置日、起始金额");
    expect(dialog.textContent).not.toContain("短月使用最后一天");
    await inputValue(
      dialog.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!,
      "600.25",
    );
    await act(async () =>
      dialog
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(request).toHaveBeenCalledWith(
      "/stores/store",
      expect.objectContaining({
        method: "PATCH",
        body: {
          version: store.version,
          cashSettlementEnabled: true,
          cashSettlementCycle: "WEEKLY",
          cashResetWeekday: 1,
          cashResetMonthDay: 1,
          cashResetAmountCents: 60025,
        },
      }),
    );
    expect(document.querySelector(".cash-balance-edit-dialog[open]")).toBeNull();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("现金变动可提交负数和空备注，重试沿用同一个幂等键", async () => {
    props.board.statistics.cashBalance = balance;
    await render();
    await click("现金变动", container.querySelector(".board-summary-details")!);
    const dialog = document.querySelector(".cash-balance-edit-dialog[open]")!;
    const amount = dialog.querySelector<HTMLInputElement>("input")!;
    await inputValue(amount, "-8.50");
    const submit = () =>
      act(async () =>
        dialog
          .querySelector("form")!
          .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
      );
    request.mockRejectedValueOnce(new Error("网络断开"));
    await submit();
    expect(dialog.querySelector("[role=alert]")?.textContent).toBe("网络断开");
    await submit();
    const writes = request.mock.calls.filter(([path]) => path === "/stores/store/cash-adjustments");
    expect(writes).toHaveLength(2);
    expect(writes[0]![1]).toEqual(writes[1]![1]);
    expect(writes[0]![1]?.body).toEqual({
      businessDate: props.board.businessDate,
      amountCents: -850,
      note: "",
    });
    expect(new Headers(writes[0]![1]?.headers).get("Idempotency-Key")).toBeTruthy();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("历史余额明细展示现金净变动及每笔金额和备注", async () => {
    props.isCurrentBusinessDay = false;
    props.board.isClosed = true;
    props.board.statistics.cashBalance = {
      ...balance,
      balanceCents: 1350,
      breakdown: {
        openingCents: 1000,
        serviceReceiptsCents: 0,
        giftCardReceiptsCents: 0,
        retainedTipsCents: 0,
        payrollPaidCents: 0,
        handoffPaidCents: 0,
        adjustmentCents: 350,
        adjustments: [
          { id: "one", businessDate: "2026-10-06", amountCents: 1000, note: "找回现金" },
          { id: "two", businessDate: "2026-10-05", amountCents: -650, note: null },
        ],
        payments: [],
      },
    };
    await render();
    expect(container.querySelector(".cash-balance-metric__adjust")).toBeNull();
    await click("查看现金余额明细", container.querySelector(".board-desktop-metrics")!);
    const dialog = document.querySelector(".cash-balance-dialog[open]")!;
    const list = dialog.querySelector('[aria-label="现金变动明细"]')!;
    expect(list.textContent).toContain("找回现金");
    expect(list.textContent).toContain("+$10.00");
    expect(list.textContent).toContain("-$6.50");
    expect(dialog.querySelector(".cash-balance-dialog__summary")?.textContent).toContain(
      "现金变动净额+$3.50",
    );
  });
  it.each([false, true])("桌面和手机均显示开启后的现金余额和饼图，已日结：%s", async (isClosed) => {
    props.board = { ...props.board, isClosed };
    props.board.statistics.cashBalance = balance;
    await render();
    expect(container.querySelectorAll(".customer-mix-metric")).toHaveLength(2);
    expect(container.textContent).not.toContain("礼物卡总额");
    for (const scope of [".board-desktop-metrics", ".board-summary-details"]) {
      const metrics = [...container.querySelectorAll(`${scope} .overview-metric`)].filter((node) =>
        node.textContent?.includes("现金余额"),
      );
      expect(metrics).toHaveLength(1);
      expect(metrics[0]?.querySelector("strong")?.textContent).toBe("$123.45");
    }
    props.board = {
      ...props.board,
      statistics: { ...props.board.statistics, cashBalance: { ...balance, enabled: false } },
    };
    await render();
    expect(container.querySelectorAll(".customer-mix-metric")).toHaveLength(2);
    expect(container.textContent).not.toContain("现金余额");
  });
  it.each([
    [12345, "$123.45"],
    [-12345, "-$123.45"],
    [0, "$0.00"],
    [null, "—"],
  ] as const)("保留美分、负数、零及旧日结缺失：%s", async (balanceCents, expected) => {
    language.locale = "en-US";
    props.board.statistics.cashBalance = {
      ...balance,
      balanceCents,
      missingClosingDates: balanceCents === null ? ["2026-10-05"] : [],
    };
    await render();
    const metric = [...container.querySelectorAll(".overview-metric")].find((node) =>
      node.textContent?.includes("现金余额"),
    )!;
    expect(metric.querySelector("strong")?.textContent).toBe(expected);
    expect(metric.textContent).toContain("2026-10-05");
    if (balanceCents === null) expect(metric.textContent).toContain("历史数据不足");
  });
  it.each([".board-desktop-metrics", ".board-summary-details"])(
    "严格模式下可打开现金发放和个人记工明细：%s",
    async (selector) => {
      props.board.statistics.cashBalance = {
        ...balance,
        balanceCents: 38700,
        breakdown: {
          openingCents: 50000,
          serviceReceiptsCents: 10000,
          giftCardReceiptsCents: 0,
          retainedTipsCents: 0,
          payrollPaidCents: 19000,
          handoffPaidCents: 2300,
          payments: [
            {
              id: "payroll-first",
              membershipId: "member-a",
              kind: "PAYROLL",
              date: "2026-10-05",
              name: "Taylor",
              periodStart: "2026-10-05",
              periodEnd: "2026-10-05",
              amountCents: 10000,
            },
            {
              id: "payroll-second",
              membershipId: "member-a",
              kind: "PAYROLL",
              date: "2026-10-06",
              name: "Taylor",
              periodStart: "2026-10-05",
              periodEnd: "2026-10-05",
              amountCents: 9000,
            },
            {
              id: "split",
              membershipId: "member-b",
              kind: "HANDOFF",
              date: "2026-10-06",
              name: "Robin",
              periodStart: "2026-10-06",
              periodEnd: "2026-10-06",
              amountCents: 2300,
            },
          ],
          workDays: [
            {
              membershipId: "member-b",
              businessDate: "2026-10-06",
              name: "Robin",
              expectedCents: 2300,
              paidCents: 2300,
              unpaidCents: 0,
              deductedCents: 0,
              handoffCents: 2300,
              paymentDates: [{ date: "2026-10-06", amountCents: 2300 }],
            },
            {
              membershipId: "member-a",
              businessDate: "2026-10-05",
              name: "Taylor",
              expectedCents: 21525,
              paidCents: 19000,
              unpaidCents: 2525,
              deductedCents: 0,
              handoffCents: 0,
              paymentDates: [
                { date: "2026-10-05", amountCents: 10000 },
                { date: "2026-10-06", amountCents: 9000 },
              ],
            },
            {
              membershipId: "member-c",
              businessDate: "2026-10-05",
              name: "Morgan",
              expectedCents: 9000,
              paidCents: 0,
              unpaidCents: 9000,
              deductedCents: 0,
              handoffCents: 0,
            },
          ],
        },
      };
      await act(async () =>
        root.render(
          <StrictMode>
            <WorkRecordFeedbackProvider>
              <TodayBoard {...props} />
            </WorkRecordFeedbackProvider>
          </StrictMode>,
        ),
      );
      const button = container.querySelector<HTMLButtonElement>(
        `${selector} [aria-label="查看现金余额明细"]`,
      )!;
      expect(button.textContent).toBe("?");
      expect(button.parentElement?.className).toBe("overview-metric__footer");
      await act(async () => button.click());
      const dialog = document.querySelector<HTMLDialogElement>(".cash-balance-dialog[open]")!;
      expect(dialog.querySelector("h2")?.textContent).toBe("现金余额明细");
      expect([...dialog.querySelectorAll("dd")].map((node) => node.textContent)).toEqual([
        "$500.00",
        "+$100.00",
        "$0.00",
        "-$190.00",
        "-$23.00",
        "$387.00",
      ]);
      const [recentDay, earlierDay] = [
        ...dialog.querySelectorAll(".cash-balance-dialog__payments > section"),
      ];
      expect(recentDay?.querySelector("h4")?.textContent).toBe("2026-10-06");
      const robin = recentDay!.querySelector("li")!;
      expect(robin.children[0]?.textContent).toBe("Robin接手分成 $23.00");
      expect(robin.querySelector(".cash-balance-dialog__figures")?.textContent).toBe("$23.00");
      expect(earlierDay?.querySelector("h4")?.textContent).toBe("2026-10-05");
      const [morgan, taylor] = [...earlierDay!.querySelectorAll("li")];
      expect(morgan?.querySelector(".cash-balance-dialog__figures")?.textContent).toBe(
        "未发 $90.00",
      );
      expect(
        [...taylor!.querySelectorAll(".cash-balance-dialog__figures > span")].map(
          (amount) => amount.textContent,
        ),
      ).toEqual(["未发 $25.25", "$190.00"]);
      expect(
        [robin, morgan, taylor].map((row) =>
          [...row!.querySelectorAll(".cash-balance-dialog__actions button")].map(
            (button) => button.textContent,
          ),
        ),
      ).toEqual([["?"], ["?"], ["?", "!"]]);
      const flags = [...dialog.querySelectorAll<HTMLButtonElement>('[aria-label="实际发放日期"]')];
      expect(flags).toHaveLength(1);
      const flag = flags[0]!;
      expect(flag.textContent).toBe("!");
      expect(flag.closest("li")).toBe(taylor);
      const tooltip = document.getElementById(flag.getAttribute("aria-describedby")!);
      expect(tooltip?.getAttribute("role")).toBe("tooltip");
      expect(tooltip?.textContent).toBe("实际发放日期2026-10-05$100.002026-10-06$90.00");

      const recordsDialog = dialog.querySelector<HTMLDialogElement>(
        ".cash-balance-records-dialog",
      )!;
      const taylorPath = "/stores/store/boards/2026-10-05/members/member-a/work-records";
      const morganPath = "/stores/store/boards/2026-10-05/members/member-c/work-records";
      expect(request).not.toHaveBeenCalledWith(taylorPath);
      const record = {
        id: "first-record",
        startAt: "2026-10-05T14:00:00Z",
        endAt: "2026-10-05T15:00:00Z",
        storeTimezoneSnapshot: "America/New_York",
        status: "CONFIRMED",
        serviceSnapshot: { name: "足疗" },
        addonSnapshots: [{ name: "热石" }],
        totalLargeFeeWageCents: 3600,
        dailySettlementEnabled: true,
        discountedFeePerformanceCents: 7500,
        actualServiceCollectedCents: 7000,
        cashTipCents: 500,
        cardTipCents: 1200,
        giftCardTipCents: 0,
        cashTipForSettlementCents: 0,
        commissionForSettlementCents: 4800,
      };
      request.mockImplementation(async (path) => {
        if (path === taylorPath)
          return [
            record,
            {
              ...record,
              id: "second-record",
              startAt: "2026-10-05T16:00:00Z",
              endAt: null,
              status: "PENDING_PAYMENT",
              discountedFeePerformanceCents: 8000,
              actualServiceCollectedCents: null,
              totalLargeFeeWageCents: 4800,
              cashTipCents: null,
              cardTipCents: null,
              giftCardTipCents: null,
              commissionForSettlementCents: 4800,
            },
            {
              ...record,
              id: "third-record",
              startAt: "2026-10-05T18:00:00Z",
              endAt: null,
              cashTipForSettlementCents: 500,
              cardTipCents: 0,
              giftCardTipCents: 300,
              commissionForSettlementCents: 4400,
            },
          ];
        if (path === "/stores/store/boards/2026-10-06/members/member-b/work-records")
          return [
            {
              ...record,
              startAt: "2026-10-06T14:00:00Z",
              dailySettlementEnabled: false,
              commissionForSettlementCents: 3600,
            },
          ];
        return [];
      });
      await act(async () => taylor!.querySelector("button")!.click());
      expect(dialog.open).toBe(true);
      expect(recordsDialog.open).toBe(true);
      expect(request).toHaveBeenCalledWith(taylorPath);
      expect(recordsDialog.querySelector("h2")?.textContent).toBe("Taylor 的记工");
      expect(recordsDialog.querySelector("header time")?.textContent).toBe("2026-10-05");
      const [firstRecord, secondRecord, thirdRecord] = [...recordsDialog.querySelectorAll("li")];
      const amounts = (row: Element) =>
        [...row.querySelectorAll("dl > div")].map((cell) => cell.textContent);
      expect(amounts(firstRecord!)).toEqual([
        "应收$75.00",
        "实收$70.00",
        "分成$48.00",
        "刷卡小费$12.00",
      ]);
      expect(firstRecord?.textContent).not.toContain("足疗");
      expect(secondRecord?.textContent).toContain("待结账");
      expect(amounts(secondRecord!)).toEqual(["应收$80.00", "实收—", "分成$48.00"]);
      expect(amounts(thirdRecord!)).toEqual([
        "应收$75.00",
        "实收$70.00",
        "分成$44.00",
        "现金小费$5.00",
        "礼卡小费$3.00",
      ]);
      await act(async () =>
        recordsDialog.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })),
      );
      expect(recordsDialog.open).toBe(false);
      expect(dialog.open).toBe(true);
      await act(async () => morgan!.querySelector("button")!.click());
      expect(request).toHaveBeenCalledWith(morganPath);
      expect(recordsDialog.textContent).toContain("当天没有记工。");
      await act(async () => recordsDialog.querySelector("button")!.click());
      expect(recordsDialog.open).toBe(false);
      expect(dialog.open).toBe(true);
      await act(async () => robin.querySelector("button")!.click());
      expect(amounts(recordsDialog.querySelector("li")!)).toEqual([
        "应收$75.00",
        "实收$70.00",
        "分成$36.00",
      ]);
      await act(async () => recordsDialog.querySelector("button")!.click());

      await act(async () => dialog.querySelector("button")!.click());
      expect(dialog.open).toBe(false);
      await act(async () => button.click());
      expect(dialog.open).toBe(true);
      expect(dialog.querySelector(".cash-balance-dialog__total dd")?.textContent).toBe("$387.00");
      await act(async () => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
      expect(dialog.open).toBe(false);
    },
  );
  it.each([false, true])("普通员工没有全店现金余额指标，已日结：%s", async (isClosed) => {
    props.membership = { ...props.membership, role: "EMPLOYEE", id: employee.id };
    props.board = { ...props.board, isClosed };
    props.board.statistics.cashBalance = balance;
    await render();
    expect(container.querySelector(".board-overview")).toBeNull();
  });

  it("本期只有往期补发时，显示原营业日、实际发放日及当天记工入口", async () => {
    props.board.statistics.cashBalance = {
      ...balance,
      balanceCents: 41000,
      breakdown: {
        openingCents: 50000,
        serviceReceiptsCents: 0,
        giftCardReceiptsCents: 0,
        retainedTipsCents: 0,
        payrollPaidCents: 9000,
        handoffPaidCents: 0,
        payments: [],
        workDays: [],
        priorPeriodPayouts: [
          {
            membershipId: "member-c",
            businessDate: "2026-10-02",
            name: "Morgan",
            paidCents: 9000,
            paymentDates: [{ date: "2026-10-06", amountCents: 9000 }],
          },
        ],
      },
    };
    await render();
    await click("查看现金余额明细", container.querySelector(".board-desktop-metrics")!);
    const payments = document.querySelector(
      ".cash-balance-dialog[open] .cash-balance-dialog__payments",
    )!;
    expect(payments.querySelector("h4 time")?.textContent).toBe("2026-10-02");
    expect(payments.querySelector("h4")?.textContent).toContain("往期未结 · 本期补发");
    expect(payments.querySelector(".cash-balance-dialog__figures")?.textContent).toBe("$90.00");
    expect(payments.textContent).not.toContain("没有应发现金");
    expect([...payments.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "?",
      "!",
    ]);
    const flag = button("实际发放日期", payments);
    const tooltip = document.getElementById(flag.getAttribute("aria-describedby")!);
    expect(tooltip?.textContent).toBe(
      "往期未结，本期补发原营业日2026-10-02实际发放日期2026-10-06$90.00",
    );
    request.mockResolvedValueOnce([]);
    await click("查看 Morgan 2026-10-02 的记工", payments);
    expect(request).toHaveBeenCalledWith(
      "/stores/store/boards/2026-10-02/members/member-c/work-records",
    );
  });

  it("跨重置日的接手分成逐笔显示实际付款日期和原记工日期", async () => {
    props.board.statistics.cashBalance = {
      ...balance,
      balanceCents: 47700,
      breakdown: {
        openingCents: 50000,
        serviceReceiptsCents: 0,
        giftCardReceiptsCents: 0,
        retainedTipsCents: 0,
        payrollPaidCents: 0,
        handoffPaidCents: 2300,
        workDays: [],
        payments: [
          {
            id: "split",
            kind: "HANDOFF",
            date: "2026-10-06",
            name: "Robin",
            periodStart: "2026-10-04",
            periodEnd: "2026-10-04",
            amountCents: 2300,
          },
        ],
      },
    };
    await render();
    await click("查看现金余额明细", container.querySelector(".board-summary-details")!);
    const payment = document.querySelector(
      '.cash-balance-dialog[open] [aria-label="接手分成实付明细"] li',
    );
    expect(payment?.textContent).toBe("Robin实付日 2026-10-06记工日 2026-10-04-$23.00");
  });
});

describe("独立保存任务", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());
  async function note(value: string) {
    const field = document.querySelector<HTMLTextAreaElement>(".record-editor textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        field,
        value,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  it("慢网允许提交第二笔，乱序完成仍保留正在填写的第三笔", async () => {
    await render();
    let first!: (record: WorkRecord) => void, second!: (record: WorkRecord) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          first = resolve;
        }),
    );
    await click("新增记工");
    await chooseDuration(60);
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          second = resolve;
        }),
    );
    await click("新增记工");
    await click("★高亮标记");
    await chooseDuration(60);
    expect(writes()).toHaveLength(2);
    expect(writes()[0]![1]!.headers).not.toEqual(writes()[1]![1]!.headers);
    expect(document.querySelector(".work-save-count")!.textContent).toContain("正在保存 2 笔");
    await click("新增记工");
    await click("占位");
    const third = document.querySelector(".quick-work-modal");
    await act(async () => second({ ...ordinary, id: "second" }));
    expect(document.querySelector(".quick-work-modal")).toBe(third);
    expect(button("占位").getAttribute("aria-checked")).toBe("true");
    await act(async () => first({ ...ordinary, id: "first" }));
    expect(document.querySelector(".quick-work-modal")).toBe(third);
    expect(button("确认").disabled).toBe(false);
  });
  it.each([true, false])(
    "详细保存新增=%s 立即释放表单，失败恢复完整内容且不打断下一笔",
    async (isNew) => {
      editorRendering.actual = true;
      if (!isNew) props.board.rows[0]!.workRecords = [ordinary];
      await render();
      if (isNew) {
        await click("新增记工");
        await click("详细记工");
      } else
        await act(async () =>
          container
            .querySelector<HTMLButtonElement>(
              '[data-work-record-id="ordinary"] .record-card__open',
            )!
            .click(),
        );
      await click("老客");
      await click("女客");
      await note("上一笔完整备注 / retained note");
      let fail!: (error: unknown) => void;
      request.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      );
      await click("保存");
      expect(document.querySelector(".record-editor")).toBeNull();
      expect(writes()).toHaveLength(1);
      expect(writes()[0]![1]!.body).toMatchObject({
        details: { customerType: "RETURNING", customerGender: "FEMALE" },
      });
      if (!isNew) {
        const actions = [
          ...container.querySelectorAll<HTMLButtonElement>(
            '[data-work-record-id="ordinary"] button',
          ),
        ];
        expect(actions).toHaveLength(2);
        expect(actions.every((action) => action.disabled)).toBe(true);
      }
      await click("新增记工");
      await click("详细记工");
      await note("下一笔还在填写");
      const next = document.querySelector(".record-editor");
      await act(async () =>
        fail(new ApiError(409, { code: "WORK_RECORD_VERSION_CONFLICT", messageZh: "版本冲突" })),
      );
      expect(document.querySelector(".record-editor")).toBe(next);
      await click("恢复填写内容");
      expect(document.querySelector<HTMLTextAreaElement>(".record-editor textarea")!.value).toBe(
        "下一笔还在填写",
      );
      await click("关闭");
      expect(document.querySelector<HTMLTextAreaElement>(".record-editor textarea")!.value).toBe(
        "上一笔完整备注 / retained note",
      );
      expect(button("老客").getAttribute("aria-pressed")).toBe("true");
      expect(button("女客").getAttribute("aria-pressed")).toBe("true");
      expect(document.querySelector(".record-error-toast[role=alert]")!.textContent).toContain(
        "版本冲突",
      );
      expect(writes()).toHaveLength(1);
      request.mockResolvedValueOnce({ ...ordinary, id: "saved", version: 8 });
      await click("保存");
      const original = writes()[0]![1]!.body,
        retry = writes()[1]![1]!.body;
      expect(retry).toEqual(original);
      expect(document.querySelector(".record-editor")).toBeNull();
    },
  );
  it("已保存后同步失败只重读，不再写入", async () => {
    await render();
    request.mockResolvedValueOnce({ ...ordinary, id: "saved" });
    reload.mockRejectedValueOnce(new Error("刷新失败"));
    await click("新增记工");
    await chooseDuration(60);
    expect(document.querySelector(".work-save-results")!.textContent).toContain(
      "记工已保存，同步暂时失败",
    );
    await click("重新同步");
    expect(writes()).toHaveLength(1);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe("新老客标记", () => {
  beforeEach(() => localStorage.clear());

  it("默认不选，可切换和取消；新表单重置，快速转详细继承", async () => {
    await render();
    await click("新增记工");
    expect(document.querySelectorAll('.customer-switch [aria-pressed="true"]')).toHaveLength(0);
    await click("新客");
    await click("新客");
    expect(document.querySelectorAll('.customer-switch [aria-pressed="true"]')).toHaveLength(0);
    await click("老客");
    await click("男客");
    await click("详细记工");
    expect(
      JSON.parse(document.querySelector(".normal-record-editor")!.getAttribute("data-record")!),
    ).toMatchObject({ customerType: "RETURNING", customerGender: "MALE" });
    await click("取消详细记工");
    await click("新增记工");
    expect(document.querySelectorAll('.customer-switch [aria-pressed="true"]')).toHaveLength(0);
  });
  it("快速保存发送选择，失败恢复保留；占位隐藏并且不发送类型", async () => {
    await render();
    await click("新增记工");
    await click("新客");
    await click("女客");
    request.mockRejectedValueOnce(
      new ApiError(400, { code: "VALIDATION_ERROR", messageZh: "保存失败" }),
    );
    await chooseDuration(60);
    expect(writes()[0]![1]!.body).toMatchObject({ customerType: "NEW", customerGender: "FEMALE" });
    await click("恢复填写内容");
    expect(button("新客").getAttribute("aria-pressed")).toBe("true");
    expect(button("女客").getAttribute("aria-pressed")).toBe("true");
    await click("占位");
    expect(document.querySelector(".customer-switch")).toBeNull();
    request.mockResolvedValueOnce(placeholder);
    await click("确认");
    expect(writes()[1]![1]!.body).not.toHaveProperty("customerType");
    expect(writes()[1]![1]!.body).not.toHaveProperty("customerGender");
  });
  it.each([
    { locale: "zh-CN", fields: {}, badges: [], labels: [] },
    {
      locale: "zh-CN",
      fields: { customerType: null, customerGender: null },
      badges: [],
      labels: [],
    },
    { locale: "zh-CN", fields: { customerType: "NEW" }, badges: ["新"], labels: ["新客"] },
    { locale: "zh-CN", fields: { customerGender: "MALE" }, badges: ["男"], labels: ["男客"] },
    {
      locale: "zh-CN",
      fields: { customerType: "RETURNING", customerGender: "FEMALE" },
      badges: ["老", "女"],
      labels: ["老客", "女客"],
    },
    {
      locale: "en-US",
      fields: { customerType: "NEW", customerGender: "FEMALE" },
      badges: ["N", "F"],
      labels: undefined,
    },
  ] as const)(
    "小卡在 $locale 中按已填分类显示 $badges",
    async ({ locale, fields, badges, labels }) => {
      language.locale = locale;
      props.board.rows[0]!.workRecords = [{ ...ordinary, ...fields }];
      await render();
      const card = container.querySelector('[data-work-record-id="ordinary"]')!;
      const group = card.querySelector(".record-customer-badges");
      expect(
        [...card.querySelectorAll(".record-customer-badge")].map((badge) => badge.textContent),
      ).toEqual(badges);
      if (badges.length) {
        expect(group?.previousElementSibling?.className).toBe("record-card__topline");
        expect(group?.nextElementSibling?.className).toBe("record-time");
      } else expect(group).toBeNull();
      if (labels) {
        expect(
          card
            .querySelector(".record-card__open")
            ?.getAttribute("aria-label")
            ?.split(" · ")
            .slice(3),
        ).toEqual(labels);
      }
    },
  );
  it("记工详情中，两组胶囊在布局复测后仍继续滑动", async () => {
    editorRendering.actual = true;
    props.board.rows[0]!.workRecords = [
      { ...ordinary, customerType: "NEW", customerGender: "MALE" },
    ];
    await render();
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-work-record-id="ordinary"] .record-card__open')!
        .click(),
    );
    const editor = document.querySelector(".record-editor--card-detail")!;
    const switches = [...editor.querySelectorAll(".customer-switch")];
    expect(switches).toHaveLength(2);
    let optionWidth = 83.59375;
    const animations = switches.map((track) => {
      vi.spyOn(track, "getBoundingClientRect").mockImplementation(
        () => new DOMRect(0, 0, optionWidth * 2, 44),
      );
      [...track.querySelectorAll("button")].forEach((option, index) => {
        vi.spyOn(option, "getBoundingClientRect").mockImplementation(
          () => new DOMRect(index * optionWidth, 0, optionWidth, 44),
        );
      });
      const capsule = track.querySelector<HTMLElement>(".capsule-switch__indicator")!;
      // The browser can serialize a fractional inline length at lower precision than its DOMRect.
      vi.spyOn(capsule.style, "width", "get").mockImplementation(
        () => `${Number.parseFloat(capsule.style.getPropertyValue("width")).toFixed(3)}px`,
      );
      vi.spyOn(capsule, "getBoundingClientRect").mockImplementation(
        () => new DOMRect(Number.parseFloat(capsule.style.left), 0, optionWidth, 44),
      );
      const cancel = vi.fn();
      const animate = vi.fn((_frames: Keyframe[]) => ({ cancel }));
      Object.defineProperty(capsule, "animate", { value: animate });
      return { animate, cancel };
    });
    const refreshLayout = () => act(async () => window.dispatchEvent(new Event("resize")));
    await refreshLayout();
    await click("老客", editor);
    await click("女客", editor);
    await refreshLayout();
    for (const { animate, cancel } of animations) {
      expect(animate).toHaveBeenCalledOnce();
      const [frames] = animate.mock.calls[0]!;
      expect(frames[0]).toMatchObject({ left: "0px" });
      expect(frames.at(-1)).toMatchObject({ left: `${optionWidth}px` });
      expect(cancel).not.toHaveBeenCalled();
    }
    optionWidth += 12;
    await refreshLayout();
    for (const { cancel } of animations) expect(cancel).toHaveBeenCalledOnce();
  });
  it("详情回显可清空；旧人工结算值不随普通编辑提交", async () => {
    editorRendering.actual = true;
    props.board.rows[0]!.workRecords = [
      {
        ...ordinary,
        customerType: "NEW",
        customerGender: "FEMALE",
        tipSettledManualFlag: true,
        largeFeeSettledManualFlag: true,
      },
    ];
    await render();
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-work-record-id="ordinary"] .record-card__open')!
        .click(),
    );
    expect(button("新客").getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(".record-editor")!.textContent).not.toContain("已人工结算");
    const startTime = document.querySelector('.record-service-fields [aria-label="开始时间"]');
    expect(
      startTime?.nextElementSibling?.querySelectorAll(
        ".customer-switch .capsule-switch__indicator",
      ),
    ).toHaveLength(2);
    expect(button("女客").getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(".record-editor")!.textContent).not.toContain(
      "修改会保留审计记录",
    );
    await click("老客");
    await click("关闭");
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-work-record-id="ordinary"] .record-card__open')!
        .click(),
    );
    expect(button("老客").getAttribute("aria-pressed")).toBe("true");
    await click("老客");
    await click("女客");
    await click("关闭");
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[data-work-record-id="ordinary"] .record-card__open')!
        .click(),
    );
    expect(document.querySelectorAll('.customer-switch [aria-pressed="true"]')).toHaveLength(0);
    request.mockResolvedValueOnce(ordinary);
    await click("保存");
    const body = writes()[0]![1]!.body as { details: Record<string, unknown> };
    expect(body.details.customerType).toBeNull();
    expect(body.details.customerGender).toBeNull();
    expect(body.details).not.toHaveProperty("tipSettledManualFlag");
    expect(body.details).not.toHaveProperty("largeFeeSettledManualFlag");
  });
  it("两面使用服务端计数，可来回翻转并兼容旧快照", async () => {
    const charts = () => [
      ...container.querySelectorAll(".customer-mix-metric .overview-metric__face:not([inert])"),
    ];
    const percentages = (chart: Element) =>
      [...chart.querySelectorAll("dd span:last-child")].map((node) => node.textContent);
    const colors = (chart: Element) =>
      [...chart.querySelectorAll<HTMLElement>("dt i")].map((node) => node.style.backgroundColor);
    await render();
    expect(charts()[0]?.querySelector(".customer-mix-chart__empty")?.textContent).toBe("暂无记工");
    expect(charts()[0]?.querySelector("dd")).toBeNull();
    props.board.statistics.customerTypeCounts = {
      newCount: 1,
      returningCount: 2,
      unmarkedCount: 1,
    };
    props.board.statistics.customerGenderCounts = {
      maleCount: 3,
      femaleCount: 0,
      unmarkedCount: 1,
    };
    await render();
    for (const chart of charts()) {
      expect(percentages(chart)).toEqual(["25.0%", "50.0%", "25.0%"]);
      expect(chart.querySelectorAll("svg path")).toHaveLength(3);
      expect(colors(chart)).toEqual([
        "var(--customer-new)",
        "var(--customer-returning)",
        "var(--customer-unmarked)",
      ]);
    }
    const desktop = container.querySelector(".board-desktop-metrics")!;
    await click("翻转卡片，查看男女客占比", desktop);
    for (const chart of charts()) {
      expect(chart.querySelector(".overview-metric__label")?.textContent).toBe("男女客占比");
      expect(percentages(chart)).toEqual(["75.0%", "0.0%", "25.0%"]);
      expect(colors(chart)).toEqual([
        "var(--customer-male)",
        "var(--customer-female)",
        "var(--customer-unmarked)",
      ]);
    }
    delete props.board.statistics.customerGenderCounts;
    delete props.board.statistics.customerTypeCounts;
    props.board.statistics.recordCount = 3;
    await render();
    expect(percentages(charts()[0]!)).toEqual(["0.0%", "0.0%", "100.0%"]);
    await click("翻转卡片，查看新老客占比", desktop);
    expect(percentages(charts()[0]!)).toEqual(["0.0%", "0.0%", "100.0%"]);
    expect(charts()[0]?.querySelector("svg circle")).not.toBeNull();
  });
});

describe("refresh scope", () => {
  const deliveryReads = () =>
    request.mock.calls.filter(
      ([path, options]) =>
        String(path).endsWith("/closings/2026-10-06/deliveries") && !options?.method,
    ).length;

  it("routes row actions to the board-only reload and keeps closing on the full reload", async () => {
    const boardReload = vi.fn(async () => {});
    props.onBoardChanged = boardReload;
    props.board.rows.push({
      ...props.board.rows[0]!,
      id: "second-row",
      membershipId: "second-employee",
      membership: { ...employee, id: "second-employee", displayName: "Sara" },
    });
    await render();
    await click("下移", container.querySelector(".row-actions")!);
    request.mockResolvedValueOnce({ removed: false });
    await click("隐藏", container.querySelector(".row-actions")!);
    expect(boardReload).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
    request.mockResolvedValueOnce({ isClosed: false, warnings: [] });
    await click("日结");
    expect(reload).toHaveBeenCalledOnce();
    expect(boardReload).toHaveBeenCalledTimes(2);
  });

  it("registers the record merge with the save view", async () => {
    const merge = vi.fn(() => true);
    const saveReload = vi.fn(async () => {});
    props.onRecordSaved = merge;
    props.onSaveReload = saveReload;
    const saved = { ...ordinary, id: "merged", startAt: "2026-10-06T16:00:00.000Z" };
    request.mockImplementation(async (_path, options) =>
      options?.method === "POST"
        ? saved
        : { deliveries: [], batchAllowed: true, batchBlockedReason: null, agent: null },
    );
    await render();
    await click("新增记工");
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>(".duration-picker button")][0]!.click();
    });
    for (let i = 0; i < 10; i++) await act(async () => undefined);
    expect(merge).toHaveBeenCalledWith(saved);
    expect(saveReload).toHaveBeenCalledOnce();
  });

  it("re-reads the closing deliveries on full reads and closing changes, not on every board refresh", async () => {
    await render();
    expect(deliveryReads()).toBe(1);
    props.board = {
      ...props.board,
      rows: props.board.rows.map((row) => ({ ...row, version: row.version + 1 })),
    };
    await render();
    expect(deliveryReads()).toBe(1);
    props.fullReadRevision = 1;
    await render();
    expect(deliveryReads()).toBe(2);
    props.board = { ...props.board, isClosed: true };
    await render();
    expect(deliveryReads()).toBe(3);
  });

  it("marks statistics as syncing while a merged record waits for its read", async () => {
    props.statisticsSyncing = true;
    await render();
    expect(container.querySelector(".board-overview")!.getAttribute("aria-busy")).toBe("true");
    props.statisticsSyncing = false;
    await render();
    expect(container.querySelector(".board-overview")!.hasAttribute("aria-busy")).toBe(false);
  });
});
