/**
 * The importer's actions, wired to the plugin: open the import dialog (from
 * the command, Home, New project, a file's menu), after first dealing with an
 * import that never finished on this device, and Remove import… on an
 * imported book. The work is `import-modal.ts`, `import-journal.ts` and
 * `remove-import.ts`.
 */
import { Notice, TFile } from "obsidian";
import type InkswellPlugin from "../../main";
import { t, tp } from "../i18n";
import { storyDrafts } from "../projects/stories";
import type { Project } from "../projects/types";
import { seriesForPicker } from "../series/series-modal";
import {
  type CleanupDeps,
  findUnfinishedImport,
  forgetJournal,
  localJournalStorage,
  trashUnfinishedImport,
} from "./import-journal";
import { type ImportPreset, type SourceFile, importDialogOpen, openImportDialog } from "./import-modal";
import { offersBookImport } from "./import-source";
import { RemoveImportModal, askUnfinishedImport, noticeFailed } from "./removal-modals";
import { canRemoveImport, planRemoveImport, removeImport } from "./remove-import";

export interface ImportStart {
  /** A file to read straight away (skips the picker). */
  source?: SourceFile;
  /** Book fields already filled in (New project, a series' menu). */
  preset?: ImportPreset;
}

/** A start that's still asking about an unfinished import: a second click waits for nothing. */
let starting = false;

export async function startImport(plugin: InkswellPlugin, start: ImportStart = {}): Promise<void> {
  // An open dialog is also reachable from a second window while an import runs.
  if (starting || importDialogOpen()) return;
  starting = true;
  try {
    if (!(await settleUnfinishedImports(plugin))) return;
  } finally {
    starting = false;
  }
  openImportDialog(plugin.app, {
    settings: plugin.settings,
    series: seriesForPicker(plugin.store.getProjects(), plugin.activeProject.get()),
    holdRefresh: () => plugin.store.holdRefresh(),
    onCreated: (index) => {
      plugin.activeProject.set(index);
      plugin.refreshExplorer();
      void plugin.openInkswell("home");
    },
    ...start,
  });
}

/**
 * An import the app was killed in left its files behind, and no book (decision
 * 9). Offer to remove them before another one starts. False = the writer
 * closed the question, so nothing should open after it.
 */
async function settleUnfinishedImports(plugin: InkswellPlugin): Promise<boolean> {
  const { app } = plugin;
  const deps: CleanupDeps = {
    app,
    storage: localJournalStorage(app.vault.getName()),
    holdRefresh: () => plugin.store.holdRefresh(),
  };
  // Each round forgets one journal or returns.
  for (;;) {
    const found = await findUnfinishedImport(app, deps.storage);
    if (!found) return true;
    const { folder } = found.journal;
    if (found.plan.files.length + found.plan.edited.length === 0) {
      // Nothing of the import's is left but, at most, folders it made: they go if empty.
      await trashUnfinishedImport(deps, found);
      forgetJournal(deps.storage, folder);
      continue;
    }
    let failed: string[] = [];
    const choice = await askUnfinishedImport(app, found, async (ticked) => {
      ({ failed } = await trashUnfinishedImport(deps, found, ticked));
    });
    if (choice === "cancel") return false;
    if (choice === "later") return true;
    if (choice === "keep") forgetJournal(deps.storage, folder);
    if (failed.length > 0) {
      noticeFailed(folder, failed);
      return true; // still journaled: asked again next time
    }
  }
}

/** Remove import… is offered on an imported book with one draft: another draft may use its images. */
export function offersRemoveImport(project: Project, projects: Project[]): boolean {
  return canRemoveImport(project.inkswell) && storyDrafts(project, projects).length === 1;
}

/** Ask, then move the imported book to the trash, keeping what the writer changed or added. */
export async function removeImportedBook(plugin: InkswellPlugin, project: Project): Promise<void> {
  const { app, store } = plugin;
  const index = app.vault.getAbstractFileByPath(project.vaultPath);
  if (!(index instanceof TFile)) return;
  const { title } = project.draft;
  // Text still in an editor counts as a change: save it before looking.
  const scenes = project.scenes.flatMap((s) => (s.path ? [s.path] : []));
  await plugin.flushEditorsFor(new Set([...scenes, index.path]));
  const others = store.getProjects().filter((p) => p.vaultPath !== project.vaultPath);
  const inUse = new Set(others.flatMap((p) => [p.vaultPath, ...p.scenes.flatMap((s) => (s.path ? [s.path] : []))]));
  const plan = await planRemoveImport(app, index, inUse);
  if (!plan) {
    new Notice(t("import.remove.notImported"));
    return;
  }
  new RemoveImportModal(app, plan, title, async (ticked) => {
    // Leave the book first, so Write isn't holding a scene that's about to go.
    if (plugin.activeProject.get() === index.path) {
      plugin.activeProject.set(null);
      await plugin.openInkswell("home");
    }
    const result = await removeImport({ app, holdRefresh: () => store.holdRefresh() }, plan, ticked);
    const removed = tp("import.remove.done", result.trashed.length, { title });
    new Notice(
      result.kept.length > 0
        ? `${removed} ${tp("import.remove.kept", result.kept.length, { folder: plan.root || "/" })}`
        : removed,
      result.kept.length > 0 ? 10000 : undefined
    );
    noticeFailed(plan.root, result.failed);
  }).open();
}

/**
 * Whether a vault file's menu offers "Import as a new book…": a Word or text
 * file, or a note long enough to be a manuscript that isn't already part of a
 * book.
 */
export function canImportFile(plugin: InkswellPlugin, file: TFile): boolean {
  if (!offersBookImport(file.name, file.stat.size)) return false;
  return !plugin.store
    .getProjects()
    .some((p) => p.vaultPath === file.path || p.scenes.some((s) => s.path === file.path));
}

/** Import a file that's already in the vault; it's only read (plan D1). */
export async function importVaultFile(plugin: InkswellPlugin, file: TFile): Promise<void> {
  await plugin.flushEditorsFor(new Set([file.path]));
  await startImport(plugin, {
    source: { name: file.name, size: file.stat.size, arrayBuffer: () => plugin.app.vault.readBinary(file) },
  });
}
