import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { isGiftCardUsername } from "../../../packages/contracts/src/gift-card.ts";
import { giftCardUseTime } from "../../api/src/gift-cards/gift-card-ledger.ts";
import {
  createDetailedWorkRecordSchema,
  saveWorkRecordSchema,
  updateWorkRecordSchema,
  type ConfirmedPayment,
  type CreateWorkRecordInput,
  type HandoffSplitInput,
  type UpdateWorkRecordInput,
} from "../../../packages/contracts/src/work-record.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import { canWriteWorkRecord } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import { ensureBoardMembership, requireOpenDay } from "./board-d1.mts";
import { cashSettlementMoney } from "./cash-settlement-values.mts";
import { camelize, moneyProjection } from "./d1-values.mts";
import { assertOneChanged, executeScopedStoreCommand } from "./store-command.mts";
import { activeMembershipRequired, confirmStoreScope, type StoreScope } from "./store-scope.mts";
import { closedWorkDay, insertWorkRow, prepareWorkRecordCreate } from "./work-record-create.mts";
import {
  catalogIds,
  guardProvider,
  priceEditedRecord,
  readEditPricing,
  requireProvider,
} from "./work-record-edit-pricing.mts";
import {
  assertHandoffBalance,
  editedFinance,
  editDates,
  endForEdit,
  handoffAudits,
  handoffChange,
  pendingWorkPayment,
  workEditAuditSnapshot,
  type WorkRecordBody,
} from "./work-record-edit-values.mts";
import {
  clearBotBindings,
  guardCashSettlement,
  guardPayoutHistory,
  reopenCashSettlement,
  type CashSettlementAmounts,
} from "./work-record-effects.mts";
import {
  computeWorkPayment,
  financeValues,
  workAssignments,
  workPaymentAmounts,
  workSqlValues,
  workVersionConflict,
} from "./work-record-payment.mts";
import {
  serializeWorkRecordFields,
  workRecordImage,
  workRecordNotFound,
  workRecordQueries,
  workRecordsFromResults,
} from "./work-record-read.mts";

type Row = Record<string, unknown>;
interface EditCommand {
  details: UpdateWorkRecordInput;
  create?: CreateWorkRecordInput;
  payment?: ConfirmedPayment | undefined;
  handoffSplit?: HandoffSplitInput | null | undefined;
}
type CashTarget = {
  date: string;
  member: string;
  before: CashSettlementAmounts | null;
  after: CashSettlementAmounts | null;
};
type EditPricing = Awaited<ReturnType<typeof readEditPricing>>;
type Settled<T> = { value: T } | { error: unknown };
const relationTables = [
  "work_record_service_snapshots",
  "work_record_addon_snapshots",
  "work_record_discount_snapshots",
  "payment_breakdowns",
] as const;

function toColumns(row: Row) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      value,
    ]),
  );
}

function newSnapshot(recordId: string, snapshot: object, id = crypto.randomUUID()) {
  return { ...toColumns(snapshot as Row), id, work_record_id: recordId };
}

function paymentRequired(): never {
  throw new ApiHttpError(400, "HANDOFF_PAYMENT_REQUIRED", "确认客人付款后才可登记接手分成");
}

function paidDayClosed(date: string): never {
  throw new ApiHttpError(
    409,
    "BUSINESS_DAY_CLOSED",
    "分成实付日已经日结，请先取消该日的日结",
    undefined,
    { businessDate: date },
  );
}

function cashTargets(
  previous: Row | null,
  next: Row,
  before: WorkRecordBody,
  after: WorkRecordBody,
) {
  const targets = new Map<string, CashTarget>();
  function add(row: Row | null, record: WorkRecordBody, field: "before" | "after") {
    if (row?.status !== "CONFIRMED") return;
    const date = row.business_date as string;
    const member = row.employee_membership_id as string;
    const key = `${date}:${member}`;
    const item = targets.get(key) ?? { date, member, before: null, after: null };
    item[field] = record as unknown as CashSettlementAmounts;
    targets.set(key, item);
  }
  add(previous, before, "before");
  add(next, after, "after");
  return [...targets.values()];
}

const closedDaysSql = `SELECT business_date FROM business_day_closings
  WHERE store_id = ? AND status = 'CLOSED' AND business_date IN (SELECT value FROM json_each(?))`;
const settledCashSql = `SELECT c.*, ${moneyProjection("c", cashSettlementMoney)} FROM daily_cash_settlements c
  WHERE c.store_id = ? AND c.business_date = ? AND c.membership_id = ? AND c.status = 'SETTLED' AND c.deleted_at IS NULL`;
const cashKey = (date: string, member: string) => `${date}:${member}`;

function zeroPayment(payment: ConfirmedPayment) {
  return [
    payment.cashServiceCents,
    payment.cardServiceCents,
    payment.giftCardServiceCents,
    payment.cashTipCents,
    payment.cardTipCents,
    payment.giftCardTipCents,
  ].every((value) => value === 0);
}

/**
 * Everything the edit reads after the record itself, known as soon as the record is: the dates, the pricing inputs, the
 * closing days to check (the work dates plus the only possible handoff posting date) and the cash settlements the final
 * record can touch. These reads join the pricing batch, so pricing, closings and cash take one round trip. `key` names
 * the inputs of that batch, so a batch read ahead of time is used only when the real record asks for exactly the same.
 */
function editReadPlan(
  context: ApiContext,
  scope: StoreScope,
  record: WorkRecordBody,
  original: Row,
  created: boolean,
  command: EditCommand,
  now: string,
) {
  const { details, payment, handoffSplit } = command;
  const dates = editDates(context, record, details);
  const start = dates.start.toISOString();
  const workDates = [...new Set([dates.originalDate, dates.workDate])];
  const today = businessDateFor({
    startAt: context.deviceTime?.now ?? now,
    timezone: dates.timezone,
  });
  const priorPaid = original.handoff_paid_business_date as string | null;
  // The handoff posting date the payment branch can check: see the zero branch and handoffChange.
  const posting = !payment
    ? null
    : zeroPayment(payment) || handoffSplit === null
      ? priorPaid
      : handoffSplit === undefined
        ? null
        : (priorPaid ?? today);
  const closingDates = [...new Set([...workDates, ...(posting ? [posting] : [])])];
  const memberId = details.employeeMembershipId ?? record.employeeMembershipId;
  const recipient = handoffSplit?.recipientMembershipId ?? null;
  // The same targets cashTargets() derives: the original when it was confirmed, the final record when it will be.
  const finalStatus = payment
    ? zeroPayment(payment)
      ? "PENDING_PAYMENT"
      : "CONFIRMED"
    : original.status;
  const cash = new Map<string, { date: string; member: string }>();
  if (!created && original.status === "CONFIRMED") {
    const target = {
      date: original.business_date as string,
      member: original.employee_membership_id as string,
    };
    cash.set(cashKey(target.date, target.member), target);
  }
  if (finalStatus === "CONFIRMED")
    cash.set(cashKey(dates.workDate, memberId), { date: dates.workDate, member: memberId });
  const cashTargets = [...cash.values()];
  return {
    dates,
    start,
    workDates,
    today,
    closingDates,
    cashTargets,
    key: JSON.stringify([
      memberId,
      catalogIds(record, details),
      start,
      recipient,
      closingDates,
      [...cash.keys()],
    ]),
    read: () =>
      readEditPricing(context, scope, record, details, start, recipient, [
        context.database.prepare(closedDaysSql).bind(scope.storeId, JSON.stringify(closingDates)),
        ...cashTargets.map((target) =>
          context.database.prepare(settledCashSql).bind(scope.storeId, target.date, target.member),
        ),
      ]),
  };
}

/**
 * The created record as editDates and readEditPricing see it, derived from the create input alone (see prepareWorkRecordCreate).
 * Null when nothing should be read ahead, including a create that prepareWorkRecordCreate will refuse from local facts alone
 * (an employee writing another business day), so that refused request does not spend a pricing read.
 */
function createdRecordAhead(
  context: ApiContext,
  scope: StoreScope,
  create: CreateWorkRecordInput,
  now: string,
) {
  if (create.isPlaceholder) return null;
  const timezone = context.deviceTime?.timezone ?? scope.timezone;
  const startAt = new Date(create.startAt);
  const date = businessDateFor({ timezone, startAt });
  const today = businessDateFor({ timezone, startAt: context.deviceTime?.now ?? new Date(now) });
  if (
    !canWriteWorkRecord({
      role: scope.role,
      isCurrentBusinessDay: today === date,
      isDayClosed: false,
    })
  )
    return null;
  const service =
    create.durationMinutes === undefined && create.serviceItemId
      ? { sourceServiceItemId: create.serviceItemId }
      : null;
  const record = {
    employeeMembershipId: create.employeeMembershipId,
    businessDate: `${date}T00:00:00.000Z`,
    startAt: startAt.toISOString(),
    storeTimezoneSnapshot: timezone,
    serviceSnapshot: service,
    addonSnapshots: [],
    discountSnapshots: [],
  } as unknown as WorkRecordBody;
  const original: Row = {
    status: "PENDING_PAYMENT",
    business_date: date,
    employee_membership_id: create.employeeMembershipId,
    handoff_paid_business_date: null,
  };
  return { record, original };
}

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
}

function settledValue<T>(result: Settled<T>): T {
  if ("error" in result) throw result.error;
  return result.value;
}

function syncSnapshots(
  context: ApiContext,
  scope: StoreScope,
  table: string,
  id: string,
  transactionId: string,
  previous: Row[],
  next: Row[],
) {
  if (!previous.length && !next.length) return [];
  const { database } = context;
  const prior = new Map(previous.map((row) => [row.id, row]));
  const final = new Map(next.map((row) => [row.id, row]));
  const changes = [...new Set([...prior.keys(), ...final.keys()])].map((rowId) => ({
    id: rowId,
    before: prior.get(rowId) ?? null,
    after: final.get(rowId) ?? null,
  }));
  // Audit and row writes are grouped so saving a full 30-addon/30-discount record fits one D1 transaction.
  const payload = (rows: unknown) =>
    JSON.stringify(rows, (_key, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value,
    );
  const columns = next[0] ? Object.keys(next[0]) : [];
  return [
    ...(previous.length
      ? [database.prepare(`DELETE FROM ${table} WHERE work_record_id = ?`).bind(id)]
      : []),
    ...(next.length
      ? [
          database
            .prepare(
              `INSERT INTO ${table} (${columns.join(", ")})
      SELECT ${columns.map((column) => `json_extract(value, '$.${column}')`).join(", ")} FROM json_each(?)`,
            )
            .bind(payload(next)),
        ]
      : []),
    database
      .prepare(
        `INSERT INTO audit_row_changes (store_id, transaction_id, table_name, row_id, before_json, after_json)
      SELECT ?, ?, ?, json_extract(value, '$.id'), json_extract(value, '$.before'), json_extract(value, '$.after')
      FROM json_each(?)`,
      )
      .bind(scope.storeId, transactionId, table, payload(changes)),
  ];
}

export async function patchWorkRecord(context: ApiContext) {
  const input = validate(updateWorkRecordSchema.safeParse(await readForm(context.request)));
  return editWorkRecord(
    context,
    validate(uuidSchema.safeParse(context.params.recordId)),
    { details: input },
    "update",
    input,
  );
}

export async function saveWorkRecord(context: ApiContext) {
  const input = validate(saveWorkRecordSchema.safeParse(await readForm(context.request)));
  return editWorkRecord(
    context,
    validate(uuidSchema.safeParse(context.params.recordId)),
    input,
    "save",
    input,
  );
}

export async function createDetailedWorkRecord(context: ApiContext) {
  const input = validate(createDetailedWorkRecordSchema.safeParse(await readForm(context.request)));
  return editWorkRecord(context, crypto.randomUUID(), input, "detailed", input);
}

async function editWorkRecord(
  context: ApiContext,
  id: string,
  command: EditCommand,
  kind: "update" | "save" | "detailed",
  payload: object,
) {
  const { database } = context;
  const { details, payment } = command;
  const route =
    kind === "detailed"
      ? "work-records/detailed"
      : kind === "save"
        ? "work-records/:recordId/save"
        : "work-records/:recordId";
  const selection = (storeId: string) => ({
    sql: "SELECT * FROM work_records WHERE store_id = ? AND id = ?",
    args: [storeId, id],
    order: "r.id",
  });
  const transactionId = crypto.randomUUID();
  const versionScope = `work-record:${id}`;
  let workDates: string[] = [];
  let postingDate: string | null = null;

  return executeScopedStoreCommand(context, {
    route,
    status: kind === "detailed" ? 201 : 200,
    httpStatus: kind === "update" ? 200 : 201,
    payload: () => (kind === "detailed" ? payload : { recordId: id, input: payload }),
    // An edit reads its record and command version in the scope's own batch: every commit under work-record:<id> also
    // moves the record version that the UPDATE below guards. A detailed create's scope holds the UUID generated for this
    // request, so its version is 0 and it reads nothing ahead.
    ...(command.create
      ? {}
      : {
          versionScope: () => versionScope,
          reads: (storeId: string) => workRecordQueries(database, selection(storeId)),
        }),
    prepare: async (scope, _input, now, reads) => {
      // A detailed create's pricing reads depend only on its input, so they run alongside the create's own reads. They are
      // used only when the created record asks for exactly the same reads, and their errors surface where they always did.
      let ahead: { key: string; result: Promise<Settled<EditPricing>> } | null = null;
      const aheadRecord = command.create && createdRecordAhead(context, scope, command.create, now);
      if (aheadRecord) {
        try {
          const plan = editReadPlan(
            context,
            scope,
            aheadRecord.record,
            aheadRecord.original,
            true,
            command,
            now,
          );
          ahead = { key: plan.key, result: settle(plan.read()) };
        } catch {
          ahead = null;
        }
      }
      const created = command.create
        ? await prepareWorkRecordCreate(context, scope, command.create, id, now, transactionId)
        : null;
      const flat = created?.record ?? reads[0]?.results[0];
      const record = (created?.body ?? (created ? undefined : workRecordsFromResults(reads)[0])) as
        WorkRecordBody | undefined;
      if (!flat || !record || flat.deleted_at !== null) workRecordNotFound();
      const original = workRecordImage(flat);
      if (original.status === "PLACEHOLDER")
        throw new ApiHttpError(
          400,
          "PLACEHOLDER_READ_ONLY",
          "占位不包含记工或付款信息，只能删除或恢复",
        );
      if (!record.serviceSnapshot && original.status !== "PENDING_PAYMENT") {
        throw new ApiHttpError(409, "SERVICE_SNAPSHOT_MISSING", "记工缺少主要项目快照，无法修改");
      }
      const plan = editReadPlan(context, scope, record, original, created !== null, command, now);
      const { dates, start, today } = plan;
      workDates = plan.workDates;
      const readClosedDays = (days: string[]) =>
        database
          .prepare(closedDaysSql)
          .bind(scope.storeId, JSON.stringify(days))
          .all<{ business_date: string }>();
      const inputs = ahead?.key === plan.key ? settledValue(await ahead.result) : await plan.read();
      const { employee, store } = inputs;
      const payerChanged = employee.id !== record.employeeMembershipId;
      if (
        payerChanged &&
        original.handoff_amount_cents != null &&
        command.handoffSplit === undefined
      ) {
        throw new ApiHttpError(
          409,
          "HANDOFF_PAYER_CHANGED",
          "修改所属人员时，请同时更正或清除接手分成",
        );
      }
      const closed = new Set(inputs.extra[0]!.results.map((row) => row.business_date as string));
      const postingClosed = async (date: string) =>
        plan.closingDates.includes(date)
          ? closed.has(date)
          : (await readClosedDays([date])).results.length > 0;
      for (const date of workDates) {
        if (closed.has(date)) closedWorkDay(date);
        if (
          !canWriteWorkRecord({
            role: scope.role,
            isCurrentBusinessDay: today === date,
            isDayClosed: false,
          })
        ) {
          throw new ApiHttpError(
            403,
            "WORK_RECORD_WRITE_FORBIDDEN",
            "普通员工只能修改当前营业日的记工",
          );
        }
      }
      if (original.version !== details.version) workVersionConflict(record);
      const highlighted = details.isHighlighted ?? Boolean(original.is_highlighted);
      const excluded =
        details.isDispatchExcluded ??
        (Boolean(original.is_dispatch_excluded) ||
          (highlighted && !original.is_highlighted && store.excludeHighlightedFromDispatch));
      const suppressed =
        details.automaticDiscountSuppressed ?? Boolean(original.automatic_discount_suppressed);
      const priced = await priceEditedRecord(
        scope,
        inputs,
        record,
        details,
        payerChanged || dates.changed,
        dates.workDate,
        highlighted,
        suppressed,
      );
      const { service, addons, discounts } = priced;
      const previousService = record.serviceSnapshot ? toColumns(record.serviceSnapshot) : null;
      const previousPayment = record.payment ? toColumns(record.payment) : null;
      const serviceRow = service
        ? newSnapshot(id, service, previousService?.id as string | undefined)
        : null;
      const addonsRows = addons.map((addon) =>
        newSnapshot(id, addon, (addon as unknown as { id?: string }).id),
      );
      const discountsRows = discounts.map((discount) =>
        newSnapshot(id, { rateBps: null, ...discount }, (discount as { id?: string }).id),
      );
      const detailsChange = {
        ...editedFinance(original, service, addons, discounts),
        ...endForEdit(record, details, dates.start, dates.originalStart, service, addons),
        employee_membership_id: employee.id,
        business_date: dates.workDate,
        start_at: start,
        note: details.note ?? original.note,
        customer_type:
          details.customerType === undefined ? original.customer_type : details.customerType,
        customer_gender:
          details.customerGender === undefined ? original.customer_gender : details.customerGender,
        tip_settled_manual_flag: details.tipSettledManualFlag ?? original.tip_settled_manual_flag,
        large_fee_settled_manual_flag:
          details.largeFeeSettledManualFlag ?? original.large_fee_settled_manual_flag,
        is_highlighted: highlighted,
        is_dispatch_excluded: excluded,
        automatic_discount_suppressed: suppressed,
        manual_price_flag: priced.manualPrice,
        updated_by: scope.actorId,
        updated_at: now,
        version: details.version + 1,
      };
      const edited: Row = { ...original, ...detailsChange };
      function responseFor(row: Row, paymentRow: Row | null): WorkRecordBody {
        return {
          ...serializeWorkRecordFields(row),
          id,
          businessDate: row.business_date + "T00:00:00.000Z",
          employeeMembershipId: employee.id,
          storeTimezoneSnapshot: record!.storeTimezoneSnapshot,
          employee: {
            id: employee.id,
            displayName: employee.display_name,
            role: employee.role as WorkRecordBody["employee"]["role"],
            isServiceProvider: true,
          },
          serviceSnapshot: serviceRow && camelize(serviceRow),
          addonSnapshots: addonsRows.map(camelize),
          discountSnapshots: discountsRows.map(camelize),
          payment: paymentRow && camelize(paymentRow),
        };
      }
      const extraGuards: D1PreparedStatement[] = [];
      let final = edited;
      let nextPayment = previousPayment;
      let paymentAudit: D1PreparedStatement[] = [];
      let confirm = false;
      if (payment) {
        const zero = zeroPayment(payment);
        const priorPaidDate = original.handoff_paid_business_date as string | null;
        if (zero) {
          if (command.handoffSplit) paymentRequired();
          postingDate = priorPaidDate;
          if (postingDate && (await postingClosed(postingDate))) paidDayClosed(postingDate);
          final = { ...edited, ...pendingWorkPayment(), version: details.version + 2 };
          nextPayment = null;
          paymentAudit = auditMutation(context, scope, {
            action: "work_record.payment_pending",
            entityType: "work_record",
            entityId: id,
            businessDate: dates.workDate,
            now,
            transactionId,
            before: { status: edited.status, version: edited.version },
            after: { status: final.status, version: final.version },
          }).statements;
        } else {
          confirm = true;
          const normalized = {
            ...payment,
            giftCardSerialNumber: payment.giftCardSerialNumber?.trim() || null,
            giftCardIsOnline: isGiftCardUsername(payment.giftCardSerialNumber),
          };
          const handoff = handoffChange(
            original,
            edited,
            command.handoffSplit,
            today,
            employee.role,
          );
          postingDate = handoff.guardDate;
          if (postingDate && (await postingClosed(postingDate))) paidDayClosed(postingDate);
          if (handoff.validateRecipient)
            extraGuards.push(
              guardProvider(database, scope.storeId, requireProvider(inputs.recipient)),
            );
          const withHandoff = { ...edited, ...handoff.fields };
          const finance = computeWorkPayment(responseFor(withHandoff, previousPayment), normalized);
          const cents = financeValues(finance);
          const paid = Object.fromEntries(
            workPaymentAmounts.map((column) => [column, cents[column]!]),
          );
          const identifier = {
            gift_card_serial_number: normalized.giftCardSerialNumber,
            gift_card_is_online: normalized.giftCardIsOnline,
          };
          final = {
            ...withHandoff,
            ...cents,
            ...identifier,
            status: "CONFIRMED",
            version: details.version + 2,
          };
          nextPayment = {
            id: previousPayment?.id ?? crypto.randomUUID(),
            work_record_id: id,
            ...paid,
            ...identifier,
            confirmed_by: scope.actorId,
            confirmed_at: now,
            gift_card_used_at: giftCardUseTime(
              normalized.giftCardSerialNumber,
              original.gift_card_serial_number as string | null,
              (previousPayment?.gift_card_used_at as string | null | undefined) ?? null,
              now,
            ),
            updated_at: now,
            created_at: previousPayment?.created_at ?? now,
            version: Number(previousPayment?.version ?? 0) + 1,
          };
          paymentAudit = auditMutation(context, scope, {
            action: "work_record.payment_confirmed",
            entityType: "work_record",
            entityId: id,
            businessDate: dates.workDate,
            now,
            transactionId,
            before: {
              status: edited.status,
              customerType: edited.customer_type,
              customerGender: edited.customer_gender,
              version: edited.version,
            },
            after: {
              status: final.status,
              version: final.version,
              ...camelize(paid),
              ...camelize(identifier),
              actualServiceCollectedCents: finance.actualServiceCollectedCents,
              totalTipCents: finance.totalTipCents,
              employeeTotalIncomeCents: finance.employeeTotalIncomeCents,
              paymentDifferenceCents: finance.paymentDifferenceCents,
            },
          }).statements;
        }
      } else {
        if (command.handoffSplit) paymentRequired();
        assertHandoffBalance(edited);
      }
      if (postingDate && !workDates.includes(postingDate))
        extraGuards.push(requireOpenDay(database, scope.storeId, postingDate));
      const body = responseFor(final, nextPayment);
      const targets = cashTargets(created ? null : original, final, record, body);
      const targetKeys = targets.map((target) => cashKey(target.date, target.member));
      const prefetched =
        JSON.stringify(targetKeys) ===
        JSON.stringify(plan.cashTargets.map((target) => cashKey(target.date, target.member)));
      const cashResults = prefetched
        ? inputs.extra.slice(1)
        : targets.length
          ? await database.batch<Row>(
              targets.map((target) =>
                database.prepare(settledCashSql).bind(scope.storeId, target.date, target.member),
              ),
            )
          : [];
      const rules = inputs.payoutRules;
      const cashStatements = targets.flatMap((target, index) => {
        const settled = cashResults[index]?.results[0] ?? null;
        return [
          guardCashSettlement(context, scope, target.date, target.member, settled),
          ...(settled
            ? reopenCashSettlement(
                context,
                scope,
                settled,
                target.before,
                target.after,
                rules,
                now,
                transactionId,
              )
            : []),
        ];
      });
      const editedAudit = auditMutation(context, scope, {
        action: "work_record.updated",
        entityType: "work_record",
        entityId: id,
        businessDate: dates.workDate,
        now,
        transactionId,
        before: workEditAuditSnapshot(original),
        after: workEditAuditSnapshot(edited),
      });
      const fields = Object.fromEntries(
        Object.entries(final).filter(([key, value]) => original[key] !== value),
      );
      const priorRelations = created
        ? [[], [], [], []]
        : [
            previousService ? [previousService] : [],
            record.addonSnapshots.map(toColumns),
            record.discountSnapshots.map(toColumns),
            previousPayment ? [previousPayment] : [],
          ];
      const nextRelations = [
        serviceRow ? [serviceRow] : [],
        addonsRows,
        discountsRows,
        nextPayment ? [nextPayment] : [],
      ];
      return {
        versionScope,
        ...(created && { expectedVersion: 0 }),
        body,
        statements: [
          ...(created?.guards ?? []),
          ...workDates.map((date) => requireOpenDay(database, scope.storeId, date)),
          ...inputs.guards,
          ...extraGuards,
          ...(targets.length ? [guardPayoutHistory(database, scope.storeId, rules)] : []),
          ...(created
            ? [insertWorkRow(database, "work_records", final)]
            : [
                database
                  .prepare(
                    `UPDATE work_records SET ${workAssignments(Object.keys(fields))}
              WHERE store_id = ? AND id = ? AND version = ? AND deleted_at IS NULL`,
                  )
                  .bind(...workSqlValues(fields), scope.storeId, id, details.version),
                assertOneChanged(database),
              ]),
          auditRowChange(
            database,
            scope.storeId,
            transactionId,
            "work_records",
            id,
            created ? null : original,
            final,
          ),
          ...relationTables.flatMap((table, index) =>
            index === 3 && !payment
              ? []
              : syncSnapshots(
                  context,
                  scope,
                  table,
                  id,
                  transactionId,
                  priorRelations[index]!,
                  nextRelations[index]!,
                ),
          ),
          ...((payerChanged || confirm) && !created
            ? clearBotBindings(database, scope.storeId, id, now, transactionId)
            : []),
          ...(created?.board ?? []),
          ...(!created || payerChanged || dates.originalDate !== dates.workDate
            ? ensureBoardMembership(
                database,
                scope,
                dates.workDate,
                employee.id,
                now,
                transactionId,
              )
            : []),
          ...(created?.audit.statements ?? []),
          ...editedAudit.statements,
          ...cashStatements,
          ...handoffAudits(context, scope, id, original, final, now, transactionId),
          ...paymentAudit,
        ],
      };
    },
    onConflict: async (scope, _input, code) => {
      const allDates =
        postingDate && !workDates.includes(postingDate) ? [...workDates, postingDate] : workDates;
      const [permission, ...result] = await database.batch<Row>([
        confirmStoreScope(database, scope),
        ...workRecordQueries(database, selection(scope.storeId)),
        database
          .prepare(
            `SELECT business_date FROM business_day_closings WHERE store_id = ? AND status = 'CLOSED'
          AND business_date IN (SELECT value FROM json_each(?))`,
          )
          .bind(scope.storeId, JSON.stringify(allDates)),
      ]);
      if (!permission?.results.length) activeMembershipRequired();
      if (code === "CLOSING_CHANGED") {
        const closed = new Set(result[5]?.results.map((row) => row.business_date));
        for (const date of workDates) if (closed.has(date)) closedWorkDay(date);
        if (postingDate && closed.has(postingDate)) paidDayClosed(postingDate);
      }
      const latest = workRecordsFromResults(result)[0];
      if (latest) workVersionConflict(latest);
      if (command.create)
        throw new ApiHttpError(
          409,
          "WORK_RECORD_VERSION_CONFLICT",
          "店铺、员工或项目设置已经变化，请刷新后重试",
        );
      workRecordNotFound();
    },
  });
}
