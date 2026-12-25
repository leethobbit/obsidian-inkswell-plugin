/**
 * Pure Kanban-grouping logic (no Obsidian imports — unit-testable).
 *
 * Two column models:
 * - `buildColumns` — flat per-scene fields (status, POV): one column per
 *   distinct value; a drop sets that field to the column's `key` ("" clears).
 * - `buildOutlineColumns` — the structural axes (act, chapter): columns come
 *   from the outline tree (the authoritative Act › Chapter › Scene model), so
 *   every configured act/chapter appears — INCLUDING empty ones — in outline
 *   order, and a drop is an outline move (the panel routes it through
 *   moveScene/applyOutline so the Tree, Grid, and manuscript order all agree).
 */

import { linkTarget } from "../codex/codex";
import { MessageKey, t } from "../i18n";
import { SceneStatus, StatusDef, sceneStatuses } from "../scenes/scene-meta";
import { OutlineTree, readingBlocks, topLevel } from "./outline";

export type GroupField = "status" | "act" | "chapter" | "pov";

export interface BoardItem {
  title: string;
  path: string;
  status?: SceneStatus;
  act?: string;
  chapter?: string;
  pov?: string;
  synopsis?: string;
  color?: string;
  /** Archived: the card stays, dimmed; the column count leaves it out (#83). */
  inactive?: boolean;
}

export interface BoardColumn {
  /** Drop target: the field value for flat groupings, the act/chapter ID for
   *  structural groupings ("" = the None column, which clears/unassigns). */
  key: string;
  label: string;
  /** Muted context line under the label (e.g. a chapter column's act). */
  sub?: string;
  items: BoardItem[];
}

const NONE_LABEL: Record<GroupField, MessageKey> = {
  status: "board.none.status",
  act: "board.none.act",
  chapter: "board.none.chapter",
  pov: "board.none.pov",
};

export function buildColumns(
  items: BoardItem[],
  field: "status" | "pov",
  /** Effective statuses (`sceneStatuses(override)`); shipped by default. */
  statuses: readonly StatusDef[] = sceneStatuses()
): BoardColumn[] {
  const none: BoardColumn = {
    key: "",
    label: t(NONE_LABEL[field]),
    items: [],
  };

  if (field === "status") {
    // Visible statuses in the writer's order; a HIDDEN status still gets a
    // column when scenes carry it (their data is never orphaned), after the rest.
    const visible = statuses.filter((s) => !s.hidden);
    const hidden = statuses.filter((s) => s.hidden);
    const cols: BoardColumn[] = visible.map((s) => ({ key: s.id, label: s.label, items: [] }));
    const byKey = new Map(cols.map((c) => [c.key, c]));
    const hiddenCols = new Map<string, BoardColumn>();
    for (const it of items) {
      let col = it.status ? byKey.get(it.status) : undefined;
      if (!col && it.status) {
        const def = hidden.find((s) => s.id === it.status);
        if (def) {
          col = hiddenCols.get(def.id);
          if (!col) {
            col = { key: def.id, label: t("board.column.hidden", { label: def.label }), items: [] };
            hiddenCols.set(def.id, col);
          }
        }
      }
      (col ?? none).items.push(it);
    }
    return [...cols, ...hiddenCols.values(), none];
  }

  const get = (it: BoardItem) => it.pov;
  // Order columns by first appearance in manuscript (scene) order, NOT
  // alphabetically — `items` arrives in scene order and a Set preserves
  // insertion order, so the distinct values are already in reading order.
  const values = Array.from(
    new Set(items.map(get).filter((v): v is string => !!v))
  );
  // Display the clean name (e.g. "Anna" not "[[Anna]]") while keeping the raw
  // value as the key so drag-drop writes back exactly what's already stored.
  const cols: BoardColumn[] = values.map((v) => ({ key: v, label: linkTarget(v), items: [] }));
  const byKey = new Map(cols.map((c) => [c.key, c]));
  for (const it of items) {
    const v = get(it);
    ((v && byKey.get(v)) || none).items.push(it);
  }
  return [...cols, none];
}

/**
 * Structural columns (act/chapter grouping) derived from the outline tree —
 * the same model the Tree and Grid render, so the three views can't disagree.
 * Every act/chapter appears in outline order, including empty ones (they're
 * planning targets, not noise). Column keys are stable act/chapter IDs; the
 * trailing None column ("" key) holds unassigned scenes (and, for acts, the
 * scenes of act-less chapters).
 */
export function buildOutlineColumns(
  tree: OutlineTree,
  field: "act" | "chapter",
  items: BoardItem[]
): BoardColumn[] {
  const byPath = new Map(items.map((it) => [it.path, it] as const));
  const cards = (scenes: { path: string | null }[]): BoardItem[] =>
    scenes.flatMap((s) => {
      const it = s.path ? byPath.get(s.path) : undefined;
      return it ? [it] : [];
    });

  const cols: BoardColumn[] = [];
  if (field === "chapter") {
    for (const part of topLevel(tree)) {
      const sub = part.kind === "act" ? { sub: part.act.title } : {};
      for (const c of part.kind === "act" ? part.act.chapters : part.chapters) {
        cols.push({ key: c.id, label: c.title, ...sub, items: cards(c.scenes) });
      }
    }
    cols.push({ key: "", label: t(NONE_LABEL.chapter), items: cards(tree.unassignedScenes) });
    return cols;
  }

  for (const a of tree.acts) {
    cols.push({ key: a.id, label: a.title, items: cards(a.chapters.flatMap((c) => c.scenes)) });
  }
  cols.push({
    key: "",
    label: t(NONE_LABEL.act),
    items: cards([...tree.looseChapters.flatMap((c) => c.scenes), ...tree.unassignedScenes]),
  });
  return cols;
}

/** Where a card dropped on an act column lands. */
export type ActDropResolution =
  | { kind: "move"; chapterId: string }
  | { kind: "empty-act" }
  | { kind: "noop" };

/**
 * An act is a container of chapters, so "move scene to act B" needs a chapter.
 * Pick the act boundary nearest the scene's current position: moving to a
 * LATER act lands in its first chapter, to an EARLIER act in its last — the
 * scene stays adjacent to where it came from. An act with no chapters can't
 * take a scene (`empty-act`); dropping on the act it's already in is a noop.
 */
export function resolveActDrop(
  tree: OutlineTree,
  sceneTitle: string,
  targetActId: string
): ActDropResolution {
  const target = tree.acts.find((a) => a.id === targetActId);
  if (!target) return { kind: "noop" };
  if (target.chapters.length === 0) return { kind: "empty-act" };

  // Whichever reads first: the scene (act-less and unassigned ones included),
  // or the act.
  const isIt = (s: { title: string }) => s.title === sceneTitle;
  if (target.chapters.some((c) => c.scenes.some(isIt))) return { kind: "noop" };
  const first = readingBlocks(tree).find((b) =>
    b.kind === "scene" ? isIt(b.scene) : b.act === target || b.chapter.scenes.some(isIt)
  );
  const isBefore = first !== undefined && !(first.kind === "chapter" && first.act === target);
  const chapter = isBefore ? target.chapters[0] : target.chapters[target.chapters.length - 1];
  return { kind: "move", chapterId: chapter.id };
}
