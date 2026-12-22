export type MoneyLocale = "zh-CN" | "en-US";

const usdFormatters: Record<MoneyLocale, Intl.NumberFormat> = {
  "zh-CN": new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }),
  "en-US": new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }),
};

const preciseUsdFormatters: Record<MoneyLocale, Intl.NumberFormat> = {
  "zh-CN": new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
  "en-US": new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
};

/** 今日看板等概览金额显示为四舍五入后的整美元，底层美分值不变。 */
export function formatUsd(cents: number, locale: MoneyLocale = "zh-CN"): string {
  // Amounts that round to zero dollars show "$0", not "-$0".
  return usdFormatters[locale].format(Math.abs(cents) < 50 ? 0 : cents / 100);
}

/** 工资结算等需要对账的位置始终显示到美分，避免把真实小数四舍五入为整美元。 */
export function formatUsdPrecise(
  cents: number | string | bigint,
  locale: MoneyLocale = "zh-CN",
): string {
  const formatter = preciseUsdFormatters[locale];
  // Avoid a floating-point division once the spacing between dollar values approaches a cent.
  if (typeof cents === "number" && Math.abs(cents) < 2 ** 52) return formatter.format(cents / 100);
  const amount = BigInt(cents);
  const whole = amount / 100n;
  const fraction = (amount < 0n ? -amount : amount) % 100n;
  return formatter
    .formatToParts(whole === 0n && amount < 0n ? -0 : whole)
    .map((part) => (part.type === "fraction" ? String(fraction).padStart(2, "0") : part.value))
    .join("");
}

/** 今日卡片等不带货币符号的位置使用整美元数字。 */
export function formatWholeDollarAmount(cents: number): string {
  const normalizedCents = Math.trunc(cents);
  const roundedDollars = Math.round(Math.abs(normalizedCents) / 100);
  const sign = normalizedCents < 0 && roundedDollars !== 0 ? "-" : "";
  return `${sign}${roundedDollars}`;
}

/** Decimal USD without grouping or currency symbols, including negative sub-dollar amounts. */
export function decimalDollars(cents: number | string): string {
  const amount = BigInt(cents);
  const digits = String(amount < 0n ? -amount : amount).padStart(3, "0");
  return (amount < 0n ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
}

/** 编辑框去掉无意义的末尾零，同时保留已有的真实美分，避免编辑时改写原值。 */
export function formatMoneyInput(cents: number | null): string {
  return cents === null ? "" : decimalDollars(cents).replace(/\.?0{1,2}$/, "");
}

const amountPattern = /^(\d+)(?:\.(\d{0,2}))?$/;

// Concatenate digits before converting so even the last safe cent round-trips.
export function draftCents(value: string): number | null {
  const match = amountPattern.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]! + (match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}

export function cents(value: string, label: string): number {
  const amount = draftCents(value);
  if (amount !== null) return amount;
  if (amountPattern.test(value.trim())) throw new Error(`${label}超出系统允许范围`);
  throw new Error(`${label}必须是非负金额，最多保留两位小数`);
}

export function parsePercent(value: string, label: string): number;
export function parsePercent(value: string, label: string, nullable: true): number | null;
export function parsePercent(value: string, label: string, nullable = false) {
  if (nullable && !value.trim()) return null;
  if (!/^\d+(?:\.\d{0,2})?$/.test(value.trim())) throw new Error(`${label}格式不正确`);
  const number = Number(value);
  if (number < 0 || number > 100) throw new Error(`${label}必须在 0% 到 100% 之间`);
  return Math.round(number * 100);
}
