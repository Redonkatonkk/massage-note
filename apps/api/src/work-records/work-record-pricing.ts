import { chooseServicePriceOption, servicePriceSnapshot } from "../common/service-price-options.js";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { StoreMembership } from "@massage-note/database";
import { Prisma } from "@massage-note/database";
import type { UpdateWorkRecordInput } from "@massage-note/contracts";
import {
  calculateDiscountAmount,
  multiplyByBps,
  resolveCommission,
  resolveCustomItemCommission,
  type ServiceAutomaticDiscount,
} from "@massage-note/domain";

export interface DesiredServiceSnapshot extends ServiceAutomaticDiscount {
  sourceServiceItemId: string | null;
  sourceServicePriceOptionId: string | null;
  priceOptionLabel: string | null;
  catalogPriceCents: bigint | null;
  isCustom: boolean;
  name: string;
  shortName: string;
  amountCents: bigint;
  durationMinutes: number;
  commissionBps: number;
  commissionSource: string;
  wageCents: bigint;
}

interface DesiredAddonSnapshot {
  sourceAddonItemId: string | null;
  isCustom: boolean;
  name: string;
  shortName: string;
  amountCents: bigint;
  durationMinutes: number | null;
  commissionBps: number;
  commissionSource: string;
  wageCents: bigint;
  position: number;
}

interface DesiredDiscountSnapshot {
  rateBps?: number | null;
  sourceDiscountItemId: string | null;
  isCustom: boolean;
  isAutomatic: boolean;
  name: string;
  amountCents: bigint;
  position: number;
}

export async function buildDesiredService(
  transaction: Prisma.TransactionClient,
  storeId: string,
  storeDefaultBps: number,
  employee: StoreMembership,
  employeeDefaultBps: number | null,
  effectiveAt: Date,
  current: (ServiceAutomaticDiscount & {
    sourceServiceItemId: string | null;
    sourceServicePriceOptionId: string | null;
    priceOptionLabel: string | null;
    catalogPriceCents: bigint | null;
    isCustom: boolean;
    name: string;
    shortName: string;
    amountCents: bigint;
    durationMinutes: number;
    commissionBps: number;
    commissionSource: string;
  }) | null,
  input: UpdateWorkRecordInput,
  employeeOrTimeChanged: boolean,
  mayOverrideCommission: boolean,
): Promise<DesiredServiceSnapshot | null> {
  if (
    input.mainServiceCommissionBps !== undefined &&
    !mayOverrideCommission
  ) {
    throw new ForbiddenException({
      code: "COMMISSION_OVERRIDE_FORBIDDEN",
      messageZh: "普通员工不能修改提成比例",
    });
  }
  if (!current && !input.serviceItemId && !input.customService) {
    if (input.mainServiceAmountCents !== undefined || input.mainServiceCommissionBps !== undefined) {
      throw new BadRequestException({ code: "SERVICE_SELECTION_REQUIRED", messageZh: "请先选择项目" });
    }
    return null;
  }
  let sourceServiceItemId = current?.sourceServiceItemId ?? null;
  let priceSnapshot: Pick<DesiredServiceSnapshot, "sourceServicePriceOptionId" | "priceOptionLabel" | "catalogPriceCents"> = {
    sourceServicePriceOptionId: current?.sourceServicePriceOptionId ?? null,
    priceOptionLabel: current?.priceOptionLabel ?? null,
    catalogPriceCents: current?.catalogPriceCents ?? null,
  };
  let isCustom = current?.isCustom ?? false;
  let name = current?.name ?? "";
  let shortName = current?.shortName ?? "";
  let amountCents = input.mainServiceAmountCents === undefined
    ? (current?.amountCents ?? 0n)
    : BigInt(input.mainServiceAmountCents);
  let durationMinutes = current?.durationMinutes ?? 0;
  let automaticDiscountAmountCents = current?.automaticDiscountAmountCents ?? null;
  let automaticDiscountRateBps = current?.automaticDiscountRateBps ?? null;
  let commissionBps = current?.commissionBps ?? 0;
  let commissionSource = current?.commissionSource ?? "";

  if (input.serviceItemId) {
    const { item, option } = await resolveServiceSelection(
      transaction,
      storeId,
      input.serviceItemId,
      input.serviceDurationMinutes,
      input.servicePriceOptionId,
    );
    const employeeItemBps = await resolveEmployeeItemCommission(
      transaction,
      storeId,
      employee.id,
      "SERVICE",
      item.id,
      effectiveAt,
    );
    const commission = resolveCommission({
      employeeItemBps,
      itemDefaultBps: item.defaultCommissionBps,
      employeeDefaultBps,
      storeDefaultBps,
    });
    if (sourceServiceItemId !== item.id || durationMinutes !== option.durationMinutes ||
      ((input.servicePriceOptionId !== undefined || priceSnapshot.sourceServicePriceOptionId !== null) &&
        priceSnapshot.sourceServicePriceOptionId !== option.id)) {
      automaticDiscountAmountCents = option.automaticDiscountAmountCents;
      automaticDiscountRateBps = option.automaticDiscountRateBps;
    }
    sourceServiceItemId = item.id;
    priceSnapshot = servicePriceSnapshot(option);
    isCustom = false;
    name = item.fullName;
    shortName = item.shortName;
    amountCents = input.mainServiceAmountCents === undefined
      ? option.priceCents
      : BigInt(input.mainServiceAmountCents);
    durationMinutes = option.durationMinutes;
    commissionBps = commission.bps;
    commissionSource = commission.source;
  } else if (input.customService) {
    const commission = resolveCustomItemCommission({
      employeeDefaultBps,
      storeDefaultBps,
    });
    sourceServiceItemId = null;
    priceSnapshot = { sourceServicePriceOptionId: null, priceOptionLabel: null, catalogPriceCents: null };
    isCustom = true;
    automaticDiscountAmountCents = null;
    automaticDiscountRateBps = null;
    name = input.customService.name;
    shortName = input.customService.shortName;
    amountCents = input.mainServiceAmountCents === undefined
      ? BigInt(input.customService.amountCents)
      : BigInt(input.mainServiceAmountCents);
    durationMinutes = input.customService.durationMinutes;
    commissionBps = commission.bps;
    commissionSource = commission.source;
  } else if (employeeOrTimeChanged && current) {
    if (current.sourceServiceItemId) {
      const item = await transaction.serviceItem.findFirst({
        where: { id: current.sourceServiceItemId, storeId },
      });
      if (item) {
        const employeeItemBps = await resolveEmployeeItemCommission(
          transaction,
          storeId,
          employee.id,
          "SERVICE",
          item.id,
          effectiveAt,
        );
        const commission = resolveCommission({
          employeeItemBps,
          itemDefaultBps: item.defaultCommissionBps,
          employeeDefaultBps,
          storeDefaultBps,
        });
        commissionBps = commission.bps;
        commissionSource = commission.source;
      }
    } else {
      const commission = resolveCustomItemCommission({
        employeeDefaultBps,
        storeDefaultBps,
      });
      commissionBps = commission.bps;
      commissionSource = commission.source;
    }
  }

  if (input.mainServiceCommissionBps !== undefined) {
    commissionBps = input.mainServiceCommissionBps;
    commissionSource = "MANAGER_OVERRIDE";
  }

  return {
    sourceServiceItemId,
    ...priceSnapshot,
    isCustom,
    name,
    shortName,
    amountCents,
    durationMinutes,
    automaticDiscountAmountCents,
    automaticDiscountRateBps,
    commissionBps,
    commissionSource,
    wageCents: multiplyByBps(amountCents, commissionBps),
  };
}

export async function buildDesiredAddons(
  transaction: Prisma.TransactionClient,
  storeId: string,
  storeDefaultBps: number,
  employee: StoreMembership,
  employeeDefaultBps: number | null,
  effectiveAt: Date,
  current: Array<{
    sourceAddonItemId: string | null;
    isCustom: boolean;
    name: string;
    shortName: string;
    amountCents: bigint;
    durationMinutes: number | null;
    commissionBps: number;
    commissionSource: string;
    position: number;
  }>,
  input: UpdateWorkRecordInput,
  employeeOrTimeChanged: boolean,
  mayOverrideCommission: boolean,
): Promise<DesiredAddonSnapshot[]> {
  if (input.addons === undefined) {
    const result: DesiredAddonSnapshot[] = [];
    for (const addon of current) {
      let commissionBps = addon.commissionBps;
      let commissionSource = addon.commissionSource;
      if (employeeOrTimeChanged) {
        if (addon.sourceAddonItemId) {
          const item = await transaction.addonItem.findFirst({
            where: { id: addon.sourceAddonItemId, storeId },
          });
          if (item) {
            const employeeItemBps = await resolveEmployeeItemCommission(
              transaction,
              storeId,
              employee.id,
              "ADDON",
              item.id,
              effectiveAt,
            );
            const commission = resolveCommission({
              employeeItemBps,
              itemDefaultBps: item.defaultCommissionBps,
              employeeDefaultBps,
              storeDefaultBps,
            });
            commissionBps = commission.bps;
            commissionSource = commission.source;
          }
        } else {
          const commission = resolveCustomItemCommission({
            employeeDefaultBps,
            storeDefaultBps,
          });
          commissionBps = commission.bps;
          commissionSource = commission.source;
        }
      }
      result.push({
        ...addon,
        commissionBps,
        commissionSource,
        wageCents: multiplyByBps(addon.amountCents, commissionBps),
      });
    }
    return result;
  }

  const result: DesiredAddonSnapshot[] = [];
  for (const [position, addon] of input.addons.entries()) {
    if (addon.commissionBps !== undefined && !mayOverrideCommission) {
      throw new ForbiddenException({
        code: "COMMISSION_OVERRIDE_FORBIDDEN",
        messageZh: "普通员工不能修改提成比例",
      });
    }
    let sourceAddonItemId: string | null = null;
    let name = addon.name;
    let shortName = addon.shortName;
    let durationMinutes = addon.durationMinutes ?? null;
    let defaultBps: number | null = null;
    if (!addon.isCustom) {
      if (!addon.sourceItemId) {
        throw new BadRequestException({
          code: "ADDON_SOURCE_REQUIRED",
          messageZh: "预设额外项目必须提供项目编号",
        });
      }
      const item = await transaction.addonItem.findFirst({
        where: {
          id: addon.sourceItemId,
          storeId,
          isEnabled: true,
          deletedAt: null,
        },
      });
      if (!item) {
        throw new NotFoundException({
          code: "ADDON_ITEM_NOT_FOUND",
          messageZh: "额外项目不存在或已经停用",
        });
      }
      sourceAddonItemId = item.id;
      name = item.name;
      shortName = item.shortName;
      // Explicit null means no added time; only omitted values use the catalog default.
      durationMinutes = addon.durationMinutes === undefined ? item.durationMinutes : addon.durationMinutes;
      defaultBps = item.defaultCommissionBps;
    }
    const employeeItemBps = sourceAddonItemId
      ? await resolveEmployeeItemCommission(
          transaction,
          storeId,
          employee.id,
          "ADDON",
          sourceAddonItemId,
          effectiveAt,
        )
      : null;
    const commission =
      addon.commissionBps !== undefined
        ? { bps: addon.commissionBps, source: "MANAGER_OVERRIDE" }
        : sourceAddonItemId
          ? resolveCommission({
              employeeItemBps,
              itemDefaultBps: defaultBps,
              employeeDefaultBps,
              storeDefaultBps,
            })
          : resolveCustomItemCommission({
              employeeDefaultBps,
              storeDefaultBps,
            });
    const amountCents = BigInt(addon.amountCents);
    result.push({
      sourceAddonItemId,
      isCustom: addon.isCustom,
      name,
      shortName,
      amountCents,
      durationMinutes,
      commissionBps: commission.bps,
      commissionSource: commission.source,
      wageCents: multiplyByBps(amountCents, commission.bps),
      position,
    });
  }
  return result;
}

export async function buildDesiredDiscounts(
  transaction: Prisma.TransactionClient,
  storeId: string,
  current: DesiredDiscountSnapshot[],
  input: UpdateWorkRecordInput,
  grossFeeBaseCents: bigint,
): Promise<DesiredDiscountSnapshot[]> {
  if (input.discounts === undefined) {
    return current
      .filter((discount) => !discount.isAutomatic)
      .map((discount, position) => ({ ...discount, position, amountCents: calculateDiscountAmount(grossFeeBaseCents, discount.amountCents, discount.rateBps) }));
  }
  const result: DesiredDiscountSnapshot[] = [];
  for (const [position, discount] of input.discounts.entries()) {
    let sourceDiscountItemId: string | null = null;
    let name = discount.name;
    if (!discount.isCustom) {
      if (!discount.sourceItemId) {
        throw new BadRequestException({
          code: "DISCOUNT_SOURCE_REQUIRED",
          messageZh: "预设折扣必须提供项目编号",
        });
      }
      const item = await transaction.discountItem.findFirst({
        where: {
          id: discount.sourceItemId,
          storeId,
          isEnabled: true,
          deletedAt: null,
        },
      });
      if (!item) {
        throw new NotFoundException({
          code: "DISCOUNT_ITEM_NOT_FOUND",
          messageZh: "折扣项目不存在或已经停用",
        });
      }
      sourceDiscountItemId = item.id;
      name = item.name;
    }
    result.push({
      sourceDiscountItemId,
      isCustom: discount.isCustom,
      isAutomatic: false,
      name,
      amountCents: calculateDiscountAmount(grossFeeBaseCents, BigInt(discount.amountCents), discount.rateBps),
      rateBps: discount.rateBps ?? null,
      position,
    });
  }
  return result;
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
    orderBy: { effectiveFrom: "desc" },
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
    orderBy: { effectiveFrom: "desc" },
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
