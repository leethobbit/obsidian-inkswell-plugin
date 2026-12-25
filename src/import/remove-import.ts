/**
 * Remove this import (docs/plans/2026-12-docx-import.md D10, decision 8):
 * take an imported book back out, keeping everything the writer did since.
 *
 * - Offered only on a book whose index has `inkswell.imported`.
 * - Takes the index note, the scenes it lists, the files in `<book>/Images/`
 *   and `Import notes.md`, through `fileManager.trashFile` (the writer's
 *   "Deleted files" preference).
 * - A scene (or image, or Import notes) modified after `imported.at` (2-minute
 *   slack) is EDITED: listed unticked, kept unless ticked. Sync can bump an
 *   mtime, which errs toward keeping. A scene the writer added to the index
 *   later counts as edited too, also when the note is OLDER than the import
 *   (`imported.started`): moving a note keeps its mtime.
 * - A note the index doesn't list (a compiled manuscript, the plan note,
 *   snapshots, another draft's files) is the writer's: never touched, never
 *   offered.
 * - The book folder (and the scene and Images folders) go only if empty.
 *
 * The keep/trash rule is the generic one in `src/lib/owned-removal.ts`.
 */

import { App, TFile, TFolder, normalizePath } from "obsidian";
import { parseNote } from "../lib/frontmatter";
import { OwnedRemovalPlan, planOwnedRemoval } from "../lib/owned-removal";
import { OwnedRemovalResult, executeOwnedRemoval, presentFiles, walkFolder } from "../lib/owned-removal-io";
import { parseDraft } from "../projects/draft-serialization";
import { isMultiScene } from "../projects/types";
import { EDIT_SLACK_MS, ImportedInfo, parseImported, parseImportedAt } from "./imported";
import { IMAGES_FOLDER, IMPORT_NOTES_NAME } from "./plan-paths";

export interface RemoveImportPlan extends OwnedRemovalPlan {
  indexPath: string;
  imported: ImportedInfo;
}

/** Whether a book's index data carries the import mark (Remove is offered only then). */
export function canRemoveImport(inkswell: { imported?: unknown } | null | undefined): boolean {
  return parseImported(inkswell?.imported) !== null;
}

/** The scene folder's vault path, as the store resolves it (`ProjectStore.resolveSceneFolder`). */
function sceneFolderOf(index: TFile, sceneFolder: string): string {
  const base = index.parent && !index.parent.isRoot() ? index.parent.path : "";
  const rel = (sceneFolder || "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (!rel) return base;
  return normalizePath(base ? `${base}/${rel}` : rel);
}

const join = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);

/**
 * What Remove would take, read from the index note as it is NOW (not a
 * panel's snapshot). Null when the note isn't an imported book. Files other
 * books use (`inUse`) are theirs, whatever this index lists.
 */
export async function planRemoveImport(
  app: App,
  index: TFile,
  inUse: ReadonlySet<string> = new Set()
): Promise<RemoveImportPlan | null> {
  const { data } = parseNote(await app.vault.read(index));
  const inkswell = data["inkswell"];
  const imported = parseImported(inkswell && typeof inkswell === "object" ? (inkswell as Record<string, unknown>)["imported"] : undefined);
  const from = imported ? parseImportedAt(imported.started) : null;
  const since = imported ? parseImportedAt(imported.at) : null;
  if (!imported || from === null || since === null) return null;

  const root = index.parent && !index.parent.isRoot() ? index.parent.path : "";
  const owned = new Set<string>([index.path]);
  const draft = parseDraft(data["longform"], index.basename);
  const outside: TFile[] = [];
  if (draft && isMultiScene(draft)) {
    const folder = sceneFolderOf(index, draft.sceneFolder);
    for (const scene of draft.scenes) {
      const f = app.vault.getAbstractFileByPath(normalizePath(join(folder, `${scene.title}.md`)));
      if (!(f instanceof TFile)) continue;
      owned.add(f.path);
      if (root && !f.path.startsWith(root + "/")) outside.push(f);
    }
  }
  const images = app.vault.getAbstractFileByPath(join(root, IMAGES_FOLDER));
  if (images instanceof TFolder) for (const f of walkFolder(images).files) owned.add(f.path);
  const notes = app.vault.getAbstractFileByPath(join(root, `${IMPORT_NOTES_NAME}.md`));
  if (notes instanceof TFile) owned.add(notes.path);

  for (const path of inUse) owned.delete(path);

  // Every file in the book folder is looked at, so the writer's own notes are
  // known to be there (and keep their folders). A book at the vault root
  // only considers what it owns.
  const top = root ? app.vault.getAbstractFileByPath(root) : null;
  const present = top instanceof TFolder ? walkFolder(top) : { files: [] as TFile[], folders: [] as string[] };
  const files = top instanceof TFolder ? [...present.files, ...outside] : [...owned].map((p) => app.vault.getAbstractFileByPath(p)).filter((f): f is TFile => f instanceof TFile);

  const plan = planOwnedRemoval({
    root,
    owned,
    files: await presentFiles(app, files, owned),
    folders: present.folders,
    from,
    since,
    slackMs: EDIT_SLACK_MS,
    always: new Set([index.path]),
  });
  return { ...plan, indexPath: index.path, imported };
}

export interface RemoveImportDeps {
  app: App;
  /** Hold the store's refreshes; returns the release (`ProjectStore.holdRefresh`). */
  holdRefresh: () => () => void;
}

/**
 * Carry out a Remove plan: untouched files and the `ticked` edited ones go to
 * the trash; the rest stays. A file that became edited after the plan was
 * made is kept too. Never throws (failures are listed).
 */
export async function removeImport(
  deps: RemoveImportDeps,
  plan: RemoveImportPlan,
  ticked: ReadonlySet<string> = new Set()
): Promise<OwnedRemovalResult> {
  const release = deps.holdRefresh();
  try {
    return await executeOwnedRemoval(deps.app, plan, { ticked });
  } finally {
    release();
  }
}
