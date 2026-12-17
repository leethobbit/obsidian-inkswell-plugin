/**
 * Writes a scene's posting state (`posted`, `postedHash`; serial-works plan
 * D3, D4). The rules are pure in `posted.ts`; this is the I/O.
 *
 * Every write is one `processFrontMatter` per scene, so the prose is never
 * touched and the change is applied to the CURRENT frontmatter (gotcha 10).
 * The scene open in Write takes that the way it takes a Scene Inspector edit:
 * the disk body still equals its baseline, so `SceneSession` only refreshes
 * its frontmatter copy, with no reload and no conflict banner.
 *
 * Writes run one at a time with the store's refreshes held: measured on a
 * 1,275-chapter serial, a refresh and host re-render after every write cost
 * 160 ms a file, held 8 ms (docs/plans/2026-12-serial-works-phase1.md).
 */

import { App, TFile } from "obsidian";
import { parseNote } from "../lib/frontmatter";
import { PostedOp, applyPostedOp, postedFingerprint, postedOpChanges } from "./posted";

export type PostedAction = "post" | "unpost" | "update";

export interface PostedWriteDeps {
  app: App;
  /** Hold the store's refreshes; returns the release (`ProjectStore.holdRefresh`). */
  holdRefresh: () => () => void;
  /** Save every open editor's pending text first, so the hash is of what the writer sees. */
  flushEditors: () => Promise<void>;
  /** Mark a path as the plugin's own write (`SelfWriteRegistry.mark`). */
  mark: (path: string) => void;
}

export interface PostedWriteOptions {
  /** The release date, for `post`. */
  date?: string;
  /** Called after each file, changed or skipped: `done` of `total` files. */
  onProgress?: (done: number, total: number) => void;
  /**
   * Fingerprints to store instead of each file's current one, by path. Copy for
   * posting passes the bodies it copied, so text edited after the copy still
   * shows as "Edited since posting".
   */
  hashes?: ReadonlyMap<string, string>;
}

export interface PostedWriteResult {
  /** Files whose frontmatter was written. */
  changed: number;
  /** Files looked at (changed or skipped) before finishing or failing. */
  done: number;
  total: number;
  /** The error that stopped the run, if one did. Files before it are written. */
  error?: unknown;
}

/**
 * The op for one file, or null when the file needs no write. Decided from the
 * file's own text, never the metadata cache: the cache is empty for a moment
 * while a just-saved note re-indexes (measured right after the flush above),
 * and skipping on that would report "not posted" without writing it. The op
 * itself is applied again to the current frontmatter inside the write.
 */
async function opFor(
  app: App,
  file: TFile,
  action: PostedAction,
  date: string | undefined,
  given: string | undefined
): Promise<PostedOp | null> {
  if (action === "post" && !date) throw new Error("posted date missing");
  const { data: fm, body } = parseNote(await app.vault.cachedRead(file));
  const hash = action === "unpost" ? "" : given ?? postedFingerprint(body);
  const op: PostedOp =
    action === "post"
      ? { kind: "post", date: date ?? "", hash }
      : action === "update"
        ? { kind: "update", hash }
        : { kind: "unpost" };
  return postedOpChanges(fm, op) ? op : null;
}

/** How long the hold waits at most for the cache to index the last writes. */
const INDEX_WAIT_MS = 3000;

/**
 * Apply `action` to `files`, in order. Never throws: a failure stops the run
 * and comes back as `error`, with the files before it written (each write is
 * whole, and running again skips what's done).
 *
 * The hold is released only once the metadata cache has re-indexed every note
 * written (or after `INDEX_WAIT_MS`). The store's one refresh at release
 * decides by mtime, so a note the cache indexes after it never re-renders
 * anything: measured live, the last of 537 chapters showed as unposted.
 */
export async function writePosted(
  deps: PostedWriteDeps,
  files: readonly TFile[],
  action: PostedAction,
  opts: PostedWriteOptions = {}
): Promise<PostedWriteResult> {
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
      const op = await opFor(deps.app, file, action, opts.date, opts.hashes?.get(file.path));
      if (op) {
        deps.mark(file.path);
        writing = file.path;
        unindexed.add(file.path);
        await deps.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
          applyPostedOp(fm, op);
        });
        writing = null;
        changed++;
      }
      done++;
      opts.onProgress?.(done, total);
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
