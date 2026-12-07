import { addDays } from "./dates";
import { isValidTimeZone, zonedParts } from "./zoned";

export function eveningCheckinDate(now: Date, zone: string | null) {
  if (!zone || !isValidTimeZone(zone)) return null;
  const { dateKey, hour, minute } = zonedParts(now, zone);
  return hour === 20 && minute < 5 ? dateKey : null;
}

export function wroteSinceYesterday(at: string | number | undefined, today: string, zone: string) {
  if (!at) return false;
  const timestamp = new Date(at);
  return Number.isFinite(timestamp.getTime()) && zonedParts(timestamp, zone).dateKey >= addDays(today, -1);
}
