import type { ServicePriceOption } from "./types";

export function activeServicePriceGroups(
  options: readonly ServicePriceOption[],
): ServicePriceOption[][] {
  const byDuration = new Map<number, ServicePriceOption[]>();
  for (const option of [...options].sort(
    (a, b) => a.durationMinutes - b.durationMinutes || a.priceCents - b.priceCents,
  )) {
    const group = byDuration.get(option.durationMinutes) ?? [];
    group.push(option);
    byDuration.set(option.durationMinutes, group);
  }
  return [...byDuration.values()];
}

export function defaultServicePriceOption(
  options: readonly ServicePriceOption[],
  currentDuration?: number,
): ServicePriceOption | undefined {
  const duration = options.some((option) => option.durationMinutes === currentDuration)
    ? currentDuration
    : options.some((option) => option.durationMinutes === 60)
      ? 60
      : options[0]?.durationMinutes;
  const matching = options.filter((option) => option.durationMinutes === duration);
  return matching.length === 1 ? matching[0] : undefined;
}
