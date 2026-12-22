/**
 * Scene snapshots: the flows every entry point shares (Scene panel, Write's
 * editor menu, the command). Plan: docs/plans/2026-12-scene-snapshots.md.
 */

import { App, Notice, TFile } from "obsidian";
import { t } from "../i18n";
import { splitFrontmatter } from "../lib/frontmatter";
import { confirmDestructive } from "../scenes/scene-actions";
import type { ProjectStore } from "../projects/project-store";
import { diffProse } from "./text-diff";
import { CompareModal, askSnapshotLabel, snapshotName } from "./snapshot-modals";
import { SceneSnapshot, createSnapshot, readSnapshotBody, restoreOnDisk, snapshotFolder } from "./snapshot-io";

/**
 * The Write editor, when it has the scene open. Snapshots then take the text
 * the writer sees (saved or not), and a restore goes through the editor: the
 * session saves it, with its conflict checks, and Undo brings the text back.
 */
export interface LiveSceneEditor {
  /** The editor's text when `path` is the scene it has open, else null. */
  text(path: string): string | null;
  /** Replace the open scene's text as one undoable edit; false when `path` isn't open. */
  replace(path: string, body: string): boolean;
}

export interface SnapshotContext {
  app: App;
  store: ProjectStore;
  live?: LiveSceneEditor | null;
}

/** The scene's snapshot folder, or null when the note isn't a scene of a book. */
export function sceneSnapshotFolder(store: ProjectStore, scene: TFile): string | null {
  const found = store.findSceneByPath(scene.path);
  return found ? snapshotFolder(found.project.vaultPath) : null;
}

/** The scene's prose as the writer sees it: the live editor's, else the file's body. */
async function currentBody(ctx: SnapshotContext, scene: TFile): Promise<string> {
  const live = ctx.live?.text(scene.path);
  if (live !== null && live !== undefined) return live;
  return splitFrontmatter(await ctx.app.vault.read(scene)).body;
}

/**
 * Resolve once the metadata cache has read `file`'s frontmatter (lists filter
 * on it), or after a second at most. `fresh`: wait for the next read even when
 * the cache already has some (call it BEFORE the write it waits for).
 */
export function cacheReady(app: App, file: TFile, fresh = false): Promise<void> {
  if (!fresh && app.metadataCache.getFileCache(file)?.frontmatter) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      app.metadataCache.offref(ref);
      window.clearTimeout(timer);
      resolve();
    };
    const ref = app.metadataCache.on("changed", (changed) => {
      if (changed.path === file.path) done();
    });
    const timer = window.setTimeout(done, 1000);
  });
}

/** Ask for a label, then save the scene's current text. Resolves to the new snapshot, or null. */
export async function takeSnapshot(ctx: SnapshotContext, scene: TFile): Promise<TFile | null> {
  const folder = sceneSnapshotFolder(ctx.store, scene);
  if (!folder) return null;
  const label = await askSnapshotLabel(ctx.app, scene.basename);
  if (label === null) return null;
  try {
    const file = await createSnapshot(ctx.app, { scene, folder, body: await currentBody(ctx, scene), label });
    await cacheReady(ctx.app, file);
    new Notice(t("snapshot.saved"));
    return file;
  } catch (e) {
    new Notice(t("snapshot.failed", { error: e instanceof Error ? e.message : String(e) }));
    return null;
  }
}

/**
 * Confirm, save the scene's current text as a snapshot, then put the
 * snapshot's text back. Frontmatter is never touched. Resolves true when the
 * scene was restored.
 */
export async function restoreSnapshot(ctx: SnapshotContext, scene: TFile, snap: SceneSnapshot): Promise<boolean> {
  const folder = sceneSnapshotFolder(ctx.store, scene);
  if (!folder) return false;
  const name = snapshotName(snap.meta);
  const body = await readSnapshotBody(ctx.app, snap.file);
  if (body === null) {
    new Notice(t("snapshot.unreadable"));
    return false;
  }
  const ok = await confirmDestructive(
    ctx.app,
    t("snapshot.restore.confirm", { scene: scene.basename, name }),
    t("snapshot.restore")
  );
  if (!ok) return false;
  try {
    // The way back first: if this fails, nothing has been replaced.
    const backup = await createSnapshot(ctx.app, {
      scene,
      folder,
      body: await currentBody(ctx, scene),
      label: t("snapshot.restore.autoLabel", { name }),
    });
    if (!ctx.live?.replace(scene.path, body)) await restoreOnDisk(ctx.app, scene, body);
    await cacheReady(ctx.app, backup);
    new Notice(t("snapshot.restored", { name }));
    return true;
  } catch (e) {
    new Notice(t("snapshot.failed", { error: e instanceof Error ? e.message : String(e) }));
    return false;
  }
}

/** Show the snapshot against the scene now; Restore from there too. */
export async function compareSnapshot(
  ctx: SnapshotContext,
  scene: TFile,
  snap: SceneSnapshot,
  afterRestore?: () => void
): Promise<void> {
  const body = await readSnapshotBody(ctx.app, snap.file);
  if (body === null) {
    new Notice(t("snapshot.unreadable"));
    return;
  }
  const diff = diffProse(body, await currentBody(ctx, scene));
  new CompareModal(ctx.app, snapshotName(snap.meta), diff, () => {
    void restoreSnapshot(ctx, scene, snap).then((done) => {
      if (done) afterRestore?.();
    });
  }).open();
}
