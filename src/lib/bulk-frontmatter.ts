/**
 * One frontmatter edit applied to many notes: the I/O behind Mark as posted
 * (`src/serial/posted-io.ts`) and Set scene word targets
 * (`src/scenes/word-target-bulk.ts`).
 *
 * Every write is one `processFrontMatter` per note, so the prose is never
 * touched and the edit is applied to the CURRENT frontmatter (gotcha 10). The
 * scene open in Write takes that the way it takes a Scene Inspector edit: the
 * disk body still equals its baseline, so `SceneSession` only refreshes its
 * frontmatter copy, with no reload and no conflict banner.
 *
 * Writes run one at a time with the store's refreshes held: measured on a
 * 1,275-chapter serial, a refresh and host re-render after every write cost
 * 160 ms a file, held 8 ms (docs/plans/2026-12-serial-works-phase1.md).
 */

import { App, TFile } from "obsidian";
import { parseNote, writeFrontmatter } from "./frontmatter";

export interface BulkWriteDeps {
  app: App;
  /** Hold the store's refreshes; returns the release (`ProjectStore.holdRefresh`). */
  holdRefresh: () => () => void;
  /** Save every open editor's pending text first, so a decision reads what the writer sees. */
  flushEditors: () => Promise<void>;
  /** Mark a path as the plugin's own write (`SelfWriteRegistry.mark`). */
  mark: (path: string) => void;
}

export interface BulkWriteResult {
  /** Files whose frontmatter was written. */
  changed: number;
  /** Files looked at (changed or skipped) before finishing or failing. */
  done: number;
  total: number;
  /** The error that stopped the run, if one did. Files before it are written. */
  error?: unknown;
}

/** Applies the edit to the frontmatter being written (the note's CURRENT one). */
export type FrontmatterEdit = (fm: Record<string, unknown>) => void;

/**
 * The edit for one note, or null when it needs no write. Decided from the
 * note's own text, never the metadata cache: the cache is empty for a moment
 * while a just-saved note re-indexes (measured right after a flush), and
 * skipping on that would report success without writing.
 */
export type BulkDecision = (fm: Record<string, unknown>, body: string, file: TFile) => FrontmatterEdit | null;

/** How long the hold waits at most for the cache to index the last writes. */
const INDEX_WAIT_MS = 3000;

/**
 * Apply `decide`'s edits to `files`, in order. Never throws: a failure stops
 * the run and comes back as `error`, with the files before it written (each
 * write is whole, and running again skips what's done).
 *
 * The hold is released only once the metadata cache has re-indexed every note
 * written (or after `INDEX_WAIT_MS`). The store's one refresh at release
 * decides by mtime, so a note the cache indexes after it never re-renders
 * anything: measured live, the last of 537 chapters showed as unposted.
 */
export async function writeFrontmatterBulk(
  deps: BulkWriteDeps,
  files: readonly TFile[],
  decide: BulkDecision,
  onProgress?: (done: number, total: number) => void
): Promise<BulkWriteResult> {
  const total = files.length;
  let changed = 0;
  let done = 0;
  try {
    await deps.flushEditors();
  } catch (error) {
    return { changed, done, total, error };
  }
  const release = deps.holdRefresh();
  const cache = deps.app.metadataCache;
  /** Written, not yet re-indexed. */
  const unindexed = new Set<string>();
  let allIndexed: (() => void) | null = null;
  let writing: string | null = null;
  const ref = cache.on("changed", (f) => {
    if (!unindexed.delete(f.path) || unindexed.size > 0) return;
    allIndexed?.();
  });
  try {
    for (const file of files) {
      const { data, body } = parseNote(await deps.app.vault.cachedRead(file));
      const edit = decide(data, body, file);
      if (edit) {
        deps.mark(file.path);
        writing = file.path;
        unindexed.add(file.path);
        await writeFrontmatter(deps.app, file, edit);
        writing = null;
        changed++;
      }
      done++;
      onProgress?.(done, total);
    }
    return { changed, done, total };
  } catch (error) {
    // The note whose write failed won't be re-indexed: don't wait for it.
    if (writing) unindexed.delete(writing);
    return { changed, done, total, error };
  } finally {
    if (unindexed.size > 0) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, INDEX_WAIT_MS);
        allIndexed = () => {
          window.clearTimeout(timer);
          resolve();
        };
      });
    }
    cache.offref(ref);
    release();
  }
}
