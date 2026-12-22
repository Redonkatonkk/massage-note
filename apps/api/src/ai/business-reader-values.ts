// Pure part of the AI business reader, shared by the NAS Prisma reader and the Cloudflare D1 reader.
import { z } from "zod";

// Only business models: authentication, agent credentials and internal payloads are not model context.
export const businessTables = [
  "Store",
  "StoreMembership",
  "StoreJoinRequest",
  "Shift",
  "DailyBoard",
  "DailyEmployeeRow",
  "ServiceItem",
  "ServiceItemPriceOption",
  "AddonItem",
  "DiscountItem",
  "EmployeeDefaultCommission",
  "EmployeeItemCommission",
  "WorkRecord",
  "WorkRecordServiceSnapshot",
  "WorkRecordAddonSnapshot",
  "WorkRecordDiscountSnapshot",
  "PaymentBreakdown",
  "GiftCardSale",
  "BusinessDayClosing",
  "DailyCashSettlement",
  "PayrollSettlement",
] as const;
export type BusinessTable = (typeof businessTables)[number];

export const businessQuerySchema = z
  .object({
    table: z.enum(businessTables),
    id: z.string().uuid().optional(),
    dateField: z.string().optional(),
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
    membershipId: z.string().uuid().optional(),
    includeDeleted: z.boolean().default(false),
    offset: z.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();

/** Tables an employee may read without a per-member column: catalog rows and snapshots of their own records. */
export const employeeCatalogTables: readonly string[] = [
  "ServiceItem",
  "ServiceItemPriceOption",
  "AddonItem",
  "DiscountItem",
  "WorkRecordServiceSnapshot",
  "WorkRecordAddonSnapshot",
  "WorkRecordDiscountSnapshot",
  "PaymentBreakdown",
];

/** Columns never shown to the model even inside business tables. */
export const hiddenBusinessField = /phone|instructions|storeCode/i;

export const businessReadTool = {
  type: "function" as const,
  function: {
    name: "read_business_data",
    description:
      "只读查询本店所有历史业务数据。未指定日期即全部历史；每页100条，hasMore=true需用nextOffset继续。金额汇总使用query_finance，不能把一页当全部。",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        table: { type: "string", enum: businessTables },
        id: { type: "string" },
        dateField: {
          type: "string",
          description: "日期字段，例如businessDate、settlementDate、createdAt、effectiveFrom",
        },
        dateFrom: { type: "string", description: "YYYY-MM-DD，含首日" },
        dateTo: { type: "string", description: "YYYY-MM-DD，含末日" },
        membershipId: { type: "string" },
        includeDeleted: { type: "boolean" },
        offset: { type: "integer", minimum: 0 },
      },
      required: ["table"],
    },
  },
};
