import { expect, it } from "vitest";
import {
  boardRefreshScope,
  isBoardIndependentChange,
  isWorkRecordChange,
  lostCustomersNeedRefresh,
  manageRefreshScope,
} from "./realtime-scope";

it("scopes known board events by date but never drops unknown or resync notifications", () => {
  const change = {
    full: false,
    changes: [{ entityType: "work_record", businessDate: "2026-09-17T00:00:00Z" }],
  };
  expect(boardRefreshScope(change, "2026-09-17")).toBe("board");
  expect(boardRefreshScope(change, "2026-09-16")).toBe("none");
  expect(boardRefreshScope({ ...change, full: true }, "2026-09-16")).toBe("full");
  expect(
    boardRefreshScope({ full: false, changes: [{ entityType: "catalog" }] }, "2026-09-17"),
  ).toBe("full");
  expect(
    boardRefreshScope({ full: false, changes: [{ entityType: "work_record" }] }, "2026-09-17"),
  ).toBe("board");
  expect(isWorkRecordChange(change)).toBe(true);
  expect(isWorkRecordChange({ ...change, full: true })).toBe(false);
});

it("refreshes later boards after historical attendance changes without refreshing earlier dates or unrelated finances", () => {
  for (const entityType of ["daily_employee_row", "daily_board"]) {
    const change = { full: false, changes: [{ entityType, businessDate: "2026-10-12T00:00:00Z" }] };
    expect(boardRefreshScope(change, "2026-10-13")).toBe("board");
    expect(boardRefreshScope(change, "2026-10-14")).toBe("board");
    expect(boardRefreshScope(change, "2026-10-11")).toBe("none");
  }
  for (const entityType of ["work_record", "daily_cash_settlement", "business_day_closing"]) {
    expect(
      boardRefreshScope(
        { full: false, changes: [{ entityType, businessDate: "2026-10-12" }] },
        "2026-10-13",
      ),
    ).toBe("none");
  }
});

it("refreshes a closed balance for earlier changes inside its reset period", () => {
  for (const entityType of [
    "work_record",
    "business_day_closing",
    "daily_cash_settlement",
    "cash_adjustment",
  ]) {
    const change = { full: false, changes: [{ entityType, businessDate: "2026-11-10" }] };
    expect(boardRefreshScope(change, "2026-11-11", "2026-11-09")).toBe("board");
    expect(boardRefreshScope(change, "2026-11-11", "2026-11-11")).toBe("none");
    expect(boardRefreshScope(change, "2026-11-09", "2026-11-09")).toBe("none");
  }
  for (const entityType of ["store", "store_membership"]) {
    expect(
      boardRefreshScope(
        { full: false, changes: [{ entityType, businessDate: "2026-11-10" }] },
        "2026-11-11",
        "2026-11-09",
      ),
    ).toBe("full");
  }
});

it("ignores entities the board does not read and keeps the full path for unknown ones", () => {
  expect(
    boardRefreshScope(
      {
        full: false,
        changes: [{ entityType: "employee_closing_delivery", businessDate: "2026-09-17" }],
      },
      "2026-09-17",
    ),
  ).toBe("none");
  expect(
    boardRefreshScope(
      {
        full: false,
        changes: [
          { entityType: "lost_customer" },
          { entityType: "work_record", businessDate: "2026-09-17" },
        ],
      },
      "2026-09-17",
    ),
  ).toBe("board");
  expect(
    boardRefreshScope(
      { full: false, changes: [{ entityType: "work_bot_alias" }, { entityType: "catalog_item" }] },
      "2026-09-17",
    ),
  ).toBe("full");
  expect(
    boardRefreshScope({ full: false, changes: [{ entityType: "expense_item" }] }, "2026-09-17"),
  ).toBe("none");
  expect(
    boardRefreshScope(
      { full: false, changes: [{ entityType: "expense_item" }, { entityType: "store" }] },
      "2026-09-17",
    ),
  ).toBe("full");
});

it("reloads only the board for gift-card sales and payroll settlements of any date", () => {
  for (const entityType of ["gift_card_sale", "payroll_settlement"]) {
    for (const businessDate of [null, "2026-09-10", "2026-09-17", "2026-09-20"]) {
      expect(
        boardRefreshScope({ full: false, changes: [{ entityType, businessDate }] }, "2026-09-17"),
      ).toBe("board");
    }
    expect(
      boardRefreshScope(
        {
          full: false,
          changes: [{ entityType }, { entityType: "work_record", businessDate: "2026-09-01" }],
        },
        "2026-09-17",
      ),
    ).toBe("board");
    expect(
      boardRefreshScope(
        { full: false, changes: [{ entityType }, { entityType: "store_membership" }] },
        "2026-09-17",
      ),
    ).toBe("full");
    expect(boardRefreshScope({ full: true, changes: [{ entityType }] }, "2026-09-17")).toBe("full");
  }
});

it("lets finance and closing views skip only changes made entirely of entities they do not read", () => {
  for (const entityType of [
    "employee_closing_delivery",
    "employee_settlement_delivery",
    "dispatch_sms_delivery",
    "employee_settlement_share",
    "store_join_request",
    "work_bot_alias",
    "lost_customer",
    "expense_item",
  ]) {
    expect(
      isBoardIndependentChange({
        full: false,
        changes: [{ entityType, businessDate: "2026-09-17" }],
      }),
    ).toBe(true);
  }
  for (const entityType of [
    "work_record",
    "daily_cash_settlement",
    "business_day_closing",
    "payroll_settlement",
    "gift_card_sale",
    "store",
    "store_membership",
    "something_new",
  ]) {
    expect(isBoardIndependentChange({ full: false, changes: [{ entityType }] })).toBe(false);
    expect(
      isBoardIndependentChange({
        full: false,
        changes: [{ entityType: "employee_closing_delivery" }, { entityType }],
      }),
    ).toBe(false);
  }
  expect(isBoardIndependentChange({ full: true, changes: [] })).toBe(false);
  expect(isBoardIndependentChange({ full: false, changes: [] })).toBe(false);
});

it("re-reads lost customers for their own date, data imports, unknown entities and resyncs", () => {
  const date = "2026-09-17";
  expect(lostCustomersNeedRefresh({ full: true, changes: [] }, date)).toBe(true);
  expect(lostCustomersNeedRefresh({ full: false, changes: [] }, date)).toBe(true);
  expect(
    lostCustomersNeedRefresh(
      {
        full: false,
        changes: [{ entityType: "lost_customer", businessDate: "2026-09-17T00:00:00Z" }],
      },
      date,
    ),
  ).toBe(true);
  expect(
    lostCustomersNeedRefresh(
      { full: false, changes: [{ entityType: "lost_customer", businessDate: null }] },
      date,
    ),
  ).toBe(true);
  expect(
    lostCustomersNeedRefresh(
      { full: false, changes: [{ entityType: "lost_customer", businessDate: "2026-09-16" }] },
      date,
    ),
  ).toBe(false);
  expect(lostCustomersNeedRefresh({ full: false, changes: [{ entityType: "store" }] }, date)).toBe(
    true,
  );
  expect(
    lostCustomersNeedRefresh({ full: false, changes: [{ entityType: "something_new" }] }, date),
  ).toBe(true);
  for (const entityType of [
    "work_record",
    "shift",
    "daily_board",
    "business_day_closing",
    "gift_card_sale",
    "payroll_settlement",
    "expense_item",
    "employee_closing_delivery",
    "service_item",
    "store_membership",
    "work_bot_member_binding",
  ]) {
    expect(
      lostCustomersNeedRefresh(
        { full: false, changes: [{ entityType, businessDate: date }] },
        date,
      ),
    ).toBe(false);
    expect(
      lostCustomersNeedRefresh(
        {
          full: false,
          changes: [
            { entityType, businessDate: date },
            { entityType: "lost_customer", businessDate: date },
          ],
        },
        date,
      ),
    ).toBe(true);
  }
});

it("maps manage-page changes to the reads that show them and keeps the full load for store-wide or unknown ones", () => {
  const sections = (...entityTypes: string[]) => {
    const scope = manageRefreshScope({
      full: false,
      changes: entityTypes.map((entityType) => ({ entityType })),
    });
    return scope === "all" ? scope : [...scope].sort();
  };
  expect(manageRefreshScope({ full: true, changes: [] })).toBe("all");
  expect(manageRefreshScope({ full: false, changes: [] })).toBe("all");
  expect(sections("store")).toBe("all");
  expect(sections("something_new")).toBe("all");
  expect(sections("toString")).toBe("all");
  expect(sections("work_record", "store")).toBe("all");
  expect(sections("work_record")).toEqual(["deletedRecords", "workBot"]);
  expect(sections("gift_card_sale")).toEqual(["deletedGiftCardSales"]);
  expect(sections("service_item")).toEqual(["catalog", "workBot"]);
  expect(sections("addon_item", "discount_item")).toEqual(["catalog"]);
  expect(sections("work_bot_alias", "work_bot_group_binding", "work_bot_member_binding")).toEqual([
    "workBot",
  ]);
  expect(sections("store_membership")).toEqual([
    "joinRequests",
    "me",
    "members",
    "store",
    "workBot",
  ]);
  expect(sections("store_join_request")).toEqual(["joinRequests", "members", "store"]);
  expect(
    sections(
      "shift",
      "daily_board",
      "daily_cash_settlement",
      "business_day_closing",
      "expense_item",
      "payroll_settlement",
      "lost_customer",
      "employee_closing_delivery",
      "employee_settlement_share",
    ),
  ).toEqual([]);
});
