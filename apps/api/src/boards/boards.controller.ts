import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Put,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  addBoardRowSchema,
  boardDateSchema,
  calendarDateRangeQuerySchema,
  clockInSchema,
  clockOutSchema,
  createCashAdjustmentSchema,
  idempotencyKeySchema,
  reorderBoardSchema,
  updateBoardRowSchema,
  rankBoardSchema,
  updateWeeklyDispatchSchema,
  removeBoardRowSchema,
  uuidSchema,
} from "@massage-note/contracts";
import type { Response } from "express";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import type { AuthenticatedUser } from "../auth/auth.types.js";
import { parseRequest } from "../common/zod-request.js";
import { BoardsService } from "./boards.service.js";
import { DailyRankingService } from "./daily-ranking.service.js";

@Controller("stores/:storeId")
@UseGuards(SessionAuthGuard)
export class BoardsController {
  constructor(
    private readonly boards: BoardsService,
    private readonly dailyRanking: DailyRankingService,
  ) {}

  @Get("weekly-dispatch")
  getWeeklyDispatch(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Query("businessDate") businessDate?: string,
  ) {
    return this.boards.getWeeklyDispatch(
      user,
      parseRequest(uuidSchema, storeId),
      businessDate ? parseRequest(boardDateSchema, businessDate) : undefined,
    );
  }

  @Put("weekly-dispatch")
  saveWeeklyDispatch(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.boards.saveWeeklyDispatch(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(updateWeeklyDispatchSchema, body),
      parseRequest(idempotencyKeySchema, idempotencyKey),
      response.locals.requestId as string,
    );
  }

  @Post("boards/:businessDate/apply-weekly-dispatch")
  applyWeeklyDispatch(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("businessDate") businessDate: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.boards.applyWeeklyDispatch(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(boardDateSchema, businessDate),
      response.locals.requestId as string,
    );
  }

  @Get("business-days/current")
  currentBusinessDay(@CurrentUser() user: AuthenticatedUser, @Param("storeId") storeId: string) {
    return this.boards.currentBusinessDay(user, parseRequest(uuidSchema, storeId));
  }

  @Post("cash-adjustments")
  createCashAdjustment(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.boards.createCashAdjustment(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(createCashAdjustmentSchema, body),
      parseRequest(idempotencyKeySchema, key),
      response.locals.requestId as string,
    );
  }

  @Get("business-days/open-work-dates")
  openWorkDates(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Query() query: unknown,
  ) {
    return this.boards.openWorkDates(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(calendarDateRangeQuerySchema, query),
    );
  }

  @Get("boards/:businessDate")
  getBoard(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("businessDate") businessDate: string,
  ) {
    return this.boards.getBoard(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(boardDateSchema, businessDate),
    );
  }

  @Get("boards/:businessDate/members/:membershipId/work-records")
  getCashBalanceWorkRecords(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("businessDate") businessDate: string,
    @Param("membershipId") membershipId: string,
  ) {
    return this.boards.getCashBalanceWorkRecords(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(boardDateSchema, businessDate),
      parseRequest(uuidSchema, membershipId),
    );
  }

  @Post("shifts/clock-in")
  clockIn(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    parseRequest(clockInSchema, body);
    return this.boards.clockIn(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(idempotencyKeySchema, idempotencyKey),
      response.locals.requestId as string,
    );
  }

  @Post("shifts/:shiftId/clock-out")
  clockOut(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("shiftId") shiftId: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.boards.clockOut(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, shiftId),
      parseRequest(clockOutSchema, body),
      parseRequest(idempotencyKeySchema, idempotencyKey),
      response.locals.requestId as string,
    );
  }

  @Post("boards/:businessDate/rows")
  addRow(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("businessDate") businessDate: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.boards.addRow(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(boardDateSchema, businessDate),
      parseRequest(addBoardRowSchema, body),
      parseRequest(idempotencyKeySchema, idempotencyKey),
      response.locals.requestId as string,
    );
  }

  @Patch("boards/:businessDate/rows/:rowId")
  updateRow(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("businessDate") businessDate: string,
    @Param("rowId") rowId: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.boards.updateRow(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(boardDateSchema, businessDate),
      parseRequest(uuidSchema, rowId),
      parseRequest(updateBoardRowSchema, body),
      parseRequest(idempotencyKeySchema, idempotencyKey),
      response.locals.requestId as string,
    );
  }

  @Post("boards/:businessDate/reorder")
  reorder(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("businessDate") businessDate: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.boards.reorder(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(boardDateSchema, businessDate),
      parseRequest(reorderBoardSchema, body),
      parseRequest(idempotencyKeySchema, idempotencyKey),
      response.locals.requestId as string,
    );
  }

  @Post("boards/:businessDate/rank")
  rank(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("businessDate") businessDate: string,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.dailyRanking.rank(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(boardDateSchema, businessDate),
      parseRequest(rankBoardSchema, body),
      parseRequest(idempotencyKeySchema, key),
      response.locals.requestId as string,
    );
  }

  @Post("boards/:businessDate/rows/:rowId/remove")
  removeRow(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("businessDate") businessDate: string,
    @Param("rowId") rowId: string,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.boards.removeRow(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(boardDateSchema, businessDate),
      parseRequest(uuidSchema, rowId),
      parseRequest(removeBoardRowSchema, body),
      parseRequest(idempotencyKeySchema, key),
      response.locals.requestId as string,
    );
  }
}
