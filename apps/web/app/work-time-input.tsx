"use client";

import { NumericInput } from "./numeric-input";

import { useEffect, useRef, useState } from "react";
import { inferWorkTimePeriod, parseWorkTimeParts } from "../lib/time";
import { useLanguage } from "./language-provider";

interface WorkTimeInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onValidityChange: (valid: boolean) => void;
  optional?: boolean;
  inferPeriod?: boolean;
}

export function WorkTimeInput({
  id,
  value,
  onChange,
  onValidityChange,
  optional = false,
  inferPeriod = false,
}: WorkTimeInputProps) {
  const { locale } = useLanguage();
  const english = locale === "en-US";
  const hourEditReference = useRef<string | null>(null);
  const [draft, setDraft] = useState<{
    value: string;
    hour: string;
    minute: string;
    period: string;
  } | null>(null);
  const [hour24, minute24 = "00"] = value.split(":");
  const fields =
    draft?.value === value
      ? draft
      : {
          hour: value ? String(Number(hour24) % 12 || 12) : "",
          minute: value ? minute24 : "",
          period: value ? (Number(hour24) >= 12 ? "PM" : "AM") : "",
        };
  const parsed = parseWorkTimeParts(fields.hour, fields.minute, fields.period);
  const valid = parsed !== null || (optional && fields.hour.trim() === "");
  useEffect(() => onValidityChange(valid), [valid, onValidityChange]);

  function update(field: "hour" | "minute" | "period", text: string) {
    const next = { ...fields, [field]: text };
    if (inferPeriod && field === "hour") {
      if (draft?.value !== value) hourEditReference.current = null;
      hourEditReference.current ??= value;
      if (Number(text) !== Number(fields.hour)) {
        next.period =
          inferWorkTimePeriod(Number(text), next.minute, hourEditReference.current) ?? next.period;
      }
    } else {
      hourEditReference.current = null;
    }
    const parsedNext = parseWorkTimeParts(next.hour, next.minute, next.period);
    const empty = optional && next.hour.trim() === "";
    const nextValue = parsedNext ?? (empty ? "" : value);
    setDraft({ ...next, value: nextValue });
    onValidityChange(parsedNext !== null || empty);
    if (parsedNext !== null || empty) onChange(nextValue);
  }

  return (
    <span className="work-time-field">
      <NumericInput
        id={id}
        inputMode="numeric"
        autoComplete="off"
        maxLength={2}
        aria-label={english ? "Hour" : "小时"}
        placeholder={english ? "Hour" : "小时"}
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => {
          hourEditReference.current = null;
          event.currentTarget.select();
        }}
        onBlur={() => {
          hourEditReference.current = null;
        }}
        value={fields.hour}
        aria-invalid={!valid}
        onChange={(event) => update("hour", event.target.value)}
      />
      <NumericInput
        inputMode="numeric"
        autoComplete="off"
        maxLength={2}
        aria-label={english ? "Minute" : "分钟"}
        placeholder={english ? "Minute" : "分钟"}
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => event.currentTarget.select()}
        value={fields.minute}
        aria-invalid={!valid}
        onChange={(event) => update("minute", event.target.value)}
      />
      <select
        aria-label="AM/PM"
        value={fields.period}
        aria-invalid={!valid}
        onChange={(event) => update("period", event.target.value)}
      >
        <option value="" disabled>
          AM/PM
        </option>
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </span>
  );
}
