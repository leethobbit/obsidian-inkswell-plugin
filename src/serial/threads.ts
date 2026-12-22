/**
 * Plan → Threads for a serial: the open-loop ledger
 * (docs/plans/2026-12-serial-plan-pane.md). Pure, no Obsidian import.
 *
 * A thread is a plotline (`inkswell.plotlines` + the scenes' `plotlines`
 * tags), so the Grid and this ledger are two views of one list. What a serial
 * needs on top: where a thread was planted, how many POSTED chapters have gone
 * by since readers last saw it, and whether a chapter ahead picks it up. A
 * thread planted in a posted chapter can't be edited out, so a dropped one is
 * what readers notice.
 */

import type { Plotline } from "../outliner/plotgrid";
import type { ReleaseUnit } from "./units";

export type ThreadStatus = "open" | "resolved" | "dropped";
export const THREAD_STATUSES: readonly ThreadStatus[] = ["open", "resolved", "dropped"];

/** A plotline's thread status; anything unknown reads as open. */
export function threadStatus(p: Pick<Plotline, "status">): ThreadStatus {
  return p.status === "resolved" || p.status === "dropped" ? p.status : "open";
}

export interface ThreadRow {
  plotline: Plotline;
  /** True for a tag found on scenes with no plotline entry. */
  orphan: boolean;
  status: ThreadStatus;
  /** Unit numbers that touch the thread, ascending. */
  touches: number[];
  /** First unit that touches it. */
  planted: number | null;
  /** Last POSTED unit that touches it. */
  lastPosted: number | null;
  /** Posted units after `lastPosted` (null when it was never in a posted unit). */
  postedSince: number | null;
  /** First unposted unit after the last posted one that touches it. */
  nextPlanned: number | null;
}

/**
 * Build the ledger. `tagsAt` gives a scene's `plotlines` tags by manuscript
 * index; `posted[u]` says whether unit `u` (index into `units`) is posted.
 * Configured plotlines come first in list order, then orphan tags in
 * first-appearance order; `sortThreads` orders them for display.
 */
export function threadLedger(
  plotlines: readonly Plotline[],
  units: readonly ReleaseUnit[],
  tagsAt: (sceneIndex: number) => readonly string[] | undefined,
  posted: readonly boolean[]
): ThreadRow[] {
  const touched = new Map<string, number[]>();
  const orphanOrder: string[] = [];
  const known = new Set(plotlines.map((p) => p.title));
  units.forEach((unit, u) => {
    const seen = new Set<string>();
    for (const i of unit.indices) for (const tag of tagsAt(i) ?? []) seen.add(tag);
    for (const tag of seen) {
      if (!known.has(tag) && !touched.has(tag)) orphanOrder.push(tag);
      const list = touched.get(tag) ?? [];
      list.push(u);
      touched.set(tag, list);
    }
  });

  let lastPostedUnit = -1;
  posted.forEach((p, u) => {
    if (p) lastPostedUnit = u;
  });
  const postedAfter = (u: number): number => {
    let n = 0;
    for (let k = u + 1; k < posted.length; k++) if (posted[k]) n++;
    return n;
  };

  const row = (plotline: Plotline, orphan: boolean): ThreadRow => {
    const at = touched.get(plotline.title) ?? [];
    const postedTouches = at.filter((u) => posted[u]);
    const last = postedTouches.length > 0 ? postedTouches[postedTouches.length - 1] : null;
    const ahead = at.find((u) => u > lastPostedUnit && !posted[u]);
    return {
      plotline,
      orphan,
      status: threadStatus(plotline),
      touches: at.map((u) => units[u].number),
      planted: at.length > 0 ? units[at[0]].number : null,
      lastPosted: last === null ? null : units[last].number,
      postedSince: last === null ? null : postedAfter(last),
      nextPlanned: ahead === undefined ? null : units[ahead].number,
    };
  };

  return [
    ...plotlines.map((p) => row(p, false)),
    ...orphanOrder.map((title) => row({ id: `orphan:${title}`, title }, true)),
  ];
}

/**
 * Display order: open threads first, the longest-unseen at the top (a thread
 * not yet in any posted chapter sorts after every posted one); then the rest
 * keep list order.
 */
export function sortThreads(rows: readonly ThreadRow[]): ThreadRow[] {
  const open = rows.filter((r) => r.status === "open");
  const closed = rows.filter((r) => r.status !== "open");
  const key = (r: ThreadRow) => (r.postedSince === null ? -1 : r.postedSince);
  const sorted = open
    .map((r, i) => ({ r, i }))
    .sort((a, b) => key(b.r) - key(a.r) || a.i - b.i)
    .map((x) => x.r);
  return [...sorted, ...closed];
}

/** An open thread readers have seen, with nothing ahead that picks it up. */
export function needsPickup(row: ThreadRow): boolean {
  return row.status === "open" && row.lastPosted !== null && row.nextPlanned === null;
}
