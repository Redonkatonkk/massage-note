export class ServicePriceSelectionError extends Error {
  constructor(readonly details: { code: string; messageZh: string; messageEn?: string }) {
    super(details.messageZh);
  }
}

export interface PriceOption {
  id: string;
  durationMinutes: number;
  priceCents: bigint;
  priceOptionLabel: string | null;
}

export function formatServicePrice(priceCents: bigint) {
  return `$${priceCents / 100n}.${String(priceCents % 100n).padStart(2, "0")}`;
}

export function describeServicePrice(option: PriceOption, english = false) {
  return [
    `${option.durationMinutes} ${english ? "min" : "分钟"}`,
    option.priceOptionLabel,
    formatServicePrice(option.priceCents),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function normalizePriceLabel(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
}

export function statedServicePrices(text: string): bigint[] {
  const normalized = text.normalize("NFKC");
  const matches = normalized.matchAll(
    /(?:档价\s*[:：]?\s*\$?|\b(?:option price|list price)\s*[:：]?\s*\$?|(?:分钟|\bmins?\b|\bminutes?\b)\s*\$)(\d+(?:,\d{3})*(?:\.\d{1,2})?)(?![\d.]|,\d)/giu,
  );
  return [
    ...new Set(
      [...matches].map((match) => {
        const [dollars = "0", cents = ""] = match[1]!.replaceAll(",", "").split(".");
        return BigInt(dollars) * 100n + BigInt(cents.padEnd(2, "0"));
      }),
    ),
  ];
}

export function chooseServicePriceOption<T extends PriceOption>(
  options: readonly T[],
  selection: {
    durationMinutes?: number | undefined;
    optionId?: string | undefined;
    evidence?: string | undefined;
  },
): T {
  const candidates = options.filter(
    (option) =>
      selection.durationMinutes === undefined ||
      option.durationMinutes === selection.durationMinutes,
  );
  let matching = candidates;
  if (selection.evidence !== undefined) {
    const source = selection.evidence.normalize("NFKC");
    const phrases = [
      ...source.matchAll(/(?:档位|\boption(?!\s+price)\b)\s*[:：]?\s*([^。!?；;]+)/giu),
    ].map((match) => match[1]!);
    const duration = selection.durationMinutes;
    const afterDuration =
      duration === undefined
        ? null
        : new RegExp(
            `(?<![\\d.])${duration}\\s*(?:分钟|分(?!钟)|mins?\\b|minutes?\\b)\\s*[,，:：]?\\s*(.+)`,
            "iu",
          ).exec(source);
    const names = phrases.length ? phrases : afterDuration ? [afterDuration[1]!] : [];
    const labels = candidates.filter(
      (option) =>
        option.priceOptionLabel &&
        names.some((name) =>
          normalizePriceLabel(name).startsWith(normalizePriceLabel(option.priceOptionLabel!)),
        ),
    );
    const longestLabel = Math.max(
      0,
      ...labels.map((option) => normalizePriceLabel(option.priceOptionLabel!).length),
    );
    const prices = statedServicePrices(source);
    if (phrases.length || longestLabel) {
      matching = matching.filter(
        (option) =>
          labels.includes(option) &&
          normalizePriceLabel(option.priceOptionLabel!).length === longestLabel,
      );
    }
    if (prices.length)
      matching =
        prices.length === 1 ? matching.filter((option) => option.priceCents === prices[0]) : [];
  }
  if (selection.optionId !== undefined) {
    const selected = matching.find((option) => option.id === selection.optionId);
    if (selected && (selection.evidence === undefined || matching.length === 1)) return selected;
    if (selection.evidence === undefined) {
      throw new ServicePriceSelectionError({
        code: "SERVICE_PRICE_OPTION_STALE",
        messageZh: "项目价格档已变动，请刷新后重新选择",
      });
    }
  } else if (matching.length === 1) {
    return matching[0]!;
  }
  if (candidates.length) {
    throw new ServicePriceSelectionError({
      code: "SERVICE_PRICE_OPTION_AMBIGUOUS",
      messageZh: `请用档位名称或档价明确选择。可选价格档：${candidates.map((option) => describeServicePrice(option)).join("、")}`,
      messageEn: `Include the option name or option price in the full work command. Available options: ${candidates.map((option) => describeServicePrice(option, true)).join(", ")}.`,
    });
  }
  throw new ServicePriceSelectionError({
    code: "SERVICE_PRICE_OPTION_REQUIRED",
    messageZh: "该项目没有这个时长价格，请刷新后重新选择",
  });
}

export function servicePriceSnapshot(option: PriceOption) {
  return {
    sourceServicePriceOptionId: option.id,
    priceOptionLabel: option.priceOptionLabel,
    catalogPriceCents: option.priceCents,
  };
}
