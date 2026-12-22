import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import {
  createLostCustomerSchema,
  deleteLostCustomerSchema,
  listLostCustomersQuerySchema,
  updateLostCustomerSchema,
} from "../../../packages/contracts/src/lost-customer.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { canWriteWorkRecord, hasStoreCapability } from "../../../packages/domain/src/permission.ts";
import {
  ApiHttpError,
  apiResponse,
  readForm,
  readQuery,
  validate,
  type ApiContext,
} from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import { assertOneChanged, executeStoreCommand } from "./store-command.mts";
import { currentStoreScope, readInStoreScope, type StoreScope } from "./store-scope.mts";

interface LostRow {
  id: string;
  store_id: string;
  business_date: string;
  occurred_time: string;
  note: string;
  customer_count: number;
  is_walk_in: number;
  version: number;
  deleted_at: string | null;
  deleted_by: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

function serialize(row: LostRow) {
  return {
    id: row.id,
    storeId: row.store_id,
    businessDate: row.business_date,
    occurredTime: row.occurred_time,
    note: row.note,
    customerCount: row.customer_count,
    isWalkIn: Boolean(row.is_walk_in),
    version: row.version,
  };
}

function currentDate(context: ApiContext, scope: StoreScope) {
  return businessDateFor({
    timezone: context.deviceTime?.timezone ?? scope.timezone,
    startAt: context.deviceTime?.now ?? new Date(),
  });
}

function closedDay(): never {
  throw new ApiHttpError(
    409,
    "BUSINESS_DAY_CLOSED",
    "该营业日已经日结，请先取消日结再修改跑客记录",
  );
}

function judgeWrite(context: ApiContext, scope: StoreScope, date: string, closed: boolean) {
  const today = currentDate(context, scope);
  if (date > today)
    throw new ApiHttpError(400, "LOST_CUSTOMER_FUTURE_DATE", "不能记录尚未发生的营业日");
  if (
    !canWriteWorkRecord({
      role: scope.role,
      isCurrentBusinessDay: today === date,
      isDayClosed: closed,
    })
  ) {
    if (closed) closedDay();
    throw new ApiHttpError(
      409,
      "LOST_CUSTOMER_WRITE_FORBIDDEN",
      "普通员工只能修改当前营业日的跑客记录",
    );
  }
}

async function assertCanWrite(context: ApiContext, scope: StoreScope, date: string) {
  const closing = await context.database
    .prepare(
      `SELECT 1 FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED'`,
    )
    .bind(scope.storeId, date)
    .first();
  judgeWrite(context, scope, date, Boolean(closing));
}

function versionConflict(): never {
  throw new ApiHttpError(409, "LOST_CUSTOMER_VERSION_CONFLICT", "跑客记录已被修改，请刷新后重试");
}

function journal(
  context: ApiContext,
  scope: StoreScope,
  action: string,
  updated: LostRow,
  current: LostRow | null,
) {
  const body = serialize(updated);
  const audit = auditMutation(context, scope, {
    action,
    entityType: "lost_customer",
    entityId: updated.id,
    businessDate: updated.business_date,
    now: updated.updated_at,
    before: current && serialize(current),
    after: updated.deleted_at ? { ...body, deletedAt: updated.deleted_at } : body,
  });
  const image = (row: LostRow) => ({ ...row, is_walk_in: Boolean(row.is_walk_in) });
  return [
    auditRowChange(
      context.database,
      scope.storeId,
      audit.transactionId,
      "lost_customers",
      updated.id,
      current && image(current),
      image(updated),
    ),
    ...audit.statements,
  ];
}

async function withDayGuard(operation: Promise<Response>) {
  try {
    return await operation;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("D1_ERROR") &&
      error.message.includes("BUSINESS_DAY_CLOSED")
    )
      closedDay();
    throw error;
  }
}

// The scope and the day's rows in one D1 batch. NAS order: scope, query string, then the history check, which needs the
// role and the store time zone and so runs after the batch; the rows are returned only when it passes.
export async function getLostCustomers(context: ApiContext) {
  const { database } = context;
  const {
    scope,
    input: { businessDate },
    results: [rows],
  } = await readInStoreScope(
    context,
    { input: () => validate(listLostCustomersQuerySchema.safeParse(readQuery(context.request))) },
    ({ storeId }, { businessDate: date }) => [
      database
        .prepare(
          `SELECT * FROM lost_customers WHERE store_id = ? AND business_date = ? AND deleted_at IS NULL
        ORDER BY occurred_time, created_at, id`,
        )
        .bind(storeId, date),
    ],
  );
  if (
    businessDate !== currentDate(context, scope) &&
    !hasStoreCapability(scope.role, "FINANCE_READ_STORE")
  ) {
    throw new ApiHttpError(
      403,
      "LOST_CUSTOMER_HISTORY_FORBIDDEN",
      "普通员工只能查看当前营业日的跑客记录",
    );
  }
  return apiResponse((rows!.results as unknown as LostRow[]).map(serialize), 200);
}

export async function createLostCustomer(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const input = validate(createLostCustomerSchema.safeParse(await readForm(context.request)));
  const id = crypto.randomUUID();
  const { database } = context;
  return withDayGuard(
    executeStoreCommand(
      context,
      scope,
      "lost-customers",
      input,
      201,
      async (now) => {
        await assertCanWrite(context, scope, input.businessDate);
        const row: LostRow = {
          id,
          store_id: scope.storeId,
          business_date: input.businessDate,
          occurred_time: input.occurredTime,
          note: input.note ?? "",
          customer_count: input.customerCount ?? 1,
          is_walk_in: Number(input.isWalkIn ?? false),
          version: 1,
          deleted_at: null,
          deleted_by: null,
          created_by: scope.actorId,
          updated_by: scope.actorId,
          created_at: now,
          updated_at: now,
        };
        const insert = database
          .prepare(
            `INSERT INTO lost_customers (id, store_id, business_date, occurred_time, note, customer_count,
      is_walk_in, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            row.store_id,
            row.business_date,
            row.occurred_time,
            row.note,
            row.customer_count,
            row.is_walk_in,
            row.created_by,
            row.updated_by,
            now,
            now,
          );
        // `id` was generated by this request, so no command can have committed under this scope: its version is 0.
        return {
          versionScope: `lost-customer:${id}`,
          expectedVersion: 0,
          body: serialize(row),
          statements: [insert, ...journal(context, scope, "lost_customer.created", row, null)],
        };
      },
      versionConflict,
    ),
  );
}

export async function changeLostCustomer(context: ApiContext) {
  const scope = await currentStoreScope(context);
  const id = validate(uuidSchema.safeParse(context.params.id));
  const deleting = context.request.method === "DELETE";
  const form = await readForm(context.request);
  const patch = deleting ? null : validate(updateLostCustomerSchema.safeParse(form));
  const input = patch ?? validate(deleteLostCustomerSchema.safeParse(form));
  const route = deleting ? "lost-customers/:id/delete" : "lost-customers/:id";
  const { database } = context;
  // Every commit under this scope also bumps the record's version, which prepare checks against the client's version,
  // so the command version is read with the idempotency receipt and the write epoch, before prepare.
  const versionScope = `lost-customer:${id}`;
  return withDayGuard(
    executeStoreCommand(
      context,
      scope,
      route,
      { id, input },
      200,
      async (now) => {
        // The record and its day's closing in one query; the checks keep their order: 404, 400 future, 409 closed, version.
        const found = await database
          .prepare(
            `SELECT l.*, EXISTS (SELECT 1 FROM business_day_closings c WHERE c.store_id = l.store_id
        AND c.business_date = l.business_date AND c.status = 'CLOSED') AS day_closed
      FROM lost_customers l WHERE l.id = ? AND l.store_id = ? AND l.deleted_at IS NULL`,
          )
          .bind(id, scope.storeId)
          .first<LostRow & { day_closed: number }>();
        if (!found) throw new ApiHttpError(404, "LOST_CUSTOMER_NOT_FOUND", "跑客记录不存在");
        const { day_closed: dayClosed, ...current } = found;
        judgeWrite(context, scope, current.business_date, Boolean(dayClosed));
        if (current.version !== input.version) versionConflict();
        const row: LostRow = {
          ...current,
          occurred_time: patch?.occurredTime ?? current.occurred_time,
          note: patch?.note ?? current.note,
          customer_count: patch?.customerCount ?? current.customer_count,
          is_walk_in: Number(patch?.isWalkIn ?? Boolean(current.is_walk_in)),
          deleted_at: deleting ? now : null,
          deleted_by: deleting ? scope.actorId : null,
          updated_by: scope.actorId,
          updated_at: now,
          version: current.version + 1,
        };
        const update = database
          .prepare(
            `UPDATE lost_customers SET occurred_time = ?, note = ?, customer_count = ?, is_walk_in = ?,
      deleted_at = ?, deleted_by = ?, updated_by = ?, updated_at = ?, version = ?
      WHERE id = ? AND store_id = ? AND deleted_at IS NULL AND version = ?`,
          )
          .bind(
            row.occurred_time,
            row.note,
            row.customer_count,
            row.is_walk_in,
            row.deleted_at,
            row.deleted_by,
            row.updated_by,
            now,
            row.version,
            id,
            scope.storeId,
            input.version,
          );
        return {
          versionScope,
          body: serialize(row),
          statements: [
            update,
            assertOneChanged(database),
            ...journal(
              context,
              scope,
              deleting ? "lost_customer.deleted" : "lost_customer.updated",
              row,
              current,
            ),
          ],
        };
      },
      versionConflict,
      200,
      { versionScope },
    ),
  );
}
