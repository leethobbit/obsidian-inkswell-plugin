/**
 * Plan → Runway for a serial: the chapter sequence seen from the posted line
 * (docs/plans/2026-12-serial-plan-pane.md). Pure, no Obsidian import.
 *
 * Posted chapters are reference, so only the last few show by default; every
 * unposted chapter shows, with the date it would go up if chapters keep going
 * up in order on schedule.
 */

import { ArcGroup, ArcLayout, ArcState, arcState } from "./arcs";
import { releaseDates } from "./buffer";
import type { SerialSettings } from "./settings";
import { ReleaseSummary, UnitRelease, postedOn, summarizeReleases } from "./units";

/** Posted chapters shown above the posted line when the rest are folded away. */
export const POSTED_TAIL = 3;

/**
 * The date each unposted unit would go up, by unit number: from the next unit
 * on, in order, one schedule slot each. Unposted units BEFORE the last posted
 * one (gaps) get none: they're out of sequence. Empty unless the serial is
 * ongoing with a schedule.
 */
export function projectedDates(
  releases: readonly UnitRelease[],
  settings: SerialSettings,
  today: string,
  summary: ReleaseSummary = summarizeReleases(releases)
): Map<number, string> {
  const out = new Map<number, string>();
  const status = settings.status ?? "ongoing";
  if (status !== "ongoing" || !settings.schedule || summary.next === null) return out;
  const upcoming = releases.filter((r) => r.unit.number >= (summary.next as number) && !r.posted);
  const dates = releaseDates(settings.schedule, today, upcoming.length, postedOn(releases, today));
  upcoming.forEach((r, i) => out.set(r.unit.number, dates[i]));
  return out;
}

export type RunwayDate =
  | { kind: "posted"; date: string }
  | { kind: "projected"; date: string }
  | { kind: "gap" }
  | { kind: "none" };

export interface RunwayRow {
  /** Index into the units / releases arrays. */
  at: number;
  release: UnitRelease;
  date: RunwayDate;
  /** Draw the posted line ABOVE this row (the first row after the last posted unit). */
  postedLineBefore: boolean;
  /** Draw the "buffer ends" line BELOW this row (the last buffer unit). */
  bufferEndAfter: boolean;
}

export interface RunwaySection {
  group: ArcGroup;
  state: ArcState;
  /** Units in the group: all, and posted. */
  total: number;
  posted: number;
  words: number;
  /** Rows shown (posted rows above the tail are folded away unless `showAll`). */
  rows: RunwayRow[];
  /** Rows of this group folded away. */
  hidden: number;
}

export interface Runway {
  sections: RunwaySection[];
  /** Posted rows folded away across every section. */
  hidden: number;
  summary: ReleaseSummary;
}

/**
 * Lay out the runway. Every section is kept, even one whose rows are all
 * folded away: it still shows as a one-line arc header.
 */
export function buildRunway(
  releases: readonly UnitRelease[],
  layout: ArcLayout,
  settings: SerialSettings,
  today: string,
  showAll: boolean
): Runway {
  const summary = summarizeReleases(releases);
  const dates = projectedDates(releases, settings, today, summary);
  let lastPosted = -1;
  releases.forEach((r, i) => {
    if (r.posted) lastPosted = i;
  });
  // Posted rows at or after this index stay visible (the tail above the line).
  const foldBefore = showAll ? 0 : Math.max(0, lastPosted + 1 - POSTED_TAIL);
  const bufferEnd = summary.buffer > 0 && summary.next !== null ? summary.next - 1 + summary.buffer - 1 : -1;
  const postedByUnit = releases.map((r) => !!r.posted);
  const complete = settings.status === "complete";

  let hidden = 0;
  const sections = layout.groups.map((group): RunwaySection => {
    const rows: RunwayRow[] = [];
    let folded = 0;
    let posted = 0;
    let words = 0;
    for (let i = group.start; i < group.end; i++) {
      const r = releases[i];
      words += r.words;
      if (r.posted) posted++;
      if (r.posted && i < foldBefore) {
        folded++;
        continue;
      }
      let date: RunwayDate = { kind: "none" };
      if (r.posted) date = { kind: "posted", date: r.posted };
      else if (i < lastPosted) date = { kind: "gap" };
      else {
        const d = dates.get(r.unit.number);
        if (d) date = { kind: "projected", date: d };
      }
      rows.push({
        at: i,
        release: r,
        date,
        postedLineBefore: lastPosted >= 0 && i === lastPosted + 1,
        bufferEndAfter: i === bufferEnd,
      });
    }
    hidden += folded;
    return {
      group,
      state: arcState(group, layout, postedByUnit, complete),
      total: group.end - group.start,
      posted,
      words,
      rows,
      hidden: folded,
    };
  });
  return { sections, hidden, summary };
}
