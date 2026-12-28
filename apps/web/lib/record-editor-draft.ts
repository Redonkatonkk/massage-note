import { parseDiscountInput } from "@massage-note/domain";

import { cents, formatMoneyInput } from "./money";
import { zonedLocalToIso } from "./time";
import type { ServicePriceOption, AddonItem, DiscountItem, WorkRecord } from "./types";

export interface AddonDraft {
  key: string;
  sourceItemId: string;
  name: string;
  shortName: string;
  amount: string;
  durationMinutes: string;
  commissionPercent: string;
}

export interface DiscountDraft {
  key: string;
  sourceItemId: string;
  name: string;
  amount: string;
}

export function dollars(cents: number | null): string {
  return formatMoneyInput(cents);
}

export function serviceDurationValue(value: string): number | null {
  const duration = Number(value);
  return value.trim() && Number.isInteger(duration) && duration >= 1 && duration <= 720
    ? duration
    : null;
}

export function addonDurationValue(item: AddonDraft): number {
  const duration = Number(item.durationMinutes);
  return item.durationMinutes.trim() &&
    Number.isInteger(duration) &&
    duration >= 0 &&
    duration <= 720
    ? duration
    : 0;
}

function percentToBps(value: string, label: string): number {
  if (!/^\d+(?:\.\d{0,2})?$/.test(value.trim())) {
    throw new Error(`${label}必须是 0 到 100 之间的数字`);
  }
  const result = Math.round(Number(value) * 100);
  if (result < 0 || result > 10_000) throw new Error(`${label}不能超过 100%`);
  return result;
}

export function addonFromItem(item: AddonItem): AddonDraft {
  return {
    key: crypto.randomUUID(),
    sourceItemId: item.id,
    name: item.name,
    shortName: item.shortName,
    amount: dollars(item.amountCents),
    durationMinutes: item.durationMinutes?.toString() ?? "",
    commissionPercent: "",
  };
}

export function discountFromItem(item: DiscountItem): DiscountDraft {
  return {
    key: crypto.randomUUID(),
    sourceItemId: item.id,
    name: item.name,
    amount: item.rateBps == null ? dollars(item.amountCents) : `${item.rateBps / 100}%`,
  };
}

interface RecordDraft {
  record: WorkRecord;
  note: string;
  customerType: NonNullable<WorkRecord["customerType"]> | null;
  customerGender: NonNullable<WorkRecord["customerGender"]> | null;
  employeeId: string;
  startAt: string;
  endAt: string;
  initialStart: string;
  initialEnd: string;
  timezone: string;
  serviceChoice: string;
  priceChoice: string;
  savedPriceChoice: string;
  selectedOption: ServicePriceOption | undefined;
  serviceAmount: string;
  serviceName: string;
  serviceShortName: string;
  serviceDuration: string;
  canManage: boolean;
  serviceCommission: string;
  addons: AddonDraft[];
  initialAddonSignature: string;
  discounts: DiscountDraft[];
  initialDiscountSignature: string;
  automaticDiscountSuppressed: boolean;
  dispatchExclusionOverride: boolean | null;
  isHighlighted: boolean;
}

export function buildRecordUpdate(
  version: number,
  {
    record,
    note,
    customerType,
    customerGender,
    employeeId,
    startAt,
    endAt,
    initialStart,
    initialEnd,
    timezone,
    serviceChoice,
    priceChoice,
    savedPriceChoice,
    selectedOption,
    serviceAmount,
    serviceName,
    serviceShortName,
    serviceDuration,
    canManage,
    serviceCommission,
    addons,
    initialAddonSignature,
    discounts,
    initialDiscountSignature,
    automaticDiscountSuppressed,
    dispatchExclusionOverride,
    isHighlighted,
  }: RecordDraft,
) {
  const service = record.serviceSnapshot;
  const payload: Record<string, unknown> = {
    version,
    note,
    customerType,
    customerGender,
  };
  if (employeeId !== record.employeeMembershipId) {
    payload.employeeMembershipId = employeeId;
  }
  if (startAt !== initialStart) payload.startAt = zonedLocalToIso(startAt, timezone);
  if (endAt !== initialEnd) {
    payload.endAt = endAt ? zonedLocalToIso(endAt, timezone) : null;
  }
  if (serviceChoice !== "__unassigned__") {
    const originalChoice = service
      ? (service.sourceServiceItemId ?? "__custom__")
      : "__unassigned__";
    const changingPriceOption =
      serviceChoice !== "__custom__" &&
      (serviceChoice !== originalChoice || priceChoice !== savedPriceChoice);
    if (changingPriceOption && !selectedOption) throw new Error("请选择项目时长与价格");
    const amountCents = cents(serviceAmount, "主要项目金额");
    if (changingPriceOption || amountCents !== service?.amountCents)
      payload.mainServiceAmountCents = amountCents;
    if (changingPriceOption && selectedOption) {
      payload.serviceItemId = serviceChoice;
      payload.serviceDurationMinutes = selectedOption.durationMinutes;
      payload.servicePriceOptionId = selectedOption.id;
    } else if (
      serviceChoice === "__custom__" &&
      (serviceChoice !== originalChoice ||
        serviceName !== service?.name ||
        serviceShortName !== service?.shortName ||
        Number(serviceDuration) !== service?.durationMinutes)
    ) {
      payload.customService = {
        name: serviceName.trim(),
        shortName: serviceShortName.trim(),
        amountCents,
        durationMinutes: Number(serviceDuration),
      };
    }
    if (canManage && (service !== null || serviceCommission.trim() !== "")) {
      const commissionBps = percentToBps(serviceCommission, "主要项目提成");
      if (commissionBps !== service?.commissionBps) {
        payload.mainServiceCommissionBps = commissionBps;
      }
    }
  }
  const addonSignature = JSON.stringify(addons.map(({ key: _key, ...item }) => item));
  if (addonSignature !== initialAddonSignature) {
    payload.addons = addons.map((item) => ({
      sourceItemId: item.sourceItemId === "__custom__" ? undefined : item.sourceItemId,
      isCustom: item.sourceItemId === "__custom__",
      name: item.name.trim(),
      shortName: item.shortName.trim(),
      amountCents: cents(item.amount, `额外项目“${item.name}”金额`),
      durationMinutes: item.durationMinutes === "" ? null : Number(item.durationMinutes),
      ...(canManage && item.commissionPercent !== ""
        ? {
            commissionBps: percentToBps(item.commissionPercent, `额外项目“${item.name}”提成`),
          }
        : {}),
    }));
  }
  const discountSignature = JSON.stringify(discounts.map(({ key: _key, ...item }) => item));
  if (discountSignature !== initialDiscountSignature) {
    payload.discounts = discounts.map((item) => ({
      sourceItemId: item.sourceItemId === "__custom__" ? undefined : item.sourceItemId,
      isCustom: item.sourceItemId === "__custom__",
      name: item.name.trim(),
      ...parseDiscountInput(item.amount),
    }));
  }
  if (automaticDiscountSuppressed !== record.automaticDiscountSuppressed) {
    payload.automaticDiscountSuppressed = automaticDiscountSuppressed;
  }
  if (dispatchExclusionOverride !== null) {
    payload.isDispatchExcluded = dispatchExclusionOverride;
  }
  if (isHighlighted !== record.isHighlighted) {
    payload.isHighlighted = isHighlighted;
  }
  return payload;
}
