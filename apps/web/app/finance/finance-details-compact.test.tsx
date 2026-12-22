// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  compactFinanceGiftCardSaleFields,
  compactFinanceRecordFields,
} from "@massage-note/contracts";
import type { FinanceCompactDetailsResponse, FinanceDetailsResponse } from "../../lib/types";
import { FinanceDetailsDialog } from "./finance-details-dialog";

vi.mock("../ui/interaction-motion", () => ({ useOverlayExitRef: () => () => {} }));

type FullRecord = FinanceDetailsResponse["records"][number];
type FullSale = FinanceDetailsResponse["giftCardSales"][number];
const at = "2026-12-14T20:15:00.000Z";
const employee = { id: "member", displayName: "Alexandria · 员工", role: "EMPLOYEE" as const };
const snapshot = {
  sourceServiceItemId: "service",
  isCustom: false,
  name: "足疗 60 分钟",
  shortName: "足疗",
  amountCents: 10000,
  durationMinutes: 60,
  commissionBps: 6000,
  commissionSource: "STORE",
  wageCents: 6000,
} as FullRecord["serviceSnapshot"];

function record(id: string, values: Partial<FullRecord>): FullRecord {
  return {
    id,
    employeeMembershipId: employee.id,
    businessDate: "2026-12-14T00:00:00.000Z",
    storeTimezoneSnapshot: "America/New_York",
    businessCutoffSnapshot: "04:00",
    startAt: at,
    endAt: null,
    actualDurationMinutes: 60,
    status: "CONFIRMED",
    mainServiceAmountCents: 10000,
    addonTotalCents: 2000,
    grossFeeBaseCents: 12000,
    discountTotalCents: 1000,
    discountedFeePerformanceCents: 11000,
    cashServiceCents: 4000,
    cardServiceCents: 6000,
    giftCardSerialNumber: null,
    giftCardIsOnline: false,
    giftCardServiceCents: 1000,
    cashTipCents: 500,
    cardTipCents: 800,
    giftCardTipCents: 200,
    totalTipCents: 1500,
    actualServiceCollectedCents: 11000,
    customerTotalPaidCents: 12500,
    paymentDifferenceCents: 0,
    mainServiceWageCents: 6000,
    addonWageCents: 1200,
    totalLargeFeeWageCents: 7200,
    employeeTotalIncomeCents: 8700,
    tipSettledManualFlag: false,
    largeFeeSettledManualFlag: false,
    automaticDiscountSuppressed: false,
    isHighlighted: false,
    isDispatchExcluded: false,
    note: "备注",
    version: 3,
    deletedAt: null,
    serviceSnapshot: snapshot,
    addonSnapshots: [
      {
        sourceAddonItemId: "addon",
        isCustom: false,
        name: "加钟",
        shortName: "加",
        amountCents: 2000,
        durationMinutes: 15,
        commissionBps: 6000,
        commissionSource: "STORE",
        wageCents: 1200,
      },
    ] as FullRecord["addonSnapshots"],
    discountSnapshots: [],
    payment: {
      cashServiceCents: 4000,
      cardServiceCents: 6000,
      giftCardSerialNumber: null,
      giftCardServiceCents: 1000,
      cashTipCents: 500,
      cardTipCents: 800,
      giftCardTipCents: 200,
    },
    employee,
    selectedLargeFeeWageCents: 7200,
    selectedTipCents: 1500,
    selectedEmployeeIncomeCents: 8700,
    hasCashAndNonCashPayment: true,
    ...values,
  };
}

function sale(id: string, values: Partial<FullSale>): FullSale {
  return {
    id,
    businessDate: "2026-12-14T00:00:00.000Z",
    serialNumber: "1002",
    isOnline: false,
    faceValueCents: 20000,
    discountCents: 2000,
    cashCents: 9000,
    cardCents: 9000,
    amountCents: 18000,
    operator: { id: "owner", displayName: "老板", role: "OWNER" },
    ...values,
  };
}

const pick = <T extends object>(value: T, keys: readonly string[]) =>
  Object.fromEntries(keys.map((key) => [key, value[key as keyof T]]));

/** The server's compact view: the same records and sales with only the listed fields (see the Worker and NAS tests). */
function compact(details: FinanceDetailsResponse): FinanceCompactDetailsResponse {
  return {
    filters: details.filters,
    records: details.records.map((item) => ({
      ...pick(item, compactFinanceRecordFields),
      employee: item.employee,
      serviceSnapshot: item.serviceSnapshot && { shortName: item.serviceSnapshot.shortName },
    })) as FinanceCompactDetailsResponse["records"],
    giftCardSales: details.giftCardSales.map((item) => ({
      ...pick(item, compactFinanceGiftCardSaleFields),
      operator: item.operator,
    })) as FinanceCompactDetailsResponse["giftCardSales"],
  };
}

const records = [
  record("highlighted", { isHighlighted: true }),
  record("pending", {
    status: "PENDING_PAYMENT",
    serviceSnapshot: null,
    cashServiceCents: null,
    cardServiceCents: null,
    giftCardServiceCents: null,
    cashTipCents: null,
    cardTipCents: null,
    giftCardTipCents: null,
    customerTotalPaidCents: null,
    hasCashAndNonCashPayment: false,
    payment: null,
  }),
  record("online", {
    giftCardSerialNumber: "lucy88",
    giftCardIsOnline: true,
    giftCardServiceCents: 11000,
    cashServiceCents: 0,
    cardServiceCents: 0,
  }),
  record("card", {
    giftCardSerialNumber: "1002",
    hasCashAndNonCashPayment: false,
    cashServiceCents: 0,
  }),
];
const sales = [
  sale("card", {}),
  sale("online", { isOnline: true, serialNumber: "lucy88", cashCents: 0, cardCents: 18000 }),
];

describe("finance details compact view", () => {
  it("lists only fields that the full view has", () => {
    const full = record("x", {});
    for (const key of compactFinanceRecordFields) expect(full, key).toHaveProperty(key);
    for (const key of compactFinanceGiftCardSaleFields)
      expect(sale("x", {}), key).toHaveProperty(key);
  });

  it("renders the details dialog exactly as the full view does", () => {
    for (const paymentMethod of ["ALL", "CASH", "NON_CASH"] as const)
      for (const [shownRecords, shownSales] of [
        [records, sales],
        [records, []],
        [[], []],
      ] as const) {
        const full: FinanceDetailsResponse = {
          filters: {
            dateFrom: "2026-12-01",
            dateTo: "2026-12-31",
            membershipIds: [],
            paymentMethod,
            amountType: "ALL",
            highlightFilter: "ALL",
          },
          records: [...shownRecords],
          giftCardSales: [...shownSales],
        };
        const render = (details: FinanceCompactDetailsResponse) =>
          renderToStaticMarkup(
            <FinanceDetailsDialog details={details} title="营业额" onClose={() => {}} />,
          );
        const markup = render(full);
        expect(render(compact(full)), `${paymentMethod} ${shownRecords.length}`).toBe(markup);
        if (shownRecords.length)
          for (const text of ["lucy88", "足疗", "待选项目", "混合付款", "★ 高亮"]) {
            if (text !== "混合付款" || paymentMethod !== "ALL") expect(markup).toContain(text);
          }
      }
  });
});
