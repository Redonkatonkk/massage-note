import { calendarDateRangeQuerySchema } from "../../../packages/contracts/src/finance.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { calculateRevenue } from "../../../packages/domain/src/finance.ts";
import { hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import { centTotal, readCentTotal } from "./d1-values.mts";
import { activeMembershipRequired, confirmStoreScope, currentStoreScope } from "./store-scope.mts";

export async function currentBusinessDay(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const timezone = context.deviceTime?.timezone ?? scope.timezone;
  const businessDate = businessDateFor({ timezone, startAt: context.deviceTime?.now ?? new Date() });
  return apiResponse({ businessDate, timezone, businessCutoffLocal: scope.businessCutoffLocal, serverTime: new Date() }, 200);
}

export async function openWorkDates(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const { dateFrom, dateTo } = validate(calendarDateRangeQuerySchema.safeParse(readQuery(context.request)));
  const canReadStore = hasStoreCapability(scope.role, "FINANCE_READ_STORE");
  const { database } = context;
  const work = database.prepare(`
    SELECT business_date AS date, ${centTotal("discounted_fee_performance_cents", "fees")}, ${centTotal("gift_card_service_cents", "redemption")}
    FROM work_records WHERE store_id = ? AND business_date BETWEEN ? AND ? AND status <> 'PLACEHOLDER' AND deleted_at IS NULL
    ${canReadStore ? "" : "AND employee_membership_id = ?"} GROUP BY business_date ORDER BY business_date
  `).bind(scope.storeId, dateFrom, dateTo, ...(canReadStore ? [] : [scope.id]));
  const closed = database.prepare(`
    SELECT DISTINCT business_date AS date FROM business_day_closings WHERE store_id = ? AND status = 'CLOSED'
      AND business_date BETWEEN ? AND ? ORDER BY business_date
  `).bind(scope.storeId, dateFrom, dateTo);
  const sales = canReadStore ? [database.prepare(`
    SELECT business_date AS date, ${centTotal("amount_cents", "sales")}
    FROM gift_card_sales WHERE store_id = ? AND business_date BETWEEN ? AND ? AND deleted_at IS NULL GROUP BY business_date
  `).bind(scope.storeId, dateFrom, dateTo)] : [];
  const result = await database.batch<Record<string, unknown> & { date: string }>([confirmStoreScope(database, scope), work, closed, ...sales]);
  if (!result[0]?.results.length) activeMembershipRequired();
  const byDate = new Map(result[1]!.results.map(row => [row.date, { fees: readCentTotal(row, "fees"), redemption: readCentTotal(row, "redemption") }]));
  const salesByDate = new Map((result[3]?.results ?? []).map(row => [row.date, readCentTotal(row, "sales")]));
  const closedSet = new Set(result[2]!.results.map(row => row.date));
  return apiResponse({
    closedDates: [...closedSet].filter(date => canReadStore || byDate.has(date)).map(date => {
      const fees = byDate.get(date)?.fees ?? 0n;
      const revenue = calculateRevenue({ discountedFeePerformanceCents: fees, giftCardSalesAmountCents: salesByDate.get(date) ?? 0n,
        giftCardServiceCents: byDate.get(date)?.redemption ?? 0n });
      return { date, discountedFeePerformanceCents: fees, revenueCents: revenue };
    }),
    dates: [...byDate.keys()].filter(date => !closedSet.has(date)),
  }, 200);
}
