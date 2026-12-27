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
import { persistOutline, persistUnitMove } from "../projects/index-writer";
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

/**
 * `mark` (when given) records each path as a self-write right before it's
 * written, so the host view can soft-refresh the structure panel in place
 * instead of tearing down the whole body — which resets scroll to the top on
 * every drag, the "move a scene, scroll back down, repeat" jank.
 *
 * `project` and `tree` must be current (`store.getProject` + `currentOutline`
 * at the moment of the edit, the edit applied to that): the scene strings and
 * the acts/chapters arrays are written as this tree has them. `moved` names the
 * scenes this edit moves (`[]` = none), so a serial's arcs can stay where they
 * are (`settleArcs`). Resolves `false` when the write failed (the writer
 * was told).
 */
export async function applyOutline(
  app: App,
  indexFile: TFile,
  project: Project,
  tree: OutlineTree,
  moved: readonly string[],
  mark: (path: string) => void = () => {}
): Promise<boolean> {
  const { order, sceneChapter, sceneAct, acts, chapters } = serializeOutline(tree);
  const facts = sceneFacts(app, project); // as they are before step 1
  const done = await tryFileOp(async () => {
    // 1. Denormalize scene strings — only for scenes whose value actually changed
    //    (empty string clears the key). Avoids rewriting every scene on each edit.
    for (const s of project.scenes) {
      if (!s.path) continue;
      const f = app.vault.getAbstractFileByPath(s.path);
      if (!(f instanceof TFile)) continue;
      const cur = readSceneMeta(app, f);
      const wantChapter = sceneChapter.get(s.title) ?? "";
      const wantAct = sceneAct.get(s.title) ?? "";
      const patch: Partial<SceneMeta> = {};
      if ((cur.chapter ?? "") !== wantChapter) patch.chapter = wantChapter;
      if ((cur.act ?? "") !== wantAct) patch.act = wantAct;
      if (Object.keys(patch).length > 0) {
        mark(f.path);
        await writeSceneMeta(app, f, patch);
      }
    }
    // 2. Reorder the manuscript + persist the config arrays in ONE index write.
    //    The order is rebased onto the CURRENT scene list inside the write, so a
    //    drag applied from a stale tree can't drop a concurrently-created scene.
    mark(indexFile.path);
    await persistOutline(app, indexFile, { order, acts, chapters }, { moved, facts, sceneChapter });
    return true;
  }, t("outline.updateFailed"));
  return done === true;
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
