/**
 * Writes a scene's posting state (`posted`, `postedHash`; serial-works plan
 * D3, D4). The rules are pure in `posted.ts`; the bulk write (one
 * `processFrontMatter` per note, store refreshes held, prose never touched)
 * is `writeFrontmatterBulk` in `src/lib/bulk-frontmatter.ts`.
 */

import type { TFile } from "obsidian";
import { BulkWriteDeps, BulkWriteResult, writeFrontmatterBulk } from "../lib/bulk-frontmatter";
import { PostedOp, applyPostedOp, postedFingerprint, postedOpChanges } from "./posted";

export type PostedAction = "post" | "unpost" | "update";

export type PostedWriteDeps = BulkWriteDeps;
export type PostedWriteResult = BulkWriteResult;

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

/** The op for one file, or null when the file needs no write (decided from its own text). */
function opFor(
  fm: Record<string, unknown>,
  body: string,
  action: PostedAction,
  date: string | undefined,
  given: string | undefined
): PostedOp | null {
  if (action === "post" && !date) throw new Error("posted date missing");
  const hash = action === "unpost" ? "" : given ?? postedFingerprint(body);
  const op: PostedOp =
    action === "post"
      ? { kind: "post", date: date ?? "", hash }
      : action === "update"
        ? { kind: "update", hash }
        : { kind: "unpost" };
  return postedOpChanges(fm, op) ? op : null;
}

/**
 * Apply `action` to `files`, in order. Never throws: a failure stops the run
 * and comes back as `error`, with the files before it written (each write is
 * whole, and running again skips what's done). The op is applied again to
 * the current frontmatter inside the write.
 */
export function writePosted(
  deps: PostedWriteDeps,
  files: readonly TFile[],
  action: PostedAction,
  opts: PostedWriteOptions = {}
): Promise<PostedWriteResult> {
  return writeFrontmatterBulk(
    deps,
    files,
    (fm, body, file) => {
      const op = opFor(fm, body, action, opts.date, opts.hashes?.get(file.path));
      return op ? (current) => applyPostedOp(current, op) : null;
    },
    opts.onProgress
  );
}
