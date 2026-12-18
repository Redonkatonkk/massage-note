import { Body, Controller, Delete, Get, Patch, Res, UseGuards } from "@nestjs/common";
import { deleteAccountSchema, updatePasswordSchema, updateProfileSchema } from "@massage-note/contracts";
import type { Response } from "express";
import { sessionCookieName } from "../auth/auth.constants.js";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import type { AuthenticatedUser } from "../auth/auth.types.js";
import { parseRequest } from "../common/zod-request.js";
import { requestNativeClient } from "../common/request-gates.js";
import { AccountDeletionService } from "./account-deletion.service.js";
import { UsersService } from "./users.service.js";

@Controller("me")
@UseGuards(SessionAuthGuard)
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly deletions: AccountDeletionService,
  ) {}

  @Get()
  async me(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.users.me(user.id);
    return {
      ...result,
      needsProfile: !result.firstName || !result.lastName,
    };
  }

  /** Deletes the signed-in account (see AccountDeletionService); a web session also loses its cookie. */
  @Delete()
  async deleteAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ deleted: true }> {
    parseRequest(deleteAccountSchema, body ?? {});
    const result = await this.deletions.deleteAccount(user, response.locals.requestId as string);
    if (!requestNativeClient(response.req)) response.clearCookie(sessionCookieName, { path: "/" });
    return result;
  }

  @Patch("profile")
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.users.updateProfile(user, parseRequest(updateProfileSchema, body));
  }

  @Patch("password")
  updatePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    return this.users.updatePassword(user, parseRequest(updatePasswordSchema, body));
  }
}
