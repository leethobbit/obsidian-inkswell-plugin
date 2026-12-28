/**
 * Write an OutlineTree back to the vault — the one place the derived outputs are
 * materialized. Kept out of index-writer.ts because it also touches scene files
 * (denormalized `act`/`chapter` strings), which that module deliberately never does.
 *
 * One guarded op writes, in order: (1) each scene's `chapter`/`act` string, but
 * only where it changed; (2) the reordered `longform.scenes` plus the acts +
 * chapters config arrays, as ONE index transaction (`persistOutline`, which
 * rebases the order onto the current scene list). Scene bodies are never
 * touched — frontmatter only.
 */

import { App, TFile } from "obsidian";
import { t } from "../i18n";
import { tryFileOp } from "../lib/notify";
import { ArcsChange, persistOutline, persistUnitMove } from "../projects/index-writer";
import { Project } from "../projects/types";
import { SceneMeta, readSceneMeta, writeSceneMeta } from "../scenes/scene-meta";
import type { UnitMove } from "../serial/reorder";
import { OutlineTree, buildOutline, serializeOutline } from "./outline";

/**
 * The outline as the vault has it NOW — scene strings read from the metadata
 * cache at call time. Build write-side moves from this, never from a panel's
 * render-time tree (which the host's editing guard can keep stale).
 */
export function currentOutline(app: App, project: Project): OutlineTree {
  const scenes = project.scenes.map((s) => {
    const f = s.path ? app.vault.getAbstractFileByPath(s.path) : null;
    const m: Partial<SceneMeta> = f instanceof TFile ? readSceneMeta(app, f) : {};
    return { title: s.title, path: s.path, indent: s.indent, chapter: m.chapter, act: m.act };
  });
  return buildOutline(project.inkswell?.acts, project.inkswell?.chapters, scenes);
}

/** What the scene notes say about each scene, by title, read now. */
export function sceneFacts(
  app: App,
  project: Project
): (title: string) => { chapter?: string; act?: string; inactive?: boolean } {
  const facts = new Map(
    project.scenes.map((s) => {
      const f = s.path ? app.vault.getAbstractFileByPath(s.path) : null;
      const m: Partial<SceneMeta> = f instanceof TFile ? readSceneMeta(app, f) : {};
      return [s.title, { chapter: m.chapter, act: m.act, inactive: s.inactive }] as const;
    })
  );
  return (title) => facts.get(title) ?? {};
}

/** What an outline write replaced that the outline itself doesn't hold, for an
 *  exact undo. */
export interface OutlineReceipt {
  /** The `act` this write replaced on scenes the outline has in no act, by title. */
  acts: ReadonlyMap<string, string>;
  /** The serial's arcs before and after. */
  arcs: ArcsChange;
}

/**
 * Write one edit of the outline. Only `OutlineWriter` calls this: `before` must
 * be the outline as it is at the moment of the edit (`store.getProject` +
 * `currentOutline`, plus the edits still pending) and `after` the edit applied
 * to that. The scene strings and the acts/chapters arrays are written as
 * `after` has them.
 *
 * `moved` names the scenes this edit moves (`[]` = none), so a serial's arcs can
 * stay where they are (`settleArcs`). `mark` records each path as a self-write
 * right before it's written, so the host view can soft-refresh the structure
 * panel in place instead of tearing down the whole body — which resets scroll
 * to the top on every drag, the "move a scene, scroll back down, repeat" jank.
 * `onlyChanges`: see `CommitOptions`. `undoing` = the receipt of the edit this
 * one takes back. Resolves null when the write failed (the writer was told).
 */
export async function applyOutline(
  app: App,
  indexFile: TFile,
  project: Project,
  edit: { before: OutlineTree; after: OutlineTree },
  opts: { moved: readonly string[]; mark: (path: string) => void; onlyChanges?: boolean; undoing?: OutlineReceipt }
): Promise<OutlineReceipt | null> {
  const { order, sceneChapter, sceneAct, acts, chapters } = serializeOutline(edit.after);
  const was = serializeOutline(edit.before);
  const { moved, mark, onlyChanges, undoing } = opts;
  const facts = sceneFacts(app, project); // as they are before step 1
  const strayActs = new Map<string, string>();
  return tryFileOp(async () => {
    // 1. Denormalize scene strings — only for scenes whose value actually changed
    //    (empty string clears the key). Avoids rewriting every scene on each edit.
    //    "Changed" by this edit or, unless `onlyChanges`, different in the note:
    //    the cached note alone would miss a string the previous edit just wrote.
    for (const s of project.scenes) {
      if (!s.path) continue;
      const f = app.vault.getAbstractFileByPath(s.path);
      if (!(f instanceof TFile)) continue;
      const cur = readSceneMeta(app, f);
      const wantChapter = sceneChapter.get(s.title) ?? "";
      const wantAct = undoing?.acts.get(s.title) ?? sceneAct.get(s.title) ?? "";
      const oldAct = was.sceneAct.get(s.title) ?? "";
      // A leftover `act` on a scene moved into a chapter would pull that chapter
      // into the act, so what lands in a chapter always follows the outline.
      const follow = !onlyChanges || (moved.includes(s.title) && wantChapter !== "");
      const patch: Partial<SceneMeta> = {};
      if ((was.sceneChapter.get(s.title) ?? "") !== wantChapter || (follow && (cur.chapter ?? "") !== wantChapter)) {
        patch.chapter = wantChapter;
      }
      if (oldAct !== wantAct || (follow && (cur.act ?? "") !== wantAct)) patch.act = wantAct;
      if (Object.keys(patch).length > 0) {
        if (patch.act !== undefined && oldAct === "" && cur.act) strayActs.set(s.title, cur.act);
        mark(f.path);
        await writeSceneMeta(app, f, patch);
      }
    }
    // 2. Reorder the manuscript + persist the config arrays in ONE index write.
    //    The order is rebased onto the CURRENT scene list inside the write, so a
    //    drag applied from a stale tree can't drop a concurrently-created scene.
    mark(indexFile.path);
    const arcs = await persistOutline(app, indexFile, { order, acts, chapters }, { moved, facts, sceneChapter }, undoing?.arcs);
    return { acts: strayActs, arcs };
  }, t("outline.updateFailed"));
}

/**
 * Move a serial's chapter (a release unit) from Runway: one index transaction
 * on the CURRENT outline and arcs (`persistUnitMove`), then, only when a chapter
 * changed act, the `act` string of its own scenes. Unlike {@link applyOutline}
 * no other scene note is written, so strings the Tree would tidy up (an `act`
 * on scenes without a chapter) stay as they are. Resolves `false` when the
 * write failed (the writer was told with `failed`).
 */
export async function moveUnit(
  app: App,
  indexFile: TFile,
  project: Project,
  move: UnitMove,
  failed: string,
  mark: (path: string) => void = () => {}
): Promise<boolean> {
  const done = await tryFileOp(async () => {
    mark(indexFile.path);
    const acts = await persistUnitMove(app, indexFile, move, sceneFacts(app, project));
    for (const [title, act] of acts) {
      const path = project.scenes.find((s) => s.title === title)?.path;
      const f = path ? app.vault.getAbstractFileByPath(path) : null;
      if (!(f instanceof TFile)) continue;
      mark(f.path);
      await writeSceneMeta(app, f, { act });
    }
    return true;
  }, failed);
  return done === true;
}
