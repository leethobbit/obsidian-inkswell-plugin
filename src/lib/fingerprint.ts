/**
 * A short, stable fingerprint of a text: length + 53-bit cyrb53 hash, with
 * line endings normalized to "\n" first (line endings never matter, like
 * `sameText`). Pure, no Obsidian import.
 *
 * Used where a whole body would be too much to keep: a Write session's earlier
 * baselines (`src/views/scene-history.ts`, #88) and a posted chapter's body
 * (`postedHash`, `src/serial/posted.ts`). A false match would let a save
 * overwrite unseen text, so length and hash must both agree; at a few hundred
 * entries the odds are nil.
 */

import { toLf } from "./line-endings";

export function fingerprint(text: string): string {
  const s = toLf(text);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${s.length}:${hash.toString(36)}`;
}
