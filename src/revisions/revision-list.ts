/**
 * Pure planning for redrawing the Revision log's group list in place (Write's
 * side panel and the sidebar companion). A long book's list is hundreds of
 * groups, and drawing it again from nothing on every scene switch and save
 * cost ~100 ms on a 1,500-chapter serial. Instead the panel keeps each group's
 * element while its signature is unchanged, draws only the groups that
 * changed, and moves elements only where the order needs it. A scene switch
 * then redraws two groups (the old and the new "this scene"); a save that
 * leaves the markers as they were redraws none.
 *
 * No Obsidian or DOM imports: the panel applies these plans to its elements.
 */

import type { RevisionGroup } from "./revision-work";

/**
 * Everything a group's element shows or acts on. Equal signatures ⇒ the drawn
 * element is still right, rows and buttons included: a marker row jumps to and
 * moves `from`/`to`/`token`, a decision row edits and ticks its whole
 * decision, so each one is in here verbatim.
 */
export function groupSignature(g: RevisionGroup): string {
  return JSON.stringify([g.key, g.title, g.path, g.isCurrent, g.todos, g.decisions]);
}

/**
 * The book as the drawn rows rely on it: rows keep the project they were drawn
 * with (a decision's edit modal lists its scenes as anchors; writes resolve the
 * index by its path). While this is unchanged, an older copy of the project is
 * as good as the newest; when it changes, the list is drawn afresh.
 */
export function bookSignature(project: {
  vaultPath: string;
  scenes: readonly { title: string; path: string | null }[];
}): string {
  return JSON.stringify([project.vaultPath, project.scenes.map((s) => [s.title, s.path])]);
}

/**
 * Keys that tell every group apart, in order. A group's key is its scene path,
 * and an index that lists a scene twice (hand-edited YAML) gives two groups the
 * same one: the repeats get a NUL and their count appended (2, 3, …).
 */
export function uniqueKeys(keys: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return keys.map((key) => {
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n === 1 ? key : `${key}\u0000${n}`;
  });
}

export interface KeyedSignature {
  key: string;
  sig: string;
}

export interface GroupPlan {
  /** Groups whose drawn element stays as it is. */
  keep: Set<string>;
  /** Groups to draw anew, in list order: new ones and ones that changed. */
  draw: string[];
}

/** Which drawn groups survive, and which must be drawn (again). */
export function planGroups(
  drawn: ReadonlyMap<string, string>,
  next: readonly KeyedSignature[]
): GroupPlan {
  const keep = new Set<string>();
  const draw: string[] = [];
  for (const { key, sig } of next) {
    if (drawn.get(key) === sig) keep.add(key);
    else draw.push(key);
  }
  return { keep, draw };
}

export interface Placement {
  key: string;
  /** Insert before this key's element; null = at the end. */
  before: string | null;
}

/**
 * The moves that turn the elements' current order into `desired`, few when
 * little changed: walk `desired` against what's on screen, and move a key only
 * when it isn't already the next one. `onScreen` lists exactly the keys of
 * `desired`, in their current DOM order. Applying the placements in order
 * (`insertBefore(el(key), before === null ? null : el(before))`) gives
 * `desired`.
 */
export function placements(onScreen: readonly string[], desired: readonly string[]): Placement[] {
  const list = [...onScreen];
  const out: Placement[] = [];
  let cursor = 0;
  for (const key of desired) {
    if (list[cursor] === key) {
      cursor++;
      continue;
    }
    // Everything before the cursor is already placed, so the key sits after it.
    const from = list.indexOf(key, cursor);
    if (from >= 0) list.splice(from, 1);
    list.splice(cursor, 0, key);
    cursor++;
    out.push({ key, before: list[cursor] ?? null });
  }
  return out;
}
