import {
  refreshWorkRecordCommission,
  type CommissionRefreshRecord,
} from "../../api/src/stores/commission-refresh-values.ts";
import type { ApiContext } from "./api-http.mts";
import { indexAuditEvents } from "./audit-d1.mts";
import { requireOpenDay } from "./board-d1.mts";
import { cashSettlementMoney } from "./cash-settlement-values.mts";
import { moneyProjection } from "./d1-values.mts";
import type { StoreScope } from "./store-scope.mts";
import { guardCashSettlement, reopenCashSettlementForRecords } from "./work-record-effects.mts";
import { workRecordQueries, workRecordsFromResults } from "./work-record-read.mts";

type Row = Record<string, unknown>;
type WorkRecord = CommissionRefreshRecord & { id: string; version: number };
type CommissionDefault = { id: string; version: number; default_commission_bps: number | null };
type ItemCommission = { item_type: string; item_id: string; commission_bps: number };

const closingCondition =
  "SELECT 1 FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED'";
const eligibleRecords =
  "store_id = ? AND business_date = ? AND employee_membership_id = ? AND deleted_at IS NULL AND status <> 'PLACEHOLDER'";
const eligibleOpenRecords = `${eligibleRecords} AND NOT EXISTS (${closingCondition})`;
const rerateReason = "当前营业日按最新员工提成设置重新计算";
const reopenReason = "提成重算改变了员工当天应结金额，需要重新确认现金结算";
export const commissionCatalogs = {
  SERVICE: {
    table: "service_items",
    snapshot: "work_record_service_snapshots",
    foreignKey: "source_service_item_id",
  },
  ADDON: {
    table: "addon_items",
    snapshot: "work_record_addon_snapshots",
    foreignKey: "source_addon_item_id",
  },
} as const;

export function commissionRefreshQueries(
  database: D1Database,
  store: string,
  date: string,
  member: string,
) {
  const args = [store, date, member, store, date];
  return [
    database.prepare(closingCondition).bind(store, date),
    database
      .prepare(
        `SELECT c.*, ${moneyProjection("c", cashSettlementMoney)} FROM daily_cash_settlements c
      WHERE c.store_id = ? AND c.business_date = ? AND c.membership_id = ? AND c.status = 'SETTLED' AND c.deleted_at IS NULL`,
      )
      .bind(store, date, member),
    database
      .prepare(
        `SELECT item_type, item_id, commission_bps FROM employee_item_commissions
      WHERE store_id = ? AND membership_id = ? AND effective_to IS NULL ORDER BY effective_from, id`,
      )
      .bind(store, member),
    ...Object.values(commissionCatalogs).map(({ table, snapshot, foreignKey }) =>
      database
        .prepare(
          `
      SELECT i.id, i.version, i.default_commission_bps FROM ${table} i WHERE i.store_id = ? AND i.id IN (
        SELECT s.${foreignKey} FROM ${snapshot} s JOIN (SELECT id FROM work_records WHERE ${eligibleOpenRecords}) r ON r.id = s.work_record_id
      )`,
        )
        .bind(store, ...args),
    ),
    ...workRecordQueries(database, {
      sql: `SELECT * FROM work_records WHERE ${eligibleOpenRecords}`,
      args,
      order: "r.id",
      boardView: true,
    }),
  ];
}

interface RefreshOptions {
  membershipId: string;
  businessDate: string;
  employeeDefaultBps: number | null;
  storeDefaultBps: number;
  payrollRules: string | null;
  item?: { type: "SERVICE" | "ADDON"; id: string; bps: number | null };
  now: string;
  transactionId: string;
}

function recordVersionGuard(database: D1Database, args: string[], records: WorkRecord[]) {
  return database
    .prepare(
      `WITH eligible AS (
    SELECT id, version FROM work_records WHERE ${eligibleRecords}
  ), expected AS (
    SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.version') AS version FROM json_each(?)
  )
  INSERT INTO command_preconditions (kind, ok) VALUES ('version',
    (SELECT COUNT(*) FROM eligible) = ? AND (SELECT COUNT(*) FROM eligible e JOIN expected x USING (id, version)) = ?
  )`,
    )
    .bind(
      ...args,
      JSON.stringify(records.map(({ id, version }) => ({ id, version }))),
      records.length,
      records.length,
    );
}

function catalogVersionGuard(
  database: D1Database,
  table: string,
  storeId: string,
  items: CommissionDefault[],
) {
  return database
    .prepare(
      `WITH expected AS (
    SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.version') AS version FROM json_each(?)
  )
  INSERT INTO command_preconditions (kind, ok) VALUES ('version', (
    SELECT COUNT(*) FROM ${table} i JOIN expected e USING (id, version) WHERE i.store_id = ?
  ) = ?)`,
    )
    .bind(JSON.stringify(items.map(({ id, version }) => ({ id, version }))), storeId, items.length);
}

function snapshotUpdate(
  database: D1Database,
  table: string,
  snapshots: NonNullable<ReturnType<typeof refreshWorkRecordCommission>>["addons"],
) {
  return database
    .prepare(
      `UPDATE ${table} AS s SET commission_bps = json_extract(j.value, '$.commissionBps'),
    commission_source = json_extract(j.value, '$.commissionSource'), wage_cents = json_extract(j.value, '$.wageCents')
    FROM json_each(?) j WHERE s.id = json_extract(j.value, '$.id')`,
    )
    .bind(
      JSON.stringify(
        snapshots.map((s) => ({
          id: s.id,
          commissionBps: s.commissionBps,
          commissionSource: s.commissionSource,
          wageCents: s.wageCents.toString(),
        })),
      ),
    );
}

export function prepareCommissionRefresh(
  context: ApiContext,
  scope: StoreScope,
  results: D1Result<Row>[],
  options: RefreshOptions,
) {
  const { database } = context;
  const { membershipId, businessDate, now, item, payrollRules, transactionId } = options;
  const [closing, settlements, history, services, addons, ...work] = results;
  if (closing?.results.length) {
    return {
      count: 0,
      statements: [
        database
          .prepare(
            `INSERT INTO command_preconditions (kind, ok) VALUES ('version',
      EXISTS (${closingCondition}))`,
          )
          .bind(scope.storeId, businessDate),
      ],
    };
  }
  const records = workRecordsFromResults(work, true) as unknown as WorkRecord[];
  const employeeItems = new Map(
    (history!.results as ItemCommission[]).map((row) => [
      `${row.item_type}:${row.item_id}`,
      row.commission_bps,
    ]),
  );
  const serviceItems = services!.results as CommissionDefault[];
  const addonItems = addons!.results as CommissionDefault[];
  if (item) {
    const key = `${item.type}:${item.id}`;
    if (item.bps === null) employeeItems.delete(key);
    else employeeItems.set(key, item.bps);
  }
  const defaults = {
    employeeDefaultBps: options.employeeDefaultBps,
    storeDefaultBps: options.storeDefaultBps,
    employeeItems,
    serviceItems: new Map(serviceItems.map((i) => [i.id, i.default_commission_bps])),
    addonItems: new Map(addonItems.map((i) => [i.id, i.default_commission_bps])),
  };
  const changes = records.flatMap((record) => {
    const change = refreshWorkRecordCommission(record, defaults);
    return change ? [{ record, ...change }] : [];
  });
  const statements = [
    requireOpenDay(database, scope.storeId, businessDate),
    recordVersionGuard(database, [scope.storeId, businessDate, membershipId], records),
    ...(serviceItems.length
      ? [catalogVersionGuard(database, "service_items", scope.storeId, serviceItems)]
      : []),
    ...(addonItems.length
      ? [catalogVersionGuard(database, "addon_items", scope.storeId, addonItems)]
      : []),
  ];
  if (!changes.length) return { count: 0, statements };

  const encoded = JSON.stringify(
    changes.map(({ record, wages }) => ({ id: record.id, ...wages })),
    (_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value),
  );
  const audit = changes.map(({ record, service, wages }) => ({
    id: crypto.randomUUID(),
    recordId: record.id,
    before: {
      mainServiceCommissionBps: record.serviceSnapshot!.commissionBps,
      totalLargeFeeWageCents: record.totalLargeFeeWageCents.toString(),
      version: record.version,
    },
    after: {
      mainServiceCommissionBps: service.commissionBps,
      totalLargeFeeWageCents: wages.totalLargeFeeWageCents.toString(),
      version: record.version + 1,
    },
  }));
  statements.push(
    snapshotUpdate(
      database,
      "work_record_service_snapshots",
      changes.map((row) => row.service),
    ),
    snapshotUpdate(
      database,
      "work_record_addon_snapshots",
      changes.flatMap((row) => row.addons),
    ),
    database
      .prepare(
        `UPDATE work_records AS r SET
      main_service_wage_cents = json_extract(j.value, '$.mainServiceWageCents'),
      addon_wage_cents = json_extract(j.value, '$.addonWageCents'),
      total_large_fee_wage_cents = json_extract(j.value, '$.totalLargeFeeWageCents'),
      employee_total_income_cents = CASE WHEN r.status = 'CONFIRMED' THEN json_extract(j.value, '$.employeeTotalIncomeCents') ELSE r.employee_total_income_cents END,
      cash_allocated_service_wage_cents = CASE WHEN r.status = 'CONFIRMED' THEN json_extract(j.value, '$.cashAllocatedServiceWageCents') ELSE r.cash_allocated_service_wage_cents END,
      cash_acquired_service_wage_cents = CASE WHEN r.status = 'CONFIRMED' THEN json_extract(j.value, '$.cashAcquiredServiceWageCents') ELSE r.cash_acquired_service_wage_cents END,
      cash_wage_shortfall_cents = CASE WHEN r.status = 'CONFIRMED' THEN json_extract(j.value, '$.cashWageShortfallCents') ELSE r.cash_wage_shortfall_cents END,
      version = r.version + 1, updated_at = ?, updated_by = ?
      FROM json_each(?) j WHERE r.id = json_extract(j.value, '$.id') AND r.store_id = ? AND r.business_date = ? AND r.employee_membership_id = ?`,
      )
      .bind(now, scope.actorId, encoded, scope.storeId, businessDate, membershipId),
    database
      .prepare(
        `INSERT INTO audit_logs (id, store_id, actor_user_id, actor_membership_id, source, action, entity_type,
      entity_id, business_date, before_json, after_json, reason, request_id, actor_snapshot_json, created_at)
      SELECT json_extract(j.value, '$.id'), m.store_id, ?, m.id, 'system', 'work_record.commission_refreshed', 'work_record',
        json_extract(j.value, '$.recordId'), ?, json_extract(j.value, '$.before'), json_extract(j.value, '$.after'), ?, ?,
        json_object('id', m.id, 'displayName', m.display_name, 'role', m.role), ?
      FROM json_each(?) j JOIN store_memberships m ON m.id = ? AND m.store_id = ?`,
      )
      .bind(
        scope.actorId,
        businessDate,
        rerateReason,
        context.requestId,
        now,
        JSON.stringify(audit),
        scope.id,
        scope.storeId,
      ),
    ...indexAuditEvents(
      database,
      audit.map((row) => row.id),
      transactionId,
    ),
  );
  const confirmed = changes.filter(({ record }) => record.status === "CONFIRMED");
  if (confirmed.length) {
    const settled = settlements?.results[0] ?? null;
    statements.push(guardCashSettlement(context, scope, businessDate, membershipId, settled));
    if (settled)
      statements.push(
        ...reopenCashSettlementForRecords(
          context,
          scope,
          settled,
          confirmed.map(({ record }) => record),
          confirmed.map(({ record, wages }) => ({ ...record, ...wages })),
          payrollRules,
          now,
          transactionId,
          reopenReason,
        ),
      );
  }
  return { count: changes.length, statements };
}
