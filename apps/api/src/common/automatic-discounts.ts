import {
  calculateWorkRecordAutomaticDiscounts,
  type MondayThursdayAutoDiscountSettings,
  type ServiceAutomaticDiscount,
} from "@massage-note/domain";

export function automaticDiscounts(
  settings: MondayThursdayAutoDiscountSettings,
  businessDate: string,
  service: ServiceAutomaticDiscount & { amountCents: bigint },
  grossFeeBaseCents = service.amountCents,
  manualDiscounts: readonly { amountCents: bigint }[] = [],
  isHighlighted = false,
) {
  const { weekdayCents, serviceCents } = calculateWorkRecordAutomaticDiscounts({
    settings,
    businessDate,
    grossFeeBaseCents,
    service,
    isHighlighted,
    manualDiscountTotalCents: manualDiscounts.reduce(
      (sum, discount) => sum + discount.amountCents,
      0n,
    ),
  });
  return [
    { name: "周一至周四自动折扣", amountCents: weekdayCents },
    { name: "项目时长自动折扣", amountCents: serviceCents },
  ]
    .filter((discount) => discount.amountCents > 0n)
    .map((discount, index) => ({
      ...discount,
      sourceDiscountItemId: null,
      isCustom: false,
      isAutomatic: true,
      position: manualDiscounts.length + index,
    }));
}
