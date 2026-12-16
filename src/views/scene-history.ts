/**
 * The versions a Write session has held as its on-disk baseline, oldest first:
 * enough to recognize an OLDER COPY OF ITS OWN TEXT coming back (#88).
 *
 * Why: a sync loop can hand a scene's own past back to it. A plugin on another
 * device that re-stamps every note Sync delivers (a "modified" date) sends a
 * copy a few saves old back to the device that is writing; with Obsidian Sync's
 * "Create conflict file" option the original file then takes that older copy.
 * Treated as a stranger's edit, it either reloaded silently over the writer's
 * newest words (clean editor) or raised a conflict that stopped every save
 * (unsaved edits). Neither is right: the copy holds nothing this session hasn't
 * already written past, so the newer text can go straight back over it.
 *
 * The rule: a disk body is SUPERSEDED when it equals an earlier baseline AND
 * this session wrote a later one. Only the session's own writes count — when
 * the later versions all came from another device, the disk going back is
 * that device undoing its own change, and it must still reload.
 *
 * Pure and Obsidian-free (tested in tests/scene-history.test.ts). Bodies are
 * kept as fingerprints, not text: a long session would otherwise hold hundreds
 * of copies of the scene.
 */

import { fingerprint } from "../lib/fingerprint";

interface Entry {
  key: string;
  /** This session wrote this version (vs. loaded it or took it from disk). */
  written: boolean;
}

/** Enough to cover a long sitting of autosaves (one per pause in typing). */
const DEFAULT_LIMIT = 500;

export class BaselineHistory {
  private entries: Entry[] = [];

  constructor(private readonly limit = DEFAULT_LIMIT) {}

  /**
   * `body` is now the baseline: `written` when this session wrote it, false
   * when it was loaded or taken from disk. A repeat of the current baseline
   * (a line-ending-only change, a write of the same words) adds no entry.
   */
  record(body: string, written: boolean): void {
    const key = fingerprint(body);
    const last = this.entries[this.entries.length - 1];
    if (last && last.key === key) {
      if (written) last.written = true;
      return;
    }
    this.entries.push({ key, written });
    if (this.entries.length > this.limit) this.entries.shift();
  }

  /**
   * True when `body` is an earlier baseline that this session has since
   * written past: it holds nothing the session hasn't seen, so overwriting it
   * with newer text loses nothing. False for the current baseline, for text
   * never seen, and for a version only another device moved on from.
   */
  isSuperseded(body: string): boolean {
    const key = fingerprint(body);
    const lastIndex = this.entries.length - 1;
    for (let i = lastIndex; i >= 0; i--) {
      if (this.entries[i].key !== key) continue;
      if (i === lastIndex) return false;
      for (let j = i + 1; j <= lastIndex; j++) {
        if (this.entries[j].written) return true;
      }
      return false;
    }
    return false;
  }
}
