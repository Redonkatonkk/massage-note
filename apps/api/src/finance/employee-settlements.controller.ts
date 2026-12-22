import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  closingDeliveryAuthorizeSchema,
  closingDeliveryCompleteSchema,
  closingDeliveryFailureSchema,
  closingDeliveryReceiptSchema,
  createEmployeeSettlementShareSchema,
  createEmployeeSummaryDeliverySchema,
  employeeSettlementAttachmentSchema,
  employeeSettlementQuerySchema,
  idempotencyKeySchema,
  uuidSchema,
} from "@massage-note/contracts";
import type { Response } from "express";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { SessionAuthGuard } from "../auth/session-auth.guard.js";
import type { AuthenticatedUser } from "../auth/auth.types.js";
import { parseRequest } from "../common/zod-request.js";
import { EmployeeSettlementsService } from "./employee-settlements.service.js";
import { EmployeeSettlementSharesService } from "./employee-settlement-shares.service.js";
import { EmployeeSettlementPaymentsService } from "./employee-settlement-payments.service.js";
import {
  confirmEmployeeSettlementSchema,
  employeeSettlementCalendarQuerySchema,
} from "@massage-note/contracts";

@Controller("stores/:storeId/employee-settlements")
@UseGuards(SessionAuthGuard)
export class EmployeeSettlementsController {
  constructor(
    private readonly settlements: EmployeeSettlementsService,
    private readonly payments: EmployeeSettlementPaymentsService,
    private readonly shares: EmployeeSettlementSharesService,
  ) {}

  @Get("preview")
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Query() query: unknown,
  ) {
    return this.payments.preview(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(employeeSettlementQuerySchema, query),
    );
  }

  @Get("calendar")
  calendar(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Query() query: unknown,
  ) {
    return this.payments.calendar(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(employeeSettlementCalendarQuerySchema, query),
    );
  }

  @Post("confirm")
  confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.payments.confirm(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(confirmEmployeeSettlementSchema, body),
      parseRequest(idempotencyKeySchema, key),
      response.locals.requestId as string,
    );
  }

  @Get("summary-deliveries")
  listSummaryDeliveries(@CurrentUser() user: AuthenticatedUser, @Param("storeId") storeId: string) {
    return this.settlements.listSummaryDeliveries(user, parseRequest(uuidSchema, storeId));
  }

  @Post("summary-deliveries")
  queueSummaryDelivery(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.settlements.queueEmployeeSummary(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(createEmployeeSummaryDeliverySchema, body),
      parseRequest(idempotencyKeySchema, key),
      response.locals.requestId as string,
    );
  }

  @Post("shares")
  share(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.shares.create(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(createEmployeeSettlementShareSchema, body),
      parseRequest(idempotencyKeySchema, key),
      response.locals.requestId as string,
    );
  }

  @Delete("deliveries/:deliveryId")
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("deliveryId") deliveryId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.settlements.cancel(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, deliveryId),
      response.locals.requestId as string,
    );
  }

  @Post("deliveries/:deliveryId/retry")
  retry(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("deliveryId") deliveryId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.settlements.retry(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, deliveryId),
      response.locals.requestId as string,
    );
  }

  @Post("deliveries/:deliveryId/retry-detail")
  retryDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param("storeId") storeId: string,
    @Param("deliveryId") deliveryId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.settlements.retryDetail(
      user,
      parseRequest(uuidSchema, storeId),
      parseRequest(uuidSchema, deliveryId),
      response.locals.requestId as string,
    );
  }
}

@Controller("employee-settlement-delivery-agent")
export class EmployeeSettlementDeliveryAgentController {
  constructor(private readonly settlements: EmployeeSettlementsService) {}

  @Post("jobs/claim")
  claim(@Headers("authorization") authorization: string | undefined) {
    return this.settlements.claim(authorization);
  }

  @Post("jobs/:deliveryId/authorize")
  authorize(
    @Headers("authorization") authorization: string | undefined,
    @Param("deliveryId") deliveryId: string,
    @Body() body: unknown,
  ) {
    const input = parseRequest(closingDeliveryAuthorizeSchema, body);
    return this.settlements.authorize(
      authorization,
      parseRequest(uuidSchema, deliveryId),
      input.leaseToken,
      input.startDispatch,
    );
  }

  @Post("jobs/:deliveryId/checkpoint")
  checkpoint(
    @Headers("authorization") authorization: string | undefined,
    @Param("deliveryId") deliveryId: string,
    @Body() body: unknown,
  ) {
    const input = parseRequest(employeeSettlementAttachmentSchema, body);
    return this.settlements.checkpoint(
      authorization,
      parseRequest(uuidSchema, deliveryId),
      input.leaseToken,
      input.attachment,
    );
  }

  @Post("jobs/:deliveryId/complete")
  complete(
    @Headers("authorization") authorization: string | undefined,
    @Param("deliveryId") deliveryId: string,
    @Body() body: unknown,
  ) {
    const input = parseRequest(closingDeliveryCompleteSchema, body);
    return this.settlements.complete(
      authorization,
      parseRequest(uuidSchema, deliveryId),
      input.leaseToken,
      input.receipt,
    );
  }

  @Get("jobs/receipts")
  receiptCandidates(@Headers("authorization") authorization: string | undefined) {
    return this.settlements.receiptCandidates(authorization);
  }

  @Post("jobs/:deliveryId/receipt")
  receipt(
    @Headers("authorization") authorization: string | undefined,
    @Param("deliveryId") deliveryId: string,
    @Body() body: unknown,
  ) {
    return this.settlements.receipt(
      authorization,
      parseRequest(uuidSchema, deliveryId),
      parseRequest(closingDeliveryReceiptSchema, body),
    );
  }

  @Post("jobs/:deliveryId/fail")
  fail(
    @Headers("authorization") authorization: string | undefined,
    @Param("deliveryId") deliveryId: string,
    @Body() body: unknown,
  ) {
    return this.settlements.fail(
      authorization,
      parseRequest(uuidSchema, deliveryId),
      parseRequest(closingDeliveryFailureSchema, body),
    );
  }
}
