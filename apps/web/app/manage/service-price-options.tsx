"use client";

import { useEffect, useId, useRef, type Dispatch, type SetStateAction } from "react";
import {
  catalogServicePriceOptionSchema,
  catalogServicePriceOptionsSchema,
} from "@massage-note/contracts";
import { calculateServiceAutomaticDiscount, parseDiscountInput } from "@massage-note/domain";
import { draftCents, formatMoneyInput, formatUsdPrecise } from "../../lib/money";
import type { ServicePriceOption } from "../../lib/types";
import { useLanguage } from "../language-provider";
import { NumericInput } from "../numeric-input";

export interface PriceOptionDraft {
  key: string;
  duration: string;
  amount: string;
  discount: string;
  label: string;
}

export function newPriceOption(
  duration = "60",
  amount = "",
  discount = "",
  label = "",
): PriceOptionDraft {
  return { key: crypto.randomUUID(), duration, amount, discount, label };
}

export function savedPriceOption(option: ServicePriceOption): PriceOptionDraft {
  const discount =
    option.automaticDiscountRateBps != null
      ? `${option.automaticDiscountRateBps / 100}%`
      : formatMoneyInput(option.automaticDiscountAmountCents ?? null);
  return newPriceOption(
    String(option.durationMinutes),
    formatMoneyInput(option.priceCents),
    discount,
    option.priceOptionLabel ?? "",
  );
}

export function priceOptionPayload(draft: PriceOptionDraft) {
  const price = draftCents(draft.amount) ?? NaN;
  const discount = draft.discount ? parseDiscountInput(draft.discount) : null;
  const option = catalogServicePriceOptionSchema.safeParse({
    durationMinutes: Number(draft.duration),
    priceCents: price,
    ...(draft.label.trim() ? { priceOptionLabel: draft.label.trim() } : {}),
    automaticDiscountAmountCents:
      discount?.rateBps == null ? (discount?.amountCents ?? null) : null,
    automaticDiscountRateBps: discount?.rateBps ?? null,
  });
  if (option.success) return option.data;
  const issue = option.error.issues[0];
  if (issue?.path[0] === "durationMinutes") throw new Error("时长必须是 1 到 720 分钟");
  if (issue?.path[0] === "priceCents") throw new Error("请填写有效的项目原价");
  throw new Error(issue?.message ?? "请检查自动折扣");
}

export function priceOptionsPayload(drafts: PriceOptionDraft[]) {
  const result = catalogServicePriceOptionsSchema.safeParse(drafts.map(priceOptionPayload));
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? "请检查价格档");
  return result.data;
}

export function PriceOptionSummary({ option }: { option: ServicePriceOption }) {
  const { locale } = useLanguage();
  const price = formatUsdPrecise(option.priceCents, locale);
  const discount = calculateServiceAutomaticDiscount(BigInt(option.priceCents), {
    automaticDiscountAmountCents: BigInt(option.automaticDiscountAmountCents ?? 0),
    automaticDiscountRateBps: option.automaticDiscountRateBps ?? null,
  });
  const label =
    option.automaticDiscountRateBps != null
      ? `${option.automaticDiscountRateBps / 100}%`
      : formatUsdPrecise(Number(discount), locale);
  const duration =
    locale === "en-US" ? `${option.durationMinutes} min` : `${option.durationMinutes} 分钟`;
  const hasDiscount = (option.automaticDiscountRateBps ?? 0) > 0 || discount > 0n;
  return (
    <em className="catalog-price-summary">
      <span>
        {duration} · {price}
        {option.priceOptionLabel && ` · ${option.priceOptionLabel}`}
      </span>
      {hasDiscount && (
        <span className="catalog-price-net">
          <span>折后</span> {formatUsdPrecise(option.priceCents - Number(discount), locale)} (−
          {label})
        </span>
      )}
    </em>
  );
}

export function ServicePriceOptions({
  options,
  setOptions,
  itemName,
  compact = false,
}: {
  options: PriceOptionDraft[];
  setOptions: Dispatch<SetStateAction<PriceOptionDraft[]>>;
  itemName?: string;
  compact?: boolean;
}) {
  const { locale } = useLanguage();
  const fieldId = useId();
  const group = useRef<HTMLFieldSetElement>(null);
  const focusAddedOption = useRef(false);
  useEffect(() => {
    if (!focusAddedOption.current) return;
    focusAddedOption.current = false;
    group.current
      ?.querySelector<HTMLInputElement>(".catalog-price-option-row:last-child input")
      ?.focus();
  }, [options]);
  const change = (key: string, changes: Partial<PriceOptionDraft>) => {
    setOptions((current) =>
      current.map((option) => (option.key === key ? { ...option, ...changes } : option)),
    );
  };
  const seen = new Set<string>();
  const compactLabels =
    locale === "en-US"
      ? {
          duration: "Min",
          amount: "Price ($)",
          discount: "Discount",
          name: "Name (optional)",
          net: "Net",
        }
      : {
          duration: "分钟",
          amount: "原价（$）",
          discount: "折扣",
          name: "档名（可选）",
          net: "折后",
        };
  const labels = compact
    ? compactLabels
    : {
        duration: "时长（分钟）",
        amount: "项目原价（美元）",
        discount: "自动折扣",
        name: "档位名称（可选）",
        net: "折后项目价",
      };
  const addOption = options.length < 20 && (
    <button
      className="secondary-action compact"
      type="button"
      onClick={() => {
        focusAddedOption.current = compact;
        setOptions((current) => [...current, newPriceOption("")]);
      }}
    >
      {compact ? "添加价格档" : "＋ 添加时长价格"}
    </button>
  );
  return (
    <fieldset
      ref={group}
      className={`catalog-field catalog-field--price-options catalog-price-options-edit${compact ? " catalog-price-options-edit--compact" : ""}`}
    >
      <legend>{compact ? "价格档" : "时长、价格与自动折扣"}</legend>
      <p className="field-help" id={`${fieldId}-help`}>
        同一时长可添加不同原价。每档可设置固定减免金额或百分比，例如 10 或 15%。
      </p>
      {compact && (
        <>
          <div className="catalog-price-options-toolbar">
            <strong aria-hidden="true">价格档</strong>
            {addOption}
          </div>
          <div className="catalog-price-option-headings" aria-hidden="true">
            <span>{labels.duration}</span>
            <span>{labels.amount}</span>
            <span>{labels.discount}</span>
            <span>{labels.name}</span>
            <span>{labels.net}</span>
          </div>
        </>
      )}
      {options.map((option, index) => {
        const rowNumber = index + 1;
        const rowLabel = locale === "en-US" ? `Option ${rowNumber}` : `第 ${rowNumber} 个`;
        const fieldLabel = (zh: string, en: string) =>
          locale === "en-US"
            ? `${itemName ? `${itemName} · ` : ""}${rowLabel} ${en}`
            : `${itemName ?? ""}${rowLabel}${zh}`;
        let net: number | null = null;
        let issue: string | null = null;
        let duplicatePrice = false;
        const duration = Number(option.duration);
        if (option.amount && Number.isInteger(duration) && duration >= 1 && duration <= 720) {
          try {
            const price = priceOptionPayload(option);
            const key = `${price.durationMinutes}:${price.priceCents}`;
            duplicatePrice = seen.has(key);
            seen.add(key);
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
        const nameField = (
          <label className="catalog-field catalog-price-option-label">
            <span>{labels.name}</span>
            <input
              maxLength={60}
              value={option.label}
              aria-label={fieldLabel("档位名称", "option name")}
              onChange={(event) => change(option.key, { label: event.target.value })}
            />
          </label>
        );
        return (
          <div
            className="catalog-price-option-row"
            key={option.key}
            role="group"
            aria-label={rowLabel}
          >
            <label className="catalog-field">
              <span>{labels.duration}</span>
              <NumericInput
                required
                min="1"
                max="720"
                aria-label={fieldLabel("时长", "duration in minutes")}
                value={option.duration}
                onChange={(event) => change(option.key, { duration: event.target.value })}
              />
            </label>
            <label className="catalog-field">
              <span>{labels.amount}</span>
              <NumericInput
                required
                inputMode="decimal"
                aria-label={fieldLabel("价格", "base price in dollars")}
                value={option.amount}
                aria-invalid={duplicatePrice || undefined}
                aria-describedby={duplicatePrice ? `${issueId}-price` : undefined}
                onChange={(event) => change(option.key, { amount: event.target.value })}
              />
            </label>
            {!compact && nameField}
            <label className="catalog-field catalog-price-option-discount">
              <span>{labels.discount}</span>
              <NumericInput
                inputMode="decimal"
                allowPercent
                aria-label={fieldLabel("自动折扣", "automatic discount")}
                aria-invalid={issue ? true : undefined}
                aria-describedby={issue ? issueId : `${fieldId}-help`}
                placeholder="金额或 %"
                value={option.discount}
                onChange={(event) => change(option.key, { discount: event.target.value })}
              />
            </label>
            {compact && nameField}
            <div className="catalog-price-option-preview">
              <span>{labels.net}</span>
              <output>{net === null ? "—" : formatUsdPrecise(net, locale)}</output>
            </div>
            {options.length > 1 && (
              <button
                className="danger-link"
                type="button"
                aria-label={fieldLabel("移除时长", "remove duration")}
                onClick={() =>
                  setOptions((current) =>
                    current.filter((candidate) => candidate.key !== option.key),
                  )
                }
              >
                {compact ? <span aria-hidden="true">×</span> : "移除"}
              </button>
            )}
            {duplicatePrice && (
              <p className="catalog-price-option-error" id={`${issueId}-price`}>
                同一时长不能重复设置相同原价
              </p>
            )}
            {issue && (
              <p className="catalog-price-option-error" id={issueId}>
                {issue}
              </p>
            )}
          </div>
        );
      })}
      {!compact && addOption}
    </fieldset>
  );
}
