/**
 * Everything a serial's release surfaces show at a glance (serial-works plan
 * D6): Publish → Release, the Track buffer card and the Home hero line all
 * read this one value. Pure, no Obsidian import.
 */

import { ao3Count, bufferWeeks, nextRelease, releaseDates } from "./buffer";
import { SerialSchedule, SerialSettings, SerialStatus } from "./settings";
import { ReleaseSummary, UnitRelease, postedOn, summarizeReleases } from "./units";

export interface SerialOverview {
  summary: ReleaseSummary;
  /** The stored status; absent = ongoing. */
  status: SerialStatus;
  schedule: SerialSchedule | undefined;
  /**
   * The next release slot (today when its slots aren't filled yet). Only for
   * an ongoing serial with a schedule. The slot exists even when no chapter is
   * ready for it: see `nextReady`.
   */
  nextDate: string | null;
  /** A ready chapter is waiting for the next slot (the buffer isn't empty). */
  nextReady: boolean;
  /** Release date per buffer unit number, in order (ongoing with a schedule only). */
  scheduled: Map<number, string>;
  /** The date the last buffer chapter goes up, or null with no scheduled buffer. */
  bufferUntil: string | null;
  /** How long the buffer lasts at the schedule's rate (a fraction), or null with no schedule. */
  weeks: number | null;
  /** The chapter count as AO3 shows it ("12/?", "12/30"). */
  ao3: string;
  /** Units posted today (they fill today's slots). */
  postedToday: number;
}

export function serialOverview(
  releases: readonly UnitRelease[],
  settings: SerialSettings,
  today: string
): SerialOverview {
  const summary = summarizeReleases(releases);
  const status = settings.status ?? "ongoing";
  const schedule = settings.schedule;
  const postedToday = postedOn(releases, today);
  const scheduled = new Map<number, string>();
  let nextDate: string | null = null;
  if (status === "ongoing" && schedule) {
    nextDate = nextRelease(schedule, today, postedToday);
    if (summary.next !== null) {
      const dates = releaseDates(schedule, today, summary.buffer, postedToday);
      dates.forEach((date, i) => scheduled.set((summary.next as number) + i, date));
    }
  }
  const dates = [...scheduled.values()];
  return {
    summary,
    status,
    schedule,
    nextDate,
    nextReady: summary.buffer > 0,
    scheduled,
    bufferUntil: dates.length > 0 ? dates[dates.length - 1] : null,
    weeks: bufferWeeks(summary.buffer, schedule),
    ao3: ao3Count(summary.posted, settings.plannedChapters, settings.status),
    postedToday,
  };
}
