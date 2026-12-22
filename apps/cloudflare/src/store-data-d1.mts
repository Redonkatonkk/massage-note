import {
  storeBackupTables,
  type BackupRow,
  type StoreBackup,
  type StoreBackupTable,
} from "../../../packages/contracts/src/store-data.ts";
import type { BackupSchemaInfo } from "../../api/src/store-data/store-backup-values.ts";
import {
  backupEnumRegistry,
  backupModelRegistry,
  backupTableNames,
  type D1BackupField,
  type D1BackupModel,
} from "./store-data-registry.mts";

// D1 storage of the backup tables. PostgreSQL types map to SQLite as the transfer
// script stores them: UUIDs, enums, text and timestamps (ISO, milliseconds, Z) as
// TEXT, dates as YYYY-MM-DD, booleans as 0/1, Int and BigInt as INTEGER, JSON as
// text and Decimal(20,10) board positions as 21-digit offset text.

const models = new Map(backupModelRegistry.map((model) => [model.key, model]));
export const backupSchema: BackupSchemaInfo = {
  models,
  enums: new Map(Object.entries(backupEnumRegistry)),
  dbNames: backupTableNames,
};

export function backupModel(key: string): D1BackupModel {
  return models.get(key)!;
}

type Kind = "uuid" | "text" | "bool" | "int" | "bigint" | "decimal" | "date" | "timestamp" | "json";

function kindOf(field: D1BackupField): Kind {
  if (field.kind === "enum") return "text";
  switch (field.type) {
    case "String":
      return field.nativeType?.[0] === "Uuid" ? "uuid" : "text";
    case "Boolean":
      return "bool";
    case "Int":
      return "int";
    case "BigInt":
      return "bigint";
    case "Decimal":
      return "decimal";
    case "DateTime":
      return field.nativeType?.[0] === "Date" ? "date" : "timestamp";
    case "Json":
      return "json";
  }
  throw new Error(`Unsupported backup field ${field.name}`);
}

const scalarFields = (model: D1BackupModel) =>
  model.fields.filter((field) => field.kind !== "object");
export const columnOf = (field: D1BackupField) => field.column ?? field.name;
const quoted = (name: string) => `"${name}"`;

const positionOffset = "'100000000000000000000'";

function decodedPosition(column: string) {
  const negative = `${column} < ${positionOffset}`;
  const integer = `CAST(substr(${column}, 1, 11) AS INTEGER)`;
  const fraction = `substr(${column}, 12)`;
  const whole = `CASE WHEN ${negative}
    THEN 10000000000 - ${integer} - CASE WHEN ${fraction} = '0000000000' THEN 0 ELSE 1 END
    ELSE ${integer} - 10000000000 END`;
  const remainder = `CASE WHEN ${negative} AND ${fraction} <> '0000000000' THEN printf('%010d', 10000000000 - CAST(${fraction} AS INTEGER))
    ELSE ${fraction} END`;
  // Prisma's Decimal#toFixed() prints the shortest exact decimal.
  return `rtrim(rtrim(CASE WHEN ${negative} THEN '-' ELSE '' END || CAST(${whole} AS TEXT) || '.' || ${remainder}, '0'), '.')`;
}

function jsonValueSql(field: D1BackupField) {
  const column = quoted(columnOf(field));
  switch (kindOf(field)) {
    case "uuid":
    case "text":
    case "timestamp":
    case "int":
      return `json_quote(${column})`;
    case "date":
      return `json_quote(${column} || 'T00:00:00.000Z')`;
    case "bigint":
      return `json_quote(CAST(${column} AS TEXT))`;
    case "bool":
      return `CASE ${column} WHEN 1 THEN 'true' WHEN 0 THEN 'false' ELSE 'null' END`;
    case "json":
      return `COALESCE(${column}, 'null')`;
    case "decimal":
      return `json_quote(${decodedPosition(column)})`;
  }
}

/** Concatenates as a balanced tree: SQLite limits expression depth to 100, and a chain nests one level per operand. */
function concatSql(parts: readonly string[]): string {
  if (parts.length === 1) return parts[0]!;
  const middle = Math.ceil(parts.length / 2);
  return `(${concatSql(parts.slice(0, middle))} || ${concatSql(parts.slice(middle))})`;
}

/** One row as the JSON object Prisma returns, in model field order, built as text to avoid argument limits. */
export function rowJsonSql(model: D1BackupModel) {
  const parts = scalarFields(model).flatMap((field, index) => [
    `'${index ? "," : "{"}${JSON.stringify(field.name)}:'`,
    jsonValueSql(field),
  ]);
  return concatSql([...parts, "'}'"]);
}

const childScopes: Partial<Record<StoreBackupTable, string>> = {
  serviceItemPriceOption: "service_item_id IN (SELECT id FROM service_items WHERE store_id = ?1)",
  workRecordServiceSnapshot: "work_record_id IN (SELECT id FROM work_records WHERE store_id = ?1)",
  workRecordAddonSnapshot: "work_record_id IN (SELECT id FROM work_records WHERE store_id = ?1)",
  workRecordDiscountSnapshot: "work_record_id IN (SELECT id FROM work_records WHERE store_id = ?1)",
  paymentBreakdown: "work_record_id IN (SELECT id FROM work_records WHERE store_id = ?1)",
  payrollSettlementConfirmation:
    "payroll_settlement_id IN (SELECT id FROM payroll_settlements WHERE store_id = ?1)",
  expenseRuleRevision: "item_id IN (SELECT id FROM expense_items WHERE store_id = ?1)",
  expensePeriodOverride:
    "rule_id IN (SELECT r.id FROM expense_rule_revisions r JOIN expense_items i ON i.id = r.item_id WHERE i.store_id = ?1)",
};

/** The rows of one store, mirroring the NAS Prisma `tableScope`. Binds the store as ?1. */
export function tableScopeSql(table: StoreBackupTable) {
  return childScopes[table] ?? "store_id = ?1";
}

const tableOrder = (table: StoreBackupTable) =>
  table === "payrollSettlementConfirmation" ? "payroll_settlement_id" : "id";

// History stays append-only, but undone commands no longer express scheduling intent
// (activeAuditWhere). A marked full-time leave whose command was undone exports as such.
const undoneLeave = `json_type(after_json, '$.isFullTimeLeave') = 'true' AND (
  id IN (SELECT audit_log_id FROM audit_undos WHERE store_id = ?1)
  OR EXISTS (SELECT 1 FROM audit_log_transactions t JOIN audit_undos u ON u.transaction_id = t.transaction_id AND u.store_id = ?1
    WHERE t.audit_log_id = audit_logs.id))`;

function markerSql() {
  const parts = [`(SELECT ${rowJsonSql(backupModel("store"))} FROM stores WHERE id = ?1)`];
  for (const table of storeBackupTables) {
    const model = backupModel(table);
    const fields = scalarFields(model);
    const numbers = fields
      .filter((field) => ["int", "bigint", "bool"].includes(kindOf(field)))
      .map((field) => `total(${quoted(columnOf(field))})`);
    const aggregates = [
      `count(*)`,
      `total(length(${rowJsonSql(model)}))`,
      ...numbers,
      ...(fields.some((field) => columnOf(field) === "updated_at")
        ? ["ifnull(max(updated_at), '')"]
        : []),
    ];
    parts.push(
      `(SELECT ${concatSql(aggregates.flatMap((part, index) => (index ? ["','", part] : [part])))} FROM ${quoted(model.dbName)} WHERE ${tableScopeSql(table)})`,
    );
  }
  return concatSql(parts.flatMap((part, index) => (index ? ["'|'", part] : [part])));
}

/**
 * A summary of every exported row that changes with any write the application makes: the
 * store row itself, and per table the row count, total JSON length, the total of every
 * numeric column (amounts, versions, flags) and the latest update time. D1 has no hash
 * function, so the import write batch requires this summary unchanged since the read
 * whose rows produced the verified SHA-256 fingerprint.
 */
export const storeDataMarkerSql = markerSql();

export interface CapturedStore {
  data: StoreBackup["data"];
  /** Present when the capture was asked for it; computing it reads every row a second time. */
  marker: string | null;
}

/**
 * Statements that read the whole store in one consistent D1 batch; finish with `readCapture`.
 * Only the import confirmation needs the change marker, so export and preview skip it.
 */
export function captureStatements(database: D1Database, storeId: string, withMarker = false) {
  const store = database
    .prepare(`SELECT ${rowJsonSql(backupModel("store"))} AS j FROM stores WHERE id = ?1`)
    .bind(storeId);
  const tables = storeBackupTables.map((table) => {
    const model = backupModel(table);
    const extra = table === "auditLog" ? `, ${undoneLeave} AS u` : "";
    return database
      .prepare(
        `SELECT ${rowJsonSql(model)} AS j${extra} FROM ${quoted(model.dbName)}
      WHERE ${tableScopeSql(table)} ORDER BY ${tableOrder(table)}`,
      )
      .bind(storeId);
  });
  const marker = database.prepare(`SELECT ${storeDataMarkerSql} AS m`).bind(storeId);
  return [store, ...tables, ...(withMarker ? [marker] : [])];
}

type CaptureRow = { j: string; u?: number };
const parseRows = (rows: readonly CaptureRow[]) =>
  JSON.parse(`[${rows.map((row) => row.j).join(",")}]`) as BackupRow[];

/** Reads the results of exactly the `captureStatements` batch. */
export function readCapture(results: readonly D1Result<unknown>[]): CapturedStore {
  const [store, ...rest] = results as D1Result<CaptureRow>[];
  const marker =
    rest.length > storeBackupTables.length
      ? (rest.pop()!.results[0] as unknown as { m: string }).m
      : null;
  const row = store!.results[0];
  if (!row) throw new Error("Store row is missing");
  const tables = {} as StoreBackup["data"]["tables"];
  for (const [index, table] of storeBackupTables.entries()) {
    const rows = rest[index]!.results;
    const parsed = parseRows(rows);
    if (table === "auditLog") {
      // Backups carry public audit history, not the private undo index.
      for (const [position, entry] of rows.entries()) {
        const audit = parsed[position]!;
        if (entry.u && (audit.afterJson as BackupRow | null)?.isFullTimeLeave === true)
          audit.afterJson = { ...(audit.afterJson as BackupRow), isFullTimeLeaveUndone: true };
      }
    }
    tables[table] = parsed;
  }
  return { data: { store: JSON.parse(row.j) as BackupRow, tables }, marker };
}

export async function captureStore(database: D1Database, storeId: string, withMarker = false) {
  return readCapture(await database.batch(captureStatements(database, storeId, withMarker)));
}

function encodePosition(value: string) {
  const negative = value.startsWith("-");
  const [integer = "", fraction = ""] = value.replace(/^-/, "").split(".");
  const scaled = BigInt(integer + fraction.padEnd(10, "0"));
  return (10n ** 20n + (negative ? -scaled : scaled)).toString().padStart(21, "0");
}

/** A validated backup value as the JSON literal json_extract turns into the D1 column value. */
function encodeValue(field: D1BackupField, value: BackupRow[string] | undefined) {
  if (value === null || value === undefined) return "null";
  switch (kindOf(field)) {
    // PostgreSQL normalizes UUID text to lower case.
    case "uuid":
      return JSON.stringify(String(value).toLowerCase());
    case "text":
    case "timestamp":
      return JSON.stringify(value);
    case "date":
      return JSON.stringify(String(value).slice(0, 10));
    case "bool":
      return value ? "1" : "0";
    case "int":
      return String(value);
    // Exact 64-bit integers: SQLite reads JSON integer literals without a double conversion.
    case "bigint":
      return BigInt(String(value)).toString();
    case "decimal":
      return JSON.stringify(encodePosition(String(value)));
    case "json":
      return JSON.stringify(JSON.stringify(value));
  }
}

export type ColumnOverride = (value: string, columnIndex: (column: string) => string) => string;

/** Encodes rows as JSON arrays of column values and inserts them through json_each in bounded chunks. */
export function rowWriter(
  model: D1BackupModel,
  options: {
    exclude?: readonly string[];
    overrides?: Readonly<Record<string, ColumnOverride>>;
  } = {},
) {
  const fields = scalarFields(model).filter((field) => !options.exclude?.includes(field.name));
  const position = new Map(
    fields.map((field, index) => [columnOf(field), `json_extract(value, '$[${index}]')`]),
  );
  const columnIndex = (column: string) => position.get(column)!;
  const values = fields.map((field) => {
    const plain = position.get(columnOf(field))!;
    return options.overrides?.[field.name]?.(plain, columnIndex) ?? plain;
  });
  return {
    columns: fields.map((field) => quoted(columnOf(field))),
    values,
    encode: (row: BackupRow) =>
      `[${fields.map((field) => encodeValue(field, row[field.name])).join(",")}]`,
  };
}

const encoder = new TextEncoder();
/** Below the 100 KB D1 statement and parameter guidance, so a chunk never needs splitting. */
export const insertChunkBytes = 90_000;

export function chunkRows(encoded: readonly string[], limit = insertChunkBytes) {
  const chunks: string[] = [];
  let current: string[] = [];
  let size = 2;
  for (const row of encoded) {
    const bytes = encoder.encode(row).byteLength + 1;
    if (current.length && size + bytes > limit) {
      chunks.push(`[${current.join(",")}]`);
      current = [];
      size = 2;
    }
    current.push(row);
    size += bytes;
  }
  if (current.length) chunks.push(`[${current.join(",")}]`);
  return chunks;
}

export function insertRows(
  database: D1Database,
  model: D1BackupModel,
  rows: readonly BackupRow[],
  options?: Parameters<typeof rowWriter>[1],
) {
  if (!rows.length) return [];
  const writer = rowWriter(model, options);
  const sql = `INSERT INTO ${quoted(model.dbName)} (${writer.columns.join(", ")}) SELECT ${writer.values.join(", ")} FROM json_each(?)`;
  return chunkRows(rows.map(writer.encode)).map((chunk) => database.prepare(sql).bind(chunk));
}

/** Updates one row from a backup row; `where` binds after the encoded row. */
export function updateRow(
  database: D1Database,
  model: D1BackupModel,
  row: BackupRow,
  exclude: readonly string[],
  where: string,
  ...args: unknown[]
) {
  const writer = rowWriter(model, { exclude });
  return database
    .prepare(
      `UPDATE ${quoted(model.dbName)} SET (${writer.columns.join(", ")}) = (SELECT ${writer.values.join(", ")} FROM json_each(?))
    WHERE ${where}`,
    )
    .bind(`[${writer.encode(row)}]`, ...args);
}

export function deleteStoreRows(
  database: D1Database,
  table: StoreBackupTable,
  storeId: string,
  extra = "",
  ...args: unknown[]
) {
  return database
    .prepare(
      `DELETE FROM ${quoted(backupModel(table).dbName)} WHERE ${tableScopeSql(table)}${extra}`,
    )
    .bind(storeId, ...args);
}
