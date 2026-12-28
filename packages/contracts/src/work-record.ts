import { z } from "zod";
import {
  businessDateSchema,
  commissionBpsSchema,
  instantSchema,
  moneyCentsSchema,
  uuidSchema,
  versionSchema,
} from "./common.js";
import { giftCardSerialNumberSchema, isGiftCardUsername } from "./gift-card.js";

export const workRecordCustomerTypeSchema = z.enum(["NEW", "RETURNING"]);
export type WorkRecordCustomerType = z.infer<typeof workRecordCustomerTypeSchema>;

export const workRecordCustomerGenderSchema = z.enum(["MALE", "FEMALE"]);
export type WorkRecordCustomerGender = z.infer<typeof workRecordCustomerGenderSchema>;

const namedAmountFields = {
  name: z.string().trim().min(1).max(120),
  shortName: z.string().trim().min(1).max(30),
  amountCents: moneyCentsSchema,
};

function validateItemSource(
  value: { sourceItemId?: string | null | undefined; isCustom: boolean },
  context: z.RefinementCtx,
): void {
  if (value.isCustom && value.sourceItemId != null) {
    context.addIssue({
      code: "custom",
      path: ["sourceItemId"],
      message: "自定义项目不能引用预设项目",
    });
  }
  if (!value.isCustom && value.sourceItemId == null) {
    context.addIssue({
      code: "custom",
      path: ["sourceItemId"],
      message: "预设项目必须提供项目编号",
    });
  }
}

export const addonInputSchema = z
  .object({
    sourceItemId: uuidSchema.nullable().optional(),
    isCustom: z.boolean(),
    ...namedAmountFields,
    durationMinutes: z.number().int().min(0).max(720).nullable().optional(),
    commissionBps: commissionBpsSchema.optional(),
  })
  .superRefine(validateItemSource);

export const discountInputSchema = z
  .object({
    sourceItemId: uuidSchema.nullable().optional(),
    isCustom: z.boolean(),
    name: namedAmountFields.name,
    amountCents: namedAmountFields.amountCents,
    rateBps: commissionBpsSchema.nullable().optional(),
  })
  .superRefine(validateItemSource);

export const createWorkRecordSchema = z
  .object({
    employeeMembershipId: uuidSchema,
    startAt: instantSchema,
    isPlaceholder: z.boolean().optional(),
    customerType: workRecordCustomerTypeSchema.nullable().optional(),
    customerGender: workRecordCustomerGenderSchema.nullable().optional(),
    durationMinutes: z.number().int().min(1).max(720).nullable().optional(),
    serviceItemId: uuidSchema.optional(),
    servicePriceOptionId: uuidSchema.optional(),
    serviceDurationMinutes: z.number().int().min(1).max(720).optional(),
    customService: z
      .object({
        ...namedAmountFields,
        durationMinutes: z.number().int().min(1).max(720),
      })
      .optional(),
    isHighlighted: z.boolean().optional(),
    isDispatchExcluded: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (!value.isPlaceholder) return;
    for (const field of Object.keys(value)) {
      if (!["employeeMembershipId", "startAt", "isPlaceholder"].includes(field)) {
        context.addIssue({ code: "custom", path: [field], message: "占位只能提交员工和占位时间" });
      }
    }
  })
  .refine(
    (value) =>
      value.isPlaceholder ||
      Number(Boolean(value.serviceItemId)) +
        Number(Boolean(value.customService)) +
        Number(value.durationMinutes !== undefined) ===
        1,
    {
      message: "请选择预设项目、自定义项目或仅记时长中的一种",
      path: ["serviceItemId"],
    },
  )
  .refine(
    (value) =>
      value.isPlaceholder || value.serviceItemId || value.serviceDurationMinutes === undefined,
    {
      message: "项目时长只能与预设项目一起提交",
      path: ["serviceDurationMinutes"],
    },
  )
  .refine((value) => value.serviceItemId || value.servicePriceOptionId === undefined, {
    message: "价格档只能与预设项目一起提交",
    path: ["servicePriceOptionId"],
  });

export const updateWorkRecordSchema = z
  .object({
    version: versionSchema,
    customerType: workRecordCustomerTypeSchema.nullable().optional(),
    customerGender: workRecordCustomerGenderSchema.nullable().optional(),
    employeeMembershipId: uuidSchema.optional(),
    businessDate: businessDateSchema.optional(),
    startAt: instantSchema.optional(),
    endAt: instantSchema.nullable().optional(),
    serviceItemId: uuidSchema.optional(),
    servicePriceOptionId: uuidSchema.optional(),
    serviceDurationMinutes: z.number().int().min(1).max(720).optional(),
    customService: z
      .object({
        ...namedAmountFields,
        durationMinutes: z.number().int().min(1).max(720),
      })
      .optional(),
    mainServiceAmountCents: moneyCentsSchema.optional(),
    mainServiceCommissionBps: commissionBpsSchema.optional(),
    addons: z.array(addonInputSchema).max(30).optional(),
    discounts: z.array(discountInputSchema).max(30).optional(),
    automaticDiscountSuppressed: z.boolean().optional(),
    isHighlighted: z.boolean().optional(),
    isDispatchExcluded: z.boolean().optional(),
    tipSettledManualFlag: z.boolean().optional(),
    largeFeeSettledManualFlag: z.boolean().optional(),
    note: z.string().max(2_000).optional(),
  })
  .refine((value) => !(value.serviceItemId && value.customService), {
    message: "修改主要项目时，预设项目和自定义项目只能选择一种",
    path: ["serviceItemId"],
  })
  .refine((value) => value.serviceItemId || value.serviceDurationMinutes === undefined, {
    message: "项目时长只能与预设项目一起提交",
    path: ["serviceDurationMinutes"],
  })
  .refine((value) => value.serviceItemId || value.servicePriceOptionId === undefined, {
    message: "价格档只能与预设项目一起提交",
    path: ["servicePriceOptionId"],
  });

export const deleteWorkRecordSchema = z.object({
  version: versionSchema,
  reason: z.string().trim().min(1).max(500).optional(),
});

export const restoreWorkRecordSchema = z.object({
  version: versionSchema,
  undoDelete: z.literal(true).optional(),
});

export const confirmPaymentSchema = z
  .object({
    version: versionSchema,
    cashServiceCents: moneyCentsSchema.optional(),
    cardServiceCents: moneyCentsSchema.optional(),
    giftCardSerialNumber: giftCardSerialNumberSchema.nullable().optional(),
    giftCardIsOnline: z.boolean().optional(),
    giftCardServiceCents: moneyCentsSchema.optional(),
    cashTipCents: moneyCentsSchema.optional(),
    cardTipCents: moneyCentsSchema.optional(),
    giftCardTipCents: moneyCentsSchema.optional(),
  })
  .superRefine((value, context) => {
    if (
      value.cashServiceCents === undefined &&
      value.cardServiceCents === undefined &&
      value.giftCardServiceCents === undefined
    ) {
      context.addIssue({
        code: "custom",
        path: ["cashServiceCents"],
        message: "现金、刷卡和礼物卡大费至少填写一项；免费服务请明确填写 0",
      });
    }
    const giftCardTotal = (value.giftCardServiceCents ?? 0) + (value.giftCardTipCents ?? 0);
    if (giftCardTotal > 0 && !value.giftCardSerialNumber) {
      context.addIssue({
        code: "custom",
        path: ["giftCardSerialNumber"],
        message: "请填写礼物卡序列号或用户名",
      });
    }
    if (value.giftCardSerialNumber && giftCardTotal === 0) {
      context.addIssue({
        code: "custom",
        path: ["giftCardServiceCents"],
        message: "使用礼物卡时，大费或小费金额必须大于 0",
      });
    }
  })
  .transform((value) => ({
    version: value.version,
    cashServiceCents: value.cashServiceCents ?? 0,
    cardServiceCents: value.cardServiceCents ?? 0,
    giftCardSerialNumber: value.giftCardSerialNumber ?? null,
    ...(value.giftCardSerialNumber || value.giftCardIsOnline !== undefined
      ? { giftCardIsOnline: isGiftCardUsername(value.giftCardSerialNumber) }
      : {}),
    giftCardServiceCents: value.giftCardServiceCents ?? 0,
    cashTipCents: value.cashTipCents ?? 0,
    cardTipCents: value.cardTipCents ?? 0,
    giftCardTipCents: value.giftCardTipCents ?? 0,
  }));

export type CreateWorkRecordInput = z.input<typeof createWorkRecordSchema>;
export type UpdateWorkRecordInput = z.input<typeof updateWorkRecordSchema>;
export type ConfirmedPayment = z.output<typeof confirmPaymentSchema>;
export type DeleteWorkRecordInput = z.input<typeof deleteWorkRecordSchema>;
export type RestoreWorkRecordInput = z.input<typeof restoreWorkRecordSchema>;

// Details and payment share a base version and commit together.
export const handoffSplitInputSchema = z
  .object({
    recipientMembershipId: uuidSchema,
    amountCents: moneyCentsSchema.refine((amount) => amount > 0, "分成金额必须大于 0"),
  })
  .strict();
export type HandoffSplitInput = z.output<typeof handoffSplitInputSchema>;
export const handoffEarningSchema = z.object({
  recordId: uuidSchema,
  businessDate: businessDateSchema,
  paidBusinessDate: businessDateSchema,
  counterpartyName: z.string(),
  amountCents: z.number().int(),
  fromDrawer: z.literal(true).optional(),
});
export type HandoffEarning = z.output<typeof handoffEarningSchema>;

export const saveWorkRecordSchema = z
  .object({
    details: updateWorkRecordSchema,
    payment: confirmPaymentSchema,
    handoffSplit: handoffSplitInputSchema.nullable().optional(),
  })
  .refine((value) => value.details.version === value.payment.version, {
    message: "记工与付款必须使用同一版本",
    path: ["payment", "version"],
  });
export type SaveWorkRecordInput = z.output<typeof saveWorkRecordSchema>;

export const createDetailedWorkRecordSchema = z
  .object({
    create: createWorkRecordSchema,
    details: updateWorkRecordSchema,
    payment: confirmPaymentSchema.optional(),
    handoffSplit: handoffSplitInputSchema.nullable().optional(),
  })
  .refine(
    (value) =>
      !value.create.isPlaceholder &&
      (value.create.durationMinutes === undefined ||
        value.payment === undefined ||
        [
          value.payment.cashServiceCents,
          value.payment.cardServiceCents,
          value.payment.cashTipCents,
          value.payment.cardTipCents,
          value.payment.giftCardServiceCents,
          value.payment.giftCardTipCents,
        ].every((amount) => amount === 0)),
    {
      message: "有实收时必须选择预设或自定义项目",
      path: ["create"],
    },
  )
  .refine(
    (value) =>
      value.details.version === 1 && (value.payment === undefined || value.payment.version === 1),
    {
      message: "新建记工使用初始版本 1",
      path: ["details", "version"],
    },
  );
export type CreateDetailedWorkRecordInput = z.output<typeof createDetailedWorkRecordSchema>;
