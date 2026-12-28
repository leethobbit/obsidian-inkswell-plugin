/**
 * Arcs for a serial (serial Plan pane, docs/plans/2026-12-serial-plan-pane.md).
 * Pure, no Obsidian import.
 *
 * An arc is a contiguous range of release units. It is ANCHORED on the title of
 * its first scene and runs until the next arc's anchor, so a chapter added at
 * the end joins the last arc on its own and no scene note is ever written. An
 * arc with no anchor is a planned arc (no chapters yet).
 *
 * Stored per draft under `inkswell.arcs`, like `inkswell.chapters` (whose
 * `firstScene` anchors work the same way): a scene rename rewrites the anchor
 * (`renameSceneInArcs`), a removed scene passes it on (`passArcAnchors`), and a
 * moved one leaves it behind (`settleArcs`, reorder.ts): arcs stay put when a chapter
 * is dragged, they don't travel with it.
 */

import type { ReleaseUnit } from "./units";

export interface Arc {
  /** Stable id, minted once. */
  id: string;
  title: string;
  /** Title of the scene the arc starts at. Absent = a planned arc. */
  firstScene?: string;
  /** One line about the arc. */
  summary?: string;
  /** Planned number of chapters in the arc. */
  targetChapters?: number;
}

/** `arc-<time>-<rand>` base36 (mirrors newStructureId). */
export function newArcId(): string {
  return `arc-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

/** Read `inkswell.arcs`, dropping entries that don't parse (no id or no title). */
export function parseArcs(raw: unknown): Arc[] {
  if (!Array.isArray(raw)) return [];
  const out: Arc[] = [];
  for (const item of raw as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const id = text(r["id"]);
    const title = text(r["title"]);
    if (!id || !title) continue;
    const arc: Arc = { ...r, id, title };
    const first = text(r["firstScene"]);
    if (first) arc.firstScene = first;
    else delete arc.firstScene;
    const summary = text(r["summary"]);
    if (summary) arc.summary = summary;
    else delete arc.summary;
    const target = r["targetChapters"];
    if (typeof target === "number" && Number.isInteger(target) && target >= 1) arc.targetChapters = target;
    else delete arc.targetChapters;
    out.push(arc);
  }
  return out;
}

/** A patch: a field set to undefined is removed; fields not named are kept. */
export type ArcPatch = { [K in Exclude<keyof Arc, "id">]?: Arc[K] | undefined };

/**
 * Add an arc, or patch the one with `id`. Fields the patch doesn't name are
 * kept, including ones a later version added.
 */
export function upsertArc(arcs: readonly Arc[], id: string, patch: ArcPatch): Arc[] {
  const at = arcs.findIndex((a) => a.id === id);
  const base: Arc = at >= 0 ? { ...arcs[at] } : { id, title: patch.title ?? "" };
  const rec = base as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === "" || v === null) delete rec[k];
    else rec[k] = v;
  }
  if (!base.title) return [...arcs];
  const next = [...arcs];
  if (at >= 0) next[at] = base;
  else next.push(base);
  return next;
}

export function removeArc(arcs: readonly Arc[], id: string): Arc[] {
  return arcs.filter((a) => a.id !== id);
}

/**
 * Start arc `id` at `sceneTitle`. Another arc anchored on that same scene is
 * moved back to planned, so a unit never starts two arcs.
 */
export function anchorArc(arcs: readonly Arc[], id: string, sceneTitle: string): Arc[] {
  return arcs.map((a) => {
    if (a.id === id) return { ...a, firstScene: sceneTitle };
    if (a.firstScene === sceneTitle) return withoutAnchor(a);
    return a;
  });
}

/** Turn arc `id` back into a planned arc (its chapters join the arc before it). */
export function unanchorArc(arcs: readonly Arc[], id: string): Arc[] {
  return arcs.map((a) => (a.id === id ? withoutAnchor(a) : a));
}

function withoutAnchor(a: Arc): Arc {
  const copy = { ...a };
  delete copy.firstScene;
  return copy;
}

/** Rewrite anchors after a scene rename; null when no arc named `oldTitle`. */
export function renameSceneInArcs(arcs: unknown, oldTitle: string, newTitle: string): unknown[] | null {
  if (!Array.isArray(arcs) || oldTitle === newTitle) return null;
  const list = arcs as unknown[];
  if (!list.some((a) => anchorOf(a) === oldTitle)) return null;
  return list.map((a) => (anchorOf(a) === oldTitle ? { ...(a as object), firstScene: newTitle } : a));
}

/**
 * A scene is leaving the manuscript: an arc it started passes its anchor to the
 * scene that followed it (`order` is the manuscript BEFORE the removal). With no
 * follower, or one that starts another arc, the arc has nothing left and becomes
 * planned. Null when nothing changed.
 */
export function passArcAnchors(
  arcs: unknown,
  order: ReadonlyArray<{ title: string }>,
  removedTitle: string
): unknown[] | null {
  if (!Array.isArray(arcs)) return null;
  const list = arcs as unknown[];
  if (!list.some((a) => anchorOf(a) === removedTitle)) return null;
  const at = order.findIndex((s) => s.title === removedTitle);
  const follower = at >= 0 ? order[at + 1]?.title : undefined;
  const next = list.some((a) => anchorOf(a) === follower) ? undefined : follower;
  return list.map((a) => (anchorOf(a) === removedTitle ? withAnchor(a, next) : a));
}

function anchorOf(a: unknown): unknown {
  return a && typeof a === "object" ? (a as Record<string, unknown>)["firstScene"] : undefined;
}

/** A stored arc entry started at `title` (undefined = planned); other fields kept. */
export function withAnchor(a: unknown, title: string | undefined): unknown {
  const copy = { ...(a as Record<string, unknown>) };
  if (title) copy["firstScene"] = title;
  else delete copy["firstScene"];
  return copy;
}

/** Title → index (the first one, for a list that names a scene twice). */
function positions(scenes: ReadonlyArray<{ title: string }>): Map<string, number> {
  const at = new Map<string, number>();
  scenes.forEach((s, i) => {
    if (!at.has(s.title)) at.set(s.title, i);
  });
  return at;
}

/** One arc's run of units (`arc` null = the units before the first arc). */
export interface ArcGroup {
  arc: Arc | null;
  /** Index into the units array of the group's first unit. */
  start: number;
  /** One past the group's last unit. */
  end: number;
}

export interface ArcLayout {
  /** Groups in manuscript order, covering every unit exactly once. */
  groups: ArcGroup[];
  /** Arcs with no anchor, or whose unit another arc already starts: config order. */
  planned: Arc[];
  /** Arcs whose anchor names no scene in the manuscript (shown as planned, with a warning). */
  missing: Arc[];
}

/**
 * Lay the arcs over the units. `titles` is every scene title by manuscript
 * index (archived ones included): an arc anchored on an archived scene starts
 * at the next counted unit, unless another arc starts there or in between: then
 * all its chapters are archived and it reads as planned. Arcs sort by where they
 * start, not by config order; of two arcs anchored in the same unit, the earlier
 * config entry keeps it.
 */
export function arcRanges(units: readonly ReleaseUnit[], titles: readonly string[], arcs: readonly Arc[]): ArcLayout {
  const planned: Arc[] = [];
  const missing: Arc[] = [];
  const indexOf = positions(titles.map((title) => ({ title })));
  /** The unit holding the scene (`own`), else the first unit after it. */
  const startOf = (sceneIndex: number): { start: number; own: boolean } | null => {
    for (let u = 0; u < units.length; u++) {
      const ix = units[u].indices;
      if (ix.includes(sceneIndex)) return { start: u, own: true };
      if (ix[0] > sceneIndex) return { start: u, own: false };
    }
    return null;
  };
  const found: { arc: Arc; at: number; start: number; own: boolean }[] = [];
  const unplaced = new Set<Arc>();
  for (const arc of arcs) {
    const at = arc.firstScene ? indexOf.get(arc.firstScene) : undefined;
    if (arc.firstScene && at === undefined) {
      missing.push(arc);
      continue;
    }
    const place = at === undefined ? null : startOf(at);
    if (at === undefined || !place) unplaced.add(arc);
    else found.push({ arc, at, ...place });
  }
  // Who gets a unit several arcs lead to: one anchored in it (config order),
  // else the one anchored closest before it.
  found.sort((a, b) => Number(b.own) - Number(a.own) || (a.own ? 0 : b.at - a.at));
  const anchored: { arc: Arc; start: number }[] = [];
  const taken = new Set<number>();
  for (const { arc, start } of found) {
    if (taken.has(start)) {
      unplaced.add(arc);
      continue;
    }
    taken.add(start);
    anchored.push({ arc, start });
  }
  planned.push(...arcs.filter((a) => unplaced.has(a)));
  anchored.sort((a, b) => a.start - b.start);

  const groups: ArcGroup[] = [];
  const firstStart = anchored.length > 0 ? anchored[0].start : units.length;
  if (firstStart > 0) groups.push({ arc: null, start: 0, end: firstStart });
  anchored.forEach((a, i) => {
    const end = i + 1 < anchored.length ? anchored[i + 1].start : units.length;
    groups.push({ arc: a.arc, start: a.start, end });
  });
  return { groups, planned, missing };
}

export type ArcState = "planned" | "current" | "complete";

/**
 * A group's state: complete once every unit is posted and a later group has
 * units (the last arc of an ongoing serial is never "complete" just because
 * the writer is caught up), or every unit is posted and the serial is complete.
 * Current: readers are in it (some of it is posted), or it's where they pick
 * up next (nothing posted yet, but everything before it is). An arc readers
 * haven't reached is planned, even when its chapters are written.
 */
export function arcState(
  group: ArcGroup,
  layout: ArcLayout,
  postedByUnit: readonly boolean[],
  serialComplete: boolean
): ArcState {
  if (group.end <= group.start) return "planned";
  let all = true;
  let any = false;
  for (let u = group.start; u < group.end; u++) {
    if (postedByUnit[u]) any = true;
    else all = false;
  }
  if (!any) {
    for (let u = 0; u < group.start; u++) if (!postedByUnit[u]) return "planned";
    return "current";
  }
  if (!all) return "current";
  const later = layout.groups.some((g) => g.start >= group.end && g.end > g.start);
  return later || serialComplete ? "complete" : "current";
}
