import { firstToLastDispatchRule, fullTimePartTimeDispatchRule } from "./store.js";
import { z } from "zod";
import { businessDateSchema, uuidSchema, versionSchema } from "./common.js";

export const clockInSchema = z.object({}).strict();

export const clockOutSchema = z.object({
  version: versionSchema,
});

export const addBoardRowSchema = z.object({
  membershipId: uuidSchema,
});

export const updateBoardRowSchema = z.object({
  version: versionSchema,
  isHidden: z.boolean(),
});

export const reorderBoardSchema = z.object({
  version: versionSchema,
  rowIds: z.array(uuidSchema).min(1, "排序列表不能为空").max(500),
});

export const rankBoardSchema = z
  .object({
    version: versionSchema,
  })
  .strict();

export const weeklyDispatchSchema = z
  .object({
    monday: z.array(uuidSchema).max(200),
    tuesday: z.array(uuidSchema).max(200),
    wednesday: z.array(uuidSchema).max(200),
    thursday: z.array(uuidSchema).max(200),
    friday: z.array(uuidSchema).max(200),
    saturday: z.array(uuidSchema).max(200),
    sunday: z.array(uuidSchema).max(200),
  })
  .strict();
export const updateWeeklyDispatchSchema = z
  .object({
    version: versionSchema,
    schedule: weeklyDispatchSchema,
    businessDate: businessDateSchema.optional(),
    boardVersion: z.number().int().nonnegative().optional(),
    fullTimeOrder: z.array(uuidSchema).max(500).nullable().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const fields = [value.businessDate, value.boardVersion, value.fullTimeOrder];
    if (
      fields.some((field) => field !== undefined) &&
      fields.some((field) => field === undefined)
    ) {
      context.addIssue({ code: "custom", message: "日期、表格版本和全职顺序必须一起提交" });
    }
    if (value.fullTimeOrder && new Set(value.fullTimeOrder).size !== value.fullTimeOrder.length) {
      context.addIssue({ code: "custom", message: "全职顺序不能重复" });
    }
  });

export const removeBoardRowSchema = z.object({
  version: versionSchema,
});

export const boardDateSchema = businessDateSchema;

export const createCashAdjustmentSchema = z.strictObject({
  businessDate: boardDateSchema,
  amountCents: z
    .number()
    .int()
    .refine((amount) => amount !== 0, "现金变动金额不能为零"),
  note: z.string().trim().max(500).optional(),
});
export type CreateCashAdjustmentInput = z.infer<typeof createCashAdjustmentSchema>;

export type ClockOutInput = z.input<typeof clockOutSchema>;
export type AddBoardRowInput = z.input<typeof addBoardRowSchema>;
export type UpdateBoardRowInput = z.input<typeof updateBoardRowSchema>;
export type ReorderBoardInput = z.input<typeof reorderBoardSchema>;
export type RankBoardInput = z.input<typeof rankBoardSchema>;
export type WeeklyDispatchInput = z.input<typeof weeklyDispatchSchema>;
export type UpdateWeeklyDispatchInput = z.input<typeof updateWeeklyDispatchSchema>;
export type RemoveBoardRowInput = z.input<typeof removeBoardRowSchema>;

export const fullTimeRotationBasisSchema = z.object({
  rule: z.enum([
    "LEGACY_ONE_STEP",
    "PART_TIME_HEAD",
    "FULL_TIME_HEAD",
    "MANUAL_ORDER",
    "CLOSED_DAY",
  ]),
  referenceHead: z
    .object({
      businessDate: businessDateSchema,
      membershipId: z.string(),
      displayName: z.string(),
      employmentType: z.enum(["FULL_TIME", "PART_TIME"]),
    })
    .optional(),
  movedMembershipIds: z.array(z.string()),
});

const visibleRankingEntrySchema = z.object({
  membershipId: z.string(),
  displayName: z.string(),
  lastPosition: z.number().int().positive().nullable(),
  lastBusinessDate: z.string().nullable(),
  generatedPosition: z.number().int().positive(),
});

const fullTimeRankingExplanationSchema = z.object({
  ruleId: z.literal(fullTimePartTimeDispatchRule).optional(),
  schemaVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  generatedAt: z.string(),
  fullTimeOrder: z.array(z.string()).optional(),
  fullTimeRotation: fullTimeRotationBasisSchema.optional(),
  entries: z.array(
    visibleRankingEntrySchema.extend({
      employmentType: z.enum(["FULL_TIME", "PART_TIME"]),
      targetPosition: z.number().int().positive().nullable().optional(),
      fullTimePosition: z.number().int().positive().nullable().optional(),
      leaveStartDate: businessDateSchema.optional(),
      ties: z.array(
        z.object({
          membershipId: z.string(),
          ahead: z.boolean(),
          rule: z.enum(["EMPLOYMENT_TYPE", "RECENT_ATTENDANCE", "STABLE_ID", "EARLIER_ATTENDANCE"]),
        }),
      ),
    }),
  ),
});

const firstToLastRankingExplanationSchema = z.object({
  ruleId: z.literal(firstToLastDispatchRule),
  schemaVersion: z.union([z.literal(4), z.literal(5)]),
  generatedAt: z.string(),
  referenceHead: z
    .object({
      businessDate: businessDateSchema,
      membershipId: z.string(),
      displayName: z.string(),
    })
    .nullable(),
  entries: z.array(visibleRankingEntrySchema),
});

export const rankingExplanationSchema = z.union([
  fullTimeRankingExplanationSchema,
  firstToLastRankingExplanationSchema,
]);
export type RankingExplanation = z.infer<typeof rankingExplanationSchema>;
