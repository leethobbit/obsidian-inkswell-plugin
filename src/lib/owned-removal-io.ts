/**
 * Vault side of {@link planOwnedRemoval} (`owned-removal.ts`): read what's on
 * disk, and carry a plan out through `fileManager.trashFile` (the writer's
 * "Deleted files" preference; decision 8). Shared by Remove this import and
 * the unfinished-import cleanup; the sample project's Remove can use it too.
 */

import { App, TAbstractFile, TFile, TFolder } from "obsidian";
import { OwnedRemovalPlan, PresentFile } from "./owned-removal";

/** Every file and folder under `folder` (not `folder` itself). */
export function walkFolder(folder: TFolder): { files: TFile[]; folders: string[] } {
  const files: TFile[] = [];
  const folders: string[] = [];
  const visit = (dir: TFolder): void => {
    for (const child of dir.children) {
      if (child instanceof TFolder) {
        folders.push(child.path);
        visit(child);
      } else if (child instanceof TFile) {
        files.push(child);
      }
    }
  };
  visit(folder);
  return { files, folders };
}

export const presentFile = (f: TFile): PresentFile => ({ path: f.path, mtime: f.stat.mtime });

export interface OwnedRemovalResult {
  /** Files moved to the trash. */
  trashed: string[];
  /** Files left in place: the writer's, edited and not ticked, or edited after the plan was made. */
  kept: string[];
  /** Files or folders whose trash call failed (still there). */
  failed: string[];
  /** The root folder itself went (it ended up empty, or held only what was trashed). */
  rootRemoved: boolean;
}

export interface OwnedRemovalOptions {
  /** Edited files the writer ticked: they go too. */
  ticked?: ReadonlySet<string>;
  /**
   * Files planned for the trash that count as edited NOW are kept (a file
   * changed between the plan and the click). Absent = no re-check.
   */
  editedAfter?: number;
}

const isVaultRoot = (path: string): boolean => path === "" || path === "/";

/**
 * Carry out `plan`. Never throws: a trash call that fails is listed in
 * `failed` and the rest goes on. Folders go only when empty; when everything
 * under the root is going, the root goes in one move.
 */
export async function executeOwnedRemoval(
  app: App,
  plan: OwnedRemovalPlan,
  options: OwnedRemovalOptions = {}
): Promise<OwnedRemovalResult> {
  const ticked = options.ticked ?? new Set<string>();
  const always = new Set(plan.always);
  const kept = [...plan.keep, ...plan.edited.filter((p) => !ticked.has(p))];
  const going: TFile[] = [];
  for (const path of [...plan.files, ...plan.edited.filter((p) => ticked.has(p))]) {
    const f = app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) continue; // already gone
    const untickedEdit =
      options.editedAfter !== undefined && !ticked.has(path) && !always.has(path) && f.stat.mtime > options.editedAfter;
    if (untickedEdit) kept.push(path);
    else going.push(f);
  }

  const trashed: string[] = [];
  const failed: string[] = [];
  const trash = async (f: TAbstractFile): Promise<boolean> => {
    try {
      await app.fileManager.trashFile(f);
      return true;
    } catch {
      failed.push(f.path);
      return false;
    }
  };

  const root = isVaultRoot(plan.root) ? null : app.vault.getAbstractFileByPath(plan.root);
  const goingPaths = new Set(going.map((f) => f.path));
  if (root instanceof TFolder) {
    // One move when the folder holds nothing else, checked against what's on
    // disk NOW (a file that arrived since the plan keeps the folder).
    const present = walkFolder(root).files;
    if (present.length > 0 && present.every((f) => goingPaths.has(f.path))) {
      if (await trash(root)) {
        for (const f of present) trashed.push(f.path);
        const outside = going.filter((f) => !f.path.startsWith(plan.root + "/"));
        for (const f of outside) if (await trash(f)) trashed.push(f.path);
        return { trashed: trashed.sort(), kept: kept.sort(), failed, rootRemoved: true };
      }
      failed.pop(); // fall back to file by file
    }
  }

  for (const f of going) if (await trash(f)) trashed.push(f.path);
  for (const path of plan.folders) {
    const dir = app.vault.getAbstractFileByPath(path);
    if (dir instanceof TFolder && dir.children.length === 0) await trash(dir);
  }
  let rootRemoved = false;
  if (root instanceof TFolder && root.children.length === 0) rootRemoved = await trash(root);
  return { trashed: trashed.sort(), kept: kept.sort(), failed, rootRemoved };
}
