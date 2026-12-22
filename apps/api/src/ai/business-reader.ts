import { dateAtUtc } from "../common/utc-date.js";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { Prisma } from "@massage-note/database";
import type { PrismaService } from "../database/prisma.service.js";
import {
  businessQuerySchema as schema,
  employeeCatalogTables,
  hiddenBusinessField,
} from "./business-reader-values.js";

export { businessReadTool, businessTables } from "./business-reader-values.js";

export async function readBusinessData(
  prisma: PrismaService,
  storeId: string,
  member: { id: string; role: string },
  input: unknown,
) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new BadRequestException("Invalid business query");
  const args = parsed.data;
  const metadata = Prisma.dmmf.datamodel.models.find((model) => model.name === args.table)!;
  const has = (field: string) => metadata.fields.some((item) => item.name === field);
  const own = member.role === "EMPLOYEE";
  const recordScope = {
    storeId,
    status: { not: "PLACEHOLDER" },
    ...(own ? { employeeMembershipId: member.id } : {}),
  };
  const where: Record<string, unknown> = has("storeId")
    ? { storeId }
    : args.table === "Store"
      ? { id: storeId }
      : args.table === "ServiceItemPriceOption"
        ? { serviceItem: { storeId } }
        : { workRecord: recordScope };
  if (args.table === "WorkRecord") where.status = recordScope.status;
  const memberField =
    args.table === "StoreMembership"
      ? "id"
      : has("employeeMembershipId")
        ? "employeeMembershipId"
        : has("membershipId")
          ? "membershipId"
          : null;
  if (own) {
    if (memberField) where[memberField] = member.id;
    else if (!employeeCatalogTables.includes(args.table))
      throw new ForbiddenException("该数据需要店铺管理权限");
  }
  if (args.membershipId) {
    if (!memberField || (own && args.membershipId !== member.id))
      throw new ForbiddenException("Invalid employee scope");
    where[memberField] = args.membershipId;
  }
  if (has("deletedAt") && !args.includeDeleted) where.deletedAt = null;
  if (args.dateFrom || args.dateTo) {
    const field = args.dateField ?? (has("businessDate") ? "businessDate" : "createdAt");
    if (
      !metadata.fields.some((item) => item.name === field && item.type === "DateTime") ||
      (args.dateFrom && args.dateTo && args.dateFrom > args.dateTo)
    )
      throw new BadRequestException("Invalid date range or field");
    const end = args.dateTo ? dateAtUtc(args.dateTo) : null;
    if (end) end.setUTCDate(end.getUTCDate() + 1);
    where[field] = {
      ...(args.dateFrom ? { gte: dateAtUtc(args.dateFrom) } : {}),
      ...(end ? { lt: end } : {}),
    };
  }
  // AND prevents IDs from overriding mandatory tenant or employee scope.
  const select = Object.fromEntries(
    metadata.fields
      .filter(
        (field) =>
          field.kind !== "object" && field.type !== "Json" && !hiddenBusinessField.test(field.name),
      )
      .map((field) => [field.name, true]),
  );
  const delegate = (
    prisma as unknown as Record<string, { findMany: (query: object) => Promise<unknown[]> }>
  )[args.table[0]!.toLowerCase() + args.table.slice(1)]!;
  const rows = await delegate.findMany({
    where: { AND: [where, ...(args.id ? [{ id: args.id }] : [])] },
    select,
    orderBy: { id: "asc" },
    skip: args.offset,
    take: 101,
  });
  return {
    table: args.table,
    dateFrom: args.dateFrom ?? null,
    dateTo: args.dateTo ?? null,
    rows: rows.slice(0, 100),
    hasMore: rows.length > 100,
    nextOffset: rows.length > 100 ? args.offset + 100 : null,
  };
}
