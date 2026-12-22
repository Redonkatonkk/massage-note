import {
  chooseServicePriceOption,
  servicePriceSnapshot,
  type PriceOption,
} from "../common/service-price-selection.js";
import type { UpdateWorkRecordInput } from "@massage-note/contracts";
import {
  calculateDiscountAmount,
  multiplyByBps,
  resolveCommission,
  resolveCustomItemCommission,
  type ServiceAutomaticDiscount,
} from "@massage-note/domain";

export class WorkRecordPricingError extends Error {
  constructor(
    readonly status: 400 | 403 | 404,
    readonly details: { code: string; messageZh: string },
  ) {
    super(details.messageZh);
  }
}

type ServicePrice = Required<ServiceAutomaticDiscount> & PriceOption;
export interface WorkRecordPricingCatalog {
  serviceItem(
    id: string,
    active: boolean,
  ): Promise<{
    id: string;
    fullName: string;
    shortName: string;
    defaultCommissionBps: number | null;
    priceOptions?: ServicePrice[];
  } | null>;
  addonItem(
    id: string,
    active: boolean,
  ): Promise<{
    id: string;
    name: string;
    shortName: string;
    durationMinutes: number | null;
    defaultCommissionBps: number | null;
  } | null>;
  discountItem(id: string, active: boolean): Promise<{ id: string; name: string } | null>;
  itemCommission(type: "SERVICE" | "ADDON", id: string): Promise<number | null>;
}

async function selectWorkRecordService(
  catalog: WorkRecordPricingCatalog,
  id: string,
  durationMinutes?: number,
  optionId?: string,
) {
  const item = await catalog.serviceItem(id, true);
  if (!item)
    throw new WorkRecordPricingError(404, {
      code: "SERVICE_ITEM_NOT_FOUND",
      messageZh: "主要项目不存在或已经停用",
    });
  const option = chooseServicePriceOption(item.priceOptions ?? [], { durationMinutes, optionId });
  return { item, option };
}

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

export interface DesiredAddonSnapshot {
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

export interface DesiredDiscountSnapshot {
  rateBps?: number | null;
  sourceDiscountItemId: string | null;
  isCustom: boolean;
  isAutomatic: boolean;
  name: string;
  amountCents: bigint;
  position: number;
}

export async function priceWorkRecordService(
  catalog: WorkRecordPricingCatalog,
  storeDefaultBps: number,
  employeeDefaultBps: number | null,
  current:
    | (ServiceAutomaticDiscount & {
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
      })
    | null,
  input: UpdateWorkRecordInput,
  employeeOrTimeChanged: boolean,
  mayOverrideCommission: boolean,
): Promise<DesiredServiceSnapshot | null> {
  if (input.mainServiceCommissionBps !== undefined && !mayOverrideCommission) {
    throw new WorkRecordPricingError(403, {
      code: "COMMISSION_OVERRIDE_FORBIDDEN",
      messageZh: "普通员工不能修改提成比例",
    });
  }
  if (!current && !input.serviceItemId && !input.customService) {
    if (
      input.mainServiceAmountCents !== undefined ||
      input.mainServiceCommissionBps !== undefined
    ) {
      throw new WorkRecordPricingError(400, {
        code: "SERVICE_SELECTION_REQUIRED",
        messageZh: "请先选择项目",
      });
    }
    return null;
  }
  let sourceServiceItemId = current?.sourceServiceItemId ?? null;
  let priceSnapshot: Pick<
    DesiredServiceSnapshot,
    "sourceServicePriceOptionId" | "priceOptionLabel" | "catalogPriceCents"
  > = {
    sourceServicePriceOptionId: current?.sourceServicePriceOptionId ?? null,
    priceOptionLabel: current?.priceOptionLabel ?? null,
    catalogPriceCents: current?.catalogPriceCents ?? null,
  };
  let isCustom = current?.isCustom ?? false;
  let name = current?.name ?? "";
  let shortName = current?.shortName ?? "";
  let amountCents =
    input.mainServiceAmountCents === undefined
      ? (current?.amountCents ?? 0n)
      : BigInt(input.mainServiceAmountCents);
  let durationMinutes = current?.durationMinutes ?? 0;
  let automaticDiscountAmountCents = current?.automaticDiscountAmountCents ?? null;
  let automaticDiscountRateBps = current?.automaticDiscountRateBps ?? null;
  let commissionBps = current?.commissionBps ?? 0;
  let commissionSource = current?.commissionSource ?? "";

  if (input.serviceItemId) {
    const { item, option } = await selectWorkRecordService(
      catalog,
      input.serviceItemId,
      input.serviceDurationMinutes,
      input.servicePriceOptionId,
    );
    const employeeItemBps = await catalog.itemCommission("SERVICE", item.id);
    const commission = resolveCommission({
      employeeItemBps,
      itemDefaultBps: item.defaultCommissionBps,
      employeeDefaultBps,
      storeDefaultBps,
    });
    if (
      sourceServiceItemId !== item.id ||
      durationMinutes !== option.durationMinutes ||
      ((input.servicePriceOptionId !== undefined ||
        priceSnapshot.sourceServicePriceOptionId !== null) &&
        priceSnapshot.sourceServicePriceOptionId !== option.id)
    ) {
      automaticDiscountAmountCents = option.automaticDiscountAmountCents;
      automaticDiscountRateBps = option.automaticDiscountRateBps;
    }
    sourceServiceItemId = item.id;
    priceSnapshot = servicePriceSnapshot(option);
    isCustom = false;
    name = item.fullName;
    shortName = item.shortName;
    amountCents =
      input.mainServiceAmountCents === undefined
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
    priceSnapshot = {
      sourceServicePriceOptionId: null,
      priceOptionLabel: null,
      catalogPriceCents: null,
    };
    isCustom = true;
    automaticDiscountAmountCents = null;
    automaticDiscountRateBps = null;
    name = input.customService.name;
    shortName = input.customService.shortName;
    amountCents =
      input.mainServiceAmountCents === undefined
        ? BigInt(input.customService.amountCents)
        : BigInt(input.mainServiceAmountCents);
    durationMinutes = input.customService.durationMinutes;
    commissionBps = commission.bps;
    commissionSource = commission.source;
  } else if (employeeOrTimeChanged && current) {
    if (current.sourceServiceItemId) {
      const item = await catalog.serviceItem(current.sourceServiceItemId, false);
      if (item) {
        const employeeItemBps = await catalog.itemCommission("SERVICE", item.id);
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

export async function priceWorkRecordAddons(
  catalog: WorkRecordPricingCatalog,
  storeDefaultBps: number,
  employeeDefaultBps: number | null,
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
          const item = await catalog.addonItem(addon.sourceAddonItemId, false);
          if (item) {
            const employeeItemBps = await catalog.itemCommission("ADDON", item.id);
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
      throw new WorkRecordPricingError(403, {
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
        throw new WorkRecordPricingError(400, {
          code: "ADDON_SOURCE_REQUIRED",
          messageZh: "预设额外项目必须提供项目编号",
        });
      }
      const item = await catalog.addonItem(addon.sourceItemId, true);
      if (!item) {
        throw new WorkRecordPricingError(404, {
          code: "ADDON_ITEM_NOT_FOUND",
          messageZh: "额外项目不存在或已经停用",
        });
      }
      sourceAddonItemId = item.id;
      name = item.name;
      shortName = item.shortName;
      // Explicit null means no added time; only omitted values use the catalog default.
      durationMinutes =
        addon.durationMinutes === undefined ? item.durationMinutes : addon.durationMinutes;
      defaultBps = item.defaultCommissionBps;
    }
    const employeeItemBps = sourceAddonItemId
      ? await catalog.itemCommission("ADDON", sourceAddonItemId)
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

export async function priceWorkRecordDiscounts(
  catalog: Pick<WorkRecordPricingCatalog, "discountItem">,
  current: DesiredDiscountSnapshot[],
  input: UpdateWorkRecordInput,
  grossFeeBaseCents: bigint,
): Promise<DesiredDiscountSnapshot[]> {
  if (input.discounts === undefined) {
    return current
      .filter((discount) => !discount.isAutomatic)
      .map((discount, position) => ({
        ...discount,
        position,
        amountCents: calculateDiscountAmount(
          grossFeeBaseCents,
          discount.amountCents,
          discount.rateBps,
        ),
      }));
  }
  const result: DesiredDiscountSnapshot[] = [];
  for (const [position, discount] of input.discounts.entries()) {
    let sourceDiscountItemId: string | null = null;
    let name = discount.name;
    if (!discount.isCustom) {
      if (!discount.sourceItemId) {
        throw new WorkRecordPricingError(400, {
          code: "DISCOUNT_SOURCE_REQUIRED",
          messageZh: "预设折扣必须提供项目编号",
        });
      }
      const item = await catalog.discountItem(discount.sourceItemId, true);
      if (!item) {
        throw new WorkRecordPricingError(404, {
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
      amountCents: calculateDiscountAmount(
        grossFeeBaseCents,
        BigInt(discount.amountCents),
        discount.rateBps,
      ),
      rateBps: discount.rateBps ?? null,
      position,
    });
  }
  return result;
}
