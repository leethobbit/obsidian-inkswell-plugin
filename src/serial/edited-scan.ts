/**
 * "Edited since posting" (serial-works plan D4): which posted scenes' bodies
 * no longer match the fingerprint stored when they were posted. Pure, no
 * Obsidian import: the body reader is injected.
 *
 * Knowing means reading every posted body, so only Publish → Release runs it,
 * lazily, and each body's fingerprint is cached by path and mtime: a re-render
 * after one chapter changes reads that chapter again and nothing else. Never
 * on Home, never per keystroke.
 */

import { postedFingerprint } from "./posted";

/** The file facts the cache needs (a `TFile` satisfies it). */
export interface ScanFile {
  path: string;
  stat: { mtime: number };
}

export class PostedBodyCache<F extends ScanFile = ScanFile> {
  private cache = new Map<string, { mtime: number; hash: string }>();

  /** `readBody` returns the note's body with its frontmatter removed. */
  constructor(private readBody: (file: F) => Promise<string>) {}

  /** The posted fingerprint of the file's current body. */
  async fingerprint(file: F): Promise<string> {
    const hit = this.cache.get(file.path);
    if (hit && hit.mtime === file.stat.mtime) return hit.hash;
    const hash = postedFingerprint(await this.readBody(file));
    this.cache.set(file.path, { mtime: file.stat.mtime, hash });
    return hash;
  }

  /** Drop entries for paths no longer asked about (renamed or deleted notes). */
  retain(paths: ReadonlySet<string>): void {
    for (const p of [...this.cache.keys()]) if (!paths.has(p)) this.cache.delete(p);
  }
}

/** One posted scene to check. */
export interface PostedScene<F extends ScanFile = ScanFile> {
  file: F;
  /** The `postedHash` stored on it; a scene without one is never "edited". */
  postedHash: string | null;
}

/**
 * The paths of the scenes whose body changed since posting. Reads one file at
 * a time (each read yields), and stops early, returning null, once `current()`
 * says the result is no longer wanted (the panel re-rendered meanwhile).
 */
export async function scanEdited<F extends ScanFile>(
  scenes: readonly PostedScene<F>[],
  cache: PostedBodyCache<F>,
  current: () => boolean = () => true
): Promise<Set<string> | null> {
  const edited = new Set<string>();
  for (const s of scenes) {
    if (!s.postedHash) continue;
    if (!current()) return null;
    if ((await cache.fingerprint(s.file)) !== s.postedHash) edited.add(s.file.path);
  }
  return current() ? edited : null;
}
