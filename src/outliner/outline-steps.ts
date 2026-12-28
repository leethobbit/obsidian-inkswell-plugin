/**
 * "Move up" / "Move down" on the outline, one place at a time: what a row's menu
 * has where dragging doesn't work (touch), and for the keyboard. Pure, no
 * Obsidian import. The steps follow the outline as it's drawn (`topLevel`), and
 * each is an ordinary outline edit; null = nowhere to go.
 */

import { ActNode, ChapterNode, OutlineTree, topLevel } from "./outline";
import { OutlineOp, opMoveChapter, opMoveScene } from "./outline-ops";

/** Past the next scene in its chapter; at the chapter's edge, into the chapter
 *  next to it. A scene without a chapter moves among the others like it. */
export function stepScene(tree: OutlineTree, title: string, down: boolean): OutlineOp | null {
  const chapters = topLevel(tree).flatMap((p) => (p.kind === "act" ? p.act.chapters : p.chapters));
  const at = chapters.findIndex((c) => c.scenes.some((s) => s.title === title));
  const own = at < 0 ? null : chapters[at];
  const scenes = own ? own.scenes : tree.unassignedScenes;
  const i = scenes.findIndex((s) => s.title === title);
  if (i < 0) return null;
  const beside = scenes[down ? i + 1 : i - 1];
  if (beside) return opMoveScene(title, own?.id ?? null, beside.title, down);
  const next = own ? chapters[down ? at + 1 : at - 1] : undefined;
  if (!next) return null;
  return opMoveScene(title, next.id, down ? next.scenes[0]?.title ?? null : null);
}

/** Past the next chapter in its act (or outside the acts); at the edge, into
 *  the act, or the chapters outside the acts, next to it. */
export function stepChapter(tree: OutlineTree, id: string, down: boolean): OutlineOp | null {
  const groups: { act: ActNode | null; chapters: ChapterNode[] }[] = topLevel(tree).map((p) =>
    p.kind === "act" ? { act: p.act, chapters: p.act.chapters } : { act: null, chapters: p.chapters }
  );
  const at = groups.findIndex((g) => g.chapters.some((c) => c.id === id));
  if (at < 0) return null;
  const { act, chapters } = groups[at];
  const i = chapters.findIndex((c) => c.id === id);
  const beside = chapters[down ? i + 1 : i - 1];
  if (beside) return opMoveChapter(id, act?.id ?? null, beside.id, down);
  const next = groups[down ? at + 1 : at - 1];
  if (!next) return null;
  const edge = down ? next.chapters[0] : next.chapters[next.chapters.length - 1];
  return opMoveChapter(id, next.act?.id ?? null, edge?.id ?? null, !down);
}
