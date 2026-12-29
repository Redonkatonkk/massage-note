import { calendarDateRangeQuerySchema } from "../../../packages/contracts/src/finance.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { calculateRevenue } from "../../../packages/domain/src/finance.ts";
import { hasStoreCapability, type StoreRole } from "../../../packages/domain/src/permission.ts";
import { apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import { centTotal, readCentTotal } from "./d1-values.mts";
import {
  currentStoreScope,
  readInStoreScope,
  storeRevisionHeaders,
  type StoreScope,
} from "./store-scope.mts";

// One D1 round trip after the session check: the account and membership with the store's realtime revision
// (`X-Massage-Store-Revision`). The work bot keeps its single scope statement and sends no revision.
export async function currentBusinessDay(context: ApiContext) {
  let scope: StoreScope;
  let revision: number | undefined;
  if (context.trustedWorkBot) scope = await currentStoreScope(context);
  else ({ scope, revision } = await readInStoreScope(context, { revision: true }, () => []));
  const timezone = context.deviceTime?.timezone ?? scope.timezone;
  const businessDate = businessDateFor({
    timezone,
    startAt: context.deviceTime?.now ?? new Date(),
  });
  return apiResponse(
    {
      businessDate,
      timezone,
      businessCutoffLocal: scope.businessCutoffLocal,
      serverTime: new Date(),
    },
    200,
    storeRevisionHeaders(revision),
  );
}

const storeReaders = (
  ["OWNER", "MANAGER", "EMPLOYEE"] as const satisfies readonly StoreRole[]
).filter((role) => hasStoreCapability(role, "FINANCE_READ_STORE"));
const readerRoles = storeReaders.map(() => "?").join(", ");

// One D1 round trip after the session check (NAS order: scope, then the query string). The role is known only after
// the batch, so the work totals are read both store-wide and for the member's own records; each statement resolves the
// member's membership in the same snapshot and reads rows only for the role it serves (the other one seeks NULL and
// reads nothing), and the route picks the one that matches the scope's role.
export async function openWorkDates(context: ApiContext) {
  const { database } = context;
  const configuredStore = context.env?.OWNER_INCOME_CALENDAR_STORE_ID;
  const {
    scope,
    results: [storeWork, ownWork, closed, sales, ownerWork],
  } = await readInStoreScope(
    context,
    { input: () => validate(calendarDateRangeQuerySchema.safeParse(readQuery(context.request))) },
    ({ storeId, membership }, { dateFrom, dateTo }) => {
      const work = (filter: string) => `
        SELECT business_date AS date, ${centTotal("discounted_fee_performance_cents", "fees")}, ${centTotal("gift_card_service_cents", "redemption")}
        FROM work_records WHERE ${filter} AND business_date BETWEEN ? AND ? AND status <> 'PLACEHOLDER' AND deleted_at IS NULL
        GROUP BY business_date ORDER BY business_date`;
      const readerStore = `(SELECT me.store_id FROM (${membership.sql}) me WHERE me.role IN (${readerRoles}))`;
      const reads = [
        database
          .prepare(work(`store_id = ${readerStore}`))
          .bind(...membership.args, ...storeReaders, dateFrom, dateTo),
        database
          .prepare(
            work(
              `store_id = ? AND employee_membership_id = (SELECT me.id FROM (${membership.sql}) me WHERE me.role NOT IN (${readerRoles}))`,
            ),
          )
          .bind(storeId, ...membership.args, ...storeReaders, dateFrom, dateTo),
        database
          .prepare(
            `
          SELECT DISTINCT business_date AS date FROM business_day_closings WHERE store_id = ? AND status = 'CLOSED'
            AND business_date BETWEEN ? AND ? ORDER BY business_date
        `,
          )
          .bind(storeId, dateFrom, dateTo),
        database
          .prepare(
            `
          SELECT business_date AS date, ${centTotal("amount_cents", "sales")}
          FROM gift_card_sales WHERE store_id = ${readerStore} AND business_date BETWEEN ? AND ? AND deleted_at IS NULL GROUP BY business_date
        `,
          )
          .bind(...membership.args, ...storeReaders, dateFrom, dateTo),
      ];
      if (typeof configuredStore === "string" && storeId === configuredStore.trim().toLowerCase()) {
        reads.push(
          database
            .prepare(
              `
              SELECT business_date AS date,
                ${centTotal("(total_large_fee_wage_cents + COALESCE(total_tip_cents, 0))", "income")}
              FROM work_records
              WHERE store_id = ${readerStore}
                AND employee_membership_id = (SELECT owner_membership_id FROM stores WHERE id = ?)
                AND business_date BETWEEN ? AND ? AND status <> 'PLACEHOLDER' AND deleted_at IS NULL
              GROUP BY business_date`,
            )
            .bind(...membership.args, ...storeReaders, storeId, dateFrom, dateTo),
        );
      }
      return reads;
    },
  );
  const canReadStore = hasStoreCapability(scope.role, "FINANCE_READ_STORE");
  const workRows = (canReadStore ? storeWork : ownWork)!.results as (Record<string, unknown> & {
    date: string;
  })[];
  const byDate = new Map(
    workRows.map((row) => [
      row.date,
      { fees: readCentTotal(row, "fees"), redemption: readCentTotal(row, "redemption") },
    ]),
  );
  const salesByDate = new Map(
    canReadStore
      ? sales!.results.map((row) => [row.date as string, readCentTotal(row, "sales")])
      : [],
  );
  const ownerIncomeByDate =
    canReadStore && ownerWork
      ? new Map(ownerWork.results.map((row) => [row.date as string, readCentTotal(row, "income")]))
      : undefined;
  const closedSet = new Set(closed!.results.map((row) => row.date as string));
  return apiResponse(
    {
      closedDates: [...closedSet]
        .filter((date) => canReadStore || byDate.has(date))
        .map((date) => {
          const fees = byDate.get(date)?.fees ?? 0n;
          const revenue = calculateRevenue({
            discountedFeePerformanceCents: fees,
            giftCardSalesAmountCents: salesByDate.get(date) ?? 0n,
            giftCardServiceCents: byDate.get(date)?.redemption ?? 0n,
          });
          return {
            date,
            discountedFeePerformanceCents: fees,
            revenueCents: revenue,
            ...(ownerIncomeByDate ? { ownerIncomeCents: ownerIncomeByDate.get(date) ?? 0n } : {}),
          };
        }),
      dates: [...byDate.keys()].filter((date) => !closedSet.has(date)),
    },
    200,
  );
}
