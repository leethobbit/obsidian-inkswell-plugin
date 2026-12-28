/**
 * Reordering a serial's chapters: the places on the Runway, and what a reorder
 * anywhere does to the arcs. Pure, no Obsidian import.
 *
 * Runway shows arcs, so a place in it is an arc AND a position: the end of one
 * arc and the start of the next are two places with the same chapters around
 * them. What readers have seen is fixed: a chapter with anything posted never
 * moves, and nothing goes ahead of the last one.
 */

import type { StructureGroup } from "../outliner/structure";
import { Arc, ArcGroup, arcRanges, parseArcs, withAnchor } from "./arcs";
import { ReleaseUnit, UnitRelease, UnitScene, releaseUnits } from "./units";

/** The arc a chapter is put in: `first` = as its first chapter. `arc` null =
 *  ahead of the first arc. */
export interface IntoArc {
  arc: string | null;
  first: boolean;
}

/** Where a serial's chapter goes, by scene titles so it holds on a list that
 *  changed meanwhile. */
export interface UnitMove {
  /** A scene of the chapter to move. */
  scene: string;
  /** A scene of the chapter it goes next to. */
  target: string;
  /** Right after the target instead of right before it. */
  after: boolean;
  into: IntoArc;
}

/** A place on the runway: before unit `at` (or after the last), inside `group`. */
export interface Slot {
  group: ArcGroup;
  at: number;
}

/** Readers have seen some of this chapter: it can't move. */
export function isLocked(r: UnitRelease): boolean {
  return !!r.posted || r.partlyPosted;
}

/** The first position a chapter can go to: right after the last locked one. */
export function firstOpen(releases: readonly UnitRelease[]): number {
  return releases.reduce((open, r, i) => (isLocked(r) ? i + 1 : open), 0);
}

/**
 * The place a drop on unit `target` means (`after` = its lower half), or null
 * where nothing may go. The last locked chapter takes a drop anywhere on it, as
 * "right after": it's the only way to the end of an arc that's all posted.
 */
export function dropSlot(groups: readonly ArcGroup[], target: number, after: boolean, open: number): Slot | null {
  const group = groups.find((g) => target >= g.start && target < g.end);
  if (!group || target < open - 1) return null;
  return { group, at: Math.max(open, after ? target + 1 : target) };
}

/** The next place up or down from unit `from`, or null at the end of the road. */
export function stepSlot(groups: readonly ArcGroup[], from: number, down: boolean, open: number): Slot | null {
  const slots: Slot[] = [];
  for (const group of groups) for (let at = group.start; at <= group.end; at++) slots.push({ group, at });
  // The two places it already has: before and after itself.
  const own = slots.findIndex((s) => s.at === from && from < s.group.end);
  if (own < 0) return null;
  const rest = down ? slots.slice(own + 2) : slots.slice(0, own).reverse();
  return rest.find((s) => s.at >= open) ?? null;
}

/**
 * The move that puts unit `from` at `slot`, by scene titles (`titles` = every
 * scene title by manuscript index). Null when it's already there. It goes right
 * after the chapter above it in the same arc, or, as the arc's first, right
 * before the one that was.
 */
export function unitMove(
  units: readonly ReleaseUnit[],
  titles: readonly string[],
  from: number,
  { group, at }: Slot
): UnitMove | null {
  const inside = from >= group.start && from < group.end;
  if (inside && (at === from || at === from + 1)) return null;
  const first = at === group.start;
  const next = first ? at : at - 1;
  const titleOf = (unit: number) => titles[units[unit].indices[0]];
  return {
    scene: titleOf(from),
    target: titleOf(next),
    after: !first,
    into: { arc: group.arc?.id ?? null, first },
  };
}

// --- Arcs after a reorder ------------------------------------------------------

/** What the index doesn't say about a scene: its chapter string, and whether it's archived. */
export type SceneFacts = (title: string) => { chapter?: string; inactive?: boolean };

/** A manuscript as far as the arcs are concerned. */
export interface Manuscript {
  scenes: readonly UnitScene[];
  chapters: StructureGroup[] | undefined;
}

/**
 * The stored arcs after scenes were moved. Arcs stay where they are and the
 * moved chapters change arc: every other chapter keeps the arc it had, so an arc
 * whose first chapter left starts at its next one, and an arc left with no
 * chapters becomes planned. `moved` = the titles of the scenes the writer moved
 * (the order alone can't say which of two swapped chapters that was).
 *
 * With `into` (Runway shows the arcs) the moved chapter joins that arc. Without
 * it (the Tree, Home, Board and Grid don't show them) it stays in its arc if it
 * lands at that arc's edge, and otherwise joins the chapter before it. An arc
 * that moved whole keeps its chapters if it lands between two arcs.
 *
 * Null when nothing changed. Entries this version can't read are kept.
 */
export function settleArcs(
  raw: unknown,
  before: Manuscript,
  after: Manuscript,
  moved: readonly string[],
  into?: IntoArc
): unknown[] | null {
  if (!Array.isArray(raw) || moved.length === 0) return null;
  const arcs = parseArcs(raw);
  if (!arcs.some((a) => a.firstScene)) return null;

  const was = layOut(before, arcs);
  const now = releaseUnits(after.scenes, after.chapters);
  const titles = after.scenes.map((s) => s.title);
  const left = new Set(moved);
  /** The arc each chapter had: undefined = a chapter that wasn't there. */
  const arcBefore = (unit: ReleaseUnit, titleIn: (title: string) => boolean): string | null | undefined => {
    const title = unit.indices.map((i) => titles[i]).find((x) => was.arcOf.has(x) && titleIn(x));
    return title === undefined ? undefined : was.arcOf.get(title);
  };
  // Chapters with a scene that stayed keep their arc; the rest have to be placed.
  const wants = now.map((u) => arcBefore(u, (title) => !left.has(title)));
  const stayed = new Set(wants.filter((arc) => typeof arc === "string"));
  for (let i = 0; i < now.length; i++) {
    if (wants[i] !== undefined) continue;
    let end = i;
    while (end < now.length && wants[end] === undefined) end++;
    const origins = now.slice(i, end).map((u) => arcBefore(u, () => true));
    const placed = into
      ? origins.map(() => into.arc)
      : placeRun(origins, i > 0 ? wants[i - 1] : undefined, wants[end], stayed);
    placed.forEach((arc, k) => (wants[i + k] = arc));
    i = end;
  }

  // Each arc starts at the first chapter that's now its own.
  const start = new Map<string, number>();
  wants.forEach((arc, i) => {
    if (typeof arc === "string" && !start.has(arc)) start.set(arc, i);
  });
  let next = arcs.map((a): Arc => {
    if (!was.shown.has(a.id) && !start.has(a.id)) return a;
    const at = start.get(a.id);
    if (at !== undefined && leadsTo(a, titles, now) === at) return a;
    return withAnchor(a, at === undefined ? undefined : titles[now[at].indices[0]]) as Arc;
  });
  // An arc that read as planned (its anchor hidden behind another arc's, or its
  // chapters all archived) must not come up because that other arc moved on.
  // Taking one away can uncover the next, hence the loop.
  for (;;) {
    const up = arcRanges(now, titles, next).groups.find((g) => g.arc && !start.has(g.arc.id))?.arc;
    if (!up) break;
    next = next.map((a) => (a.id === up.id ? (withAnchor(a, undefined) as Arc) : a));
  }

  const changed = new Map<string, string | undefined>();
  next.forEach((a, i) => {
    if (a.firstScene !== arcs[i].firstScene) changed.set(a.id, a.firstScene);
  });
  if (changed.size === 0) return null;
  return (raw as unknown[]).map((a) => {
    const id = (a as Partial<Arc> | null)?.id;
    return typeof id === "string" && changed.has(id) ? withAnchor(a, changed.get(id)) : a;
  });
}

/** The arc (null = none yet) of every counted scene, and the arcs that have chapters. */
function layOut({ scenes, chapters }: Manuscript, arcs: readonly Arc[]) {
  const units = releaseUnits(scenes, chapters);
  const arcOf = new Map<string, string | null>();
  const shown = new Set<string>();
  for (const g of arcRanges(units, scenes.map((s) => s.title), arcs).groups) {
    if (g.arc) shown.add(g.arc.id);
    for (const u of units.slice(g.start, g.end)) for (const i of u.indices) arcOf.set(scenes[i].title, g.arc?.id ?? null);
  }
  return { arcOf, shown };
}

/** The unit an arc's anchor leads to, on its own. */
function leadsTo(arc: Arc, titles: readonly string[], units: readonly ReleaseUnit[]): number | undefined {
  return arcRanges(units, titles, [arc]).groups.find((g) => g.arc)?.start;
}

/**
 * Arcs for moved chapters that stand together, from the arcs they had
 * (`origins`) and the arcs on either side (undefined = the end of the book).
 */
function placeRun(
  origins: readonly (string | null | undefined)[],
  above: string | null | undefined,
  below: string | null | undefined,
  stayed: ReadonlySet<string | null | undefined>
): (string | null)[] {
  // At the very top they join what they're put in front of.
  const joined = above !== undefined ? above : below ?? null;
  const seam = above !== below && below !== null;
  const placed = origins.map((o) => (seam && typeof o === "string" && !stayed.has(o) ? o : joined));
  // Dropped just ahead of the arc they came from: still in it.
  if (seam && below !== undefined) {
    for (let i = origins.length - 1; i >= 0 && origins[i] === below; i--) placed[i] = below;
  }
  return placed;
}
