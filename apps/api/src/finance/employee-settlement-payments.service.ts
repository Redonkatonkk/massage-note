import { dateAtUtc } from "../common/utc-date.js";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, type User } from "@massage-note/database";
import type { ConfirmEmployeeSettlementInput, EmployeeSettlementCalendarQuery, EmployeeSettlementQuery } from "@massage-note/contracts";
import { businessDateFor as storeBusinessDateFor, settlementUnsettledTotal } from "@massage-note/domain";
import { lockBusinessDay } from "../common/business-day-lock.js";
import { businessDateFor, deviceNow } from "../common/device-time.js";
import { IdempotencyService } from "../common/idempotency.service.js";
import { PrismaService } from "../database/prisma.service.js";
import { StoreAccessService } from "../stores/store-access.service.js";
import { EmployeeSettlementsService } from "./employee-settlements.service.js";
import { payoutTotals, readSettlementState, settlementStateRevision } from "./settlement-payout-state.js";

const dateOnly = (date: Date) => date.toISOString().slice(0, 10);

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
    return this.prisma.$transaction(async (tx) => {
      await this.requireMember(tx, storeId, query.membershipId);
      const state = await readSettlementState(tx, storeId, { membershipId: query.membershipId, dateFrom, dateTo, paymentScope: "ALL" }, undefined, true);
      return { membershipId: query.membershipId, month: query.month, days: state.days.map(({ payoutItems: _, ...day }) => day) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async preview(actor: User, storeId: string, query: EmployeeSettlementQuery) {
    await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    return this.prisma.$transaction((tx) => this.quote(tx, storeId, query), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async confirm(actor: User, storeId: string, input: ConfirmEmployeeSettlementInput, key: string, requestId: string) {
    const manager = await this.access.requireCapability(actor.id, storeId, "PAYROLL_MANAGE");
    return this.idempotency.execute({
      storeId, userId: actor.id, key,
      route: "/api/v1/stores/:storeId/employee-settlements/confirm", payload: input, responseCode: 201,
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    }, async (tx) => {
      const member = await this.requireMember(tx, storeId, input.membershipId);
      if (member.role === "OWNER" || member.store.ownerMembershipId === member.id) {
        throw new ForbiddenException({ code: "OWNER_PAYROLL_FORBIDDEN", messageZh: "店主本人仅可生成结算资料，不能登记付款" });
      }
      if (input.dailyCashOnly && (input.dateFrom !== input.dateTo || input.payoutChannel !== "CASH" ||
          input.dateFrom > storeBusinessDateFor({ startAt: deviceNow(), timezone: member.store.timezone }))) {
        throw new BadRequestException({ code: "INVALID_DAILY_PAYROLL_PAYOUT", messageZh: "只可登记已有营业日当天的现金工资" });
      }
      const preview = await this.quote(tx, storeId, input);
      // Work-record and daily-cash writes use the same locks. Serializable also
      // protects range insertions and concurrent ledger edits/confirmations.
      for (const date of [...new Set(preview.records.map((record) => record.businessDate))].sort()) {
        await lockBusinessDay(tx, storeId, date);
      }
      if (preview.payment.revision !== input.revision) {
        throw new ConflictException({ code: "SETTLEMENT_DATA_CHANGED", messageZh: "记工或结算状态已变化，请重新生成结算单后核对付款" });
      }
      if (preview.records.length === 0) {
        throw new BadRequestException({ code: "EMPTY_SETTLEMENT", messageZh: "当前范围没有可登记付款的已确认记工" });
      }
      const payout = preview.payment.payout;
      const channel = input.payoutChannel;
      if (channel && !payout) throw new BadRequestException({ code: "PAYOUT_RULE_NOT_APPLICABLE", messageZh: "当前范围没有对应的工资发放规则" });
      const outstanding = channel === "CHECK" ? payout!.checkCents
        : channel === "CASH" ? (input.dailyCashOnly ? payout!.dailyCashCents : payout!.cashCents)
          : payout?.legacyCents ?? preview.payment.unsettledCents;
      if (preview.payment.fullyConfirmed || (outstanding === 0 && (channel || payout))) {
        throw new ConflictException({ code: "SETTLEMENT_ALREADY_CONFIRMED", messageZh: "所选范围已确认结清，无需重复登记" });
      }
      const unsettledCents = BigInt(outstanding);
      const deductionCents = BigInt(input.deductionCents);
      if (deductionCents > unsettledCents) {
        throw new BadRequestException({ code: "SETTLEMENT_DEDUCTION_TOO_LARGE", messageZh: "抵扣金额不能超过本次未结金额" });
      }
      const totalPaidCents = input.paidCents === undefined ? unsettledCents - deductionCents : BigInt(input.paidCents);
      if (totalPaidCents + deductionCents > unsettledCents) {
        throw new BadRequestException({ code: "SETTLEMENT_PAYMENT_TOO_LARGE", messageZh: "实付与抵扣合计不能超过本次未结金额" });
      }
      if (totalPaidCents + deductionCents === 0n && unsettledCents > 0n) {
        throw new BadRequestException({ code: "SETTLEMENT_PAYMENT_REQUIRED", messageZh: "请输入本次实付金额或抵扣金额" });
      }
      const ledger = await tx.payrollSettlement.create({ data: {
        storeId, membershipId: input.membershipId,
        settlementDate: dateAtUtc(businessDateFor({ startAt: deviceNow(), timezone: member.store.timezone })),
        periodStart: dateAtUtc(input.dateFrom), periodEnd: dateAtUtc(input.dateTo),
        serviceWageCents: 0n, cashTipCents: 0n, cardTipCents: 0n, adjustmentCents: totalPaidCents, totalPaidCents,
        paymentMethod: channel ?? "OTHER", paymentScope: input.paymentScope, amountType: input.amountType ?? "ALL", note: "", createdBy: actor.id, updatedBy: actor.id,
        confirmation: { create: { unsettledCents, deductionCents, amountBased: channel !== undefined || input.paidCents !== undefined,
          payoutChannel: channel ?? null, dailyCashOnly: input.dailyCashOnly ?? false } },
      }, include: { confirmation: true } });
      await tx.auditLog.create({ data: {
        storeId, actorUserId: actor.id, actorMembershipId: manager.id, source: "api",
        action: input.paidCents === undefined ? "payroll_settlement.confirmed" : "payroll_settlement.payment_recorded", entityType: "payroll_settlement", entityId: ledger.id,
        afterJson: { membershipId: input.membershipId, dateFrom: input.dateFrom, dateTo: input.dateTo, paymentScope: input.paymentScope, amountType: input.amountType ?? "ALL",
          payoutChannel: channel ?? null, dailyCashOnly: input.dailyCashOnly ?? false,
          unsettledCents: unsettledCents.toString(), deductionCents: deductionCents.toString(), totalPaidCents: totalPaidCents.toString(), revision: input.revision }, requestId,
      } });
      return ledger;
    });
  }

  private async requireMember(tx: Prisma.TransactionClient, storeId: string, membershipId: string) {
    const member = await tx.storeMembership.findFirst({
      where: { id: membershipId, storeId, status: "ACTIVE", deletedAt: null, store: { status: "ACTIVE", deletedAt: null } },
      include: { store: { select: { timezone: true, ownerMembershipId: true } } },
    });
    if (!member) throw new NotFoundException({ code: "SETTLEMENT_MEMBERSHIP_NOT_FOUND", messageZh: "没有找到可结算的在职成员" });
    return member;
  }

  private async quote(tx: Prisma.TransactionClient, storeId: string, query: EmployeeSettlementQuery) {
    const preview = await this.settlements.buildPreview(storeId, query, tx);
    const state = await readSettlementState(tx, storeId, query);
    const unsettledCents = settlementUnsettledTotal(state.days, query.paymentScope);
    if (unsettledCents > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new BadRequestException({ code: "AMOUNT_TOTAL_TOO_LARGE", messageZh: "结算金额超出系统允许范围" });
    }
    const recordDates = new Set(preview.records.map(record => record.businessDate));
    const relevant = state.days.filter((day) => recordDates.has(day.businessDate) && (query.paymentScope === "ALL" || (query.paymentScope === "CASH" ? day.hasCash : day.hasNonCash)));
    const payout = payoutTotals(state.days, query.paymentScope);
    return { ...preview, payment: {
      unsettledCents: Number(unsettledCents),
      ...(payout ? { payout } : {}),
      fullyConfirmed: payout ? relevant.length > 0 && unsettledCents === 0n : relevant.length > 0 && relevant.every((day) =>
        (query.paymentScope === "NON_CASH" || !day.hasCash || (day.cashSettled && day.cashUnsettledCents === 0n)) &&
        (query.paymentScope === "CASH" || !day.hasNonCash || day.nonCashSettled) &&
        (day.hasCash || day.hasNonCash || (day.cashConfirmed && day.nonCashConfirmed))),
      revision: settlementStateRevision(query, state),
    } };
  }
}
