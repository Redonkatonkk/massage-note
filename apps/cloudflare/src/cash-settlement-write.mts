import { businessDateSchema, uuidSchema } from "../../../packages/contracts/src/common.ts";
import { settleAllCashSchema, settleCashSchema } from "../../../packages/contracts/src/finance.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { readCashRows } from "./cash-settlement-read.mts";
import { cashSettlementMoney, serializeCashSettlement } from "./cash-settlement-values.mts";
import { executeStoreCommand, retryWhenStoreMoved } from "./store-command.mts";
import { requireStoreCapability, type StoreScope } from "./store-scope.mts";

const cashTable = "daily_cash_settlements";
const payrollTable = "payroll_settlements";
const confirmationTable = "payroll_settlement_confirmations";
const settlementColumns = [
  "id",
  "store_id",
  "business_date",
  "membership_id",
  ...cashSettlementMoney,
  "daily_settlement_enabled",
  "status",
  "note",
  "settled_by",
  "settled_at",
  "version",
  "deleted_at",
  "deleted_by",
  "delete_reason",
  "created_at",
  "updated_at",
];
const payrollColumns = [
  "id",
  "store_id",
  "membership_id",
  "settlement_date",
  "period_start",
  "period_end",
  "service_wage_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "adjustment_cents",
  "total_paid_cents",
  "payment_method",
  "payment_scope",
  "amount_type",
  "note",
  "created_by",
  "updated_by",
  "version",
  "deleted_at",
  "deleted_by",
  "delete_reason",
  "created_at",
  "updated_at",
];
const confirmationColumns = [
  "payroll_settlement_id",
  "unsettled_cents",
  "deduction_cents",
  "amount_based",
  "payout_channel",
  "daily_cash_only",
  "from_cash_handoff",
  "created_at",
];
const auditColumns = [
  "id",
  "store_id",
  "actor_user_id",
  "actor_membership_id",
  "source",
  "action",
  "entity_type",
  "entity_id",
  "business_date",
  "before_json",
  "after_json",
  "request_id",
  "actor_snapshot_json",
  "created_at",
];
const historyColumns = [
  "store_id",
  "transaction_id",
  "table_name",
  "row_id",
  "before_json",
  "after_json",
];

function exactJson(value: unknown) {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "bigint" ? item.toString() : item,
  );
}

const insertSet = (table: string, columns: string[], path: string, suffix = "") =>
  `INSERT INTO ${table} (${columns.join(", ")}) SELECT ${columns.map((column) => `json_extract(j.value, '$.${column}')`).join(", ")}
  FROM cash_settlement_batch_rows b JOIN json_each(b.payload, '$.${path}') j WHERE b.batch_id = ? ${suffix}`;

function changed(): never {
  throw new ApiHttpError(409, "SETTLEMENT_DATA_CHANGED", "当天待发现金已变化，请刷新后核对");
}

function versionChanged(row: object): never {
  throw new ApiHttpError(
    409,
    "CASH_SETTLEMENT_VERSION_CONFLICT",
    "现金结算金额或状态已发生变化，请刷新后重试",
    undefined,
    row,
  );
}

type CashState = NonNullable<Awaited<ReturnType<typeof readCashRows>>>;
type CashRow = CashState["rows"][number];
type CashInput = {
  version: number;
  note?: string | undefined;
  payoutRevision?: string | undefined;
  dailySettlementEnabled?: boolean | undefined;
};

function settleMember(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  now: string,
  batchId: string,
  row: CashRow,
  input: CashInput,
  state: CashState,
  bulk: boolean,
  displayName: string,
) {
  const store = scope.storeId;
  const member = row.membershipId;
  const existing = state.saved.get(member);
  if (
    bulk &&
    (input.version !== row.version ||
      (input.dailySettlementEnabled !== undefined &&
        input.dailySettlementEnabled !== row.dailySettlementEnabled))
  )
    versionChanged(row);
  if (
    !bulk &&
    input.dailySettlementEnabled !== undefined &&
    input.dailySettlementEnabled !== row.dailySettlementEnabled
  ) {
    throw new ApiHttpError(
      409,
      "CASH_SETTLEMENT_MODE_CHANGED",
      "成员每日结清设置已变化，请重新打开个人日结核对",
    );
  }
  if ((existing?.version ?? 0) !== input.version)
    versionChanged(existing ? serializeCashSettlement(existing) : row);
  const payout = input.payoutRevision ? state.payouts.get(member) : undefined;
  if (input.payoutRevision && payout?.revision !== input.payoutRevision) changed();
  const amount = BigInt(payout?.dailyCashCents ?? 0);
  const alreadySettled = existing?.status === "SETTLED" && existing.deleted_at === null;
  if (alreadySettled && amount === 0n)
    return { body: serializeCashSettlement(existing), payload: null };
  if (!alreadySettled && row.dailySettlementEnabled) {
    if (row.incompleteRecordCount > 0)
      throw new ApiHttpError(
        409,
        "DAILY_SETTLEMENT_PENDING_PAYMENT",
        "当天还有未确认付款的记工，请结账后再结清全部工资",
      );
    if (state.legacyPayments.has(member))
      throw new ApiHttpError(
        409,
        "DAILY_SETTLEMENT_PAYROLL_CONFLICT",
        "当天已有工资结清记录，请在工资结算页核对，避免重复发放",
      );
  }
  const id = existing ? (existing.id as string) : crypto.randomUUID();
  const storeAmount = (name: string) =>
    row[name.replace(/_([a-z])/g, (_, char: string) => char.toUpperCase()) as keyof CashRow];
  const settlement = {
    id,
    store_id: store,
    business_date: date,
    membership_id: member,
    ...Object.fromEntries(cashSettlementMoney.map((column) => [column, storeAmount(column)])),
    daily_settlement_enabled: row.dailySettlementEnabled,
    status: "SETTLED",
    note: input.note ?? existing?.note ?? "",
    settled_by: scope.actorId,
    settled_at: now,
    version: input.version + 1,
    deleted_at: null,
    deleted_by: null,
    delete_reason: null,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };
  const change = (table: string, key: string, before: object | null, after: object) => ({
    store_id: store,
    transaction_id: batchId,
    table_name: table,
    row_id: key,
    before_json: before && exactJson(before),
    after_json: exactJson(after),
  });
  const audit = (
    action: string,
    entity: string,
    key: string,
    before: object | null,
    after: object,
  ) => ({
    id: crypto.randomUUID(),
    store_id: store,
    actor_user_id: scope.actorId,
    actor_membership_id: scope.id,
    source: "api",
    action,
    entity_type: entity,
    entity_id: key,
    business_date: date,
    before_json: before && exactJson(before),
    after_json: exactJson(after),
    request_id: context.requestId,
    actor_snapshot_json: exactJson({ id: scope.id, displayName, role: scope.role }),
    created_at: now,
  });
  const journal = [change(cashTable, id, existing ?? null, settlement)];
  const audits = [
    audit(
      bulk ? "cash_settlement.settled_via_all" : "cash_settlement.settled",
      "daily_cash_settlement",
      id,
      existing ? { status: existing.status, version: existing.version } : null,
      {
        status: settlement.status,
        dailySettlementEnabled: row.dailySettlementEnabled,
        dailySettlementPayoutCents: row.dailySettlementPayoutCents,
        cashReceivedCents: row.cashReceivedCents,
        cashRetainedCents: row.cashRetainedCents,
        cashToSubmitToStoreCents: row.cashToSubmitToStoreCents,
        version: settlement.version,
      },
    ),
  ];
  const payroll = [];
  const confirmations = [];
  if (amount > 0n) {
    const paymentId = crypto.randomUUID();
    const settlementDay = businessDateFor({
      startAt: context.deviceTime?.now ?? now,
      timezone: context.deviceTime?.timezone ?? scope.timezone,
    });
    const payment = {
      id: paymentId,
      store_id: store,
      membership_id: member,
      settlement_date: settlementDay,
      period_start: date,
      period_end: date,
      service_wage_cents: 0n,
      cash_tip_cents: 0n,
      card_tip_cents: 0n,
      adjustment_cents: amount,
      total_paid_cents: amount,
      payment_method: "CASH",
      payment_scope: "ALL",
      amount_type: "ALL",
      note: "",
      created_by: scope.actorId,
      updated_by: scope.actorId,
      version: 1,
      deleted_at: null,
      deleted_by: null,
      delete_reason: null,
      created_at: now,
      updated_at: now,
    };
    const confirmation = {
      payroll_settlement_id: paymentId,
      unsettled_cents: amount,
      deduction_cents: 0n,
      amount_based: true,
      payout_channel: "CASH",
      daily_cash_only: true,
      from_cash_handoff: true,
      created_at: now,
    };
    payroll.push(payment);
    confirmations.push(confirmation);
    journal.push(
      change(payrollTable, paymentId, null, payment),
      change(confirmationTable, paymentId, null, confirmation),
    );
    audits.unshift(
      audit("payroll_settlement.payment_recorded", "payroll_settlement", paymentId, null, {
        membershipId: member,
        cashSettlementId: id,
        totalPaidCents: amount,
        payoutChannel: "CASH",
        dailyCashOnly: true,
      }),
    );
  }
  return {
    body: serializeCashSettlement(settlement),
    payload: exactJson({ settlements: [settlement], payroll, confirmations, journal, audits }),
  };
}

function writeBatch(
  database: D1Database,
  scope: StoreScope,
  batchId: string,
  state: CashState,
  payloads: string[],
) {
  const guard = database
    .prepare(
      `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
    COALESCE((SELECT version FROM store_financial_versions WHERE store_id = ?), 0) = ?)`,
    )
    .bind(scope.storeId, state.financialVersion);
  if (!payloads.length) return [guard];
  const staged: D1PreparedStatement[] = [];
  const encoder = new TextEncoder();
  const sizeLimit = 48 * 1024;
  let chunk: string[] = [];
  let length = 0;
  const flush = () => {
    const first = staged.length;
    staged.push(
      database
        .prepare(
          `INSERT INTO cash_settlement_batch_rows (batch_id, ordinal, payload)
      SELECT ?, ? + CAST(key AS INTEGER), value FROM json_each(?)`,
        )
        .bind(batchId, first * 500, `[${chunk.join(",")}]`),
    );
    chunk = [];
    length = 0;
  };
  for (const payload of payloads) {
    const size = encoder.encode(payload).byteLength;
    if (chunk.length && length + size > sizeLimit) flush();
    chunk.push(payload);
    length += size + 1;
  }
  if (chunk.length) flush();
  const updateColumns = settlementColumns.filter(
    (field) => !["id", "store_id", "business_date", "membership_id", "created_at"].includes(field),
  );
  return [
    guard,
    ...staged,
    database
      .prepare(
        insertSet(
          cashTable,
          settlementColumns,
          "settlements",
          `ON CONFLICT (store_id, business_date, membership_id) DO UPDATE SET ${updateColumns.map((field) => `${field} = excluded.${field}`).join(", ")}`,
        ),
      )
      .bind(batchId),
    database.prepare(insertSet(payrollTable, payrollColumns, "payroll")).bind(batchId),
    database
      .prepare(insertSet(confirmationTable, confirmationColumns, "confirmations"))
      .bind(batchId),
    database.prepare(insertSet("audit_row_changes", historyColumns, "journal")).bind(batchId),
    database.prepare(insertSet("audit_logs", auditColumns, "audits")).bind(batchId),
    database
      .prepare(
        `INSERT INTO audit_log_transactions (audit_log_id, transaction_id)
      SELECT json_extract(j.value, '$.id'), b.batch_id
      FROM cash_settlement_batch_rows b JOIN json_each(b.payload, '$.audits') j WHERE b.batch_id = ?`,
      )
      .bind(batchId),
    database
      .prepare(
        `INSERT INTO domain_outbox (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
      SELECT a.store_id, 'store.changed', a.entity_type, a.entity_id,
        json_object('auditLogId', a.id, 'action', a.action, 'entityType', a.entity_type, 'entityId', a.entity_id, 'businessDate', a.business_date,
          'actorMembershipId', a.actor_membership_id, 'createdAt', a.created_at), a.created_at
      FROM audit_logs a JOIN audit_log_transactions t ON t.audit_log_id = a.id WHERE t.transaction_id = ?`,
      )
      .bind(batchId),
    database.prepare("DELETE FROM cash_settlement_batch_rows WHERE batch_id = ?").bind(batchId),
  ];
}

export async function settleCashRows(context: ApiContext) {
  const date = validate(businessDateSchema.safeParse(context.params.businessDate));
  const scope = await requireStoreCapability(context, "CASH_SETTLEMENT_MANAGE");
  const member =
    context.params.membershipId === undefined
      ? null
      : validate(uuidSchema.safeParse(context.params.membershipId));
  const body = await readForm(context.request);
  const single = member ? validate(settleCashSchema.safeParse(body)) : null;
  const bulk = member ? null : validate(settleAllCashSchema.safeParse(body));
  const route = member
    ? "cash-settlements/:date/:membershipId/settle"
    : "cash-settlements/:date/settle-all";
  const payload = single
    ? { businessDate: date, membershipId: member, input: single }
    : { businessDate: date, input: bulk };
  return retryWhenStoreMoved(
    (moved) => settleOnce(context, scope, date, member, single, bulk, route, payload, moved),
    changed,
  );
}

type SettleCashInput = ReturnType<typeof settleCashSchema.parse>;
type SettleAllCashInput = ReturnType<typeof settleAllCashSchema.parse>;

function settleOnce(
  context: ApiContext,
  scope: StoreScope,
  date: string,
  member: string | null,
  single: SettleCashInput | null,
  bulk: SettleAllCashInput | null,
  route: string,
  payload: unknown,
  moved: () => never,
) {
  const { database } = context;
  return executeStoreCommand(
    context,
    scope,
    route,
    payload,
    200,
    async (now) => {
      // A null means the store's payout rules changed while reading (or this isolate's hint was stale): read once more.
      const state =
        (await readCashRows(context, scope, date, member, true)) ??
        (await readCashRows(context, scope, date, member, true));
      if (!state) changed();
      if (single && !state.rows.length)
        throw new ApiHttpError(
          404,
          "CASH_SETTLEMENT_ROW_NOT_FOUND",
          "没有找到该员工在这个营业日的现金结算",
        );
      const requested = new Map(bulk?.settlements.map((item) => [item.membershipId, item]));
      if (
        bulk &&
        (requested.size !== bulk.settlements.length ||
          requested.size !== state.rows.length ||
          state.rows.some((row) => !requested.has(row.membershipId)))
      ) {
        throw new ApiHttpError(
          400,
          "CASH_SETTLEMENT_ROWS_MISMATCH",
          "一键结清必须包含当前页面的全部员工及最新版本",
        );
      }
      const actor = state.actorName;
      const batchId = crypto.randomUUID();
      const settlements = state.rows.map((row) =>
        settleMember(
          context,
          scope,
          date,
          now,
          batchId,
          row,
          single ?? requested.get(row.membershipId)!,
          state,
          Boolean(bulk),
          actor ?? "",
        ),
      );
      return {
        versionScope: `cash-settlement:${scope.storeId}:${date}:${member ?? "all"}`,
        body: single
          ? settlements[0]!.body
          : {
              storeId: scope.storeId,
              businessDate: date,
              settlements: settlements.map((row) => row.body),
            },
        statements: writeBatch(
          database,
          scope,
          batchId,
          state,
          settlements.flatMap((row) => (row.payload ? [row.payload] : [])),
        ),
      };
    },
    moved,
    201,
  );
}
