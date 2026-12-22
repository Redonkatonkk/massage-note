import {
  businessQuerySchema,
  employeeCatalogTables,
  hiddenBusinessField,
} from "../../api/src/ai/business-reader-values.ts";
import { dateAtUtc } from "../../api/src/common/utc-date.ts";
import { businessModels, type BusinessField } from "./ai-work-business-models.mts";
import { readBoardPosition } from "./board-d1.mts";

export { businessReadTool } from "../../api/src/ai/business-reader-values.ts";

type Condition = { sql: string; args: unknown[] };

function nextDay(date: string) {
  const day = dateAtUtc(date);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

function projection(alias: string, [, column, kind]: BusinessField) {
  return kind === "money"
    ? `CAST(${alias}."${column}" AS TEXT) AS "${column}"`
    : `${alias}."${column}"`;
}

function readValue(kind: BusinessField[2], value: unknown) {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case "money":
      return BigInt(value as string);
    case "bool":
      return Boolean(value);
    case "date":
      return `${value as string}T00:00:00.000Z`;
    case "time":
      return new Date(value as string).toISOString();
    case "decimal":
      return readBoardPosition(value as string);
    default:
      return value;
  }
}

/**
 * D1 port of `readBusinessData`: the same table whitelist, tenant and employee scope, filters and 100-row pages,
 * with Prisma's JSON shapes (UTC dates, boolean flags, BigInt cents). Conditions are keyed by field like the
 * Prisma `where` object, so a later key replaces an earlier one exactly as it does there.
 */
export async function readBusinessDataD1(
  database: D1Database,
  storeId: string,
  member: { id: string; role: string },
  input: unknown,
) {
  const parsed = businessQuerySchema.safeParse(input);
  if (!parsed.success) throw new Error("Invalid business query");
  const args = parsed.data;
  const metadata = businessModels[args.table];
  const fields: readonly BusinessField[] = metadata.fields;
  const has = (field: string) => fields.some((item) => item[0] === field);
  const column = (field: string) => fields.find((item) => item[0] === field)![1];
  const own = member.role === "EMPLOYEE";
  const where = new Map<string, Condition>();
  if (has("storeId")) where.set("storeId", { sql: "x.store_id = ?", args: [storeId] });
  else if (args.table === "Store") where.set("id", { sql: "x.id = ?", args: [storeId] });
  else if (args.table === "ServiceItemPriceOption") {
    where.set("serviceItem", {
      sql: "EXISTS (SELECT 1 FROM service_items s WHERE s.id = x.service_item_id AND s.store_id = ?)",
      args: [storeId],
    });
  } else {
    where.set("workRecord", {
      sql: `EXISTS (SELECT 1 FROM work_records w WHERE w.id = x.work_record_id AND w.store_id = ? AND w.status <> 'PLACEHOLDER'
        ${own ? "AND w.employee_membership_id = ?" : ""})`,
      args: own ? [storeId, member.id] : [storeId],
    });
  }
  if (args.table === "WorkRecord")
    where.set("status", { sql: "x.status <> 'PLACEHOLDER'", args: [] });
  const memberField =
    args.table === "StoreMembership"
      ? "id"
      : has("employeeMembershipId")
        ? "employeeMembershipId"
        : has("membershipId")
          ? "membershipId"
          : null;
  const memberIs = (field: string, id: string) =>
    where.set(field, { sql: `x."${column(field)}" = ?`, args: [id] });
  if (own) {
    if (memberField) memberIs(memberField, member.id);
    else if (!employeeCatalogTables.includes(args.table)) throw new Error("该数据需要店铺管理权限");
  }
  if (args.membershipId) {
    if (!memberField || (own && args.membershipId !== member.id))
      throw new Error("Invalid employee scope");
    memberIs(memberField, args.membershipId);
  }
  if (has("deletedAt") && !args.includeDeleted)
    where.set("deletedAt", { sql: "x.deleted_at IS NULL", args: [] });
  if (args.dateFrom || args.dateTo) {
    const field = args.dateField ?? (has("businessDate") ? "businessDate" : "createdAt");
    const target = fields.find(
      (item) => item[0] === field && (item[2] === "date" || item[2] === "time"),
    );
    if (!target || (args.dateFrom && args.dateTo && args.dateFrom > args.dateTo))
      throw new Error("Invalid date range or field");
    const bound = (date: string) => (target[2] === "date" ? date : `${date}T00:00:00.000Z`);
    const parts: Condition[] = [];
    if (args.dateFrom) parts.push({ sql: `x."${target[1]}" >= ?`, args: [bound(args.dateFrom)] });
    if (args.dateTo)
      parts.push({ sql: `x."${target[1]}" < ?`, args: [bound(nextDay(args.dateTo))] });
    where.set(field, {
      sql: parts.map((part) => part.sql).join(" AND "),
      args: parts.flatMap((part) => part.args),
    });
  }
  const conditions = [
    ...where.values(),
    ...(args.id ? [{ sql: "x.id = ?", args: [args.id] }] : []),
  ];
  const selected = fields.filter(
    (field) => field[2] !== "json" && !hiddenBusinessField.test(field[0]),
  );
  const { results } = await database
    .prepare(
      `SELECT ${selected.map((field) => projection("x", field)).join(", ")}
    FROM "${metadata.table}" x WHERE ${conditions.map((condition) => `(${condition.sql})`).join(" AND ")}
    ORDER BY x.id LIMIT 101 OFFSET ?`,
    )
    .bind(...conditions.flatMap((condition) => condition.args), args.offset)
    .all<Record<string, unknown>>();
  const rows = results.map((row) =>
    Object.fromEntries(selected.map(([field, name, kind]) => [field, readValue(kind, row[name])])),
  );
  return {
    table: args.table,
    dateFrom: args.dateFrom ?? null,
    dateTo: args.dateTo ?? null,
    rows: rows.slice(0, 100),
    hasMore: rows.length > 100,
    nextOffset: rows.length > 100 ? args.offset + 100 : null,
  };
}
