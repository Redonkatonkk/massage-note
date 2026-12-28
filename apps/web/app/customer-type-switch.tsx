"use client";

import type { WorkRecordCustomerGender, WorkRecordCustomerType } from "../lib/types";
import { CapsuleSwitch } from "./capsule-switch";

const customerTypes = [
  { value: "NEW", label: "新客" },
  { value: "RETURNING", label: "老客" },
] as const;

const customerGenders = [
  { value: "MALE", label: "男客" },
  { value: "FEMALE", label: "女客" },
] as const;

export function CustomerTypeSwitch({
  value,
  onChange,
  disabled = false,
}: {
  value: WorkRecordCustomerType | null;
  onChange: (value: WorkRecordCustomerType | null) => void;
  disabled?: boolean;
}) {
  return (
    <CapsuleSwitch
      options={customerTypes}
      value={value}
      onChange={onChange}
      onClear={() => onChange(null)}
      disabled={disabled}
      label="客人类型（选填）"
      className="customer-switch"
    />
  );
}

export function CustomerGenderSwitch({
  value,
  onChange,
  disabled = false,
}: {
  value: WorkRecordCustomerGender | null;
  onChange: (value: WorkRecordCustomerGender | null) => void;
  disabled?: boolean;
}) {
  return (
    <CapsuleSwitch
      options={customerGenders}
      value={value}
      onChange={onChange}
      onClear={() => onChange(null)}
      disabled={disabled}
      label="客人性别（选填）"
      className="customer-switch"
    />
  );
}
