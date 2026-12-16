/**
 * Release-schedule date math for a serial (serial-works plan D6). Pure, no
 * Obsidian import.
 *
 * Dates are local `YYYY-MM-DD` keys, like the writing log (`dateKey`). The
 * arithmetic runs on the key's calendar date in UTC, so a time zone or a DST
 * change can't shift a day.
 */

import { WEEKDAYS, SerialSchedule, SerialStatus } from "./settings";

const DAY_MS = 86_400_000;

function toUtc(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function toKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The schedule's weekday key for a date (Monday-first week). */
function weekdayOf(ms: number): string {
  return WEEKDAYS[(new Date(ms).getUTCDay() + 6) % 7];
}

const perDayOf = (schedule: SerialSchedule): number => Math.max(1, schedule.perDay ?? 1);

/**
 * The dates of the next `count` release slots, starting today. A release day
 * has `perDay` slots (its date repeats); today's slots already filled by
 * `postedToday` chapters are skipped. Empty when nothing is scheduled.
 */
export function releaseDates(
  schedule: SerialSchedule,
  today: string,
  count: number,
  postedToday: number
): string[] {
  const days = new Set<string>(schedule.days);
  if (days.size === 0 || count <= 0) return [];
  const perDay = perDayOf(schedule);
  const out: string[] = [];
  let ms = toUtc(today);
  let skip = Math.max(0, postedToday);
  while (out.length < count) {
    if (days.has(weekdayOf(ms))) {
      for (let slot = skip; slot < perDay && out.length < count; slot++) out.push(toKey(ms));
    }
    skip = 0;
    ms += DAY_MS;
  }
  return out;
}

/** The next release date: today if its slots aren't filled yet, else the next scheduled day. */
export function nextRelease(schedule: SerialSchedule, today: string, postedToday: number): string | null {
  return releaseDates(schedule, today, 1, postedToday)[0] ?? null;
}

/** How many weeks `buffer` chapters last at the schedule's rate, or null with no schedule. */
export function bufferWeeks(buffer: number, schedule: SerialSchedule | undefined): number | null {
  if (!schedule || schedule.days.length === 0) return null;
  return buffer / (schedule.days.length * perDayOf(schedule));
}

/**
 * The chapter count as AO3 shows it: posted/planned, "?" when the total isn't
 * known, and posted/posted once the work is complete (AO3's complete flag
 * sets the total to what's up). Notation, not prose, so it isn't translated.
 */
export function ao3Count(posted: number, planned: number | undefined, status: SerialStatus | undefined): string {
  if (status === "complete") return `${posted}/${posted}`;
  return `${posted}/${planned ?? "?"}`;
}
