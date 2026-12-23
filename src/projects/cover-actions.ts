/**
 * Cover-art actions shared by the Home hero card and the project ⋯ menu:
 * upload (copy into the project folder), choose from the vault (reference in
 * place), remove. The cover is story-level, so callers pass the story's BASE
 * draft. File handling lives in cover.ts; this module is the menu + persistence.
 */

import { App, Menu, Notice, TFile } from "obsidian";
import { t } from "../i18n";
import { tryFileOp } from "../lib/notify";
import { pickVaultImage, removeCoverFile, setCoverFromUpload } from "./cover";
import { persistCover } from "./index-writer";
import { Project } from "./types";

/** Marks an index path as a self-write so the host softens the resulting refresh. */
type Mark = (path: string) => void;

function indexFile(app: App, project: Project): TFile | null {
  const f = app.vault.getAbstractFileByPath(project.vaultPath);
  return f instanceof TFile ? f : null;
}

/**
 * Append the cover items to `menu`. `inline` = the menu is *about* the cover
 * (hero card), so labels drop the word; otherwise they name it ("Upload cover…").
 */
export function addCoverMenuItems(
  menu: Menu,
  app: App,
  base: Project,
  mark: Mark,
  opts: { inline?: boolean } = {}
): void {
  const hasCover = !!base.inkswell?.overview?.cover;
  menu.addItem((i) =>
    i
      .setTitle(opts.inline ? t("project.cover.uploadInline") : t("project.cover.upload"))
      .setIcon("upload")
      .onClick(() => uploadCover(app, base, mark))
  );
  menu.addItem((i) =>
    i
      .setTitle(opts.inline ? t("project.cover.chooseInline") : t("project.cover.choose"))
      .setIcon("image")
      .onClick(() => void chooseCover(app, base, mark))
  );
  if (hasCover) {
    if (opts.inline) menu.addSeparator();
    menu.addItem((i) =>
      i.setTitle(t("project.cover.remove")).setIcon("trash").onClick(() => void removeCover(app, base, mark))
    );
  }
}

/** The hero card's cover menu: upload / choose from vault / remove. */
export function coverMenu(app: App, base: Project, mark: Mark): Menu {
  const menu = new Menu();
  addCoverMenuItems(menu, app, base, mark, { inline: true });
  return menu;
}

/** Open an OS file picker, copy the chosen image into the project folder, persist its path. */
export function uploadCover(app: App, base: Project, mark: Mark): void {
  const input = createEl("input", { type: "file" });
  input.accept = "image/*";
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      await applyUploadedCover(app, base, file, mark);
    } catch (e) {
      console.error(e);
      new Notice(t("project.cover.setFailed"));
    }
  };
  input.click();
}

/**
 * Upload's work: copy `file` in under a free name, point the story at it (marked
 * as Inkswell's), then trash the cover Inkswell had uploaded before, if any.
 * A writer's own image, or another book's cover, is never written over or trashed.
 */
export async function applyUploadedCover(app: App, base: Project, file: File, mark: Mark): Promise<void> {
  const index = indexFile(app, base);
  if (!index) return;
  const path = await setCoverFromUpload(app, base, file);
  mark(index.path);
  await removeCoverFile(app, await persistCover(app, index, path, true));
}

export async function chooseCover(app: App, base: Project, mark: Mark): Promise<void> {
  const file = await pickVaultImage(app);
  if (file) await chooseCoverFile(app, base, file, mark);
}

/** Point the story at a vault image in place. Never marked as Inkswell's, so
 *  nothing ever trashes it; a previous upload stays where it is (a choice, not a cleanup). */
export async function chooseCoverFile(app: App, base: Project, file: TFile, mark: Mark): Promise<void> {
  const index = indexFile(app, base);
  if (!index) return;
  mark(index.path);
  await tryFileOp(() => persistCover(app, index, file.path, false), t("project.cover.setFailed"));
}

export async function removeCover(app: App, base: Project, mark: Mark): Promise<void> {
  await tryFileOp(async () => {
    const index = indexFile(app, base);
    if (index) {
      mark(index.path);
      await removeCoverFile(app, await persistCover(app, index, "", false));
    }
  }, t("project.cover.removeFailed"));
}
