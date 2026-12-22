import { chooseServicePriceOption } from "../common/service-price-options.js";
import { ServicePriceSelectionError } from "../common/service-price-selection.js";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { Prisma, StoreMembership } from "@massage-note/database";
import type { UpdateWorkRecordInput } from "@massage-note/contracts";
import {
  priceWorkRecordService,
  priceWorkRecordAddons,
  priceWorkRecordDiscounts,
  WorkRecordPricingError,
  type WorkRecordPricingCatalog,
} from "./work-record-pricing-values.js";
export type { DesiredServiceSnapshot } from "./work-record-pricing-values.js";

function pricingCatalog(
  transaction: Prisma.TransactionClient,
  storeId: string,
  membershipId: string,
  effectiveAt: Date,
): WorkRecordPricingCatalog {
  const where = (id: string, active: boolean) => ({
    id,
    storeId,
    ...(active && { isEnabled: true, deletedAt: null }),
  });
  return {
    serviceItem: (id, active) =>
      transaction.serviceItem.findFirst({
        where: where(id, active),
        include: { priceOptions: { orderBy: [{ position: "asc" }, { durationMinutes: "asc" }] } },
      }),
    addonItem: (id, active) => transaction.addonItem.findFirst({ where: where(id, active) }),
    discountItem: (id, active) => transaction.discountItem.findFirst({ where: where(id, active) }),
    itemCommission: (type, id) =>
      resolveEmployeeItemCommission(transaction, storeId, membershipId, type, id, effectiveAt),
  };
}

async function withPricingError<T>(resolve: Promise<T>) {
  try {
    return await resolve;
  } catch (error) {
    if (error instanceof ServicePriceSelectionError) throw new BadRequestException(error.details);
    if (error instanceof WorkRecordPricingError) {
      if (error.status === 403) throw new ForbiddenException(error.details);
      if (error.status === 404) throw new NotFoundException(error.details);
      throw new BadRequestException(error.details);
    }
    throw error;
  }
}

export function buildDesiredService(
  transaction: Prisma.TransactionClient,
  storeId: string,
  storeDefaultBps: number,
  employee: StoreMembership,
  employeeDefaultBps: number | null,
  effectiveAt: Date,
  current: Parameters<typeof priceWorkRecordService>[3],
  input: UpdateWorkRecordInput,
  employeeOrTimeChanged: boolean,
  mayOverrideCommission: boolean,
) {
  return withPricingError(
    priceWorkRecordService(
      pricingCatalog(transaction, storeId, employee.id, effectiveAt),
      storeDefaultBps,
      employeeDefaultBps,
      current,
      input,
      employeeOrTimeChanged,
      mayOverrideCommission,
    ),
  );
}

export function buildDesiredAddons(
  transaction: Prisma.TransactionClient,
  storeId: string,
  storeDefaultBps: number,
  employee: StoreMembership,
  employeeDefaultBps: number | null,
  effectiveAt: Date,
  current: Parameters<typeof priceWorkRecordAddons>[3],
  input: UpdateWorkRecordInput,
  employeeOrTimeChanged: boolean,
  mayOverrideCommission: boolean,
) {
  return withPricingError(
    priceWorkRecordAddons(
      pricingCatalog(transaction, storeId, employee.id, effectiveAt),
      storeDefaultBps,
      employeeDefaultBps,
      current,
      input,
      employeeOrTimeChanged,
      mayOverrideCommission,
    ),
  );
}

export function buildDesiredDiscounts(
  transaction: Prisma.TransactionClient,
  storeId: string,
  current: Parameters<typeof priceWorkRecordDiscounts>[1],
  input: UpdateWorkRecordInput,
  grossFeeBaseCents: bigint,
) {
  return withPricingError(
    priceWorkRecordDiscounts(
      {
        discountItem: (id, active) =>
          transaction.discountItem.findFirst({
            where: { id, storeId, ...(active && { isEnabled: true, deletedAt: null }) },
          }),
      },
      current,
      input,
      grossFeeBaseCents,
    ),
  );
}

export async function resolveEmployeeDefaultCommission(
  transaction: Prisma.TransactionClient,
  storeId: string,
  employee: StoreMembership,
  effectiveAt: Date,
): Promise<number | null> {
  const history = await transaction.employeeDefaultCommission.findFirst({
    where: {
      storeId,
      membershipId: employee.id,
      effectiveFrom: { lte: effectiveAt },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveAt } }],
    },
    orderBy: [{ effectiveFrom: "desc" }, { id: "desc" }],
    select: { commissionBps: true },
  });
  return history?.commissionBps ?? employee.defaultCommissionBps;
}

export async function resolveEmployeeItemCommission(
  transaction: Prisma.TransactionClient,
  storeId: string,
  membershipId: string,
  itemType: "SERVICE" | "ADDON",
  itemId: string,
  effectiveAt: Date,
): Promise<number | null> {
  const history = await transaction.employeeItemCommission.findFirst({
    where: {
      storeId,
      membershipId,
      itemType,
      itemId,
      effectiveFrom: { lte: effectiveAt },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveAt } }],
    },
    orderBy: [{ effectiveFrom: "desc" }, { id: "desc" }],
    select: { commissionBps: true },
  });
  return history?.commissionBps ?? null;
}

export async function resolveServiceSelection(
  transaction: Prisma.TransactionClient,
  storeId: string,
  serviceItemId: string,
  durationMinutes?: number,
  optionId?: string,
) {
  const item = await transaction.serviceItem.findFirst({
    where: {
      id: serviceItemId,
      storeId,
      isEnabled: true,
      deletedAt: null,
    },
    include: {
      priceOptions: {
        orderBy: [{ position: "asc" }, { durationMinutes: "asc" }],
      },
    },
  });
  if (!item) {
    throw new NotFoundException({
      code: "SERVICE_ITEM_NOT_FOUND",
      messageZh: "主要项目不存在或已经停用",
    });
  }
  const option = chooseServicePriceOption(item.priceOptions, { durationMinutes, optionId });
  return { item, option };
}
