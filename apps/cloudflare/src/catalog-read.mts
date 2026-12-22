import { catalogListQuerySchema } from "../../../packages/contracts/src/catalog.ts";
import { apiResponse, readQuery, validate, type ApiContext } from "./api-http.mts";
import { camelize, moneyProjection, restoreMoneyColumns } from "./d1-values.mts";
import { readInStoreScope, storeRevisionHeaders } from "./store-scope.mts";

export function serializeCatalogFields(row: Record<string, unknown>) {
  const result = restoreMoneyColumns(row);
  if (Object.hasOwn(result, "is_enabled")) result.is_enabled = Boolean(result.is_enabled);
  return camelize(result);
}

// One D1 round trip after the session check: the scope, the catalog and the store's realtime revision are read in one
// batch (NAS order: scope, then the query string).
export async function listCatalog(context: ApiContext) {
  const order = "ORDER BY i.deleted_at ASC NULLS LAST, i.position, i.id";
  const { database } = context;
  const { results: result, revision } = await readInStoreScope(
    context,
    {
      input: () => validate(catalogListQuerySchema.safeParse(readQuery(context.request))),
      revision: true,
    },
    ({ storeId }, { includeDeleted }) => {
      const onlyActive = includeDeleted ? "" : "AND i.deleted_at IS NULL";
      return [
        database
          .prepare(
            `SELECT i.*, ${moneyProjection("i", ["price_cents"])} FROM service_items i WHERE i.store_id = ? ${onlyActive} ${order}`,
          )
          .bind(storeId),
        database
          .prepare(
            `SELECT p.*, ${moneyProjection("p", ["price_cents", "automatic_discount_amount_cents"])}
          FROM service_item_price_options p JOIN service_items i ON i.id = p.service_item_id WHERE i.store_id = ? ${onlyActive}
          ORDER BY p.position, p.duration_minutes, p.id`,
          )
          .bind(storeId),
        database
          .prepare(
            `SELECT i.*, ${moneyProjection("i", ["amount_cents"])} FROM addon_items i WHERE i.store_id = ? ${onlyActive} ${order}`,
          )
          .bind(storeId),
        database
          .prepare(
            `SELECT i.*, ${moneyProjection("i", ["amount_cents"])} FROM discount_items i WHERE i.store_id = ? ${onlyActive} ${order}`,
          )
          .bind(storeId),
      ];
    },
  );
  const priceOptions = new Map<unknown, Record<string, unknown>[]>();
  for (const row of result[1]!.results) {
    const owner = row.service_item_id;
    const options = priceOptions.get(owner) ?? [];
    options.push(serializeCatalogFields(row));
    priceOptions.set(owner, options);
  }
  return apiResponse(
    {
      serviceItems: result[0]!.results.map((row) => ({
        ...serializeCatalogFields(row),
        priceOptions: priceOptions.get(row.id) ?? [],
      })),
      addonItems: result[2]!.results.map(serializeCatalogFields),
      discountItems: result[3]!.results.map(serializeCatalogFields),
    },
    200,
    storeRevisionHeaders(revision),
  );
}
