/**
 * Cover-art file handling for a project. Two ways to set a cover, both ending in
 * a single `inkswell.overview.cover` vault path:
 *   - Upload: copy an external image into the project folder as `cover.<ext>`.
 *   - Pick existing: reference an image already in the vault, in place (no copy).
 *
 * The generic image plumbing (extensions, resolve-to-URL, vault picker, binary
 * write) lives in lib/images.ts and is shared with codex portraits; this module
 * owns only what is project-specific. Nothing is ever written over: an upload
 * gets a free name (`cover.png`, `cover 1.png`…). Cleanup only ever trashes the
 * file the index RECORDS as uploaded by Inkswell (`overview.coverUploaded`), never
 * a file because of its name: a writer's own `cover.jpg`, or another book's cover
 * in a shared folder, is only ever repointed away from. Covers uploaded before
 * 1.33.3 carry no record, so they're left in place.
 */

import { App, TFile } from "obsidian";
import { t } from "../i18n";
import {
  extensionFor,
  freeFilePath,
  pickVaultImage as pickImage,
  resolveImageSrc,
  writeImageBinary,
} from "../lib/images";
import { projectFolder } from "./stories";
import { Project } from "./types";

export { IMAGE_EXTENSIONS } from "../lib/images";

/** Resolve a stored cover path to a displayable `app://…?<mtime>` URL, or null if missing. */
export const resolveCoverSrc: (app: App, path: string | undefined) => string | null =
  resolveImageSrc;

/**
 * Copy an uploaded image into the project folder under a FREE name (`cover.<ext>`,
 * else `cover 1.<ext>`…) and return its vault path. Never writes over a file.
 * The caller records it with `persistCover(…, true)` and trashes only the cover
 * that call returns.
 */
export async function setCoverFromUpload(app: App, project: Project, file: File): Promise<string> {
  const path = freeFilePath(app, projectFolder(project), "cover", extensionFor(file));
  await writeImageBinary(app, path, file);
  return path;
}

/** Trash a cover file by path (silently ignores a missing/non-file path).
 *  Trash, not delete — recoverable, matching every other deletion in the app. */
export async function removeCoverFile(app: App, path: string | null | undefined): Promise<void> {
  if (!path) return;
  const file = app.vault.getAbstractFileByPath(path);
  if (file instanceof TFile) await app.fileManager.trashFile(file);
}


/** Fuzzy-pick a cover image already in the vault. Resolves with the file, or null if dismissed. */
export function pickVaultImage(app: App): Promise<TFile | null> {
  return pickImage(app, t("project.cover.pickPlaceholder"));
}
