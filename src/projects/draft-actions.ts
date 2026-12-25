/**
 * Obsidian I/O for draft management — the wrapper around the pure planner in
 * {@link ./draft-plan}. "New draft" is a *full copy* of an existing draft: the
 * index note is duplicated (carrying its `inkswell` planning data and body along
 * for free), its `longform` block is rewritten for the new draft, and every scene
 * file is copied byte-identically so the original manuscript is never touched —
 * Longform's core invariant.
 */

import { App, Notice, TFile, normalizePath } from "obsidian";
import { remapBookKeys } from "../codex/codex-scope";
import { getCodexEntities, updateEntityPins, updateEntityProjects } from "../codex/codex-store";
import { t, tp } from "../i18n";
import { asRecord, parseNote } from "../lib/frontmatter";
import { tryFileOp } from "../lib/notify";
import { findPlanningNote } from "../plan/planning-note";
import { confirmDelete } from "../scenes/scene-actions";
import {
  BaseHandover,
  DraftDeletePlan,
  STORY_LEVEL_KEYS,
  planBaseHandover,
  planDraftCopy,
  planDraftDelete,
} from "./draft-plan";
import { parseDraft } from "./draft-serialization";
import {
  dropImportedMark,
  adoptInkswellKeys,
  persistDraft,
  persistDraftCreated,
  updateDraftFields,
} from "./index-writer";
import { InkswellProjectData, Project, isMultiScene } from "./types";

/** Create a folder and any missing ancestors (mkdir -p), swallowing races. */
async function ensureFolderDeep(app: App, path: string): Promise<void> {
  const parts = normalizePath(path).split("/").filter(Boolean);
  let cur = "";
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(cur)) {
      try {
        await app.vault.createFolder(cur);
      } catch {
        /* exists / race */
      }
    }
  }
}

/** A scene folder as the store resolves it (mirrors `ProjectStore.resolveSceneFolder`). */
function sceneFolderOf(indexFile: TFile, sceneFolder: string): string {
  const base = indexFile.parent ? indexFile.parent.path : "";
  const rel = (sceneFolder || "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (!rel) return base || "/";
  return normalizePath(base ? `${base}/${rel}` : rel);
}

/**
 * `source` as its index note `text` reads NOW, not as the header rendered it
 * (#32): a scene added, renamed or removed since then is copied as it is. Keeps
 * the snapshot when the note no longer reads as a book.
 */
function sourceAsNow(app: App, sourceIndex: TFile, text: string, source: Project): Project {
  const data = parseNote(text).data;
  const draft = parseDraft(data["longform"], sourceIndex.basename);
  if (!draft) return source;
  const raw = data["inkswell"];
  const inkswell = raw && typeof raw === "object" ? (asRecord(raw) as InkswellProjectData) : null;
  if (!isMultiScene(draft)) return { ...source, draft, inkswell, scenes: [] };
  const folder = sceneFolderOf(sourceIndex, draft.sceneFolder);
  const scenes = draft.scenes.map((s) => {
    const path = normalizePath(folder === "/" ? `${s.title}.md` : `${folder}/${s.title}.md`);
    return { ...s, path: app.vault.getAbstractFileByPath(path) instanceof TFile ? path : null };
  });
  return { ...source, draft, inkswell, scenes };
}

/**
 * Create a new draft of `source` named `newName` (a full copy). `anchor` is the
 * story's base draft — the copy is placed under ITS folder's `Drafts/`, so
 * creating a draft from a copied draft never nests (`Drafts/A/Drafts/B/…`).
 * `originalName` names the original draft when it had no `draftTitle` yet (the
 * lone original being split). Returns the new index note, or null if it
 * couldn't be created.
 *
 * `source` is the header's snapshot: only its path is trusted. The copy is
 * planned from the index note as it reads when the copy starts, and the
 * original is renamed by a field-level write against its CURRENT state, so a
 * scene added or renamed while the dialog was open or the scenes were copying
 * stays in the original's manuscript (#32 #44).
 */
export async function createDraft(
  app: App,
  source: Project,
  anchor: Project,
  newName: string,
  originalName: string
): Promise<TFile | null> {
  const sourceIndex = app.vault.getAbstractFileByPath(source.vaultPath);
  if (!(sourceIndex instanceof TFile)) {
    new Notice(t("project.draft.sourceMissing"));
    return null;
  }
  // Read once: the copy's text and its plan come from the same moment.
  const sourceText = await app.vault.read(sourceIndex);
  const current = sourceAsNow(app, sourceIndex, sourceText, source);
  const plan = planDraftCopy(current, anchor, newName, originalName);

  if (app.vault.getAbstractFileByPath(plan.indexPath)) {
    new Notice(t("project.draft.exists", { path: plan.indexPath }));
    return null;
  }

  for (const folder of plan.folders) await ensureFolderDeep(app, folder);

  const newIndex = await tryFileOp(async () => {
    // Copy the index note first: this brings its `inkswell` planning block and body
    // with it. persistDraft then overwrites only the `longform` block for the copy
    // (a brand-new note: the create-time write is right here).
    // (read+create rather than Vault.copy, which needs Obsidian 1.8.7 > our floor.)
    const index = await app.vault.create(plan.indexPath, sourceText);
    await persistDraft(app, index, plan.newDraft);
    // The copy inherited the source's `inkswell` block (byte copy above), so overwrite
    // draftCreated with *now* — otherwise the new draft would carry the source's stamp.
    await persistDraftCreated(app, index, new Date().toISOString());
    if (current.inkswell?.imported !== undefined) await dropImportedMark(app, index);

    // Copy each scene file (prose + scene frontmatter preserved verbatim).
    for (const c of plan.sceneCopies) {
      const f = app.vault.getAbstractFileByPath(c.from);
      if (f instanceof TFile) await app.vault.create(c.to, await app.vault.read(f));
    }

    // First split: give the original a name so both drafts read clearly in the
    // switcher. A field-level write against the CURRENT draft: the original is
    // a live index, and its scenes may have changed during the copy (#44).
    const renameTo = plan.renameOriginalTo;
    if (renameTo) {
      await updateDraftFields(app, sourceIndex, (d) => ({
        ...d,
        draftTitle: renameTo,
        titleInFrontmatter: true,
      }));
      // Backfill the original's creation stamp only if it never had one — never
      // clobber a real earlier value. Absent stays absent (pre-existing/unknown).
      if (!current.inkswell?.draftCreated) {
        await persistDraftCreated(app, sourceIndex, new Date().toISOString());
      }
    }
    return index;
  }, t("project.draft.createFailed", { name: newName.trim(), path: plan.indexPath }));
  if (!newIndex) return null;

  new Notice(t("project.draft.created", { name: newName.trim() }));
  return newIndex;
}

/** Rename a draft by rewriting its `draftTitle` (file/folder left as-is). */
export async function renameDraft(app: App, project: Project, newName: string): Promise<void> {
  const index = app.vault.getAbstractFileByPath(project.vaultPath);
  if (!(index instanceof TFile)) return;
  // Field-level transform of the CURRENT draft — a whole-draft write from the
  // panel snapshot would rewrite `longform.scenes` from stale state too.
  await tryFileOp(
    () =>
      updateDraftFields(app, index, (d) => ({
        ...d,
        draftTitle: newName.trim(),
        titleInFrontmatter: true,
      })),
    t("project.draft.renameFailed")
  );
}

/** The confirm text for deleting a draft, naming any scene files that stay. */
function deleteDraftMessage(label: string, plan: DraftDeletePlan): string {
  const kept = plan.kept.length;
  if (kept === 0) return t("project.draft.delete.allTrashed", { label });
  if (plan.trash.length === 0) return t("project.draft.delete.allKept", { label });
  return t("project.draft.delete.mixed", {
    label,
    trashed: tp("project.draft.delete.trashed", plan.trash.length),
    kept: tp("project.draft.delete.kept", kept),
  });
}

/**
 * Before the story's base draft goes (#30): the heir takes over the book's
 * details as the leaving index holds them NOW, not its own stale byte-copies;
 * it keeps pointing at the book's planning note (which sits beside the leaving
 * index, where the heir's default lookup wouldn't find it); and codex entries
 * scoped or pinned to the book by the leaving index's name are re-keyed to the
 * heir, so they stay with the book. Throws (and so stops the delete) when the
 * heir's index is gone.
 */
async function handOverStory(
  app: App,
  leaving: TFile,
  project: Project,
  handover: BaseHandover
): Promise<void> {
  const heirIndex = app.vault.getAbstractFileByPath(handover.heir.vaultPath);
  if (!(heirIndex instanceof TFile)) throw new Error(`Draft "${handover.heir.vaultPath}" not found.`);
  const from = { ...asRecord(parseNote(await app.vault.read(leaving)).data["inkswell"]) };
  const overview = { ...asRecord(from["overview"]) };
  const stored = overview["planningNote"];
  if (typeof stored !== "string" || !stored.trim()) {
    const note = findPlanningNote(app, { ...project, inkswell: from });
    if (note) {
      overview["planningNote"] = note.path;
      from["overview"] = overview;
    }
  }
  await adoptInkswellKeys(app, heirIndex, from, STORY_LEVEL_KEYS);

  const keys = handover.bookKeys;
  for (const e of getCodexEntities(app)) {
    const scoped = !e.scope?.series && remapBookKeys(e.scope?.projects ?? [], keys) !== null;
    const pinned = remapBookKeys(e.pinned ?? [], keys) !== null;
    if (!scoped && !pinned) continue;
    const f = app.vault.getAbstractFileByPath(e.path);
    if (!(f instanceof TFile)) continue;
    // Deltas against each note's CURRENT list, not the cache's.
    if (scoped) await updateEntityProjects(app, f, (cur) => remapBookKeys(cur, keys) ?? cur);
    if (pinned) await updateEntityPins(app, f, (cur) => remapBookKeys(cur, keys) ?? cur);
  }
}

/**
 * Delete a draft: trash its index note and scene files (recoverable). Blocked when
 * it's the story's only draft (that's deleting the whole project). Files are
 * trashed individually — never whole folders — and a scene file another project
 * also resolves to is left alone ({@link planDraftDelete}): a sync conflict copy
 * of an index shares the real draft's scene folder. `getProjects` is read again
 * after the confirm, so a file that became shared while the dialog was open is
 * kept too. Deleting the BASE draft first hands the book's details to the draft
 * that takes over ({@link planBaseHandover}), and the dialog says so. Returns
 * whether the delete happened.
 */
export async function deleteDraft(
  app: App,
  project: Project,
  isOnlyDraft: boolean,
  getProjects: () => readonly Project[]
): Promise<boolean> {
  if (isOnlyDraft) {
    new Notice(t("project.draft.onlyDraft"));
    return false;
  }
  const label = project.draft.draftTitle ?? project.draft.title;
  const plan = planDraftDelete(project, getProjects());
  const promised = planBaseHandover(project, getProjects());
  let message = deleteDraftMessage(label, plan);
  if (promised) {
    const heir = promised.heir.draft.draftTitle ?? promised.heir.draft.title;
    message = t("project.draft.delete.withHandover", {
      message,
      handover: t("project.draft.delete.handover", { draft: heir }),
    });
  }
  if (!(await confirmDelete(app, message))) return false;

  // Trash only what the dialog promised AND is still unshared now; hand over
  // to whichever draft takes over NOW.
  const stillUnshared = new Set(planDraftDelete(project, getProjects()).trash);
  const trash = plan.trash.filter((p) => stillUnshared.has(p));
  const handover = planBaseHandover(project, getProjects());
  const done = await tryFileOp(async () => {
    const index = app.vault.getAbstractFileByPath(project.vaultPath);
    if (index instanceof TFile && handover) await handOverStory(app, index, project, handover);
    if (index instanceof TFile) await app.fileManager.trashFile(index);
    for (const path of trash) {
      const f = app.vault.getAbstractFileByPath(path);
      if (f instanceof TFile) await app.fileManager.trashFile(f);
    }
  }, t("project.draft.deleteFailed", { label }));
  return done !== null;
}
