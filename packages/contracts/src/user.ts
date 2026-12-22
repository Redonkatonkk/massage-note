import { z } from "zod";

const personNameSchema = z.string().trim().min(1, "姓名不能为空").max(50);

export const updateProfileSchema = z.object({
  firstName: personNameSchema,
  lastName: personNameSchema,
});

const passwordSchema = z.string().min(8, "密码至少需要 8 个字符").max(72, "密码最多 72 个字符");

export const updatePasswordSchema = z
  .object({
    currentPassword: passwordSchema.optional(),
    newPassword: passwordSchema,
  })
  .refine((input) => !input.currentPassword || input.currentPassword !== input.newPassword, {
    path: ["newPassword"],
    message: "新密码不能与当前密码相同",
  });

export type UpdatePasswordInput = z.input<typeof updatePasswordSchema>;

/** `DELETE /me`: the caller types the fixed word to confirm deleting the account. */
export const deleteAccountSchema = z.object({
  confirmation: z.literal("DELETE", "请输入 DELETE 确认删除账号"),
});

export type DeleteAccountInput = z.input<typeof deleteAccountSchema>;

/** `POST /auth/app-session` (and `POST /auth/app-dev-session` on a local NestJS server): the App's bearer session. */
export interface AppSessionResponse {
  authenticated: true;
  uid?: string;
  developmentOnly?: true;
  sessionToken: string;
  expiresAt: string;
}

/** 409 ACCOUNT_OWNS_STORE `latestResource`: the active stores the caller still owns. */
export interface AccountOwnedStores {
  stores: { id: string; name: string; version: number }[];
}
