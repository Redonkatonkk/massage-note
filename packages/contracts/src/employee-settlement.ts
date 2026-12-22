import { z } from "zod";
import { businessDateSchema, moneyCentsSchema, uuidSchema } from "./common.js";

export const employeeSettlementPaymentScopeSchema = z.enum(["CASH", "NON_CASH", "ALL"]);

export const employeeSettlementAmountTypeSchema = z.enum(["SERVICE", "TIP", "ALL"]);
export const payrollPayoutChannelSchema = z.enum(["CASH", "CHECK"]);

function validateDateRange(value: { dateFrom: string; dateTo: string }, context: z.RefinementCtx) {
  if (value.dateTo < value.dateFrom) {
    context.addIssue({ code: "custom", path: ["dateTo"], message: "结束日期不能早于开始日期" });
  }
}

export const employeeSettlementQuerySchema = z
  .object({
    membershipId: uuidSchema,
    dateFrom: businessDateSchema,
    dateTo: businessDateSchema,
    paymentScope: employeeSettlementPaymentScopeSchema.default("ALL"),
    amountType: employeeSettlementAmountTypeSchema.optional(),
  })
  .superRefine(validateDateRange);

export const createEmployeeSettlementShareSchema = employeeSettlementQuerySchema;
export const employeeSettlementShareTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const EMPLOYEE_SETTLEMENT_SHARE_TTL_MS = 14 * 24 * 60 * 60 * 1_000;

export const employeeSettlementCalendarQuerySchema = z.object({
  membershipId: uuidSchema,
  month: z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/, "月份格式应为 YYYY-MM"),
});

export const confirmEmployeeSettlementSchema = z
  .object({
    membershipId: uuidSchema,
    dateFrom: businessDateSchema,
    dateTo: businessDateSchema,
    paymentScope: employeeSettlementPaymentScopeSchema,
    amountType: employeeSettlementAmountTypeSchema.optional(),
    deductionCents: moneyCentsSchema.default(0),
    paidCents: moneyCentsSchema.optional(),
    payoutChannel: payrollPayoutChannelSchema.optional(),
    dailyCashOnly: z.boolean().optional(),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
  .superRefine((value, context) => {
    validateDateRange(value, context);
    if (
      value.dailyCashOnly &&
      (value.payoutChannel !== "CASH" || value.dateFrom !== value.dateTo)
    ) {
      context.addIssue({
        code: "custom",
        path: ["dailyCashOnly"],
        message: "日结工资仅可登记单日的现金发放",
      });
    }
  });

export type EmployeeSettlementCalendarQuery = z.output<
  typeof employeeSettlementCalendarQuerySchema
>;
export type ConfirmEmployeeSettlementInput = z.output<typeof confirmEmployeeSettlementSchema>;

export const createEmployeeSummaryDeliverySchema = z
  .object({
    dateFrom: businessDateSchema,
    dateTo: businessDateSchema,
    membershipIds: z.array(uuidSchema).max(500),
    paymentMethod: z.enum(["ALL", "CASH", "NON_CASH"]),
    amountType: z.enum(["ALL", "SERVICE", "TIP"]),
    highlightFilter: z.enum(["ALL", "ONLY_HIGHLIGHTED", "EXCLUDE_HIGHLIGHTED"]),
    recipientPhoneE164: z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{7,14}$/, "短信号码必须使用国际格式，例如 +16465551234"),
  })
  .superRefine(validateDateRange);

export const employeeSettlementAttachmentSchema = z.object({
  leaseToken: z.uuid(),
  attachment: z.enum(["SUMMARY", "DETAIL"]),
});

export type EmployeeSettlementAmountType = z.output<typeof employeeSettlementAmountTypeSchema>;
export type EmployeeSettlementPaymentScope = z.output<typeof employeeSettlementPaymentScopeSchema>;
export type EmployeeSettlementQuery = z.output<typeof employeeSettlementQuerySchema>;
export type CreateEmployeeSettlementShareInput = z.output<
  typeof createEmployeeSettlementShareSchema
>;
export type CreateEmployeeSummaryDeliveryInput = z.output<
  typeof createEmployeeSummaryDeliverySchema
>;
