import {
  financeDetailsViewSchema,
  financeQuerySchema,
} from "../../../packages/contracts/src/finance.ts";
import { apiJsonResponse, apiResponse, validate, type ApiContext } from "./api-http.mts";
import { financeAnalyticsResult } from "./finance-query-analytics.mts";
import {
  assertFinancePermission,
  financeContext,
  financeReadScope,
} from "./finance-query-context.mts";
import {
  financeCsvBody,
  financeCsvStatements,
  financeDetailsBody,
  financeDetailsStatements,
} from "./finance-query-details.mts";
import { financeSummaryResponse, financeSummaryStatements } from "./finance-query-summary.mts";

type Row = Record<string, unknown>;

async function resolveFinance(context: ApiContext) {
  const { scope, query } = await financeReadScope(context, (input) =>
    validate(financeQuerySchema.safeParse(input)),
  );
  return financeContext(context, scope, query);
}

/** GET /stores/:storeId/finance/summary */
export async function financeSummary(context: ApiContext): Promise<Response> {
  const finance = await resolveFinance(context);
  const results = await context.database.batch<Row>(
    financeSummaryStatements(context.database, finance, new Date().toISOString()),
  );
  assertFinancePermission(results[0]);
  return apiResponse(financeSummaryResponse(finance, results), 200);
}

/** `financeDetailsViewSchema`, with its valid values answered without running zod on the page's every request. */
function detailsView(value: unknown) {
  if (value === undefined) return "full";
  if (value === "compact" || value === "full") return value;
  return validate(financeDetailsViewSchema.safeParse({ view: value })).view;
}

/** GET /stores/:storeId/finance/details; `view=compact` keeps only the fields the details dialog shows. */
export async function financeDetails(context: ApiContext): Promise<Response> {
  // NAS validates the view right after the finance query, before any store or permission check.
  const {
    scope,
    query: { query, view },
  } = await financeReadScope(context, (input) => ({
    query: validate(financeQuerySchema.safeParse(input)),
    view: detailsView(input.view),
  }));
  const finance = financeContext(context, scope, query);
  const results = await context.database.batch<Row>(
    financeDetailsStatements(context.database, finance, view),
  );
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
  const results = await context.database.batch<Row>(
    financeCsvStatements(context.database, finance),
  );
  assertFinancePermission(results[0]);
  return new Response(financeCsvBody(finance, results), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="finance-export.csv"',
    },
  });
}
