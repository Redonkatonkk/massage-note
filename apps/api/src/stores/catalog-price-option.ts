import type { CatalogServicePriceOption } from "@massage-note/contracts";

export function priceOptionData(option: CatalogServicePriceOption, position: number) {
  return {
    durationMinutes: option.durationMinutes,
    priceCents: BigInt(option.priceCents),
    priceOptionLabel: option.priceOptionLabel || null,
    automaticDiscountAmountCents:
      option.automaticDiscountAmountCents == null
        ? null
        : BigInt(option.automaticDiscountAmountCents),
    automaticDiscountRateBps: option.automaticDiscountRateBps ?? null,
    position,
  };
}

export function matchesPriceOption(
  current: ReturnType<typeof priceOptionData>,
  desired: ReturnType<typeof priceOptionData>,
) {
  return (
    current.durationMinutes === desired.durationMinutes &&
    current.priceCents === desired.priceCents &&
    current.priceOptionLabel === desired.priceOptionLabel &&
    current.automaticDiscountAmountCents === desired.automaticDiscountAmountCents &&
    current.automaticDiscountRateBps === desired.automaticDiscountRateBps
  );
}
