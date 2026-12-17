import { financeQuerySchema } from "../../../packages/contracts/src/finance.ts";
import { apiJsonResponse, apiResponse, validate, type ApiContext } from "./api-http.mts";
import { financeAnalyticsResult } from "./finance-query-analytics.mts";
import { assertFinancePermission, financeContext, financeReadScope } from "./finance-query-context.mts";
import { financeCsvBody, financeCsvStatements, financeDetailsBody, financeDetailsStatements } from "./finance-query-details.mts";
import { financeSummaryResponse, financeSummaryStatements } from "./finance-query-summary.mts";

type Row = Record<string, unknown>;

async function resolveFinance(context: ApiContext) {
  const { scope, query } = await financeReadScope(context, input => validate(financeQuerySchema.safeParse(input)));
  return financeContext(context, scope, query);
}

/** GET /stores/:storeId/finance/summary */
export async function financeSummary(context: ApiContext): Promise<Response> {
  const finance = await resolveFinance(context);
  const results = await context.database.batch<Row>(financeSummaryStatements(context.database, finance, new Date().toISOString()));
  assertFinancePermission(results[0]);
  return apiResponse(financeSummaryResponse(finance, results), 200);
}

/** GET /stores/:storeId/finance/details */
export async function financeDetails(context: ApiContext): Promise<Response> {
  const finance = await resolveFinance(context);
  const results = await context.database.batch<Row>(financeDetailsStatements(context.database, finance));
  assertFinancePermission(results[0]);
  return apiJsonResponse(financeDetailsBody(finance, results), 200);
}

/** GET /stores/:storeId/finance/analytics. The response holds no bigint, so it skips the bigint-aware serializer. */
export async function financeAnalytics(context: ApiContext): Promise<Response> {
  return apiJsonResponse(JSON.stringify(await financeAnalyticsResult(context)), 200);
}

/** GET /stores/:storeId/finance/export.csv */
export async function financeExportCsv(context: ApiContext): Promise<Response> {
  const finance = await resolveFinance(context);
  const results = await context.database.batch<Row>(financeCsvStatements(context.database, finance));
  assertFinancePermission(results[0]);
  return new Response(financeCsvBody(finance, results), { status: 200, headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="finance-export.csv"',
  } });
}
