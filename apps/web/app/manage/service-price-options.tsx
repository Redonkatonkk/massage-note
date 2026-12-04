"use client";

import { useId, type Dispatch, type SetStateAction } from "react";
import { catalogServicePriceOptionSchema } from "@massage-note/contracts";
import { calculateServiceAutomaticDiscount, parseDiscountInput } from "@massage-note/domain";
import { formatMoneyInput, formatUsdPrecise } from "../../lib/money";
import type { ServicePriceOption } from "../../lib/types";
import { useLanguage } from "../language-provider";
import { NumericInput } from "../numeric-input";

export interface PriceOptionDraft {
  key: string;
  duration: string;
  amount: string;
  discount: string;
}

export function newPriceOption(duration = "60", amount = "", discount = ""): PriceOptionDraft {
  return { key: crypto.randomUUID(), duration, amount, discount };
}

export function savedPriceOption(option: ServicePriceOption): PriceOptionDraft {
  const discount = option.automaticDiscountRateBps != null
    ? `${option.automaticDiscountRateBps / 100}%`
    : formatMoneyInput(option.automaticDiscountAmountCents ?? null);
  return newPriceOption(String(option.durationMinutes), formatMoneyInput(option.priceCents), discount);
}

export function priceOptionPayload(draft: PriceOptionDraft) {
  const price = /^\d+(?:\.\d{0,2})?$/.test(draft.amount) ? Math.round(Number(draft.amount) * 100) : NaN;
  const discount = draft.discount ? parseDiscountInput(draft.discount) : null;
  const option = catalogServicePriceOptionSchema.safeParse({
    durationMinutes: Number(draft.duration),
    priceCents: price,
    automaticDiscountAmountCents: discount?.rateBps == null ? discount?.amountCents ?? null : null,
    automaticDiscountRateBps: discount?.rateBps ?? null,
  });
  if (option.success) return option.data;
  const issue = option.error.issues[0];
  if (issue?.path[0] === "durationMinutes") throw new Error("时长必须是 1 到 720 分钟");
  if (issue?.path[0] === "priceCents") throw new Error("请填写有效的项目原价");
  throw new Error(issue?.message ?? "请检查自动折扣");
}

export function PriceOptionSummary({ option }: { option: ServicePriceOption }) {
  const { locale } = useLanguage();
  const price = formatUsdPrecise(option.priceCents, locale);
  const discount = calculateServiceAutomaticDiscount(BigInt(option.priceCents), {
    automaticDiscountAmountCents: BigInt(option.automaticDiscountAmountCents ?? 0),
    automaticDiscountRateBps: option.automaticDiscountRateBps ?? null,
  });
  const label = option.automaticDiscountRateBps != null
    ? `${option.automaticDiscountRateBps / 100}%`
    : formatUsdPrecise(Number(discount), locale);
  const duration = locale === "en-US" ? `${option.durationMinutes} min` : `${option.durationMinutes} 分钟`;
  const hasDiscount = (option.automaticDiscountRateBps ?? 0) > 0 || discount > 0n;
  return <em className="catalog-price-summary">
    <span>{duration} · {price}</span>
    {hasDiscount && <span className="catalog-price-net">
      <span>折后</span> {formatUsdPrecise(option.priceCents - Number(discount), locale)} (−{label})
    </span>}
  </em>;
}

export function ServicePriceOptions({
  options, setOptions, itemName,
}: {
  options: PriceOptionDraft[];
  setOptions: Dispatch<SetStateAction<PriceOptionDraft[]>>;
  itemName?: string;
}) {
  const { locale } = useLanguage();
  const fieldId = useId();
  const change = (key: string, changes: Partial<PriceOptionDraft>) => {
    setOptions((current) => current.map((option) => option.key === key ? { ...option, ...changes } : option));
  };
  return <fieldset className="catalog-field catalog-field--price-options catalog-price-options-edit">
    <legend>时长、价格与自动折扣</legend>
    <p className="field-help" id={`${fieldId}-help`}>每个时长可填固定减免金额或百分比，例如 10 或 15%。留空即无自动折扣。折扣只按主要项目金额计算。</p>
    {options.map((option, index) => {
      const rowNumber = index + 1;
      const rowLabel = locale === "en-US" ? `Option ${rowNumber}` : `第 ${rowNumber} 个`;
      const fieldLabel = (zh: string, en: string) => locale === "en-US"
        ? `${itemName ? `${itemName} · ` : ""}${rowLabel} ${en}`
        : `${itemName ?? ""}${rowLabel}${zh}`;
      let net: number | null = null;
      let issue: string | null = null;
      const duration = Number(option.duration);
      if (option.amount && Number.isInteger(duration) && duration >= 1 && duration <= 720) {
        try {
          const price = priceOptionPayload(option);
          const discount = calculateServiceAutomaticDiscount(BigInt(price.priceCents), {
            automaticDiscountAmountCents: BigInt(price.automaticDiscountAmountCents ?? 0),
            automaticDiscountRateBps: price.automaticDiscountRateBps ?? null,
          });
          net = price.priceCents - Number(discount);
        } catch (error) {
          if (option.discount && error instanceof Error) issue = error.message;
        }
      }
      const issueId = `${fieldId}-${rowNumber}-issue`;
      return <div className="catalog-price-option-row" key={option.key} role="group" aria-label={rowLabel}>
        <label className="catalog-field"><span>时长（分钟）</span><NumericInput required min="1" max="720" aria-label={fieldLabel("时长", "duration in minutes")} value={option.duration} onChange={(event) => change(option.key, { duration: event.target.value })} /></label>
        <label className="catalog-field"><span>项目原价（美元）</span><NumericInput required inputMode="decimal" aria-label={fieldLabel("价格", "base price in dollars")} value={option.amount} onChange={(event) => change(option.key, { amount: event.target.value })} /></label>
        <label className="catalog-field"><span>自动折扣</span><NumericInput inputMode="decimal" allowPercent aria-label={fieldLabel("自动折扣", "automatic discount")} aria-invalid={issue ? true : undefined} aria-describedby={issue ? issueId : `${fieldId}-help`} placeholder="金额或 %" value={option.discount} onChange={(event) => change(option.key, { discount: event.target.value })} /></label>
        <div className="catalog-price-option-preview"><span>折后项目价</span><output>{net === null ? "—" : formatUsdPrecise(net, locale)}</output></div>
        {options.length > 1 && <button className="danger-link" type="button" aria-label={fieldLabel("移除时长", "remove duration")} onClick={() => setOptions((current) => current.filter((candidate) => candidate.key !== option.key))}>移除</button>}
        {issue && <p className="catalog-price-option-error" id={issueId}>{issue}</p>}
      </div>;
    })}
    {options.length < 20 && <button className="secondary-action compact" type="button" onClick={() => setOptions((current) => [...current, newPriceOption("")])}>＋ 添加时长价格</button>}
  </fieldset>;
}
