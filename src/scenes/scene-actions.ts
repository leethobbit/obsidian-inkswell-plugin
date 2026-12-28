/**
 * Shared scene actions + a right-click menu builder, used by the Board cards and
 * the Home scene rows. Rename updates both the file and the index entry; delete
 * trashes the file and unlinks it from the project. Edits touch frontmatter only
 * (synopsis) — never the prose body.
 */

import {
  App,
  FileView,
  Menu,
  Modal,
  Notice,
  Setting,
  TFile,
  WorkspaceLeaf,
  normalizePath,
} from "obsidian";
import { t } from "../i18n";
import { FormModal } from "../lib/form-modal";
import { attachOpenInTab } from "../lib/row-menu";
import { removeSceneFromIndex, renameSceneInIndex } from "../projects/index-writer";
import { expectInAppRename } from "../projects/rename-heal";
import { Project } from "../projects/types";
import { tryFileOp } from "../lib/notify";
import { sanitizeSegment } from "../settings/folders";
import { addReleaseMenuItems } from "../serial/release-menu";
import { addArcMenuItems } from "../serial/arc-actions";
import { EditSceneModal } from "./edit-scene-modal";
import { readSceneMeta, writeSceneMeta } from "./scene-meta";
import type InkswellPlugin from "../../main";

/** Single/multi-line text prompt on the house scaffold (FormModal supplies
 *  Enter-to-submit on the input, autofocus+select, and idempotent submit). */
class PromptModal extends FormModal {
  private result: string | null = null;
  private getValue: () => string = () => "";

  constructor(
    app: App,
    private opts: { title: string; value: string; multiline: boolean; cta: string },
    private cb: (value: string | null) => void
  ) {
    super(app);
    this.cta = opts.cta;
  }

  protected renderForm(contentEl: HTMLElement): void {
    contentEl.createEl("h3", { text: this.opts.title });
    if (this.opts.multiline) {
      const ta = contentEl.createEl("textarea", { cls: "inkswell-prompt__input" });
      ta.rows = 4;
      ta.value = this.opts.value;
      this.getValue = () => ta.value;
    } else {
      const inp = contentEl.createEl("input", { type: "text", cls: "inkswell-prompt__input" });
      inp.value = this.opts.value;
      this.getValue = () => inp.value;
    }
  }

  protected submit(): void {
    this.result = this.getValue();
  }

  onClose(): void {
    super.onClose();
    this.cb(this.result);
  }
}

class ConfirmModal extends Modal {
  private ok = false;
  constructor(
    app: App,
    private message: string,
    private cb: (ok: boolean) => void,
    private cta = t("common.delete")
  ) {
    super(app);
  }
  onOpen(): void {
    this.contentEl.createEl("p", { text: this.message });
    new Setting(this.contentEl)
      // Destructive styling without the API tension: `setWarning()` is deprecated
      // in favor of `setDestructive()`, but `setDestructive()` needs Obsidian
      // 1.13.0 — newer than our `minAppVersion` (1.7.4), so it would trip
      // obsidianmd/no-unsupported-api AND throw at runtime on the floor. We can't
      // silence the deprecation either (the community-store review forbids disabling
      // no-deprecated). So we apply the `mod-warning` class `setWarning()` would add
      // ourselves — floor-safe, no deprecated API. Switch to `setDestructive()` if
      // minAppVersion ever rises to ≥1.13.0.
      .addButton((b) => {
        b.setButtonText(this.cta).onClick(() => {
          this.ok = true;
          this.close();
        });
        b.buttonEl.addClass("mod-warning");
        // Default focus on the primary action so Enter confirms (button
        // semantics) and Escape still cancels — matching the house dialogs.
        window.setTimeout(() => b.buttonEl.focus(), 0);
      })
      .addButton((b) => b.setButtonText(t("common.cancel")).onClick(() => this.close()));
  }
  onClose(): void {
    this.contentEl.empty();
    this.cb(this.ok);
  }
}

export function promptText(
  app: App,
  opts: { title: string; value: string; multiline: boolean; cta: string }
): Promise<string | null> {
  return new Promise((resolve) => new PromptModal(app, opts, resolve).open());
}

export function confirmDelete(app: App, message: string): Promise<boolean> {
  return new Promise((resolve) => new ConfirmModal(app, message, resolve).open());
}

/** Same warning-styled confirm dialog with a custom action label (e.g. "Overwrite"). */
export function confirmDestructive(app: App, message: string, cta: string): Promise<boolean> {
  return new Promise((resolve) => new ConfirmModal(app, message, resolve, cta).open());
}

/**
 * Open a scene/note for plain editing. If it's already open in a tab, just focus
 * that tab; otherwise open it in a new, focused tab (like Ctrl/Cmd-clicking a
 * wikilink). Never reuses an unrelated background tab, so navigating from
 * Inkswell never clobbers a different note the user has open.
 */
export function openScene(app: App, file: TFile): void {
  openFileAt(app, file, "tab");
}

/**
 * Open any vault file (a canvas, PDF, image or note) in Obsidian's own view
 * for it: reveal the tab already showing it, else a new tab.
 */
export function openFileInTab(app: App, file: TFile): void {
  openFileAt(app, file, "tab");
}

/** Whether `leaf` is a tab with the file itself in it. Backlinks and Outline
 *  also have a `file`: the one they're about, even after its tab was closed. */
function isTabOf(app: App, leaf: WorkspaceLeaf, path: string): boolean {
  if (!leaf.isDeferred) {
    return leaf.view instanceof FileView && leaf.view.navigation && leaf.view.file?.path === path;
  }
  // A tab not looked at since Obsidian started has no real view yet, only its state.
  const { leftSplit, rightSplit } = app.workspace;
  const root = leaf.getRoot();
  return root !== leftSplit && root !== rightSplit && leaf.getViewState().state?.file === path;
}

/**
 * Open a vault file the way Obsidian's own file list does ("here"): in the note
 * tab you have open, or a new one when that's pinned or isn't a note (Obsidian
 * never picks a tab hidden behind another). "tab" = always a new tab. Either
 * way a tab already showing the file wins. `line` (0-based, whole file) scrolls
 * to a place in it and flashes it.
 */
export function openFileAt(app: App, file: TFile, where: "here" | "tab", line?: number): void {
  const eState = line === undefined ? undefined : { line };
  const open: WorkspaceLeaf[] = [];
  app.workspace.iterateAllLeaves((leaf) => {
    if (isTabOf(app, leaf, file.path)) open.push(leaf);
  });
  const existing = open[0];
  if (existing) {
    const shown = app.workspace.revealLeaf(existing);
    app.workspace.setActiveLeaf(existing, { focus: true });
    if (eState) void shown.then(() => existing.setEphemeralState(eState));
    return;
  }
  void app.workspace.getLeaf(where === "tab" ? "tab" : false).openFile(file, { active: true, ...(eState ? { eState } : {}) });
}

/** Ctrl/Cmd-click or middle-click on `el` opens the scene at `path` in a
 *  regular tab, instead of the element's own click (#53). The file is resolved
 *  at click time, so a rename since render can't open a stale path. */
export function openSceneOnModClick(el: HTMLElement, app: App, path: string | null | undefined): void {
  if (!path) return;
  attachOpenInTab(el, () => {
    const file = app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) openScene(app, file);
  });
}

export async function editSynopsis(
  app: App,
  file: TFile,
  /** Marks the write as the app's own so the host soft-refreshes in place. */
  mark: (path: string) => void = () => {}
): Promise<void> {
  const current = readSceneMeta(app, file).synopsis ?? "";
  const value = await promptText(app, {
    title: t("scene.synopsis.title", { name: file.basename }),
    value: current,
    multiline: true,
    cta: t("common.save"),
  });
  if (value !== null) {
    mark(file.path);
    await tryFileOp(() => writeSceneMeta(app, file, { synopsis: value }), t("scene.synopsis.failed"));
  }
}

/**
 * Rename a scene (prompt → file rename + index/beat title rewrite). Returns the
 * new vault path on success, or null if cancelled / unchanged / name-taken — so
 * a caller keyed on the scene's path (e.g. the Write editor) can re-point itself.
 */
export async function renameScene(
  app: App,
  project: Project,
  oldTitle: string,
  file: TFile,
  /** Marks the writes as the app's own so the host soft-refreshes in place. */
  mark: (path: string) => void = () => {}
): Promise<string | null> {
  const input = await promptText(app, {
    title: t("scene.rename.title"),
    value: oldTitle,
    multiline: false,
    cta: t("common.rename"),
  });
  if (input === null) return null;
  // Same sanitizer the create path uses: strips filename-illegal chars AND
  // rejects dot-only / dot-edged names ("..", ".") that would create a hidden
  // or folder-escaping file (which is how a scene renamed to ".." vanished).
  const next = sanitizeSegment(input);
  if (!next) {
    if (input.trim()) new Notice(t("scene.rename.invalid"));
    return null;
  }
  if (next === oldTitle) return null;

  const folder = file.parent ? file.parent.path : "";
  const newPath = normalizePath(folder ? `${folder}/${next}.md` : `${next}.md`);
  if (app.vault.getAbstractFileByPath(newPath)) return null; // name taken

  // Tell the store's rename-heal this rename is app-initiated — we update the
  // index below, so the heal must not also fire (a redundant/racing write).
  expectInAppRename(newPath);
  // The store fingerprints this operation as exactly these three paths: the
  // scene under its old path (S| entry removed), its new path (S| added), and
  // the index (I|/P| — renameSceneInIndex below). Mark all three so the whole
  // notify batch is covered; a leftover mark expires in the registry window.
  mark(file.path);
  mark(newPath);
  mark(project.vaultPath);
  const ok = await tryFileOp(async () => {
    await app.fileManager.renameFile(file, newPath);
    const indexFile = app.vault.getAbstractFileByPath(project.vaultPath);
    if (indexFile instanceof TFile) {
      // One transaction rewrites the scene title AND the beat links (beats
      // store scene titles in a separate frontmatter structure — without this
      // the rename orphans the beat's scene chip), all against current state.
      await renameSceneInIndex(app, indexFile, oldTitle, next);
    }
  }, t("scene.rename.failed", { title: oldTitle }));
  if (ok === null) return null;
  return newPath;
}

export async function deleteScene(
  app: App,
  project: Project,
  title: string,
  file: TFile
): Promise<void> {
  const ok = await confirmDelete(
    app,
    t("scene.delete.confirm", { title })
  );
  if (!ok) return;
  await tryFileOp(async () => {
    const indexFile = app.vault.getAbstractFileByPath(project.vaultPath);
    if (indexFile instanceof TFile) {
      await removeSceneFromIndex(app, indexFile, title);
    }
    await app.fileManager.trashFile(file);
  }, t("scene.delete.failed", { title }));
}

/** Add the common scene items (Open / Edit synopsis / Rename / Delete) to a menu. */
export function addSceneMenuItems(
  menu: Menu,
  app: App,
  project: Project,
  title: string,
  file: TFile,
  opts: {
    includeOpen?: boolean;
    plugin?: InkswellPlugin;
    /** Called with the new vault path after a successful rename (e.g. so a
     *  path-keyed caller can keep its selection pinned to the renamed scene). */
    onRenamed?: (newPath: string) => void;
  } = {}
): void {
  // Self-write marking rides the plugin handle when the caller has one; menus
  // opened without it (no plugin in scope) fall back to a full rebuild.
  const mark = (p: string): void => opts.plugin?.selfWrites.mark(p);
  if (opts.includeOpen) {
    menu.addItem((i) =>
      i.setTitle(t("common.openInNewTab")).setIcon("file-text").onClick(() => openScene(app, file))
    );
  }
  menu.addItem((i) =>
    i.setTitle(t("scene.menu.edit")).setIcon("settings-2").onClick(() => new EditSceneModal(app, file, project, opts.plugin ?? null).open())
  );
  menu.addItem((i) =>
    i.setTitle(t("scene.menu.editSynopsis")).setIcon("text").onClick(() => void editSynopsis(app, file, mark))
  );
  menu.addItem((i) =>
    i.setTitle(t("scene.menu.rename")).setIcon("pencil").onClick(async () => {
      const newPath = await renameScene(app, project, title, file, mark);
      if (newPath) opts.onRenamed?.(newPath);
    })
  );
  // Serial stories only: Mark as posted / not posted / updated, and the bulk mark.
  if (opts.plugin) {
    addReleaseMenuItems(menu, opts.plugin, project, title);
    // …and start or end an arc at this chapter.
    addArcMenuItems(menu, opts.plugin, project, title);
  }
  menu.addSeparator();
  menu.addItem((i) =>
    i.setTitle(t("scene.menu.delete")).setIcon("trash").onClick(() => void deleteScene(app, project, title, file))
  );
}
