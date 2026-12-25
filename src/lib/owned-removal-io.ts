/**
 * Vault side of {@link planOwnedRemoval} (`owned-removal.ts`): read what's on
 * disk, and carry a plan out through `fileManager.trashFile` (the writer's
 * "Deleted files" preference; decision 8). Shared by Remove this import and
 * the unfinished-import cleanup; the sample project's Remove can use it too.
 */

import { App, TAbstractFile, TFile, TFolder } from "obsidian";
import { OwnedRemovalPlan, PresentFile, madeWithin } from "./owned-removal";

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

/**
 * Everything under `folder` on disk, folders included; null when it can't be
 * listed. Read from the disk, not the vault's own list: a file sync has just
 * delivered isn't in that list yet, a dotfolder (`.git`) never is, and neither
 * may go to the trash with ours.
 */
export async function onDisk(app: App, folder: string): Promise<{ files: string[]; folders: string[] } | null> {
  try {
    const here = await app.vault.adapter.list(folder);
    const out = { files: [...here.files], folders: [...here.folders] };
    for (const sub of here.folders) {
      const inside = await onDisk(app, sub);
      if (!inside) return null;
      out.files.push(...inside.files);
      out.folders.push(...inside.folders);
    }
    return out;
  } catch {
    return null;
  }
}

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
}

const isVaultRoot = (path: string): boolean => path === "" || path === "/";

/**
 * Carry out `plan`. Never throws: a trash call that fails is listed in
 * `failed` and the rest goes on. A file planned for the trash that counts as
 * edited NOW (it changed between the plan and the click) is kept.
 *
 * A folder holding nothing but what's going, checked on disk now, goes in one
 * move: file by file, a long book takes minutes and leaves thousands of items
 * in the system trash. Any other folder goes only once it's empty.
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
    const untickedEdit = !ticked.has(path) && !always.has(path) && !madeWithin(f.stat.mtime, plan.made);
    if (untickedEdit) kept.push(path);
    else going.push(f);
  }
  // The index note last: if the app dies halfway, the book is still on Home
  // and Remove can be run again.
  going.sort((a, b) => Number(always.has(a.path)) - Number(always.has(b.path)));

  const trashed: string[] = [];
  const failed: string[] = [];
  const trash = async (f: TAbstractFile): Promise<boolean> => {
    try {
      await app.fileManager.trashFile(f);
      return true;
    } catch {
      return false;
    }
  };

  const goingPaths = new Set(going.map((f) => f.path));
  // Outermost first. The root is a candidate only when it isn't the vault itself.
  const candidates = [...(isVaultRoot(plan.root) ? [] : [plan.root]), ...[...plan.folders].reverse()];
  const movedDirs: string[] = [];
  const moved = (path: string): boolean => movedDirs.some((d) => path === d || path.startsWith(d + "/"));
  let rootRemoved = false;
  for (const path of candidates) {
    if (moved(path)) continue;
    const dir = app.vault.getAbstractFileByPath(path);
    if (!(dir instanceof TFolder)) continue;
    const held = await onDisk(app, path);
    if (!held || held.files.length === 0 || !held.files.every((p) => goingPaths.has(p))) continue;
    if (!(await trash(dir))) continue; // file by file below
    movedDirs.push(path);
    if (path === plan.root) rootRemoved = true;
  }

  for (const f of going) {
    if (moved(f.path) || (await trash(f))) trashed.push(f.path);
    else failed.push(f.path);
  }
  if (!rootRemoved) {
    const emptied = isVaultRoot(plan.root) ? plan.folders : [...plan.folders, plan.root];
    for (const path of emptied) {
      if (moved(path)) continue;
      const dir = app.vault.getAbstractFileByPath(path);
      if (!(dir instanceof TFolder) || dir.children.length > 0) continue;
      const held = await onDisk(app, path);
      if (!held || held.files.length > 0 || held.folders.length > 0) continue;
      if (!(await trash(dir))) failed.push(path);
      else if (path === plan.root) rootRemoved = true;
    }
  }
  return { trashed: trashed.sort(), kept: kept.sort(), failed, rootRemoved };
}
