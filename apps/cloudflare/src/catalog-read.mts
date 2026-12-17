import { catalogListQuerySchema } from "../../../packages/contracts/src/catalog.ts";
import { apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import { camelize, moneyProjection, restoreMoneyColumns } from "./d1-values.mts";
import { activeMembershipRequired, confirmStoreScope, currentStoreScope } from "./store-scope.mts";

export function serializeCatalogFields(row: Record<string, unknown>) {
  const result = restoreMoneyColumns(row);
  if (Object.hasOwn(result, "is_enabled")) result.is_enabled = Boolean(result.is_enabled);
  return camelize(result);
}

export async function listCatalog(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const { includeDeleted } = validate(catalogListQuerySchema.safeParse(readQuery(context.request)));
  const { database } = context;
  const onlyActive = includeDeleted ? "" : "AND i.deleted_at IS NULL";
  const order = "ORDER BY i.deleted_at ASC NULLS LAST, i.position, i.id";
  const result = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    database.prepare(`SELECT i.*, ${moneyProjection("i", ["price_cents"])} FROM service_items i WHERE i.store_id = ? ${onlyActive} ${order}`).bind(scope.storeId),
    database.prepare(`SELECT p.*, ${moneyProjection("p", ["price_cents", "automatic_discount_amount_cents"])}
      FROM service_item_price_options p JOIN service_items i ON i.id = p.service_item_id WHERE i.store_id = ? ${onlyActive}
      ORDER BY p.position, p.duration_minutes, p.id`).bind(scope.storeId),
    database.prepare(`SELECT i.*, ${moneyProjection("i", ["amount_cents"])} FROM addon_items i WHERE i.store_id = ? ${onlyActive} ${order}`).bind(scope.storeId),
    database.prepare(`SELECT i.*, ${moneyProjection("i", ["amount_cents"])} FROM discount_items i WHERE i.store_id = ? ${onlyActive} ${order}`).bind(scope.storeId),
  ]);
  if (!result[0]?.results.length) activeMembershipRequired();
  const priceOptions = new Map<unknown, Record<string, unknown>[]>();
  for (const row of result[2]!.results) {
    const owner = row.service_item_id;
    const options = priceOptions.get(owner) ?? [];
    options.push(serializeCatalogFields(row));
    priceOptions.set(owner, options);
  }
  return apiResponse({
    serviceItems: result[1]!.results.map(row => ({ ...serializeCatalogFields(row), priceOptions: priceOptions.get(row.id) ?? [] })),
    addonItems: result[3]!.results.map(serializeCatalogFields),
    discountItems: result[4]!.results.map(serializeCatalogFields),
  }, 200);
}
