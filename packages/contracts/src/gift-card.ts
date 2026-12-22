import { z } from "zod";
import { businessDateSchema, moneyCentsSchema, uuidSchema, versionSchema } from "./common.js";

export const giftCardSerialNumberSchema = z.string().trim().min(1).max(120);

export function isGiftCardSerialNumber(value: string): boolean {
  return /^\d{4}$/.test(value.trim());
}

export function isGiftCardUsername(value: string | null | undefined): boolean {
  const identifier = value?.trim() ?? "";
  return identifier.length > 0 && !isGiftCardSerialNumber(identifier);
}

export const createGiftCardSaleSchema = z
  .object({
    businessDate: businessDateSchema,
    serialNumber: giftCardSerialNumberSchema.optional(),
    isOnline: z.boolean().optional(),
    faceValueCents: moneyCentsSchema.optional(),
    cashCents: moneyCentsSchema.default(0),
    cardCents: moneyCentsSchema.default(0),
    operatorMembershipId: uuidSchema,
  })
  .superRefine((value, context) => {
    if (value.faceValueCents !== undefined && value.faceValueCents <= 0) {
      context.addIssue({
        code: "custom",
        message: "礼物卡总金额必须大于 0",
        path: ["faceValueCents"],
      });
    }
    if (value.cashCents + value.cardCents <= 0) {
      context.addIssue({
        code: "custom",
        message: "礼物卡付款总额必须大于 0",
        path: ["cashCents"],
      });
    }
  })
  .transform((value) => ({ ...value, isOnline: isGiftCardUsername(value.serialNumber) }));

export const updateGiftCardSaleSchema = z
  .object({
    version: versionSchema,
    serialNumber: giftCardSerialNumberSchema.optional(),
    isOnline: z.boolean().optional(),
    faceValueCents: moneyCentsSchema.optional(),
    cashCents: moneyCentsSchema.optional(),
    cardCents: moneyCentsSchema.optional(),
    operatorMembershipId: uuidSchema.optional(),
  })
  .refine(
    (value) => Object.keys(value).some((key) => key !== "version" && key !== "isOnline"),
    "至少需要修改一个礼物卡字段",
  )
  .transform((value) => ({
    ...value,
    isOnline: value.serialNumber === undefined ? undefined : isGiftCardUsername(value.serialNumber),
  }));

export const deleteGiftCardSaleSchema = z.object({
  version: versionSchema,
  reason: z.string().trim().min(1).max(500).optional(),
});

export const restoreGiftCardSaleSchema = z.object({ version: versionSchema });

export type CreateGiftCardSaleInput = Omit<
  z.output<typeof createGiftCardSaleSchema>,
  "isOnline"
> & { isOnline?: boolean };
export type UpdateGiftCardSaleInput = z.input<typeof updateGiftCardSaleSchema>;
export type DeleteGiftCardSaleInput = z.input<typeof deleteGiftCardSaleSchema>;
export type RestoreGiftCardSaleInput = z.input<typeof restoreGiftCardSaleSchema>;
