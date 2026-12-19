/**
 * Release units for a serial (serial-works plan D2, D6). Pure, no Obsidian
 * import.
 *
 * A release unit is what goes up on the site in one post: a chapter run
 * (`chapterRuns`), or a single scene with no chapter. Many serial writers keep
 * one file per chapter and never set `chapter` at all; then every scene is a
 * unit. Archived scenes are left out the `countedRuns` way (runs worked out on
 * ALL scenes first, so an archived anchor can't merge two same-named chapters;
 * gotcha 23, #58, #83). Units are numbered 1… in manuscript order.
 *
 * Posting state lives on each scene note (`posted: YYYY-MM-DD`), so this
 * module takes per-scene facts through a lookup and never stores anything.
 */

import { chapterRuns, countedRuns } from "../outliner/outline";
import type { StructureGroup } from "../outliner/structure";
import type { SceneStatus } from "../scenes/scene-meta";
import { statusReached } from "./settings";

export interface UnitScene {
  title: string;
  /** The scene's `chapter` string; blank or absent = no chapter. */
  chapter?: string;
  /** Archived (`inactive: true`): never part of a unit. */
  inactive?: boolean;
}

export interface ReleaseUnit {
  /** The chapter run's id, or `s:<scene title>` for a scene with no chapter. */
  id: string;
  kind: "chapter" | "scene";
  /** Chapter title, or the scene's title. */
  title: string;
  /** 1-based position among the units, manuscript order. */
  number: number;
  /** Manuscript indices of the unit's counted (non-archived) scenes, ascending. */
  indices: number[];
}

/** Split the manuscript into release units. */
export function releaseUnits(
  scenes: readonly UnitScene[],
  chapters: StructureGroup[] | undefined
): ReleaseUnit[] {
  const { runs, unassigned } = chapterRuns(scenes, chapters);
  const archived = (i: number) => scenes[i].inactive === true;
  const found: Omit<ReleaseUnit, "number">[] = [
    ...countedRuns(runs, archived).map((r) => ({
      id: r.id,
      kind: "chapter" as const,
      title: r.title,
      indices: r.indices,
    })),
    ...unassigned
      .filter((i) => !archived(i))
      .map((i) => ({ id: `s:${scenes[i].title}`, kind: "scene" as const, title: scenes[i].title, indices: [i] })),
  ];
  found.sort((a, b) => a.indices[0] - b.indices[0]);
  return found.map((u, n) => ({ ...u, number: n + 1 }));
}

/** What a unit needs to know about one of its scenes. */
export interface SceneRelease {
  /** The scene's `posted` date (`YYYY-MM-DD`), or null when not posted. */
  posted: string | null;
  status?: SceneStatus;
  words: number;
  /** The scene's `targetWords`; absent, zero or not a positive number = no target. */
  target?: number;
}

export interface UnitRelease {
  unit: ReleaseUnit;
  /** Set once EVERY counted scene is posted: the latest of their dates. */
  posted: string | null;
  /** Some scenes posted, not all. */
  partlyPosted: boolean;
  /** Every counted scene has reached the buffer status. */
  ready: boolean;
  words: number;
  /** Sum of the counted scenes' word targets (scenes without one add nothing); 0 = no target. */
  target: number;
}

/** A scene's word target as a usable number (0 when absent or not a positive finite number). */
function targetOf(f: SceneRelease): number {
  const n = f.target;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

/** Combine the units with their scenes' facts (`sceneAt` takes a manuscript index). */
export function unitReleases(
  units: readonly ReleaseUnit[],
  sceneAt: (index: number) => SceneRelease,
  bufferFrom: SceneStatus
): UnitRelease[] {
  return units.map((unit) => {
    const facts = unit.indices.map(sceneAt);
    const dates = facts.map((f) => f.posted).filter((d): d is string => !!d);
    const all = dates.length === facts.length;
    return {
      unit,
      posted: all ? dates.reduce((a, b) => (b > a ? b : a)) : null,
      partlyPosted: !all && dates.length > 0,
      ready: facts.every((f) => statusReached(f.status, bufferFrom)),
      words: facts.reduce((sum, f) => sum + f.words, 0),
      target: facts.reduce((sum, f) => sum + targetOf(f), 0),
    };
  });
}

export interface ReleaseSummary {
  total: number;
  /** Units fully posted. */
  posted: number;
  /** Number of the next unit to post (the one after the last posted), or null when none is left. */
  next: number | null;
  /** Ready, unposted units in a row from `next`: what can go up on schedule. */
  buffer: number;
  bufferWords: number;
  /** Ready, unposted units further on, past one that isn't ready. */
  readyLater: number;
  /** Numbers of unposted units BEFORE the last posted one (an inserted or forgotten chapter). */
  gaps: number[];
}

/**
 * Buffer and counts. The buffer runs from the unit after the LAST posted one
 * and stops at the first unit that isn't ready, because chapters go up in
 * order: chapter 32 being written doesn't help when 31 isn't.
 */
export function summarizeReleases(releases: readonly UnitRelease[]): ReleaseSummary {
  let last = -1;
  releases.forEach((r, i) => {
    if (r.posted) last = i;
  });
  const gaps = releases.slice(0, Math.max(0, last)).filter((r) => !r.posted).map((r) => r.unit.number);
  let buffer = 0;
  let bufferWords = 0;
  let readyLater = 0;
  let inRun = true;
  // Nothing after `last` is posted, by definition.
  for (const r of releases.slice(last + 1)) {
    if (inRun && r.ready) {
      buffer++;
      bufferWords += r.words;
      continue;
    }
    inRun = false;
    if (r.ready) readyLater++;
  }
  const after = releases[last + 1];
  return {
    total: releases.length,
    posted: releases.filter((r) => r.posted).length,
    next: after ? after.unit.number : null,
    buffer,
    bufferWords,
    readyLater,
    gaps,
  };
}

/** How many units were posted on `date` (fills today's release slots). */
export function postedOn(releases: readonly UnitRelease[], date: string): number {
  return releases.filter((r) => r.posted === date).length;
}
