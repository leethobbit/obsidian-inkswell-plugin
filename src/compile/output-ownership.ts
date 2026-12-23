/**
 * "Is this existing output file exactly what a previous Inkswell compile wrote?"
 * Only then may a compile replace it without asking (gotcha 25); anything else
 * (a note the writer made, or our output they edited) raises OutputExistsError,
 * and the Compile panel backs it up before replacing it.
 *
 * - md/html: the first-line marker carries a fingerprint of the whole output, so
 *   ANY edit shows (the bare marker of 1.33.2 and before survived edits).
 * - ZIP formats (built-in Word; pandoc docx/epub/odt): the archive comment
 *   `inkswell:compile`, which Word and EPUB editors drop when they save.
 * - Anything else pandoc writes (PDF): this device remembers the bytes'
 *   fingerprint. Another device, or a cleared record, asks once.
 * Pure, no Obsidian import.
 */

import { fingerprint } from "../lib/fingerprint";

/** The bare first-line marker md/html output is built with (then stamped). */
export const COMPILE_MARKER = "<!-- inkswell:compile -->";

const STAMP_RE = /<!-- inkswell:compile fp=(\S+) -->/;

/** `content` (holding {@link COMPILE_MARKER}) with the marker carrying a
 *  fingerprint of `content` itself. No marker → unchanged. */
export function stampText(content: string): string {
  const at = content.indexOf(COMPILE_MARKER);
  if (at < 0) return content;
  const stamp = `<!-- inkswell:compile fp=${fingerprint(content)} -->`;
  return content.slice(0, at) + stamp + content.slice(at + COMPILE_MARKER.length);
}

/** True when `existing` is a {@link stampText} output nobody has edited since
 *  (line endings aside). An unstamped or bare-marker file is not provably ours. */
export function isOwnText(existing: string): boolean {
  const m = STAMP_RE.exec(existing.slice(0, 300));
  if (!m) return false;
  const bare = existing.slice(0, m.index) + COMPILE_MARKER + existing.slice(m.index + m[0].length);
  return fingerprint(bare) === m[1];
}

/** Length + 53-bit cyrb53 of raw bytes (the binary twin of `fingerprint`). */
export function bytesFingerprint(data: Uint8Array): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < data.length; i++) {
    const b = data[i];
    h1 = Math.imul(h1 ^ b, 2654435761);
    h2 = Math.imul(h2 ^ b, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${data.length}:${hash.toString(36)}`;
}
