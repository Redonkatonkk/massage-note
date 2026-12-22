import type { DispatchSmsSettings } from "@massage-note/contracts";

export function nextDispatchSmsSettings(
  previous: DispatchSmsSettings | null,
  requested: DispatchSmsSettings | undefined,
  canSchedule: boolean,
  timingChanged: boolean,
) {
  const settings = requested ?? previous;
  if (!settings) return null;
  const next = { ...settings, enabled: settings.enabled && canSchedule };
  if (
    previous?.enabled === next.enabled &&
    previous.sendTimeLocal === next.sendTimeLocal &&
    previous.phoneE164 === next.phoneE164 &&
    (!next.enabled || !timingChanged)
  )
    return null;
  return next;
}
