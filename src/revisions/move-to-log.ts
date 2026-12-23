/**
 * "Move to log" on a to-do marker (#83): the marker leaves the scene's prose
 * and stays in the revision log as an applied entry, like a decision ticked
 * off. Shared by Revise → Revision log and Write's Revision panel.
 *
 * Order matters. The log is written FIRST, so a failed scene write can never
 * lose the note. The scene is then rewritten inside `vault.process`, finding
 * the marker in the freshly read text (`removeMarker`): if it moved, changed,
 * or has an identical twin to confuse it with, the scene is left alone and
 * the log entry is taken back out. The open editor is flushed before and told
 * after, the same hand-off search-and-replace uses: a clean editor reloads,
 * one typed into meanwhile raises the conflict banner.
 */

import { App, Notice, TFile } from "obsidian";
import { t } from "../i18n";
import { detectEol, toLf, withEol } from "../lib/line-endings";
import { splitFrontmatter } from "../lib/frontmatter";
import { tryFileOp } from "../lib/notify";
import { GapHit, removeMarker } from "../lib/placeholders";
import type { Project } from "../projects/types";
import { removeDecision, resolvedMarkerEntry, upsertDecision } from "./decisions";
import { persistRevisions } from "./revisions";
import { newRevisionId } from "./types";

export interface MoveToLogHooks {
  /** Save the open scene's unsaved editor text, so the write sees it. */
  flush: () => Promise<void>;
  /** The scene file changed on disk: let an editor showing it catch up. */
  changed: (path: string) => void;
  /** Mark a path as this surface's own write, before writing it. */
  markWrite?: (path: string) => void;
  /** The scene is about to change on purpose: an editor showing it must take the
   *  change, not write its own text back over it as a sync echo (#28). */
  beforeWrite?: (path: string) => void;
}

/** Move one marker from `scene` into the log. Resolves true when it moved. */
export async function moveMarkerToLog(
  app: App,
  project: Project,
  scene: { title: string; path: string },
  hit: GapHit,
  hooks: MoveToLogHooks
): Promise<boolean> {
  const file = app.vault.getAbstractFileByPath(scene.path);
  if (!(file instanceof TFile)) {
    new Notice(t("todo.moveToLog.moved"));
    return false;
  }
  await hooks.flush();

  const entry = resolvedMarkerEntry(hit.token, scene.title, newRevisionId(), new Date().toISOString());
  const logRevisions = async (transform: Parameters<typeof persistRevisions>[2]): Promise<boolean> => {
    hooks.markWrite?.(project.vaultPath);
    const ok = await tryFileOp(async () => {
      await persistRevisions(app, project, transform);
      return true;
    }, t("revision.saveFailed"));
    return ok === true;
  };
  if (!(await logRevisions((cur) => upsertDecision(cur, entry)))) return false;

  let removed = false;
  hooks.beforeWrite?.(scene.path);
  const wrote = await tryFileOp(
    () =>
      app.vault.process(file, (cur) => {
        const { frontmatter, body } = splitFrontmatter(cur);
        const next = removeMarker(toLf(body), hit.from, hit.token);
        if (next === null) return cur;
        removed = true;
        return frontmatter + withEol(next, detectEol(body));
      }),
    t("todo.moveToLog.failed")
  );
  if (!removed) {
    await logRevisions((cur) => removeDecision(cur, entry.id));
    // A failed write already said so (tryFileOp); otherwise the marker moved.
    if (wrote !== null) new Notice(t("todo.moveToLog.moved"));
    return false;
  }
  hooks.changed(scene.path);
  new Notice(t("todo.moveToLog.done"));
  return true;
}
