// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "../lib/api";
import type { GiftCardSale, StoreMember, WorkRecord } from "../lib/types";
import { GiftCardSales } from "./gift-card-sales";
import { RecordEditor } from "./record-editor";
import { GiftCardLedger } from "./finance/gift-card-ledger";
import { GiftCardIdentityField } from "./gift-card-identity-field";

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  apiRequest: vi.fn(),
}));
const request = vi.mocked(apiRequest);
const member: StoreMember = {
  id: "member",
  displayName: "店主",
  role: "OWNER",
  status: "ACTIVE",
  isServiceProvider: true,
  employmentType: "PART_TIME",
  defaultCommissionBps: null,
  closingDeliveryEnabled: false,
  closingDeliveryPhoneE164: null,
  closingImageLocale: null,
  deletedAt: null,
  version: 1,
};
const sale: GiftCardSale = {
  id: "sale",
  businessDate: "2026-10-15",
  serialNumber: "001001",
  isOnline: true,
  faceValueCents: 10000,
  discountThresholdCents: 0,
  discountRateBps: 0,
  discountCents: 0,
  cashCents: 10000,
  cardCents: 0,
  amountCents: 10000,
  operatorMembershipId: member.id,
  operator: member,
  version: 1,
  deletedAt: null,
  deletedBy: null,
  deleteReason: null,
  createdAt: "2026-10-15T16:00:00Z",
  updatedAt: "2026-10-15T16:00:00Z",
};
const record: WorkRecord = {
  id: "record",
  employeeMembershipId: member.id,
  businessDate: "2026-10-15",
  storeTimezoneSnapshot: "America/New_York",
  businessCutoffSnapshot: "04:00",
  startAt: "2026-10-15T14:00:00Z",
  endAt: "2026-10-15T15:00:00Z",
  actualDurationMinutes: 60,
  status: "CONFIRMED",
  mainServiceAmountCents: 10000,
  addonTotalCents: 0,
  grossFeeBaseCents: 10000,
  discountTotalCents: 0,
  discountedFeePerformanceCents: 10000,
  cashServiceCents: 0,
  cardServiceCents: 0,
  giftCardSerialNumber: "001001",
  giftCardIsOnline: true,
  giftCardServiceCents: 10000,
  cashTipCents: 0,
  cardTipCents: 0,
  giftCardTipCents: 0,
  totalTipCents: 0,
  actualServiceCollectedCents: 10000,
  customerTotalPaidCents: 10000,
  paymentDifferenceCents: 0,
  mainServiceWageCents: 6000,
  addonWageCents: 0,
  totalLargeFeeWageCents: 6000,
  employeeTotalIncomeCents: 6000,
  tipSettledManualFlag: false,
  largeFeeSettledManualFlag: false,
  automaticDiscountSuppressed: false,
  isHighlighted: false,
  isDispatchExcluded: false,
  note: "",
  version: 1,
  deletedAt: null,
  serviceSnapshot: {
    isCustom: true,
    sourceServiceItemId: null,
    name: "按摩",
    shortName: "按摩",
    amountCents: 10000,
    durationMinutes: 60,
    commissionBps: 6000,
    commissionSource: "store_global",
    wageCents: 6000,
  },
  addonSnapshots: [],
  discountSnapshots: [],
  payment: null,
};
const settings = {
  giftCardAutoDiscountEnabled: false,
  giftCardAutoDiscountThresholdCents: 0,
  giftCardAutoDiscountBps: 0,
};
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const stackInput = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => stackInput);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  request.mockReset();
  request.mockResolvedValue(sale);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function click(text: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent === text,
  );
  if (!button) throw new Error(`Missing button ${text}`);
  await act(async () => button.click());
}
async function fill(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function input(label: string) {
  const byAria = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (byAria) return byAria;
  const node = [...document.querySelectorAll("label")].find((node) => node.textContent === label);
  if (!node) throw new Error(`Missing label ${label}`);
  return (
    node.htmlFor ? document.getElementById(node.htmlFor) : node.querySelector("input")
  ) as HTMLInputElement;
}
const salesForm = (sales: GiftCardSale[] = [], canEdit = true) => (
  <GiftCardSales
    storeId="store"
    businessDate="2026-10-15"
    sales={sales}
    nextSerialNumber="1001"
    discountSettings={settings}
    members={[member]}
    defaultOperatorMembershipId={member.id}
    canEdit={canEdit}
    onReload={async () => {}}
  />
);
const editor = (value = record) => (
  <RecordEditor
    storeId="store"
    timezone="America/New_York"
    businessDate="2026-10-15"
    autoDiscountSettings={{
      mondayThursdayAutoDiscountEnabled: false,
      mondayThursdayAutoDiscountThresholdCents: 0,
      mondayThursdayAutoDiscountAmountCents: 0,
    }}
    record={value}
    catalog={{ serviceItems: [], addonItems: [], discountItems: [] }}
    members={[member]}
    canManage
    isClosed={false}
    onSaved={() => {}}
    onClose={() => {}}
    onChanged={async () => {}}
  />
);

it("卖卡统一输入，不切换模式，用户名保留前导零", async () => {
  await act(async () => root.render(salesForm()));
  await click("＋记录卖卡");
  expect(input("礼物卡序列号或用户名").value).toBe("1001");
  expect(
    [...container.querySelectorAll("button")].some((node) => node.textContent === "网上卖卡"),
  ).toBe(false);
  await fill(input("礼物卡序列号或用户名"), "001001");
  await fill(input("礼物卡总金额（美元）"), "100");
  await fill(input("现金付款（美元）"), "100");
  await click("保存卖卡记录");
  expect(request).toHaveBeenCalledWith(
    "/stores/store/gift-card-sales",
    expect.objectContaining({ body: expect.objectContaining({ serialNumber: "001001" }) }),
  );
  expect(request.mock.calls[0]![1]!.body).not.toHaveProperty("isOnline");
});

it("默认建议序列号仍交由后端并发分配", async () => {
  await act(async () => root.render(salesForm()));
  await click("＋记录卖卡");
  await fill(input("礼物卡总金额（美元）"), "100");
  await fill(input("现金付款（美元）"), "100");
  await click("保存卖卡记录");
  expect(request.mock.calls[0]![1]!.body).not.toHaveProperty("serialNumber");
});

it("编辑卖卡统一输入，空标识不提交", async () => {
  await act(async () => root.render(salesForm([sale])));
  await act(async () =>
    container.querySelector<HTMLButtonElement>(".gift-card-sale-card")!.click(),
  );
  expect(input("礼物卡序列号或用户名").value).toBe("001001");
  await fill(input("礼物卡序列号或用户名"), " ");
  await click("保存卖卡记录");
  expect(request).not.toHaveBeenCalled();
  expect(container.textContent).toContain("请填写礼物卡序列号或用户名");
});

it("stacks gift card sales and keeps read-only records keyboard reachable", async () => {
  const stackInput = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal("matchMedia", () => stackInput);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(156);
  const sales = [sale, { ...sale, id: "second" }, { ...sale, id: "third" }];

  await act(async () => root.render(salesForm(sales, false)));

  const track = container.querySelector<HTMLElement>(".record-track")!;
  expect(track.hasAttribute("data-record-stack")).toBe(true);
  expect(track.style.getPropertyValue("--record-stack-inset")).toBe("-54px");
  expect(track.querySelector(".add-record")).toBeNull();
  const card = track.querySelector<HTMLButtonElement>(".gift-card-sale-card")!;
  expect(card.getAttribute("aria-disabled")).toBe("true");
  card.focus();
  expect(document.activeElement).toBe(card);
  await act(async () => card.click());
  expect(container.querySelector('[role="dialog"]')).toBeNull();

  await act(async () => {
    stackInput.matches = false;
    stackInput.dispatchEvent(new Event("change"));
  });
  expect(track.hasAttribute("data-record-stack")).toBe(false);
});

it.each(["0012", "123", "10000", "000000999", "alice"])(
  "礼卡付款直接输入 %s，不提交手动类型",
  async (identifier) => {
    await act(async () => root.render(editor()));
    expect(input("礼物卡序列号或用户名").value).toBe("001001");
    expect(
      [...container.querySelectorAll("button")].some((node) => node.textContent === "使用用户名"),
    ).toBe(false);
    await fill(input("礼物卡序列号或用户名"), identifier);
    await click("保存");
    expect(request).toHaveBeenCalledWith(
      "/stores/store/work-records/record/save",
      expect.objectContaining({
        body: expect.objectContaining({
          payment: expect.objectContaining({
            giftCardSerialNumber: identifier,
            giftCardServiceCents: 10000,
          }),
        }),
      }),
    );
    expect((request.mock.calls[0]![1]!.body as { payment: object }).payment).not.toHaveProperty(
      "giftCardIsOnline",
    );
  },
);

it("取消礼卡付款会清除用户名付款标记", async () => {
  await act(async () => root.render(editor()));
  const toggle = [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find(
    (node) => node.parentElement?.textContent?.includes("使用礼物卡付款"),
  )!;
  await act(async () => toggle.click());
  await fill(input("现金大费（美元）"), "100");
  await click("保存");
  const body = request.mock.calls[0]![1]!.body as { payment: object };
  expect(body.payment).toMatchObject({ giftCardServiceCents: 0, giftCardTipCents: 0 });
  expect(body.payment).not.toHaveProperty("giftCardIsOnline", true);
});

it("重新打开草稿保留输入，旧手动类型不干扰自动识别", async () => {
  await act(async () => root.render(editor()));
  await fill(input("礼物卡序列号或用户名"), "0012");
  await act(async () => root.render(null));
  await act(async () => root.render(editor()));
  expect(input("礼物卡序列号或用户名").value).toBe("0012");
  await click("保存");
  expect((request.mock.calls[0]![1]!.body as { payment: object }).payment).toMatchObject({
    giftCardSerialNumber: "0012",
  });
});

it("台账把重复购买归为用户名一组，使用金额只合计一次且与同号实体卡分开", () => {
  const usage = {
    id: "use",
    businessDate: "2026-10-14",
    startAt: "2026-10-15T16:00:00Z",
    usedAt: "2026-10-15T17:42:59Z",
    storeTimezoneSnapshot: "America/New_York",
    serviceShortName: "旧版项目名称",
    employee: member,
    serviceCents: 1000,
    tipCents: 0,
    amountCents: 1000,
  };
  const markup = renderToStaticMarkup(
    <GiftCardLedger
      ledger={{
        nextSerialNumber: "1002",
        sales: [
          {
            ...sale,
            id: "physical",
            isOnline: false,
            usageRecords: [
              { ...usage, id: "old-use", usedAt: null, amountCents: 0, serviceCents: 0 },
            ],
          },
          { ...sale, usageRecords: [] },
          { ...sale, id: "repeat", usageRecords: [] },
        ],
        legacyUsages: [],
        onlineAccounts: [
          { username: "001001", sales: [sale, { ...sale, id: "repeat" }], usageRecords: [usage] },
          { username: "unknown", sales: [], usageRecords: [] },
        ],
      }}
    />,
  );
  const dom = document.createElement("div");
  dom.innerHTML = markup;
  expect(dom.querySelectorAll(".gift-card-ledger__summary article strong")[2]!.textContent).toBe(
    "$10.00",
  );
  expect(dom.textContent).toContain("2 次购买");
  expect(dom.textContent).toContain("用户名 unknown");
  const table = dom.querySelector(".gift-card-ledger__table")!;
  expect(dom.querySelectorAll("table")).toHaveLength(1);
  expect(
    [...table.querySelectorAll("tbody")].map((group) => group.getAttribute("aria-label")),
  ).toEqual(["实体卡", "网上卖卡"]);
  expect(table.querySelectorAll('tbody[aria-label="实体卡"] tr')).toHaveLength(2);
  const online = table.querySelector('tbody[aria-label="网上卖卡"]')!;
  expect(online.querySelectorAll("tr")).toHaveLength(4);
  expect(online.querySelector(".gift-card-ledger__account")?.getAttribute("rowspan")).toBe("2");
  expect(online.querySelectorAll(".gift-card-ledger__usage-list article")).toHaveLength(1);
  expect(online.querySelector("time")?.textContent).toBe("2026-10-15 13:42");
  expect(online.querySelector("time")?.dateTime).toBe(usage.usedAt);
  expect(dom.querySelector(".mobile-data-view time")?.textContent).toBe("2026-10-15 13:42");
  expect(dom.textContent).toContain("付款时间未记录");
  expect(dom.textContent).not.toContain("旧版项目名称");
  expect(online.textContent).toContain("用户名 unknown未登记销售");
  expect(dom.querySelectorAll(".mobile-data-view .mobile-data-card")).toHaveLength(3);
});

it("台账各列可双向排序，网上购买保持分组，手机与桌面共用顺序", async () => {
  const usages = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `use-${index}`,
      businessDate: "2026-12-04",
      startAt: "2026-12-04T16:00:00Z",
      usedAt: null,
      storeTimezoneSnapshot: "America/New_York",
      employee: member,
      serviceCents: 100,
      tipCents: 0,
      amountCents: 100,
    }));
  const sales = [
    {
      ...sale,
      id: "sale-1010",
      isOnline: false,
      serialNumber: "1010",
      businessDate: "2026-12-03",
      amountCents: 4000,
      cashCents: 0,
      cardCents: 4000,
      operator: { ...member, displayName: "Amy" },
      usageRecords: usages(2),
    },
    {
      ...sale,
      id: "sale-1002",
      isOnline: false,
      serialNumber: "1002",
      businessDate: "2026-12-01",
      faceValueCents: 900,
      discountCents: 200,
      amountCents: 700,
      cashCents: 700,
      operator: { ...member, displayName: "Zoe" },
      usageRecords: [],
    },
    {
      ...sale,
      id: "sale-2000",
      isOnline: false,
      serialNumber: "2000",
      businessDate: "2026-12-02",
      faceValueCents: 5000,
      discountCents: 100,
      amountCents: 4900,
      cashCents: 1900,
      cardCents: 3000,
      operator: { ...member, displayName: "Bob" },
      usageRecords: usages(1),
    },
  ];
  await act(async () => {
    root.render(
      <GiftCardLedger
        ledger={{
          nextSerialNumber: "2001",
          sales,
          legacyUsages: [{ serialNumber: "1001", usageRecords: usages(3) }],
          onlineAccounts: [
            {
              username: "Alex",
              sales: [
                { ...sale, id: "alex-2", businessDate: "2026-12-03" },
                { ...sale, id: "alex-1", businessDate: "2026-12-02" },
              ],
              usageRecords: usages(1),
            },
            { username: "Unknown", sales: [], usageRecords: [] },
            {
              username: "Bea",
              sales: [{ ...sale, id: "bea", businessDate: "2026-12-04" }],
              usageRecords: [],
            },
          ],
        }}
      />,
    );
  });

  const physicalRows = () =>
    Array.from(
      document.querySelectorAll('tbody[aria-label="实体卡"] .gift-card-ledger__serial'),
      (cell) => cell.textContent,
    );
  const online = document.querySelector('tbody[aria-label="网上卖卡"]')!;
  const onlineRows = () =>
    Array.from(online.querySelectorAll(".gift-card-ledger__serial"), (cell) => cell.textContent);
  const onlineDates = () =>
    Array.from(online.querySelectorAll(".gift-card-ledger__sale-date"), (cell) => cell.textContent);
  const pressHeader = async (label: string, direction: string) => {
    const button = Array.from(document.querySelectorAll("thead button")).find(
      (element): element is HTMLButtonElement => element.textContent === label,
    )!;
    await act(async () => button.click());
    expect([...document.querySelectorAll("thead th[aria-sort]")]).toEqual([button.parentElement]);
    expect(button.parentElement?.getAttribute("aria-sort")).toBe(direction);
  };

  expect(physicalRows()).toEqual(["1001", "1002", "1010", "2000"]);
  await pressHeader("序列号 / 用户名", "descending");
  expect(physicalRows()).toEqual(["2000", "1010", "1002", "1001"]);
  await pressHeader("序列号 / 用户名", "ascending");
  expect(physicalRows()).toEqual(["1001", "1002", "1010", "2000"]);

  await pressHeader("售出日", "descending");
  expect(physicalRows()).toEqual(["1010", "2000", "1002", "1001"]);
  expect(onlineRows()).toEqual(["用户名 Bea", "用户名 Alex", "用户名 Unknown"]);
  expect(onlineDates()).toEqual(["2026-12-04", "2026-12-03", "2026-12-02"]);
  await pressHeader("售出日", "ascending");
  expect(physicalRows()).toEqual(["1002", "2000", "1010", "1001"]);
  expect(onlineRows()).toEqual(["用户名 Alex", "用户名 Bea", "用户名 Unknown"]);
  expect(onlineDates()).toEqual(["2026-12-02", "2026-12-03", "2026-12-04"]);
  expect(online.querySelector(".gift-card-ledger__account")?.getAttribute("rowspan")).toBe("2");

  for (const [label, ascending] of [
    ["礼物卡面值", ["1002", "2000", "1010"]],
    ["折扣", ["1010", "2000", "1002"]],
    ["实际收款", ["1002", "1010", "2000"]],
    ["售出人", ["1010", "2000", "1002"]],
    ["付款方式", ["1002", "1010", "2000"]],
  ] as const) {
    await pressHeader(label, "ascending");
    expect(physicalRows()).toEqual([...ascending, "1001"]);
    await pressHeader(label, "descending");
    expect(physicalRows()).toEqual([...Array.from(ascending).reverse(), "1001"]);
  }

  const mobileSort = document.querySelector<HTMLSelectElement>(
    ".gift-card-ledger__mobile-sort select",
  )!;
  await act(async () => {
    mobileSort.value = "usage";
    mobileSort.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(document.querySelector("thead th[aria-sort]")?.textContent).toBe("使用记录");
  expect(physicalRows()).toEqual(["1002", "2000", "1010", "1001"]);
  await act(async () =>
    document.querySelector<HTMLButtonElement>('button[aria-label="升序"]')!.click(),
  );
  expect(physicalRows()).toEqual(["1001", "1010", "2000", "1002"]);
  expect(
    Array.from(
      document.querySelectorAll('.gift-card-ledger__mobile-section[aria-label="实体卡"] li h3'),
      (heading) => heading.textContent,
    ),
  ).toEqual(["礼物卡 1001", "礼物卡 1010", "礼物卡 2000", "礼物卡 1002"]);
});

it("统一标识输入在手机样式中可换行，保持文本输入与触控高度", async () => {
  const checkerPath = pathToFileURL(
    resolve(process.cwd(), "../../scripts/check-mobile-ui.mjs"),
  ).href;
  const { stylesAtWidth, rootStyleFiles } = await import(/* @vite-ignore */ checkerPath);
  const sources = await Promise.all(
    rootStyleFiles.map(async (name: string) => ({
      name,
      css: await readFile(resolve(process.cwd(), "app", name), "utf8"),
    })),
  );
  const field = <GiftCardIdentityField value={"001001".repeat(20)} onChange={() => {}} />;
  const markup = renderToStaticMarkup(
    <section className="quick-modal gift-card-sale-modal">
      <div className="gift-card-sale-form">{field}</div>
    </section>,
  );
  for (const width of [320, 390, 600, 760, 1200]) {
    const dom = new JSDOM(`<style>${stylesAtWidth(sources, width)}</style>${markup}`);
    const doc = dom.window.document;
    const style = (selector: string) => dom.window.getComputedStyle(doc.querySelector(selector)!);
    expect(style(".gift-card-identity-field__controls").flexWrap).toBe("wrap");
    expect(parseFloat(style("input").minWidth)).toBe(0);
    expect(parseFloat(style("input").minHeight)).toBeGreaterThanOrEqual(44);
    expect(doc.querySelector("button")).toBeNull();
    expect(doc.querySelector("input")!.type).toBe("text");
    dom.window.close();
  }
});
