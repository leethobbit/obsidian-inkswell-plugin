/**
 * Scene snapshots: vault I/O. The format is in `snapshot-format.ts` (pure);
 * the plan in docs/plans/2026-12-scene-snapshots.md.
 *
 * Word tracking needs nothing here: disk events only move the tracker's
 * per-file baseline, never attribute words, so creating a snapshot or
 * restoring one on disk isn't counted as writing.
 */

import { App, TFile, normalizePath } from "obsidian";
import { splitFrontmatter } from "../lib/frontmatter";
import { detectEol, toLf, withEol } from "../lib/line-endings";
import { countWords } from "../lib/wordcount";
import {
  SNAPSHOT_FOLDER,
  SnapshotMeta,
  linkPathOfSnapshot,
  parseSnapshotBody,
  readSnapshotMeta,
  serializeSnapshot,
  snapshotBasename,
  snapshotStamp,
  sortNewestFirst,
} from "./snapshot-format";

export interface SceneSnapshot {
  file: TFile;
  meta: SnapshotMeta;
}

/** A book's snapshot folder: `Snapshots/` beside its index note. */
export function snapshotFolder(indexPath: string): string {
  const i = indexPath.lastIndexOf("/");
  const folder = i < 0 ? "" : indexPath.slice(0, i);
  return normalizePath(folder ? `${folder}/${SNAPSHOT_FOLDER}` : SNAPSHOT_FOLDER);
}

/** The wikilink a snapshot stores for its scene, resolvable from `fromPath`. */
function sceneLink(app: App, scene: TFile, fromPath: string): string {
  return `[[${app.metadataCache.fileToLinktext(scene, fromPath, true)}]]`;
}

/** The scene a snapshot's `snapshotOf` points at, as Obsidian resolves it. */
function linkedScene(app: App, snapshot: TFile, meta: SnapshotMeta): TFile | null {
  const path = linkPathOfSnapshot(meta.of);
  return path ? app.metadataCache.getFirstLinkpathDest(path, snapshot.path) : null;
}

/** Every snapshot note in `folder` (one level or deeper), with its metadata. */
function snapshotsIn(app: App, folder: string): SceneSnapshot[] {
  const prefix = `${folder}/`;
  const out: SceneSnapshot[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    if (!file.path.startsWith(prefix)) continue;
    const meta = readSnapshotMeta(app.metadataCache.getFileCache(file)?.frontmatter);
    if (meta) out.push({ file, meta });
  }
  return out;
}

/** The scene's snapshots in its book's folder, newest first. */
export function listSnapshots(app: App, scene: TFile, folder: string): SceneSnapshot[] {
  const mine = snapshotsIn(app, folder).filter((s) => linkedScene(app, s.file, s.meta)?.path === scene.path);
  return sortNewestFirst(mine);
}

/** Save `body` (the scene's prose as the writer sees it) as a new snapshot. */
export async function createSnapshot(
  app: App,
  opts: { scene: TFile; folder: string; body: string; label?: string; now?: Date }
): Promise<TFile> {
  const now = opts.now ?? new Date();
  const folder = normalizePath(opts.folder);
  if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
  const name = snapshotBasename(opts.scene.basename, now, (n) => !!app.vault.getAbstractFileByPath(`${folder}/${n}.md`));
  const path = `${folder}/${name}.md`;
  const meta: SnapshotMeta = {
    of: sceneLink(app, opts.scene, path),
    taken: snapshotStamp(now),
    ...(opts.label?.trim() ? { label: opts.label.trim() } : {}),
    words: countWords(opts.body),
  };
  return app.vault.create(path, serializeSnapshot(meta, opts.body));
}

/** The prose a snapshot holds, or null when its block is missing or broken. */
export async function readSnapshotBody(app: App, file: TFile): Promise<string | null> {
  return parseSnapshotBody(await app.vault.read(file));
}

/** Set or clear (empty) a snapshot's label. */
export async function setSnapshotLabel(app: App, file: TFile, label: string): Promise<void> {
  const value = label.trim();
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    if (value) fm.snapshotLabel = value;
    else delete fm.snapshotLabel;
  });
}

/** Move a snapshot to the trash (the writer's trash setting decides where). */
export async function deleteSnapshot(app: App, file: TFile): Promise<void> {
  await app.fileManager.trashFile(file);
}

/**
 * Replace the scene's body on disk with `body`, keeping its frontmatter and
 * its own line endings. For a scene that isn't open in Write; an open one is
 * restored through its editor so the session saves it (and Undo works).
 */
export async function restoreOnDisk(app: App, scene: TFile, body: string): Promise<void> {
  await app.vault.process(scene, (text) => {
    const { frontmatter } = splitFrontmatter(text);
    return frontmatter + withEol(toLf(body), detectEol(text));
  });
}

/**
 * After scene notes were renamed without Obsidian updating links (the writer
 * declined "Update links", or the setting is off), point their snapshots at the
 * new names: any snapshot under a `Snapshots/` folder whose `snapshotOf` names
 * an old path or name and no longer resolves. Takes a batch (a folder rename
 * renames every note in it) and scans the vault once. Returns how many it fixed.
 */
export async function repairSnapshotLinks(
  app: App,
  renames: readonly { file: TFile; oldPath: string }[]
): Promise<number> {
  const byOldName = new Map<string, TFile>();
  for (const { file, oldPath } of renames) {
    if (file.extension !== "md") continue;
    const oldNoExt = oldPath.replace(/\.md$/i, "").toLowerCase();
    byOldName.set(oldNoExt, file);
    byOldName.set(oldNoExt.slice(oldNoExt.lastIndexOf("/") + 1), file);
  }
  if (byOldName.size === 0) return 0;
  let fixed = 0;
  for (const file of app.vault.getMarkdownFiles()) {
    if (!file.path.startsWith(`${SNAPSHOT_FOLDER}/`) && !file.path.includes(`/${SNAPSHOT_FOLDER}/`)) continue;
    const meta = readSnapshotMeta(app.metadataCache.getFileCache(file)?.frontmatter);
    if (!meta) continue;
    const renamed = byOldName.get(linkPathOfSnapshot(meta.of).toLowerCase());
    if (!renamed) continue;
    if (linkedScene(app, file, meta)) continue; // still resolves: nothing to repair
    const link = sceneLink(app, renamed, file.path);
    await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      fm.snapshotOf = link;
    });
    fixed++;
  }
  return fixed;
}
