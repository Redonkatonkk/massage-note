import { automaticDiscounts } from "../../api/src/common/automatic-discounts.ts";
import {
  chooseServicePriceOption,
  servicePriceSnapshot,
  ServicePriceSelectionError,
} from "../../api/src/common/service-price-selection.ts";
import {
  createWorkRecordSchema,
  type CreateWorkRecordInput,
} from "../../../packages/contracts/src/work-record.ts";
import { businessDateFor } from "../../../packages/domain/src/business-day.ts";
import {
  resolveCommission,
  resolveCustomItemCommission,
} from "../../../packages/domain/src/commission.ts";
import { multiplyByBps } from "../../../packages/domain/src/money.ts";
import { canWriteWorkRecord } from "../../../packages/domain/src/permission.ts";
import { ApiHttpError, readForm, validate, type ApiContext } from "./api-http.mts";
import { auditMutation, auditRowChange } from "./audit-d1.mts";
import { ensureBoardMembership, requireOpenDay } from "./board-d1.mts";
import { camelize, moneyProjection, restoreMoneyColumns } from "./d1-values.mts";
import { executeScopedStoreCommand } from "./store-command.mts";
import { activeMembershipRequired, confirmStoreScope, type StoreScope } from "./store-scope.mts";
import { serializeWorkRecordFields } from "./work-record-read.mts";

interface PricingStore {
  version: number;
  excludeHighlightedFromDispatch: boolean;
  globalCommissionBps: number;
  mondayThursdayAutoDiscountEnabled: boolean;
  mondayThursdayAutoDiscountThresholdCents: bigint;
  mondayThursdayAutoDiscountAmountCents: bigint;
}
interface EmployeePricing {
  id: string;
  displayName: string;
  role: string;
  version: number;
  defaultCommissionBps: number | null;
}
interface CatalogPrice {
  id: string;
  durationMinutes: number;
  priceCents: bigint;
  priceOptionLabel: string | null;
  automaticDiscountAmountCents: bigint | null;
  automaticDiscountRateBps: number | null;
}

const activeProvider =
  "store_id = ? AND id = ? AND status = 'ACTIVE' AND deleted_at IS NULL AND is_service_provider = 1";
const activeCatalogItem = "store_id = ? AND id = ? AND is_enabled = 1 AND deleted_at IS NULL";
const defaultCommission = `SELECT COALESCE(id || ':' || commission_bps, '') AS token, commission_bps AS bps
  FROM employee_default_commissions
  WHERE store_id = ? AND membership_id = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?) ORDER BY effective_from DESC LIMIT 1`;
const itemCommission = `SELECT COALESCE(id || ':' || commission_bps, '') AS token, commission_bps AS bps
  FROM employee_item_commissions
  WHERE store_id = ? AND membership_id = ? AND effective_from <= ? AND (effective_to IS NULL OR effective_to > ?)
  AND item_id = ? AND item_type = 'SERVICE' ORDER BY effective_from DESC LIMIT 1`;

export function insertWorkRow(database: D1Database, table: string, row: Record<string, unknown>) {
  const columns = Object.keys(row);
  return database
    .prepare(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    )
    .bind(
      ...Object.values(row).map((value) =>
        typeof value === "bigint"
          ? value.toString()
          : typeof value === "boolean"
            ? Number(value)
            : value,
      ),
    );
}

function storeSettings(row: Record<string, unknown>): PricingStore {
  return camelize({
    ...restoreMoneyColumns(row),
    exclude_highlighted_from_dispatch: Boolean(row.exclude_highlighted_from_dispatch),
    monday_thursday_auto_discount_enabled: Boolean(row.monday_thursday_auto_discount_enabled),
  }) as unknown as PricingStore;
}

function priceChoice(options: CatalogPrice[], input: CreateWorkRecordInput) {
  try {
    return chooseServicePriceOption(options, {
      durationMinutes: input.serviceDurationMinutes,
      optionId: input.servicePriceOptionId,
    });
  } catch (error) {
    if (error instanceof ServicePriceSelectionError)
      throw new ApiHttpError(400, error.details.code, error.details.messageZh);
    throw error;
  }
}

function newService(
  input: CreateWorkRecordInput,
  store: PricingStore,
  employeeDefaultBps: number | null,
  employeeItemBps: number | null,
  item: Record<string, unknown> | null,
  options: CatalogPrice[],
  recordId: string,
) {
  if (input.isPlaceholder || input.durationMinutes !== undefined) return null;
  let name: string;
  let short: string;
  let price: bigint;
  let duration: number;
  let option: CatalogPrice | null = null;
  let commission: ReturnType<typeof resolveCommission>;
  if (input.serviceItemId) {
    if (!item) throw new ApiHttpError(404, "SERVICE_ITEM_NOT_FOUND", "主要项目不存在或已经停用");
    option = priceChoice(options, input);
    name = item.full_name as string;
    short = item.short_name as string;
    price = option.priceCents;
    duration = option.durationMinutes;
    commission = resolveCommission({
      employeeItemBps,
      itemDefaultBps: item.default_commission_bps as number | null,
      employeeDefaultBps,
      storeDefaultBps: store.globalCommissionBps,
    });
  } else {
    const custom = input.customService;
    if (!custom)
      throw new ApiHttpError(400, "SERVICE_SELECTION_REQUIRED", "请选择预设项目或填写自定义项目");
    name = custom.name;
    short = custom.shortName;
    price = BigInt(custom.amountCents);
    duration = custom.durationMinutes;
    commission = resolveCustomItemCommission({
      employeeDefaultBps,
      storeDefaultBps: store.globalCommissionBps,
    });
  }
  const snapshot = option && servicePriceSnapshot(option);
  return {
    id: crypto.randomUUID(),
    work_record_id: recordId,
    source_service_item_id: input.serviceItemId ?? null,
    is_custom: option === null,
    name,
    short_name: short,
    amount_cents: price,
    duration_minutes: duration,
    commission_bps: commission.bps,
    commission_source: commission.source,
    wage_cents: multiplyByBps(price, commission.bps),
    automatic_discount_amount_cents: option?.automaticDiscountAmountCents ?? null,
    automatic_discount_rate_bps: option?.automaticDiscountRateBps ?? null,
    source_service_price_option_id: snapshot?.sourceServicePriceOptionId ?? null,
    price_option_label: snapshot?.priceOptionLabel ?? null,
    catalog_price_cents: snapshot?.catalogPriceCents ?? null,
  };
}

export function closedWorkDay(date: string): never {
  throw new ApiHttpError(
    409,
    "BUSINESS_DAY_CLOSED",
    "该营业日已经日结，请先取消日结再修改记工",
    undefined,
    { businessDate: date },
  );
}

export async function createWorkRecord(context: ApiContext) {
  // NAS validates the body after the membership: the body is read now, and judged by `input` after the scope checks.
  const form = await readForm(context.request).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  const recordId = crypto.randomUUID();
  const createDate = (scope: StoreScope, input: CreateWorkRecordInput) =>
    businessDateFor({
      startAt: input.startAt,
      timezone: context.deviceTime?.timezone ?? scope.timezone,
    });
  return executeScopedStoreCommand(context, {
    route: "work-records",
    status: 201,
    input: () => {
      if ("error" in form) throw form.error;
      return validate(createWorkRecordSchema.safeParse(form.value));
    },
    payload: (input) => input,
    prepare: async (scope, input, now) => {
      const plan = await prepareWorkRecordCreate(context, scope, input, recordId, now);
      // The scope holds the UUID generated for this request above, so no other request can have committed under it.
      return {
        versionScope: `work-record:${recordId}`,
        expectedVersion: 0,
        statements: [
          ...plan.guards,
          insertWorkRow(context.database, "work_records", plan.record),
          auditRowChange(
            context.database,
            scope.storeId,
            plan.audit.transactionId,
            "work_records",
            recordId,
            null,
            plan.record,
          ),
          ...(plan.service
            ? [
                insertWorkRow(context.database, "work_record_service_snapshots", plan.service),
                auditRowChange(
                  context.database,
                  scope.storeId,
                  plan.audit.transactionId,
                  "work_record_service_snapshots",
                  plan.service.id,
                  null,
                  plan.service,
                ),
              ]
            : []),
          ...plan.discounts.flatMap((row) => [
            insertWorkRow(context.database, "work_record_discount_snapshots", row),
            auditRowChange(
              context.database,
              scope.storeId,
              plan.audit.transactionId,
              "work_record_discount_snapshots",
              row.id,
              null,
              row,
            ),
          ]),
          ...plan.board,
          ...plan.audit.statements,
        ],
        body: plan.body,
      };
    },
    onConflict: (scope, input, code) => {
      if (code === "CLOSING_CHANGED") closedWorkDay(createDate(scope, input));
      throw new ApiHttpError(
        409,
        "WORK_RECORD_VERSION_CONFLICT",
        "店铺、员工或项目设置已经变化，请刷新后重试",
      );
    },
  });
}

export async function prepareWorkRecordCreate(
  context: ApiContext,
  scope: StoreScope,
  input: CreateWorkRecordInput,
  recordId: string,
  now: string,
  transactionId?: string,
) {
  const { database } = context;
  const startAt = new Date(input.startAt);
  const timezone = context.deviceTime?.timezone ?? scope.timezone;
  const date = businessDateFor({ timezone, startAt });
  const today = businessDateFor({ timezone, startAt: context.deviceTime?.now ?? new Date(now) });
  const id = input.employeeMembershipId;
  const start = startAt.toISOString();
  const effective = [scope.storeId, id, start, start];
  const discountColumns = [
    "monday_thursday_auto_discount_threshold_cents",
    "monday_thursday_auto_discount_amount_cents",
  ];
  const [permission, settings, providers, closing, defaults, items, priceOptions, overrides] =
    await database.batch<Record<string, unknown>>([
      confirmStoreScope(database, scope),
      database
        .prepare(
          `SELECT s.version, s.exclude_highlighted_from_dispatch, s.global_commission_bps, s.monday_thursday_auto_discount_enabled,
      ${moneyProjection("s", discountColumns)} FROM stores s WHERE s.id = ?`,
        )
        .bind(scope.storeId),
      database
        .prepare(
          `SELECT id, display_name, role, version, default_commission_bps FROM store_memberships WHERE ${activeProvider}`,
        )
        .bind(scope.storeId, id),
      database
        .prepare(
          "SELECT id FROM business_day_closings WHERE store_id = ? AND business_date = ? AND status = 'CLOSED' LIMIT 1",
        )
        .bind(scope.storeId, date),
      database.prepare(defaultCommission).bind(...effective),
      database
        .prepare(
          `SELECT id, full_name, short_name, default_commission_bps, version FROM service_items WHERE ${activeCatalogItem}`,
        )
        .bind(scope.storeId, input.serviceItemId ?? null),
      database
        .prepare(
          `SELECT p.id, p.duration_minutes, p.price_option_label, p.automatic_discount_rate_bps,
      ${moneyProjection("p", ["price_cents", "automatic_discount_amount_cents"])}
      FROM service_item_price_options p JOIN service_items i ON i.id = p.service_item_id
      WHERE i.store_id = ? AND i.id = ? ORDER BY p.position, p.duration_minutes, p.id`,
        )
        .bind(scope.storeId, input.serviceItemId ?? null),
      database.prepare(itemCommission).bind(...effective, input.serviceItemId ?? null),
    ]);
  if (!permission?.results.length) activeMembershipRequired();
  const employee =
    providers?.results[0] && (camelize(providers.results[0]) as unknown as EmployeePricing);
  if (!employee)
    throw new ApiHttpError(404, "SERVICE_PROVIDER_NOT_FOUND", "没有找到该店的在职服务人员");
  if (closing?.results.length) closedWorkDay(date);
  if (
    !canWriteWorkRecord({
      role: scope.role,
      isCurrentBusinessDay: today === date,
      isDayClosed: false,
    })
  ) {
    throw new ApiHttpError(403, "WORK_RECORD_WRITE_FORBIDDEN", "普通员工只能修改当前营业日的记工");
  }
  const store = storeSettings(settings!.results[0]!);
  const storedItem = items?.results[0] ?? null;
  const employeeDefault = defaults?.results[0];
  const employeeItem = overrides?.results[0];
  const options = (priceOptions?.results ?? []).map(
    (row) => camelize(restoreMoneyColumns(row)) as unknown as CatalogPrice,
  );
  const service = newService(
    input,
    store,
    (employeeDefault?.bps as number | undefined) ?? employee.defaultCommissionBps,
    (employeeItem?.bps as number | undefined) ?? null,
    storedItem,
    options,
    recordId,
  );
  const placeholder = input.isPlaceholder === true;
  const duration = service?.duration_minutes ?? input.durationMinutes ?? null;
  const end =
    duration === null ? null : new Date(startAt.getTime() + duration * 60_000).toISOString();
  const highlighted = !placeholder && Boolean(input.isHighlighted);
  const excluded =
    !placeholder &&
    (input.isDispatchExcluded ?? (highlighted && store.excludeHighlightedFromDispatch));
  const amount = service?.amount_cents ?? 0n;
  const wage = service?.wage_cents ?? 0n;
  const discounts = service
    ? automaticDiscounts(
        store,
        date,
        {
          amountCents: amount,
          automaticDiscountAmountCents: service.automatic_discount_amount_cents,
          automaticDiscountRateBps: service.automatic_discount_rate_bps,
        },
        amount,
        [],
        highlighted,
      ).map((row) => ({
        id: crypto.randomUUID(),
        work_record_id: recordId,
        source_discount_item_id: row.sourceDiscountItemId,
        is_custom: row.isCustom,
        name: row.name,
        amount_cents: row.amountCents,
        position: row.position,
        is_automatic: row.isAutomatic,
        rate_bps: null,
      }))
    : [];
  const discount = discounts.reduce((total, row) => total + row.amount_cents, 0n);
  const record = {
    id: recordId,
    store_id: scope.storeId,
    employee_membership_id: employee.id,
    business_date: date,
    store_timezone_snapshot: timezone,
    business_cutoff_snapshot: scope.businessCutoffLocal,
    start_at: start,
    end_at: end,
    actual_duration_minutes: duration,
    status: placeholder ? "PLACEHOLDER" : "PENDING_PAYMENT",
    main_service_amount_cents: amount,
    addon_total_cents: 0n,
    gross_fee_base_cents: amount,
    discount_total_cents: discount,
    discounted_fee_performance_cents: amount - discount,
    cash_service_cents: null,
    card_service_cents: null,
    cash_tip_cents: null,
    card_tip_cents: null,
    total_tip_cents: null,
    actual_service_collected_cents: null,
    customer_total_paid_cents: null,
    payment_difference_cents: null,
    main_service_wage_cents: wage,
    addon_wage_cents: 0n,
    total_large_fee_wage_cents: wage,
    employee_total_income_cents: null,
    cash_allocated_service_wage_cents: null,
    cash_acquired_service_wage_cents: null,
    cash_wage_shortfall_cents: null,
    tip_settled_manual_flag: false,
    large_fee_settled_manual_flag: false,
    note: "",
    version: 1,
    deleted_at: null,
    deleted_by: null,
    delete_reason: null,
    created_by: scope.actorId,
    updated_by: scope.actorId,
    created_at: now,
    updated_at: now,
    manual_price_flag: false,
    automatic_discount_suppressed: false,
    gift_card_serial_number: null,
    gift_card_service_cents: null,
    gift_card_tip_cents: null,
    is_highlighted: highlighted,
    is_dispatch_excluded: excluded,
    gift_card_is_online: false,
    customer_type: placeholder ? null : (input.customerType ?? null),
    customer_gender: placeholder ? null : (input.customerGender ?? null),
    handoff_recipient_membership_id: null,
    handoff_amount_cents: null,
    handoff_paid_business_date: null,
    handoff_from_drawer: null,
  };
  const baseAudit = {
    employeeMembershipId: id,
    businessDate: date,
    startAt: start,
    status: record.status,
    version: record.version,
  };
  const after = service
    ? {
        ...baseAudit,
        endAt: end,
        serviceName: service.name,
        amountCents: amount,
        commissionBps: service.commission_bps,
        commissionSource: service.commission_source,
        customerType: record.customer_type,
        customerGender: record.customer_gender,
        isHighlighted: highlighted,
        isDispatchExcluded: excluded,
      }
    : {
        ...baseAudit,
        customerType: record.customer_type,
        customerGender: record.customer_gender,
        ...(!placeholder && {
          endAt: end,
          durationMinutes: duration,
          isHighlighted: highlighted,
          isDispatchExcluded: excluded,
        }),
      };
  const audit = auditMutation(context, scope, {
    action: placeholder
      ? "work_record.placeholder_created"
      : service?.is_custom
        ? "work_record.created_with_custom_service"
        : "work_record.created",
    entityType: "work_record",
    entityId: recordId,
    businessDate: date,
    now,
    before: null,
    after,
    ...(transactionId !== undefined && { transactionId }),
  });
  const versionCheck = (sql: string, args: unknown[]) =>
    database
      .prepare(`INSERT INTO command_preconditions (kind, ok) VALUES ('version', EXISTS (${sql}))`)
      .bind(...args);
  const commissionCheck = (sql: string, args: unknown[], token: unknown) =>
    database
      .prepare(
        `
    INSERT INTO command_preconditions (kind, ok)
    VALUES ('version', (SELECT token FROM (${sql})) IS ?)`,
      )
      .bind(...args, token ?? null);
  const guards = [
    requireOpenDay(database, scope.storeId, date),
    versionCheck(
      "SELECT 1 FROM stores WHERE id = ? AND version = ? AND timezone = ? AND business_cutoff_local = ?",
      [scope.storeId, store.version, scope.timezone, scope.businessCutoffLocal],
    ),
    versionCheck(`SELECT 1 FROM store_memberships WHERE ${activeProvider} AND version = ?`, [
      scope.storeId,
      id,
      employee.version,
    ]),
    ...(service ? [commissionCheck(defaultCommission, effective, employeeDefault?.token)] : []),
    ...(storedItem && service
      ? [
          versionCheck(`SELECT 1 FROM service_items WHERE ${activeCatalogItem} AND version = ?`, [
            scope.storeId,
            storedItem.id,
            storedItem.version,
          ]),
          commissionCheck(itemCommission, [...effective, input.serviceItemId], employeeItem?.token),
        ]
      : []),
  ];
  return {
    record,
    service,
    discounts,
    guards,
    audit,
    board: ensureBoardMembership(database, scope, date, employee.id, now, audit.transactionId),
    body: {
      ...serializeWorkRecordFields(record),
      employee: {
        id: employee.id,
        displayName: employee.displayName,
        role: employee.role,
        isServiceProvider: true,
      },
      serviceSnapshot: service && camelize(service),
      addonSnapshots: [],
      discountSnapshots: discounts.map(camelize),
      payment: null,
    },
  };
}
