import {
  compactFinanceGiftCardSaleFields,
  compactFinanceRecordFields,
  type FinanceDetailsView,
  type FinanceQuery,
} from "../../../packages/contracts/src/finance.ts";
import { serializeApiJson } from "./api-http.mts";
import {
  financeBatchHead,
  financeFilters,
  financeGiftCardSaleFilter,
  financeMembersCte,
  financeMembershipIds,
  financeStatement,
  financeRecordFilter,
  selectedAmountSql,
  type FinanceContext,
} from "./finance-query-context.mts";
import {
  booleanJson,
  jsonObjectSql,
  nestedJson,
  tableFields,
  unsafeIntegerSql,
  type JsonField,
} from "./finance-query-json.mts";

type Row = Record<string, unknown>;

// Column lists mirror migrations/0002_business_schema.sql; tests compare them with the live D1 schema.
export const workRecordColumns = [
  "id",
  "store_id",
  "employee_membership_id",
  "business_date",
  "store_timezone_snapshot",
  "business_cutoff_snapshot",
  "start_at",
  "end_at",
  "actual_duration_minutes",
  "status",
  "main_service_amount_cents",
  "addon_total_cents",
  "gross_fee_base_cents",
  "discount_total_cents",
  "discounted_fee_performance_cents",
  "cash_service_cents",
  "card_service_cents",
  "cash_tip_cents",
  "card_tip_cents",
  "total_tip_cents",
  "actual_service_collected_cents",
  "customer_total_paid_cents",
  "payment_difference_cents",
  "main_service_wage_cents",
  "addon_wage_cents",
  "total_large_fee_wage_cents",
  "employee_total_income_cents",
  "cash_allocated_service_wage_cents",
  "cash_acquired_service_wage_cents",
  "cash_wage_shortfall_cents",
  "tip_settled_manual_flag",
  "large_fee_settled_manual_flag",
  "note",
  "version",
  "deleted_at",
  "deleted_by",
  "delete_reason",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
  "manual_price_flag",
  "automatic_discount_suppressed",
  "gift_card_serial_number",
  "gift_card_service_cents",
  "gift_card_tip_cents",
  "is_highlighted",
  "is_dispatch_excluded",
  "gift_card_is_online",
  "customer_type",
  "customer_gender",
  "handoff_recipient_membership_id",
  "handoff_amount_cents",
  "handoff_paid_business_date",
  "handoff_from_drawer",
] as const;
const workRecordKinds = {
  booleans: [
    "tip_settled_manual_flag",
    "large_fee_settled_manual_flag",
    "manual_price_flag",
    "automatic_discount_suppressed",
    "is_highlighted",
    "is_dispatch_excluded",
    "gift_card_is_online",
    "handoff_from_drawer",
  ],
  dates: ["business_date", "handoff_paid_business_date"],
};
const workRecordMoney = workRecordColumns.filter((column) => column.endsWith("_cents"));

export const snapshotTables = {
  work_record_service_snapshots: {
    columns: [
      "id",
      "work_record_id",
      "source_service_item_id",
      "is_custom",
      "name",
      "short_name",
      "amount_cents",
      "duration_minutes",
      "commission_bps",
      "commission_source",
      "wage_cents",
      "automatic_discount_amount_cents",
      "automatic_discount_rate_bps",
      "source_service_price_option_id",
      "price_option_label",
      "catalog_price_cents",
    ],
    booleans: ["is_custom"],
  },
  work_record_addon_snapshots: {
    columns: [
      "id",
      "work_record_id",
      "source_addon_item_id",
      "is_custom",
      "name",
      "short_name",
      "amount_cents",
      "duration_minutes",
      "commission_bps",
      "commission_source",
      "wage_cents",
      "position",
    ],
    booleans: ["is_custom"],
  },
  work_record_discount_snapshots: {
    columns: [
      "id",
      "work_record_id",
      "source_discount_item_id",
      "is_custom",
      "name",
      "amount_cents",
      "position",
      "is_automatic",
      "rate_bps",
    ],
    booleans: ["is_custom", "is_automatic"],
  },
  payment_breakdowns: {
    columns: [
      "id",
      "work_record_id",
      "cash_service_cents",
      "card_service_cents",
      "cash_tip_cents",
      "card_tip_cents",
      "confirmed_at",
      "confirmed_by",
      "version",
      "created_at",
      "updated_at",
      "gift_card_serial_number",
      "gift_card_service_cents",
      "gift_card_tip_cents",
      "gift_card_is_online",
      "gift_card_used_at",
    ],
    booleans: ["gift_card_is_online"],
  },
} as const;
type SnapshotTable = keyof typeof snapshotTables;

export const giftCardSaleColumns = [
  "id",
  "store_id",
  "business_date",
  "serial_number",
  "serial_number_normalized",
  "cash_cents",
  "card_cents",
  "amount_cents",
  "operator_membership_id",
  "version",
  "deleted_at",
  "deleted_by",
  "delete_reason",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
  "face_value_cents",
  "discount_threshold_cents",
  "discount_rate_bps",
  "discount_cents",
  "is_online",
] as const;

function snapshotObject(table: SnapshotTable, alias: string) {
  const { columns, booleans } = snapshotTables[table];
  return jsonObjectSql(tableFields(alias, columns, { booleans }));
}

function snapshotList(table: SnapshotTable) {
  return nestedJson(`(SELECT json_group_array(json(item)) FROM (
    SELECT ${snapshotObject(table, "s")} AS item FROM ${table} s WHERE s.work_record_id = w.id ORDER BY s.position, s.id))`);
}

function hasCashAndNonCashSql() {
  const positive = (column: string) => `COALESCE(w.${column}, 0) > 0`;
  return `((${positive("cash_service_cents")} OR ${positive("cash_tip_cents")}) AND (${positive("card_service_cents")}
    OR ${positive("gift_card_service_cents")} OR ${positive("card_tip_cents")} OR ${positive("gift_card_tip_cents")}))`;
}

// Everything below that does not depend on the query is built once when the module loads: that CPU counts against
// the isolate's start-up limit, not against the first request it serves.
const snakeKey = (key: string) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const recordColumnFields = tableFields("w", workRecordColumns, workRecordKinds);
const employeeField: JsonField = [
  "employee",
  "json_object('id', m.id, 'displayName', m.display_name, 'role', m.role)",
  true,
];
const hasCashAndNonCashField: JsonField = [
  "hasCashAndNonCashPayment",
  booleanJson(hasCashAndNonCashSql()),
];
const snapshotFields: JsonField[] = [
  [
    "serviceSnapshot",
    nestedJson(`(SELECT ${snapshotObject("work_record_service_snapshots", "s")}
    FROM work_record_service_snapshots s WHERE s.work_record_id = w.id)`),
    true,
  ],
  ["addonSnapshots", snapshotList("work_record_addon_snapshots"), true],
  ["discountSnapshots", snapshotList("work_record_discount_snapshots"), true],
  [
    "payment",
    nestedJson(
      `(SELECT ${snapshotObject("payment_breakdowns", "s")} FROM payment_breakdowns s WHERE s.work_record_id = w.id)`,
    ),
    true,
  ],
];
const compactRecordKeys = new Set<string>(compactFinanceRecordFields);
// The full view's SQL for each kept column, so both views encode a value the same way.
const compactRecordColumnFields = recordColumnFields.filter(([key]) => compactRecordKeys.has(key));
const compactServiceSnapshotField: JsonField = [
  "serviceSnapshot",
  nestedJson(`(SELECT json_object('shortName', s.short_name)
  FROM work_record_service_snapshots s WHERE s.work_record_id = w.id)`),
  true,
];

const saleFields: JsonField[] = [
  ...tableFields("g", giftCardSaleColumns, { booleans: ["is_online"], dates: ["business_date"] }),
  ["operator", "json_object('id', o.id, 'displayName', o.display_name, 'role', o.role)", true],
];
const compactSaleKeys = new Set<string>([...compactFinanceGiftCardSaleFields, "operator"]);
const saleJson = {
  full: jsonObjectSql(saleFields),
  compact: jsonObjectSql(saleFields.filter(([key]) => compactSaleKeys.has(key))),
};

const compactRecordColumns = new Set(compactFinanceRecordFields.map(snakeKey));
const compactSaleColumns = new Set(compactFinanceGiftCardSaleFields.map(snakeKey));
const saleMoney = giftCardSaleColumns.filter((column) => column.endsWith("_cents"));
/** NAS refuses to serialize an integer beyond 2^53 - 1, so only the integers a view returns may fail it. */
const unsafeColumns = {
  full: {
    record: unsafeIntegerSql("w", workRecordMoney),
    sale: unsafeIntegerSql("g", saleMoney),
    snapshots: (Object.keys(snapshotTables) as SnapshotTable[])
      .map((table) => {
        const money = snapshotTables[table].columns.filter((column) => column.endsWith("_cents"));
        return `OR EXISTS (SELECT 1 FROM picked w JOIN ${table} s ON s.work_record_id = w.id WHERE ${unsafeIntegerSql("s", money)})`;
      })
      .join(" "),
  },
  compact: {
    record: unsafeIntegerSql(
      "w",
      workRecordMoney.filter((column) => compactRecordColumns.has(column)),
    ),
    sale: unsafeIntegerSql(
      "g",
      saleMoney.filter((column) => compactSaleColumns.has(column)),
    ),
    snapshots: "",
  },
} satisfies Record<FinanceDetailsView, unknown>;

function recordJsonSql(query: FinanceQuery, view: FinanceDetailsView) {
  const selected = selectedAmountSql(query);
  const selectedFields: JsonField[] = [
    ["selectedLargeFeeWageCents", selected.largeFee],
    ["selectedTipCents", selected.tip],
    ["selectedEmployeeIncomeCents", selected.income],
    hasCashAndNonCashField,
    employeeField,
  ];
  return jsonObjectSql(
    view === "compact"
      ? [...compactRecordColumnFields, ...selectedFields, compactServiceSnapshotField]
      : [...recordColumnFields, ...selectedFields, ...snapshotFields],
  );
}

const recordJoin =
  "FROM work_records w JOIN store_memberships m ON m.id = w.employee_membership_id";
const recordOrder = "ORDER BY w.business_date DESC, w.start_at DESC, w.id DESC";
const saleJoin =
  "FROM gift_card_sales g JOIN store_memberships o ON o.id = g.operator_membership_id";
const saleOrder = "ORDER BY g.business_date DESC, g.created_at DESC, g.id DESC";

function unsafeSql(finance: FinanceContext, view: FinanceDetailsView) {
  const selected = selectedAmountSql(finance.query);
  const saleFilter = financeGiftCardSaleFilter(finance);
  const unsafe = unsafeColumns[view];
  return `WITH ${financeMembersCte}, picked AS (SELECT w.* FROM work_records w WHERE ${financeRecordFilter(finance.query)})
    SELECT (EXISTS (SELECT 1 FROM picked w WHERE ${unsafe.record}
      OR abs(${selected.largeFee}) > 9007199254740991 OR abs(${selected.tip}) > 9007199254740991 OR abs(${selected.income}) > 9007199254740991)
      ${unsafe.snapshots}
      ${saleFilter ? `OR EXISTS (SELECT 1 FROM gift_card_sales g WHERE ${saleFilter} AND (${unsafe.sale}))` : ""}) AS unsafe`;
}

export function financeDetailsStatements(
  database: D1Database,
  finance: FinanceContext,
  view: FinanceDetailsView = "full",
) {
  const saleFilter = financeGiftCardSaleFilter(finance);
  const statement = (sql: string) => financeStatement(database, finance, sql);
  return [
    ...financeBatchHead(database, finance),
    statement(`WITH ${financeMembersCte} SELECT ${recordJsonSql(finance.query, view)} AS item ${recordJoin}
      WHERE ${financeRecordFilter(finance.query)} ${recordOrder}`),
    saleFilter
      ? statement(`SELECT ${saleJson[view]} AS item ${saleJoin} WHERE ${saleFilter} ${saleOrder}`)
      : database.prepare("SELECT NULL AS item WHERE 0"),
    statement(unsafeSql(finance, view)),
  ];
}

/** The details response, assembled from JSON rows so the Worker never walks individual record fields. */
export function financeDetailsBody(
  finance: FinanceContext,
  [, membership, records, sales, unsafe]: D1Result<Row>[],
) {
  const membershipIds = financeMembershipIds(finance, membership);
  if (unsafe?.results[0]?.unsafe) throw new RangeError("金额超出 JSON 安全整数范围");
  const items = (result: D1Result<Row> | undefined) =>
    (result?.results ?? []).map((row) => row.item as string).join(",");
  return `{"filters":${serializeApiJson(financeFilters(finance, membershipIds))},"records":[${items(records)}],"giftCardSales":[${items(sales)}]}`;
}

// CSV cells follow `FinanceQueriesService.exportCsv`: formula-like text is prefixed with an apostrophe,
// then every cell is quoted. The whitespace list is JavaScript's `\s` class.
const javascriptWhitespace =
  "char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)";

function csvCellSql(text: string) {
  return `'"' || replace(CASE WHEN substr(${text}, 1, 1) IN (char(9), char(13), char(10))
    OR substr(ltrim(${text}, ${javascriptWhitespace}), 1, 1) IN ('=', '+', '-', '@') THEN '''' || ${text} ELSE ${text} END, '"', '""') || '"'`;
}

export function csvCell(value: unknown) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^(?:[\t\r\n]|\s*[=+\-@])/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

const constantCell = (value: string) => `'${csvCell(value).replaceAll("'", "''")}'`;

/** BigInt-style `cents()` formatting: truncating division, remainder padded to two characters. */
function centsSql(column: string) {
  return `(CAST(${column} / 100 AS TEXT) || '.' || CASE WHEN ${column} % 100 BETWEEN 0 AND 9
    THEN '0' || CAST(${column} % 100 AS TEXT) ELSE CAST(${column} % 100 AS TEXT) END)`;
}

type CsvCell = { constant: string } | { text: string } | { cents: string };

/** One CSV line per row, newest first by the given sort columns. */
function csvLineSql(cells: readonly CsvCell[], from: string, order: readonly string[]) {
  const inner: string[] = [];
  const outer = cells.map((cell, index) => {
    if ("constant" in cell) return constantCell(cell.constant);
    const name = `c${index}`;
    if ("text" in cell) {
      inner.push(`COALESCE(${cell.text}, '') AS ${name}`);
      return csvCellSql(name);
    }
    inner.push(`COALESCE(${cell.cents}, 0) AS ${name}`);
    return csvCellSql(centsSql(name));
  });
  const sort = order.map((column, index) => `${column} AS o${index}`).join(", ");
  return `SELECT ${outer.join(" || ',' || ")} AS line FROM (SELECT ${inner.join(", ")}, ${sort} ${from})
    ORDER BY ${order.map((_, index) => `o${index} DESC`).join(", ")}`;
}

export const financeCsvHeaders = [
  "记录类型",
  "营业日",
  "员工／操作人",
  "开始时间",
  "结束时间",
  "主要项目",
  "额外项目",
  "大费基数",
  "折扣",
  "折后大费业绩",
  "现金大费",
  "刷卡大费",
  "礼物卡序列号／用户名",
  "礼物卡大费",
  "现金小费",
  "刷卡小费",
  "礼物卡小费",
  "所选大费工资",
  "所选小费",
  "所选员工收入",
  "高亮标记",
  "状态",
  "备注",
  "卖卡现金收款",
  "卖卡刷卡收款",
  "卖卡实际收款",
];

function workCsvSql(query: FinanceQuery) {
  const selected = selectedAmountSql(query);
  const cells: CsvCell[] = [
    { constant: "记工" },
    { text: "w.business_date" },
    { text: "m.display_name" },
    { text: "w.start_at" },
    { text: "w.end_at" },
    { text: "(SELECT s.name FROM work_record_service_snapshots s WHERE s.work_record_id = w.id)" },
    {
      text: `(SELECT group_concat(name, '、') FROM (SELECT s.name FROM work_record_addon_snapshots s WHERE s.work_record_id = w.id ORDER BY s.position, s.id))`,
    },
    { cents: "w.gross_fee_base_cents" },
    { cents: "w.discount_total_cents" },
    { cents: "w.discounted_fee_performance_cents" },
    { cents: "w.cash_service_cents" },
    { cents: "w.card_service_cents" },
    {
      text: "CASE WHEN w.gift_card_is_online THEN '用户名 ' || COALESCE(w.gift_card_serial_number, 'null') ELSE w.gift_card_serial_number END",
    },
    { cents: "w.gift_card_service_cents" },
    { cents: "w.cash_tip_cents" },
    { cents: "w.card_tip_cents" },
    { cents: "w.gift_card_tip_cents" },
    { cents: selected.largeFee },
    { cents: selected.tip },
    { cents: selected.income },
    { text: "CASE WHEN w.is_highlighted THEN '高亮' ELSE '普通' END" },
    { text: "CASE WHEN w.status = 'CONFIRMED' THEN '已确认' ELSE '待结账' END" },
    { text: "w.note" },
    { constant: "" },
    { constant: "" },
    { constant: "" },
  ];
  return `WITH ${financeMembersCte} ${csvLineSql(
    cells,
    `${recordJoin} WHERE ${financeRecordFilter(query)}`,
    ["w.business_date", "w.start_at", "w.id"],
  )}`;
}

function saleCsvSql(saleFilter: string) {
  const empty = { constant: "" };
  const cells: CsvCell[] = [
    { constant: "礼物卡销售" },
    { text: "g.business_date" },
    { text: "o.display_name" },
    empty,
    empty,
    {
      text: "CASE WHEN g.is_online THEN '网上卖卡 · 用户名' ELSE '礼物卡' END || ' ' || g.serial_number",
    },
    empty,
    empty,
    { cents: "g.discount_cents" },
    empty,
    empty,
    empty,
    { text: "CASE WHEN g.is_online THEN '用户名 ' || g.serial_number ELSE g.serial_number END" },
    empty,
    empty,
    empty,
    empty,
    empty,
    empty,
    empty,
    empty,
    { constant: "已确认" },
    empty,
    { cents: "g.cash_cents" },
    { cents: "g.card_cents" },
    { cents: "g.amount_cents" },
  ];
  return csvLineSql(cells, `${saleJoin} WHERE ${saleFilter}`, [
    "g.business_date",
    "g.created_at",
    "g.id",
  ]);
}

export function financeCsvStatements(database: D1Database, finance: FinanceContext) {
  const saleFilter = financeGiftCardSaleFilter(finance);
  const statement = (sql: string) => financeStatement(database, finance, sql);
  return [
    ...financeBatchHead(database, finance),
    statement(workCsvSql(finance.query)),
    saleFilter
      ? statement(saleCsvSql(saleFilter))
      : database.prepare("SELECT NULL AS line WHERE 0"),
  ];
}

export function financeCsvBody(
  finance: FinanceContext,
  [, membership, records, sales]: D1Result<Row>[],
) {
  financeMembershipIds(finance, membership);
  const rows = [...(records?.results ?? []), ...(sales?.results ?? [])].map(
    (row) => row.line as string,
  );
  return `﻿${financeCsvHeaders.map(csvCell).join(",")}\r\n${rows.join("\r\n")}\r\n`;
}
