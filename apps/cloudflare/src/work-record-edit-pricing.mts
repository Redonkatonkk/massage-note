import { automaticDiscounts } from "../../api/src/common/automatic-discounts.ts";
import { ServicePriceSelectionError } from "../../api/src/common/service-price-selection.ts";
import {
  priceWorkRecordAddons,
  priceWorkRecordDiscounts,
  priceWorkRecordService,
  WorkRecordPricingError,
  type DesiredAddonSnapshot,
  type DesiredDiscountSnapshot,
  type DesiredServiceSnapshot,
  type WorkRecordPricingCatalog,
} from "../../api/src/work-records/work-record-pricing-values.ts";
import type { UpdateWorkRecordInput } from "../../../packages/contracts/src/work-record.ts";
import { hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { camelize, moneyProjection, restoreMoneyColumns } from "./d1-values.mts";
import type { MembershipRow } from "./membership-d1.mts";
import { serializeStore, storeProjection } from "./store-routes.mts";
import { activeMembershipRequired, confirmStoreScope, type StoreScope } from "./store-scope.mts";
import type { WorkRecordBody } from "./work-record-edit-values.mts";

type Row = Record<string, unknown>;
type Item = Row & { id: string; version: number; isEnabled: boolean; deletedAt: string | null };
type Service = NonNullable<Awaited<ReturnType<WorkRecordPricingCatalog["serviceItem"]>>>;
type Price = NonNullable<Service["priceOptions"]>[number];
const catalogTables = ["service_items", "addon_items", "discount_items"] as const;
const provider =
  "SELECT * FROM store_memberships WHERE id = ? AND store_id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1";

export function requireProvider(member: MembershipRow | undefined) {
  if (
    !member ||
    member.status !== "ACTIVE" ||
    member.deleted_at !== null ||
    !member.is_service_provider
  ) {
    throw new ApiHttpError(404, "SERVICE_PROVIDER_NOT_FOUND", "没有找到该店的在职服务人员");
  }
  return member;
}

export function guardProvider(database: D1Database, store: string, member: MembershipRow) {
  return database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (${provider} AND version = ?))`,
    )
    .bind(member.id, store, member.version);
}

/** The catalog item IDs (service, add-on, discount) an edit prices against, as JSON arrays bound into `readEditPricing`. */
export function catalogIds(record: WorkRecordBody, input: UpdateWorkRecordInput) {
  return [
    [input.serviceItemId, record.serviceSnapshot?.sourceServiceItemId],
    input.addons?.map((addon) => addon.sourceItemId) ??
      record.addonSnapshots.map((addon) => addon.sourceAddonItemId),
    input.discounts?.map((discount) => discount.sourceItemId) ?? [],
  ].map((ids) => JSON.stringify([...new Set(ids.filter(Boolean))]));
}

/**
 * Reads everything an edit prices against in one batch. `extra` statements (closing days, cash settlements) join the same
 * round trip and transaction; their results come back, in order, as `extra`. `payoutRules` is the store's raw
 * `payroll_payout_rules` value from the same read, for `guardPayoutHistory` and cash reopening.
 */
export async function readEditPricing(
  context: ApiContext,
  scope: StoreScope,
  record: WorkRecordBody,
  input: UpdateWorkRecordInput,
  start: string,
  recipient: string | null,
  extra: readonly D1PreparedStatement[] = [],
) {
  const { database } = context;
  const memberId = input.employeeMembershipId ?? record.employeeMembershipId;
  const requested = catalogIds(record, input);
  const effective = [scope.storeId, memberId, start, start];
  const [permission, stores, members, recipients, defaults, overrides, options, ...rest] =
    await database.batch<Row>([
      confirmStoreScope(database, scope),
      database
        .prepare(`SELECT ${storeProjection} FROM stores s WHERE s.id = ?`)
        .bind(scope.storeId),
      database.prepare(provider).bind(memberId, scope.storeId),
      database.prepare(provider).bind(recipient, scope.storeId),
      database
        .prepare(
          `SELECT commission_bps FROM employee_default_commissions WHERE store_id = ? AND membership_id = ?
      AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?) ORDER BY effective_from DESC, id LIMIT 1`,
        )
        .bind(...effective),
      database
        .prepare(
          `SELECT item_type, item_id, commission_bps FROM employee_item_commissions WHERE store_id = ? AND membership_id = ?
      AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?)
      AND ((item_type = 'SERVICE' AND item_id IN (SELECT value FROM json_each(?)))
        OR (item_type = 'ADDON' AND item_id IN (SELECT value FROM json_each(?)))) ORDER BY effective_from, id`,
        )
        .bind(...effective, requested[0], requested[1]),
      database
        .prepare(
          `SELECT p.*, ${moneyProjection("p", ["price_cents", "automatic_discount_amount_cents"])}
      FROM service_item_price_options p JOIN service_items i ON i.id = p.service_item_id WHERE i.store_id = ?
      AND i.id IN (SELECT value FROM json_each(?)) ORDER BY p.position, p.duration_minutes, p.id`,
        )
        .bind(scope.storeId, requested[0]),
      ...catalogTables.map((table, index) =>
        database
          .prepare(
            `SELECT id, version, deleted_at, is_enabled,
      ${index === 0 ? "full_name, short_name, default_commission_bps" : index === 1 ? "name, short_name, duration_minutes, default_commission_bps" : "name"}
      FROM ${table} WHERE store_id = ? AND id IN (SELECT value FROM json_each(?))`,
          )
          .bind(scope.storeId, requested[index]),
      ),
      ...extra,
    ]);
  if (!permission?.results.length) activeMembershipRequired();
  const items = rest.slice(0, catalogTables.length);
  const payoutRules = (stores!.results[0]!.payroll_payout_rules ?? null) as string | null;
  const store = serializeStore(stores!.results[0]!);
  const employee = requireProvider(members?.results[0] as MembershipRow | undefined);
  const employeeDefaultBps =
    (defaults?.results[0]?.commission_bps as number | undefined) ?? employee.default_commission_bps;
  const overridesMap = new Map(
    overrides?.results.map((row) => [
      `${row.item_type}:${row.item_id}`,
      Number(row.commission_bps),
    ]),
  );
  const itemMaps = items.map(
    (result) =>
      new Map(
        result.results.map((row) => {
          const item = { ...camelize(row), isEnabled: Boolean(row.is_enabled) } as Item;
          return [item.id, item];
        }),
      ),
  );
  const prices = new Map<string, Price[]>();
  for (const row of options!.results) {
    const id = row.service_item_id as string;
    if (!prices.has(id)) prices.set(id, []);
    prices.get(id)!.push(camelize(restoreMoneyColumns(row)) as unknown as Price);
  }

  function item(index: number, id: string, active: boolean) {
    const result = itemMaps[index]!.get(id);
    return result && (!active || (result.isEnabled && result.deletedAt === null)) ? result : null;
  }
  const catalog: WorkRecordPricingCatalog = {
    serviceItem: async (id, active) => {
      const row = item(0, id, active);
      return row ? { ...(row as unknown as Service), priceOptions: prices.get(id) ?? [] } : null;
    },
    addonItem: async (id, active) =>
      item(1, id, active) as Awaited<ReturnType<WorkRecordPricingCatalog["addonItem"]>>,
    discountItem: async (id, active) =>
      item(2, id, active) as Awaited<ReturnType<WorkRecordPricingCatalog["discountItem"]>>,
    itemCommission: async (type, id) => overridesMap.get(`${type}:${id}`) ?? null,
  };
  const guards = [
    database
      .prepare(
        `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
      EXISTS (SELECT 1 FROM stores WHERE id = ? AND version = ?))`,
      )
      .bind(scope.storeId, store.version),
    guardProvider(database, scope.storeId, employee),
    ...catalogTables.flatMap((table, index) =>
      requested[index] === "[]"
        ? []
        : [
            database
              .prepare(
                `WITH expected AS (
        SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.version') AS version FROM json_each(?)
      ), found AS (
        SELECT id, version FROM ${table} WHERE store_id = ? AND id IN (SELECT value FROM json_each(?))
      )
      INSERT INTO command_preconditions (kind, ok) VALUES ('version',
        (SELECT COUNT(*) FROM found) = ? AND (SELECT COUNT(*) FROM found JOIN expected USING (id, version)) = ?
      )`,
              )
              .bind(
                JSON.stringify(
                  [...itemMaps[index]!.values()].map(({ id, version }) => ({ id, version })),
                ),
                scope.storeId,
                requested[index],
                itemMaps[index]!.size,
                itemMaps[index]!.size,
              ),
          ],
    ),
  ];
  return {
    store,
    employee,
    recipient: recipients?.results[0] as MembershipRow | undefined,
    employeeDefaultBps,
    catalog,
    prices,
    guards,
    payoutRules,
    extra: rest.slice(catalogTables.length),
  };
}

export async function priceEditedRecord(
  scope: StoreScope,
  setup: Awaited<ReturnType<typeof readEditPricing>>,
  record: WorkRecordBody,
  input: UpdateWorkRecordInput,
  employeeOrTimeChanged: boolean,
  businessDate: string,
  highlighted: boolean,
  suppress: boolean,
) {
  const { catalog, store, employeeDefaultBps, prices } = setup;
  const override = hasStoreCapability(scope.role, "CATALOG_MANAGE");
  try {
    const [service, addons] = await Promise.all([
      priceWorkRecordService(
        catalog,
        store.globalCommissionBps,
        employeeDefaultBps,
        record.serviceSnapshot as unknown as DesiredServiceSnapshot | null,
        input,
        employeeOrTimeChanged,
        override,
      ),
      priceWorkRecordAddons(
        catalog,
        store.globalCommissionBps,
        employeeDefaultBps,
        record.addonSnapshots as unknown as DesiredAddonSnapshot[],
        input,
        employeeOrTimeChanged,
        override,
      ),
    ]);
    const gross =
      (service?.amountCents ?? 0n) + addons.reduce((sum, addon) => sum + addon.amountCents, 0n);
    const manual = await priceWorkRecordDiscounts(
      catalog,
      record.discountSnapshots as unknown as DesiredDiscountSnapshot[],
      input,
      gross,
    );
    const discounts =
      suppress || !service
        ? manual
        : [
            ...manual,
            ...automaticDiscounts(store, businessDate, service, gross, manual, highlighted),
          ];
    let manualPrice = Boolean(record.manualPriceFlag);
    if (service?.isCustom) manualPrice = false;
    else if (service && (input.serviceItemId || input.mainServiceAmountCents !== undefined)) {
      const templates = prices
        .get(service.sourceServiceItemId ?? "")
        ?.filter((p) => p.durationMinutes === service.durationMinutes);
      const base =
        service.catalogPriceCents ?? (templates?.length === 1 ? templates[0]!.priceCents : null);
      manualPrice = base === null || base !== service.amountCents;
    }
    return { service, addons, discounts, manualPrice };
  } catch (error) {
    if (error instanceof WorkRecordPricingError)
      throw new ApiHttpError(error.status, error.details.code, error.message);
    if (error instanceof ServicePriceSelectionError)
      throw new ApiHttpError(400, error.details.code, error.message);
    throw error;
  }
}
