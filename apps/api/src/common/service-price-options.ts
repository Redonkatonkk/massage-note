import { BadRequestException } from "@nestjs/common";
import {
  chooseServicePriceOption as chooseOption,
  ServicePriceSelectionError,
  type PriceOption,
} from "./service-price-selection.js";
export {
  describeServicePrice,
  formatServicePrice,
  normalizePriceLabel,
  servicePriceSnapshot,
  statedServicePrices,
} from "./service-price-selection.js";

export function chooseServicePriceOption<T extends PriceOption>(
  options: readonly T[],
  selection: Parameters<typeof chooseOption>[1],
): T {
  try {
    return chooseOption(options, selection);
  } catch (error) {
    if (error instanceof ServicePriceSelectionError) throw new BadRequestException(error.details);
    throw error;
  }
}
