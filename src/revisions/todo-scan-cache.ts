/**
 * Per-scene results of the to-do marker scan, reused while the scene's file is
 * unchanged. The Revision log scans its whole book on every scene switch and
 * every save; with this cache only the scenes that changed are read and
 * scanned again (on a 1,500-chapter serial, ~14 ms of scanning becomes ~1).
 *
 * An entry is valid while the file's stamp (mtime + size) is the one it was
 * scanned at AND the marker set is the same object: `markerSet` memoizes per
 * override, so a changed set (a renamed or added marker) is a new object and
 * drops every entry. A stamp is taken BEFORE the file is read, so a file that
 * changes during the read is stored under its old stamp and scanned again on
 * the next pass, never the other way round.
 *
 * Pure (no Obsidian import), so it's unit-tested directly.
 */

import type { GapHit, MarkerSet } from "../lib/placeholders";

/** A file's identity for the cache: its modification time and size. */
export function fileStamp(stat: { mtime: number; size: number }): string {
  return `${stat.mtime}:${stat.size}`;
}

export class TodoScanCache {
  private entries = new Map<string, { stamp: string; todos: GapHit[] }>();
  private markers: MarkerSet | null = null;

  /** Start a pass with `markers`; another set than last time drops everything. */
  begin(markers: MarkerSet): void {
    if (markers !== this.markers) this.entries.clear();
    this.markers = markers;
  }

  /** The scene's markers, when it was scanned at this stamp. */
  get(path: string, stamp: string): GapHit[] | undefined {
    const e = this.entries.get(path);
    return e && e.stamp === stamp ? e.todos : undefined;
  }

  set(path: string, stamp: string, todos: GapHit[]): void {
    this.entries.set(path, { stamp, todos });
  }

  /** Forget scenes a full pass didn't see (removed from the book, renamed). */
  retain(paths: ReadonlySet<string>): void {
    for (const path of this.entries.keys()) if (!paths.has(path)) this.entries.delete(path);
  }

  get size(): number {
    return this.entries.size;
  }
}
