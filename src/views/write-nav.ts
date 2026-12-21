/**
 * Write's scene navigator as data: which rows and chapter headers it shows, in
 * manuscript order. Pure (no Obsidian), so the grouping is testable, and the
 * panel can tell from {@link navSignature} whether a store refresh changed
 * anything the list shows. Every save refreshes the store; rebuilding the list
 * each time cost a 1,500-chapter serial ~150 ms of layout per refresh and per
 * scene switch.
 */

import { chapterRuns } from "../outliner/outline";
import type { StructureGroup } from "../outliner/structure";
import type { SceneStatus } from "../scenes/scene-meta";

/**
 * One scene as the navigator shows it. Anything a row draws must come from a
 * field here (or from {@link navSignature}'s `extra`): the panel redraws the
 * list only when the signature changes, so a value read straight from the
 * vault while drawing would go stale on the next save.
 */
export interface NavScene {
  path: string | null;
  title: string;
  inactive: boolean;
  /** False when the scene's note is missing: the row has no status and no menu. */
  hasFile: boolean;
  status?: SceneStatus;
  chapter?: string;
}

export type NavItem =
  /** A scene row. `chapterLabel` is set when the row stands in for a one-scene chapter. */
  | { kind: "scene"; scene: number; chapterLabel?: string }
  /**
   * A collapsible chapter header. `key` is the run's first scene title (collapse
   * state is per run, so folding one "Alice" doesn't fold every chapter named
   * Alice); `members` are the run's scene indices, listed after the header
   * unless it is collapsed.
   */
  | { kind: "head"; key: string; title: string; collapsed: boolean; members: number[] };

/**
 * The navigator's rows: scenes grouped by the outline's chapter runs (#58: two
 * same-named chapters side by side stay two groups). Chapterless scenes stand
 * alone; a one-scene chapter is a single row carrying the chapter name (#40).
 */
export function navItems(
  scenes: readonly NavScene[],
  chapters: StructureGroup[] | undefined,
  collapsed: ReadonlySet<string>
): NavItem[] {
  const { runs } = chapterRuns(
    scenes.map((s) => ({ title: s.title, chapter: s.hasFile ? s.chapter : undefined })),
    chapters
  );
  const runAt = new Map(runs.map((r) => [r.indices[0], r] as const));
  const items: NavItem[] = [];
  for (let i = 0; i < scenes.length; i++) {
    const run = runAt.get(i);
    if (!run) {
      items.push({ kind: "scene", scene: i });
      continue;
    }
    const members = run.indices;
    i = members[members.length - 1];
    if (members.length === 1) {
      items.push({ kind: "scene", scene: members[0], chapterLabel: run.title });
      continue;
    }
    const key = scenes[members[0]].title;
    const isCollapsed = collapsed.has(key);
    items.push({ kind: "head", key, title: run.title, collapsed: isCollapsed, members: [...members] });
    if (!isCollapsed) for (const m of members) items.push({ kind: "scene", scene: m });
  }
  return items;
}

/**
 * Everything the navigator draws, as one string: equal signatures mean the
 * drawn list is still right and only the highlight may need moving. `extra`
 * carries panel state the rows depend on (the stream's page).
 */
export function navSignature(scenes: readonly NavScene[], items: readonly NavItem[], extra = ""): string {
  return JSON.stringify([scenes, items, extra]);
}
