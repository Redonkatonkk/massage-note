"use client";

import { CapsuleSwitch } from "./capsule-switch";

const modes = [
  { value: "NORMAL", label: "正常排工" },
  { value: "PLACEHOLDER", label: "占位" },
  { value: "DISPATCH_EXCLUDED", label: "不算排工" },
  { value: "HIGHLIGHTED", label: "高亮标记", icon: "★" },
] as const;

export type QuickWorkMode = (typeof modes)[number]["value"];

export function QuickWorkModeSwitch({
  value,
  disabled,
  onChange,
}: {
  value: QuickWorkMode;
  disabled: boolean;
  onChange: (mode: QuickWorkMode) => void;
}) {
  return (
    <CapsuleSwitch
      options={modes}
      value={value}
      disabled={disabled}
      onChange={onChange}
      label="记工模式"
      className="quick-mode-switch"
      surfaceSelector=".quick-work-modal"
    />
  );
}
