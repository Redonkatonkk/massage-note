import { expect, it } from "vitest";
import { boardRefreshScope, isWorkRecordChange } from "./realtime-scope";

it("scopes known board events by date but never drops unknown or resync notifications", () => {
  const change = { full: false, changes: [{ entityType: "work_record", businessDate: "2026-09-17T00:00:00Z" }] };
  expect(boardRefreshScope(change, "2026-09-17")).toBe("board");
  expect(boardRefreshScope(change, "2026-09-16")).toBe("none");
  expect(boardRefreshScope({ ...change, full: true }, "2026-09-16")).toBe("full");
  expect(boardRefreshScope({ full: false, changes: [{ entityType: "catalog" }] }, "2026-09-17")).toBe("full");
  expect(boardRefreshScope({ full: false, changes: [{ entityType: "work_record" }] }, "2026-09-17")).toBe("board");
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
    expect(boardRefreshScope({ full: false, changes: [{ entityType, businessDate: "2026-10-12" }] }, "2026-10-13")).toBe("none");
  }
});

it("refreshes a closed balance for earlier changes inside its reset period", () => {
  for (const entityType of ["work_record", "business_day_closing", "daily_cash_settlement"]) {
    const change = { full: false, changes: [{ entityType, businessDate: "2026-11-10" }] };
    expect(boardRefreshScope(change, "2026-11-11", "2026-11-09")).toBe("board");
    expect(boardRefreshScope(change, "2026-11-11", "2026-11-11")).toBe("none");
    expect(boardRefreshScope(change, "2026-11-09", "2026-11-09")).toBe("none");
  }
  for (const entityType of ["store", "gift_card_sale", "store_membership"]) {
    expect(boardRefreshScope({ full: false, changes: [{ entityType, businessDate: "2026-11-10" }] }, "2026-11-11", "2026-11-09")).toBe("full");
  }
});

it("ignores entities the board does not read and keeps the full path for unknown ones", () => {
  expect(boardRefreshScope({ full: false, changes: [{ entityType: "employee_closing_delivery", businessDate: "2026-09-17" }] }, "2026-09-17")).toBe("none");
  expect(boardRefreshScope({ full: false, changes: [{ entityType: "lost_customer" }, { entityType: "work_record", businessDate: "2026-09-17" }] }, "2026-09-17")).toBe("board");
  expect(boardRefreshScope({ full: false, changes: [{ entityType: "work_bot_alias" }, { entityType: "payroll_settlement" }] }, "2026-09-17")).toBe("full");
});
