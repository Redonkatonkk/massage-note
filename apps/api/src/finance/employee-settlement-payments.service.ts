import { dateAtUtc, dateOnly } from "../common/utc-date.js";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, type User } from "@massage-note/database";
import type {
  ConfirmEmployeeSettlementInput,
  EmployeeSettlementCalendarQuery,
  EmployeeSettlementQuery,
} from "@massage-note/contracts";
import { businessDateFor as storeBusinessDateFor } from "@massage-note/domain";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { businessDateFor, deviceNow } from "../common/device-time.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { EmployeeSettlementsService } from "./employee-settlements.service.js";
import {
  employeeSettlementPayment,
  employeeSettlementQuote,
} from "./employee-settlement-values.js";
import { readSettlementState, settlementStateRevision } from "./settlement-payout-state.js";

function rejectPayment(status: 400 | 409, code: string, messageZh: string): never {
  const error = { code, messageZh };
  if (status === 409) throw new ConflictException(error);
  throw new BadRequestException(error);
}

@Injectable()
export class EmployeeSettlementPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: StoreAccessService,
    private readonly idempotency: IdempotencyService,
    private readonly settlements: EmployeeSettlementsService,
  ) {}

  async calendar(actor: User, storeId: string, query: EmployeeSettlementCalendarQuery) {
    await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    const dateFrom = `${query.month}-01`;
    const first = dateAtUtc(dateFrom);
    first.setUTCMonth(first.getUTCMonth() + 1);
    first.setUTCDate(0);
    const dateTo = dateOnly(first);
    return this.prisma.$transaction(
      async (tx) => {
        await this.requireMember(tx, storeId, query.membershipId);
        const state = await readSettlementState(
          tx,
          storeId,
          { membershipId: query.membershipId, dateFrom, dateTo, paymentScope: "ALL" },
          undefined,
          true,
        );
        return {
          membershipId: query.membershipId,
          month: query.month,
          days: state.days.map(({ payoutItems: _, ...day }) => day),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async preview(actor: User, storeId: string, query: EmployeeSettlementQuery) {
    await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    return this.prisma.$transaction((tx) => this.quote(tx, storeId, query), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  async confirm(
    actor: User,
    storeId: string,
    input: ConfirmEmployeeSettlementInput,
    key: string,
    requestId: string,
  ) {
    const manager = await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    return this.idempotency.execute(
      {
        storeId,
        userId: actor.id,
        key,
        route: "/api/v1/stores/:storeId/employee-settlements/confirm",
        payload: input,
        responseCode: 201,
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
      async (tx) => {
        const member = await this.requireMember(tx, storeId, input.membershipId);
        if (member.role === "OWNER" || member.store.ownerMembershipId === member.id) {
          throw new ForbiddenException({
            code: "OWNER_PAYROLL_FORBIDDEN",
            messageZh: "店主本人仅可生成结算资料，不能登记付款",
          });
        }
        if (
          input.dailyCashOnly &&
          (input.dateFrom !== input.dateTo ||
            input.payoutChannel !== "CASH" ||
            input.dateFrom >
              storeBusinessDateFor({ startAt: deviceNow(), timezone: member.store.timezone }))
        ) {
          throw new BadRequestException({
            code: "INVALID_DAILY_PAYROLL_PAYOUT",
            messageZh: "只可登记已有营业日当天的现金工资",
          });
        }
        const preview = await this.quote(tx, storeId, input);
        // Work-record and daily-cash writes use the same locks. Serializable also
        // protects range insertions and concurrent ledger edits/confirmations.
        for (const date of [
          ...new Set(preview.records.map((record) => record.businessDate)),
        ].sort()) {
          await lockBusinessDay(tx, storeId, date);
        }
        const { channel, unsettledCents, deductionCents, totalPaidCents } =
          employeeSettlementPayment(input, preview, rejectPayment);
        const ledger = await tx.payrollSettlement.create({
          data: {
            storeId,
            membershipId: input.membershipId,
            settlementDate: dateAtUtc(
              businessDateFor({ startAt: deviceNow(), timezone: member.store.timezone }),
            ),
            periodStart: dateAtUtc(input.dateFrom),
            periodEnd: dateAtUtc(input.dateTo),
            serviceWageCents: 0n,
            cashTipCents: 0n,
            cardTipCents: 0n,
            adjustmentCents: totalPaidCents,
            totalPaidCents,
            paymentMethod: channel ?? "OTHER",
            paymentScope: input.paymentScope,
            amountType: input.amountType ?? "ALL",
            note: "",
            createdBy: actor.id,
            updatedBy: actor.id,
            confirmation: {
              create: {
                unsettledCents,
                deductionCents,
                amountBased: channel !== undefined || input.paidCents !== undefined,
                payoutChannel: channel ?? null,
                dailyCashOnly: input.dailyCashOnly ?? false,
              },
            },
          },
          include: { confirmation: true },
        });
        await tx.auditLog.create({
          data: {
            storeId,
            actorUserId: actor.id,
            actorMembershipId: manager.id,
            source: "api",
            action:
              input.paidCents === undefined
                ? "payroll_settlement.confirmed"
                : "payroll_settlement.payment_recorded",
            entityType: "payroll_settlement",
            entityId: ledger.id,
            afterJson: {
              membershipId: input.membershipId,
              dateFrom: input.dateFrom,
              dateTo: input.dateTo,
              paymentScope: input.paymentScope,
              amountType: input.amountType ?? "ALL",
              payoutChannel: channel ?? null,
              dailyCashOnly: input.dailyCashOnly ?? false,
              unsettledCents: unsettledCents.toString(),
              deductionCents: deductionCents.toString(),
              totalPaidCents: totalPaidCents.toString(),
              revision: input.revision,
            },
            requestId,
          },
        });
        return ledger;
      },
    );
  }

  private async requireMember(tx: Prisma.TransactionClient, storeId: string, membershipId: string) {
    const member = await tx.storeMembership.findFirst({
      where: {
        id: membershipId,
        storeId,
        status: "ACTIVE",
        deletedAt: null,
        store: { status: "ACTIVE", deletedAt: null },
      },
      include: { store: { select: { timezone: true, ownerMembershipId: true } } },
    });
    if (!member)
      throw new NotFoundException({
        code: "SETTLEMENT_MEMBERSHIP_NOT_FOUND",
        messageZh: "没有找到可结算的在职成员",
      });
    return member;
  }

  private async quote(
    tx: Prisma.TransactionClient,
    storeId: string,
    query: EmployeeSettlementQuery,
  ) {
    const preview = await this.settlements.buildPreview(storeId, query, tx);
    const state = await readSettlementState(tx, storeId, query);
    return {
      ...preview,
      payment: employeeSettlementQuote(
        query,
        preview.records,
        state.days,
        () => settlementStateRevision(query, state),
        rejectPayment,
      ),
    };
  }
}
