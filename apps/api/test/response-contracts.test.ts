import { expectTypeOf, it } from "vitest";
import type * as Api from "@massage-note/contracts";
import type { StoreRole } from "@massage-note/domain";
import type { BoardsService } from "../src/boards/boards.service.js";
import type { CashSettlementsService } from "../src/finance/cash-settlements.service.js";
import type { ClosingsService } from "../src/finance/closings.service.js";
import type { EmployeeSettlementPaymentsService } from "../src/finance/employee-settlement-payments.service.js";
import type { FinanceQueriesService } from "../src/finance/finance-queries.service.js";
import type { GiftCardsService } from "../src/gift-cards/gift-cards.service.js";

// Mirror the global JsonSafeInterceptor, including dates nested in arrays.
type Wire<T> = T extends Date
  ? string
  : T extends bigint
    ? number
    : T extends { toJSON(): infer U }
      ? Wire<U>
      : T extends object
        ? { [K in keyof T]: Wire<T[K]> }
        : T;
type ResponseOf<F extends (...args: never[]) => unknown> = Wire<Awaited<ReturnType<F>>>;

type Matches<Contract, Actual extends Contract> = Actual;
export type CheckedResponses = [
  Matches<Api.CurrentBusinessDay, ResponseOf<BoardsService["currentBusinessDay"]>>,
  Matches<Api.BoardResponse, ResponseOf<BoardsService["getBoard"]>>,
  Matches<Api.CashSettlementResponse, ResponseOf<CashSettlementsService["list"]>>,
  Matches<Api.ClosingPreview, ResponseOf<ClosingsService["preview"]>>,
  Matches<Api.EmployeeClosingPreview, ResponseOf<ClosingsService["previewMember"]>>,
  Matches<
    Api.EmployeeSettlementCalendar,
    ResponseOf<EmployeeSettlementPaymentsService["calendar"]>
  >,
  Matches<Api.EmployeeSettlementPreview, ResponseOf<EmployeeSettlementPaymentsService["preview"]>>,
  Matches<Api.FinanceSummaryResponse, ResponseOf<FinanceQueriesService["summary"]>>,
  Matches<Api.FinanceDetailsResponse, ResponseOf<FinanceQueriesService["details"]>>,
  Matches<Api.FinanceCompactDetailsResponse, ResponseOf<FinanceQueriesService["compactDetails"]>>,
  Matches<Api.GiftCardLedgerResponse, ResponseOf<GiftCardsService["list"]>>,
];

it("matches shared and domain roles", () => {
  expectTypeOf<StoreRole>().toEqualTypeOf<Api.StoreRole>();
});
