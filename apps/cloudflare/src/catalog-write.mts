import { matchesPriceOption, priceOptionData } from "../../api/src/stores/catalog-price-option.ts";
import {
  createCatalogItemSchema,
  deleteCatalogItemSchema,
  initializeCatalogSchema,
  reorderCatalogItemsSchema,
  restoreCatalogItemSchema,
  updateCatalogItemSchema,
  type CatalogServicePriceOption,
  type CreateCatalogItemInput,
} from "../../../packages/contracts/src/catalog.ts";
import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  ApiHttpError,
  readForm,
  serializeApiJson,
  validate,
  type ApiContext,
} from "./api-http.mts";
import { auditMutation, indexAuditEvent } from "./audit-d1.mts";
import { moneyProjection } from "./d1-values.mts";
import { serializeCatalogFields } from "./catalog-read.mts";
import { assertOneChanged, executeStoreCommand } from "./store-command.mts";
import {
  activeMembershipRequired,
  confirmStoreScope,
  requireStoreCapability,
  type StoreScope,
} from "./store-scope.mts";

const catalogs = {
  SERVICE: { table: "service_items", entity: "service_item", money: "price_cents" },
  ADDON: { table: "addon_items", entity: "addon_item", money: "amount_cents" },
  DISCOUNT: { table: "discount_items", entity: "discount_item", money: "amount_cents" },
} as const;
type ItemType = keyof typeof catalogs;
type PriceOption = ReturnType<typeof priceOptionData> & {
  id: string;
  serviceItemId: string;
  createdAt: string;
  updatedAt: string;
};
type CatalogRow = Record<string, unknown> & {
  id: string;
  position: number;
  version: number;
  deletedAt: string | null;
};
type CatalogItem = CatalogRow & { priceOptions?: PriceOption[] };
const optionMoney = ["price_cents", "automatic_discount_amount_cents"];
const priceTable = "service_item_price_options";

function databaseColumn(key: string) {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function insertCatalogRows(
  database: D1Database,
  table: string,
  rows: readonly Record<string, unknown>[],
) {
  if (!rows.length) return [];
  // The largest setup includes 2,000 price options. Bind rows as one value per table.
  const keys = Object.keys(rows[0]!);
  const payload = JSON.stringify(rows, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
  return [
    database
      .prepare(
        `INSERT INTO ${table} (${keys.map(databaseColumn).join(", ")})
    SELECT ${keys.map((key) => `json_extract(value, '$.${key}')`).join(", ")} FROM json_each(?)`,
      )
      .bind(payload),
  ];
}

function makePriceOption(
  serviceItemId: string,
  data: ReturnType<typeof priceOptionData>,
  now: string,
): PriceOption {
  return { id: crypto.randomUUID(), serviceItemId, ...data, createdAt: now, updatedAt: now };
}

function newItem(
  storeId: string,
  input: CreateCatalogItemInput,
  position: number,
  now: string,
): CatalogItem {
  const id = crypto.randomUUID();
  const base = {
    id,
    storeId,
    shortName: input.shortName,
    position,
    version: 1,
    isEnabled: true,
    deletedAt: null,
    deletedBy: null,
    deleteReason: null,
    createdAt: now,
    updatedAt: now,
  };
  if (input.type === "SERVICE") {
    const first = input.priceOptions[0]!;
    return {
      ...base,
      fullName: input.fullName,
      durationMinutes: first.durationMinutes,
      priceCents: BigInt(first.priceCents),
      defaultCommissionBps: input.defaultCommissionBps ?? null,
      priceOptions: input.priceOptions.map((option, index) =>
        makePriceOption(id, priceOptionData(option, index), now),
      ),
    };
  }
  const named = { ...base, name: input.name, amountCents: BigInt(input.amountCents) };
  return input.type === "ADDON"
    ? {
        ...named,
        durationMinutes: input.durationMinutes ?? null,
        defaultCommissionBps: input.defaultCommissionBps ?? null,
      }
    : { ...named, rateBps: input.rateBps ?? null };
}

function insertItems(database: D1Database, type: ItemType, items: CatalogItem[]) {
  const rows = items.map(({ priceOptions: _options, ...row }) => row);
  return [
    ...insertCatalogRows(database, catalogs[type].table, rows),
    ...insertCatalogRows(
      database,
      priceTable,
      items.flatMap((item) => item.priceOptions ?? []),
    ),
  ];
}

async function readItems(
  context: ApiContext,
  scope: StoreScope,
  type: ItemType,
  filter: { itemId?: string; activeOnly?: boolean } = {},
) {
  const { database } = context;
  const { table, money } = catalogs[type];
  const where = `WHERE i.store_id = ?${filter.itemId ? " AND i.id = ?" : ""}${filter.activeOnly ? " AND i.deleted_at IS NULL" : ""}`;
  const args = filter.itemId ? [scope.storeId, filter.itemId] : [scope.storeId];
  const [permission, rows, options] = await database.batch<Record<string, unknown>>([
    confirmStoreScope(database, scope),
    database
      .prepare(
        `SELECT i.*, ${moneyProjection("i", [money])} FROM ${table} i ${where}
      ORDER BY i.position, i.created_at, i.id`,
      )
      .bind(...args),
    ...(type === "SERVICE"
      ? [
          database
            .prepare(
              `SELECT p.*, ${moneyProjection("p", optionMoney)}
      FROM ${priceTable} p JOIN service_items i ON i.id = p.service_item_id ${where}
      ORDER BY p.position, p.duration_minutes, p.id`,
            )
            .bind(...args),
        ]
      : []),
  ]);
  if (!permission?.results.length) activeMembershipRequired();
  const priceOptions = new Map<string, PriceOption[]>();
  for (const row of options?.results ?? []) {
    const key = row.service_item_id as string;
    const option = serializeCatalogFields(row) as unknown as PriceOption;
    const saved = priceOptions.get(key) ?? [];
    saved.push(option);
    priceOptions.set(key, saved);
  }
  return rows!.results.map(
    (row) =>
      ({
        ...serializeCatalogFields(row),
        ...(type === "SERVICE" && { priceOptions: priceOptions.get(row.id as string) ?? [] }),
      }) as CatalogItem,
  );
}

function notFound(): never {
  throw new ApiHttpError(404, "CATALOG_ITEM_NOT_FOUND", "没有找到该店铺项目");
}

function itemConflict(item: CatalogItem | undefined): never {
  if (!item) notFound();
  throw new ApiHttpError(
    409,
    "CATALOG_ITEM_VERSION_CONFLICT",
    "项目已被其他设备修改，请刷新后重试",
    undefined,
    item,
  );
}

function setupConflict(): never {
  throw new ApiHttpError(
    409,
    "CATALOG_ALREADY_INITIALIZED",
    "店铺项目已经初始化，请在项目管理中逐项修改",
  );
}

export async function initializeCatalog(context: ApiContext) {
  const input = validate(initializeCatalogSchema.safeParse(await readForm(context.request)));
  const scope = await requireStoreCapability(context, "CATALOG_MANAGE");
  const { database } = context;
  return executeStoreCommand(
    context,
    scope,
    "catalog/setup",
    input,
    201,
    async (now) => {
      const serviceItems = input.serviceItems.map((item, position) =>
        newItem(scope.storeId, { ...item, type: "SERVICE" }, position, now),
      );
      const addonItems = input.addonItems.map((item, position) =>
        newItem(scope.storeId, { ...item, type: "ADDON" }, position, now),
      );
      const discountItems = input.discountItems.map((item, position) =>
        newItem(scope.storeId, { ...item, type: "DISCOUNT" }, position, now),
      );
      return {
        versionScope: `catalog:${scope.storeId}`,
        body: { serviceItems, addonItems, discountItems },
        statements: [
          database
            .prepare(
              `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
          NOT EXISTS (SELECT 1 FROM service_items WHERE store_id = ?) AND
          NOT EXISTS (SELECT 1 FROM addon_items WHERE store_id = ?) AND
          NOT EXISTS (SELECT 1 FROM discount_items WHERE store_id = ?))`,
            )
            .bind(scope.storeId, scope.storeId, scope.storeId),
          ...insertItems(database, "SERVICE", serviceItems),
          ...insertItems(database, "ADDON", addonItems),
          ...insertItems(database, "DISCOUNT", discountItems),
          ...auditMutation(context, scope, {
            action: "catalog.initialized",
            entityType: "store",
            entityId: scope.storeId,
            businessDate: null,
            now,
            before: null,
            after: {
              serviceItemCount: serviceItems.length,
              addonItemCount: addonItems.length,
              discountItemCount: discountItems.length,
            },
          }).statements,
        ],
      };
    },
    setupConflict,
  );
}

export async function createCatalogItem(context: ApiContext) {
  const input = validate(createCatalogItemSchema.safeParse(await readForm(context.request)));
  const scope = await requireStoreCapability(context, "CATALOG_MANAGE");
  const { database } = context;
  const { table, entity } = catalogs[input.type];
  return executeStoreCommand(
    context,
    scope,
    "catalog/items",
    input,
    201,
    async (now) => {
      const item = newItem(scope.storeId, input, input.position ?? 0, now);
      const auditId = crypto.randomUUID();
      return {
        // `item.id` was generated in this request, so no command can have committed under this scope: its version is 0.
        versionScope: `catalog-item:${item.id}`,
        expectedVersion: 0,
        responseQuery: { sql: "SELECT after_json FROM audit_logs WHERE id = ?", args: [auditId] },
        statements: [
          ...insertItems(database, input.type, [item]),
          ...(input.position === undefined
            ? [
                database
                  .prepare(
                    `UPDATE ${table} SET position = (
          SELECT COALESCE(MAX(position), -1) + 1 FROM ${table} WHERE store_id = ? AND id <> ?
        ) WHERE store_id = ? AND id = ?`,
                  )
                  .bind(scope.storeId, item.id, scope.storeId, item.id),
              ]
            : []),
          database
            .prepare(
              `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type,
          entity_id, after_json, request_id, actor_snapshot_json, created_at)
          SELECT ?, i.store_id, ?, m.id, 'api', 'catalog.item_created', ?, i.id, json_set(?, '$.position', i.position), ?,
            json_object('id', m.id, 'displayName', m.display_name, 'role', m.role), ?
          FROM ${table} i JOIN store_memberships m ON m.store_id = i.store_id
          WHERE i.store_id = ? AND i.id = ? AND m.id = ?`,
            )
            .bind(
              auditId,
              scope.actorId,
              entity,
              serializeApiJson(item),
              context.requestId,
              now,
              scope.storeId,
              item.id,
              scope.id,
            ),
          ...indexAuditEvent(database, auditId, auditId),
        ],
      };
    },
    () => {
      throw new ApiHttpError(409, "CATALOG_ORDER_CONFLICT", "项目列表已发生变化，请刷新后重新排序");
    },
  );
}

function updatePriceOptions(
  database: D1Database,
  id: string,
  previous: PriceOption[],
  desired: CatalogServicePriceOption[],
  now: string,
) {
  const next = desired.map((value, position) => {
    const data = priceOptionData(value, position);
    const current = previous.find((option) => matchesPriceOption(option, data));
    if (!current) return makePriceOption(id, data, now);
    return current.position === position ? current : { ...current, position, updatedAt: now };
  });
  const retained = new Set(next.map((option) => option.id));
  const existing = new Map(previous.map((option) => [option.id, option]));
  const removed = previous.filter((option) => !retained.has(option.id)).map((option) => option.id);
  const moved = next.filter(
    (option) => existing.has(option.id) && existing.get(option.id)!.position !== option.position,
  );
  return {
    values: next,
    statements: [
      ...(removed.length
        ? [
            database
              .prepare(
                `DELETE FROM ${priceTable}
        WHERE service_item_id = ? AND id IN (SELECT value FROM json_each(?))`,
              )
              .bind(id, JSON.stringify(removed)),
          ]
        : []),
      ...insertCatalogRows(
        database,
        priceTable,
        next.filter((option) => !existing.has(option.id)),
      ),
      ...(moved.length
        ? [
            database
              .prepare(
                `UPDATE ${priceTable} AS p SET position = changes.position, updated_at = ?
        FROM (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.position') AS position FROM json_each(?)) changes
        WHERE p.service_item_id = ? AND p.id = changes.id`,
              )
              .bind(
                now,
                JSON.stringify(
                  moved.map(({ id: optionId, position }) => ({ id: optionId, position })),
                ),
                id,
              ),
          ]
        : []),
    ],
  };
}

function itemWriteAudit(
  context: ApiContext,
  scope: StoreScope,
  entity: string,
  action: string,
  now: string,
  before: CatalogItem,
  after: CatalogItem,
  reason?: string,
) {
  return auditMutation(context, scope, {
    action,
    entityType: entity,
    entityId: before.id,
    businessDate: null,
    now,
    ...(reason !== undefined && { reason }),
    before: JSON.parse(serializeApiJson(before)),
    after: JSON.parse(serializeApiJson(after)),
  }).statements;
}

function itemUpdate(
  database: D1Database,
  table: string,
  scope: StoreScope,
  item: CatalogItem,
  fields: Record<string, unknown>,
  now: string,
) {
  const values = Object.entries(fields);
  return [
    database
      .prepare(
        `UPDATE ${table} SET ${values.map(([key]) => `${databaseColumn(key)} = ?`).join(", ")},
      version = version + 1, updated_at = ? WHERE store_id = ? AND id = ? AND version = ? AND deleted_at IS ?`,
      )
      .bind(
        ...values.map(([, value]) =>
          typeof value === "bigint"
            ? value.toString()
            : typeof value === "boolean"
              ? Number(value)
              : value,
        ),
        now,
        scope.storeId,
        item.id,
        item.version,
        item.deletedAt,
      ),
    assertOneChanged(database),
  ];
}

export async function updateCatalogItem(context: ApiContext) {
  const input = validate(updateCatalogItemSchema.safeParse(await readForm(context.request)));
  const id = validate(uuidSchema.safeParse(context.params.itemId));
  const scope = await requireStoreCapability(context, "CATALOG_MANAGE");
  const { database } = context;
  const { table, entity } = catalogs[input.type];
  // Every commit under this scope also bumps the item's version, which prepare checks against the client's version, so
  // the command version is read with the idempotency receipt and the write epoch, before prepare.
  const versionScope = `catalog-item:${id}`;
  return executeStoreCommand(
    context,
    scope,
    "catalog/items/:itemId",
    { itemId: id, input },
    200,
    async (now) => {
      const [current] = await readItems(context, scope, input.type, {
        itemId: id,
        activeOnly: true,
      });
      if (!current) notFound();
      if (current.version !== input.version) itemConflict(current);
      const { position, isEnabled, shortName } = input;
      const typeFields =
        input.type === "SERVICE"
          ? { fullName: input.fullName, defaultCommissionBps: input.defaultCommissionBps }
          : {
              name: input.name,
              amountCents: input.amountCents === undefined ? undefined : BigInt(input.amountCents),
              ...(input.type === "ADDON"
                ? {
                    durationMinutes: input.durationMinutes,
                    defaultCommissionBps: input.defaultCommissionBps,
                  }
                : { rateBps: input.rateBps }),
            };
      const patch: Record<string, unknown> = Object.fromEntries(
        Object.entries({ position, isEnabled, shortName, ...typeFields }).filter(
          ([, value]) => value !== undefined,
        ),
      );
      const priceOptions = input.type === "SERVICE" ? input.priceOptions : undefined;
      const prices =
        priceOptions && updatePriceOptions(database, id, current.priceOptions!, priceOptions, now);
      if (priceOptions) {
        patch.durationMinutes = priceOptions[0]!.durationMinutes;
        patch.priceCents = BigInt(priceOptions[0]!.priceCents);
      }
      const after = {
        ...current,
        ...patch,
        version: current.version + 1,
        updatedAt: now,
        ...(prices && { priceOptions: prices.values }),
      };
      return {
        versionScope,
        body: after,
        statements: [
          ...itemUpdate(database, table, scope, current, patch, now),
          ...(prices?.statements ?? []),
          ...itemWriteAudit(context, scope, entity, "catalog.item_updated", now, current, after),
        ],
      };
    },
    async () => itemConflict((await readItems(context, scope, input.type, { itemId: id }))[0]),
    200,
    { versionScope },
  );
}

export async function changeCatalogItemVisibility(context: ApiContext) {
  const deleting = context.request.method === "DELETE";
  const schema = deleting ? deleteCatalogItemSchema : restoreCatalogItemSchema;
  const input = validate(schema.safeParse(await readForm(context.request)));
  const id = validate(uuidSchema.safeParse(context.params.itemId));
  const scope = await requireStoreCapability(context, "CATALOG_MANAGE");
  const { database } = context;
  const { table, entity } = catalogs[input.type];
  const reason = "reason" in input && typeof input.reason === "string" ? input.reason : undefined;
  const route = deleting ? "catalog/items/:itemId:delete" : "catalog/items/:itemId/restore";
  const versionScope = `catalog-item:${id}`;
  return executeStoreCommand(
    context,
    scope,
    route,
    { itemId: id, input },
    200,
    async (now) => {
      const [current] = await readItems(context, scope, input.type, { itemId: id });
      if (!current) notFound();
      if (current.version !== input.version || deleting !== (current.deletedAt === null))
        itemConflict(current);
      const patch = {
        isEnabled: !deleting,
        deletedAt: deleting ? now : null,
        deletedBy: deleting ? scope.actorId : null,
        deleteReason: reason ?? null,
      };
      const after = { ...current, ...patch, version: current.version + 1, updatedAt: now };
      return {
        versionScope,
        body: after,
        statements: [
          ...itemUpdate(database, table, scope, current, patch, now),
          ...itemWriteAudit(
            context,
            scope,
            entity,
            deleting ? "catalog.item_deleted" : "catalog.item_restored",
            now,
            current,
            after,
            reason,
          ),
        ],
      };
    },
    async () => itemConflict((await readItems(context, scope, input.type, { itemId: id }))[0]),
    deleting ? 200 : 201,
    { versionScope },
  );
}

function orderConflict(items: { id: string; version: number }[]): never {
  throw new ApiHttpError(
    409,
    "CATALOG_ORDER_CONFLICT",
    "项目列表已发生变化，请刷新后重新排序",
    undefined,
    items,
  );
}

export async function reorderCatalog(context: ApiContext) {
  const input = validate(reorderCatalogItemsSchema.safeParse(await readForm(context.request)));
  const scope = await requireStoreCapability(context, "CATALOG_MANAGE");
  const { database } = context;
  const { table } = catalogs[input.type];
  const currentOrder = () => readItems(context, scope, input.type, { activeOnly: true });
  return executeStoreCommand(
    context,
    scope,
    "catalog/reorder",
    input,
    200,
    async (now) => {
      const current = await currentOrder();
      const byId = new Map(current.map((item) => [item.id, item]));
      if (
        current.length !== input.items.length ||
        input.items.some((item) => byId.get(item.id)?.version !== item.version)
      ) {
        orderConflict(current.map(({ id, version }) => ({ id, version })));
      }
      const ordered = JSON.stringify(input.items);
      const next = input.items.map(({ id, version }, position) => ({
        ...byId.get(id)!,
        position,
        version: version + 1,
        updatedAt: now,
      }));
      const audit = auditMutation(context, scope, {
        action: "catalog.items_reordered",
        entityType: "store",
        entityId: scope.storeId,
        businessDate: null,
        now,
        before: { type: input.type, itemIds: current.map((item) => item.id) },
        after: { type: input.type, itemIds: input.items.map((item) => item.id) },
      });
      return {
        versionScope: `catalog-order:${scope.storeId}:${input.type}`,
        body: { type: input.type, items: next },
        statements: [
          database
            .prepare(
              `INSERT INTO command_preconditions (kind, ok) VALUES ('version', (
          SELECT COUNT(*) FROM ${table} WHERE store_id = ? AND deleted_at IS NULL
        ) = ?)`,
            )
            .bind(scope.storeId, next.length),
          database
            .prepare(
              `WITH requested(id, version, position) AS (
          SELECT json_extract(value, '$.id'), json_extract(value, '$.version'), CAST(key AS INTEGER) FROM json_each(?)
        )
        UPDATE ${table} AS i SET position = r.position, version = i.version + 1, updated_at = ?
        FROM requested r WHERE i.store_id = ? AND i.deleted_at IS NULL AND i.id = r.id AND i.version = r.version`,
            )
            .bind(ordered, now, scope.storeId),
          database
            .prepare(
              "INSERT INTO command_preconditions (kind, ok) VALUES ('version', changes() = ?)",
            )
            .bind(next.length),
          ...audit.statements,
        ],
      };
    },
    async () => orderConflict((await currentOrder()).map(({ id, version }) => ({ id, version }))),
    201,
  );
}
