import type { Store } from "@massage-note/database";
import { dateAtUtc } from "../common/utc-date.js";

export const weeklyDays = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
type WeeklyScheduleStore = Pick<Store, "weeklyDispatchJson" | "weeklyDispatchEffectiveFrom">;

export function weeklyDispatchFromJson(
  value: Store["weeklyDispatchJson"],
): Record<(typeof weeklyDays)[number], string[]> {
  const schedule = {
    monday: [] as string[],
    tuesday: [] as string[],
    wednesday: [] as string[],
    thursday: [] as string[],
    friday: [] as string[],
    saturday: [] as string[],
    sunday: [] as string[],
  };
  if (!value || typeof value !== "object" || Array.isArray(value)) return schedule;
  for (const day of weeklyDays) {
    const members = value[day];
    if (Array.isArray(members))
      schedule[day] = members.filter((item): item is string => typeof item === "string");
  }
  return schedule;
}

export function scheduledMembershipIds(store: WeeklyScheduleStore, businessDate: string): string[] {
  const date = dateAtUtc(businessDate);
  if (!store.weeklyDispatchEffectiveFrom || date < store.weeklyDispatchEffectiveFrom) return [];
  const weekday = weeklyDays[(date.getUTCDay() + 6) % 7]!;
  return weeklyDispatchFromJson(store.weeklyDispatchJson)[weekday];
}
