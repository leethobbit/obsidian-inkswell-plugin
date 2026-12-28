/**
 * Outline edits as operations (pure, Obsidian-free, unit-tested).
 *
 * A panel's tree can be stale: the host defers re-rendering while a field in
 * the body has focus, so a tree built at render time misses another device's
 * changes for as long as the writer types — and writing it back undid them
 * (data-safety #43). So an edit is an operation keyed by stable ids/titles,
 * applied to the outline as the vault has it NOW (`currentOutline`).
 *
 * Our own recent edits may not be in that outline yet (the metadata cache
 * re-indexes after each write), so the operations committed are kept (one
 * queue for every surface, `outline-writer.ts`) and replayed first
 * ({@link replayPending}); one that no longer changes anything has landed and
 * is dropped. Every operation is idempotent for that
 * reason: applied to a tree that already has its effect, it returns an equal
 * tree (and returns the tree itself when its target is gone).
 */

import {
  ActNode,
  ChapterNode,
  OutlineTree,
  dissolveChapter,
  moveAct,
  moveChapter,
  moveChapterOutside,
  moveScene,
  scenesOfAct,
  scenesOfChapter,
  serializeOutline,
} from "./outline";

export interface OutlineOp {
  (tree: OutlineTree): OutlineTree;
  /** For an operation that moves scenes: their titles, given the tree it's
   *  applied to. A serial's arcs need to know (`settleArcs`). */
  moved?: (tree: OutlineTree) => string[];
}

const moving = (op: OutlineOp, moved: (tree: OutlineTree) => string[]): OutlineOp => Object.assign(op, { moved });

function allChapters(tree: OutlineTree): ChapterNode[] {
  return [...tree.acts.flatMap((a) => a.chapters), ...tree.looseChapters];
}

/** What a tree persists: exactly what would be written, manuscript order
 *  included. (A position that can't be written, like an empty chapter's between
 *  two unassigned scenes, must not count, or its edit would never look landed.) */
function signature(tree: OutlineTree): string {
  const w = serializeOutline(tree);
  return JSON.stringify([w.acts, w.chapters, w.order, [...w.sceneChapter], [...w.sceneAct]]);
}

/** Whether two trees would write the same outline. */
export function sameOutline(a: OutlineTree, b: OutlineTree): boolean {
  return a === b || signature(a) === signature(b);
}

/**
 * Apply the still-pending operations to the current outline, in order. Returns
 * the tree to edit next and the operations that still changed something (the
 * rest have landed, or their target is gone).
 */
export function replayPending(
  current: OutlineTree,
  pending: readonly OutlineOp[]
): { base: OutlineTree; pending: OutlineOp[] } {
  let base = current;
  const kept: OutlineOp[] = [];
  for (const op of pending) {
    const next = op(base);
    if (sameOutline(next, base)) continue;
    kept.push(op);
    base = next;
  }
  return { base, pending: kept };
}

/** Move a scene into a chapter (null = unassigned), before/after an anchor scene or last. */
export function opMoveScene(title: string, chapterId: string | null, anchor: string | null = null, after = false): OutlineOp {
  return moving(
    (tree) => moveScene(tree, title, chapterId, anchor, after),
    () => [title]
  );
}

/** Move a chapter into an act (null = no act), before/after an anchor chapter;
 *  without one, last in the act, or (null) out of its act without moving it. */
export function opMoveChapter(id: string, actId: string | null, anchor: string | null = null, after = false): OutlineOp {
  return moving(
    (tree) => moveChapter(tree, id, actId, anchor, after),
    (tree) => scenesOfChapter(tree, id)
  );
}

/** Put a chapter outside the acts, before the act `beforeActId` or (null) after every chapter. */
export function opMoveChapterOutside(id: string, beforeActId: string | null): OutlineOp {
  return moving(
    (tree) => moveChapterOutside(tree, id, beforeActId),
    (tree) => scenesOfChapter(tree, id)
  );
}

/** Move an act before (or after) an anchor act, or last. */
export function opMoveAct(id: string, anchor: string | null = null, after = false): OutlineOp {
  return moving(
    (tree) => moveAct(tree, id, anchor, after),
    (tree) => scenesOfAct(tree, id)
  );
}

/**
 * Take an edit back: the outline it was applied to, but only while the outline
 * is still exactly what the edit made of it. Anything changed since (here or by
 * sync) stays, and this does nothing.
 */
export function opRestore(before: OutlineTree, after: OutlineTree, moved?: OutlineOp["moved"]): OutlineOp {
  const op: OutlineOp = (tree) => (sameOutline(tree, after) ? before : tree);
  return moved ? moving(op, moved) : op;
}

function mapChapter(tree: OutlineTree, id: string, fn: (c: ChapterNode) => ChapterNode): OutlineTree {
  if (!allChapters(tree).some((c) => c.id === id)) return tree;
  const map = (c: ChapterNode) => (c.id === id ? fn(c) : c);
  return {
    ...tree,
    acts: tree.acts.map((a) => ({ ...a, chapters: a.chapters.map(map) })),
    looseChapters: tree.looseChapters.map(map),
  };
}

/** Set (or, with 0, clear) a chapter's word target. */
export function opSetChapterTarget(id: string, words: number): OutlineOp {
  return (tree) =>
    mapChapter(tree, id, (c) => {
      const next = { ...c };
      if (words > 0) next.targetWords = words;
      else delete next.targetWords;
      return next;
    });
}

export function opRenameChapter(id: string, title: string): OutlineOp {
  return (tree) => mapChapter(tree, id, (c) => ({ ...c, title }));
}

export function opRenameAct(id: string, title: string): OutlineOp {
  return (tree) =>
    tree.acts.some((a) => a.id === id)
      ? { ...tree, acts: tree.acts.map((a) => (a.id === id ? { ...a, title } : a)) }
      : tree;
}

/** Add a new (empty) act at the end, once. */
export function opAddAct(node: ActNode): OutlineOp {
  return (tree) => (tree.acts.some((a) => a.id === node.id) ? tree : { ...tree, acts: [...tree.acts, node] });
}

/** Add a new (empty) chapter at the end of an act, or outside the acts after
 *  every other chapter (also when the act is gone by now), once. */
export function opAddChapter(node: ChapterNode, actId: string | null): OutlineOp {
  return (tree) => {
    if (allChapters(tree).some((c) => c.id === node.id)) return tree;
    if (actId === null || !tree.acts.some((a) => a.id === actId)) {
      return { ...tree, looseChapters: [...tree.looseChapters, node] };
    }
    return { ...tree, acts: tree.acts.map((a) => (a.id === actId ? { ...a, chapters: [...a.chapters, node] } : a)) };
  };
}

/** Drop a chapter; the scenes it has NOW become unassigned, where they are. */
export function opDeleteChapter(id: string): OutlineOp {
  return (tree) => dissolveChapter(tree, id);
}

/** Drop an act; the chapters it has NOW lose their act and stay where they are. */
export function opDeleteAct(id: string): OutlineOp {
  return (tree) => {
    const act = tree.acts.find((a) => a.id === id);
    if (!act) return tree;
    return {
      ...tree,
      acts: tree.acts.filter((a) => a.id !== id),
      looseChapters: [...tree.looseChapters, ...act.chapters],
    };
  };
}
