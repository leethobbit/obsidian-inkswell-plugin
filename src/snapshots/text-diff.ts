/**
 * Prose diff for Compare (scene snapshots). Pure (no Obsidian).
 *
 * Paragraphs first (blank-line separated), then words inside a changed
 * paragraph, so a revised sentence reads as a few struck and inserted words
 * rather than a whole paragraph swapped out. Common leading and trailing
 * paragraphs are peeled off before the LCS table, which keeps the table small
 * for the usual edit (a few paragraphs touched in a long scene); a middle too
 * big for the table falls back to "these paragraphs were replaced".
 */

export type SegKind = "same" | "removed" | "added";

/** A run of text inside a changed paragraph. */
export interface Seg {
  kind: SegKind;
  text: string;
}

export type DiffRow =
  /** An unchanged paragraph shown for context. */
  | { kind: "same"; text: string }
  /** Unchanged paragraphs folded away. */
  | { kind: "fold"; count: number }
  /** A paragraph only in the old text. */
  | { kind: "removed"; text: string }
  /** A paragraph only in the new text. */
  | { kind: "added"; text: string }
  /** A paragraph in both, edited: word-level runs. */
  | { kind: "changed"; segs: Seg[] };

export interface ProseDiff {
  rows: DiffRow[];
  /** Words only in the new text / only in the old text. */
  wordsAdded: number;
  wordsRemoved: number;
  /** True when the texts have the same paragraphs. */
  identical: boolean;
}

type Op<T> = { kind: SegKind; item: T };

/** Largest LCS table (cells) before the middle is treated as a replacement. */
const MAX_CELLS = 2_000_000;

/** Below this share of common words, an edited paragraph shows as removed + added. */
const MIN_SIMILARITY = 0.4;

/** LCS-based diff of two sequences; null when the table would be too large. */
function lcsDiff<T>(a: readonly T[], b: readonly T[]): Op<T>[] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const ops: Op<T>[] = [];
  for (let i = 0; i < start; i++) ops.push({ kind: "same", item: a[i] });
  const n = endA - start;
  const m = endB - start;
  if (n > 0 && m > 0) {
    if ((n + 1) * (m + 1) > MAX_CELLS) return null;
    // table[i][j] = LCS length of a[start+i..endA) and b[start+j..endB)
    const w = m + 1;
    const table = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * w + j] =
          a[start + i] === b[start + j]
            ? table[(i + 1) * w + j + 1] + 1
            : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) {
        ops.push({ kind: "same", item: a[start + i] });
        i++;
        j++;
      } else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) {
        ops.push({ kind: "removed", item: a[start + i++] });
      } else {
        ops.push({ kind: "added", item: b[start + j++] });
      }
    }
    while (i < n) ops.push({ kind: "removed", item: a[start + i++] });
    while (j < m) ops.push({ kind: "added", item: b[start + j++] });
  } else {
    for (let i = start; i < endA; i++) ops.push({ kind: "removed", item: a[i] });
    for (let j = start; j < endB; j++) ops.push({ kind: "added", item: b[j] });
  }
  for (let i = endA; i < a.length; i++) ops.push({ kind: "same", item: a[i] });
  return ops;
}

/** Blank-line separated paragraphs, line endings normalized, outer blank lines dropped. */
export function paragraphs(text: string): string[] {
  const lf = text.replace(/\r\n?/g, "\n").trim();
  return lf ? lf.split(/\n[ \t]*\n\s*/) : [];
}

/** Words, runs of spaces and single punctuation marks: joined back they give the text. */
function tokens(text: string): string[] {
  return text.match(/\s+|[\p{L}\p{N}\p{M}'’_-]+|[^\s\p{L}\p{N}\p{M}'’_-]/gu) ?? [];
}

const isWord = (t: string): boolean => /[\p{L}\p{N}]/u.test(t);

/** Count words in tokens / text (a token with a letter or digit). */
const wordsIn = (text: string): number => tokens(text).filter(isWord).length;

/** Merge adjacent runs of the same kind. */
function mergeSegs(ops: Op<string>[]): Seg[] {
  const out: Seg[] = [];
  for (const op of ops) {
    const last = out[out.length - 1];
    if (last && last.kind === op.kind) last.text += op.item;
    else out.push({ kind: op.kind, text: op.item });
  }
  return out;
}

/**
 * Word runs for an edited paragraph, or null when the two have too little in
 * common to read as one paragraph edited (then it's shown removed + added).
 */
function wordDiff(before: string, after: string): Seg[] | null {
  const ops = lcsDiff(tokens(before), tokens(after));
  if (!ops) return null;
  // Similarity = 2·shared words / (words before + words after).
  let shared = 0;
  let unshared = 0;
  for (const op of ops) {
    if (!isWord(op.item)) continue;
    if (op.kind === "same") shared++;
    else unshared++;
  }
  const total = 2 * shared + unshared;
  if (total > 0 && (2 * shared) / total < MIN_SIMILARITY) return null;
  return mergeSegs(ops);
}

/**
 * Diff `before` (the snapshot) against `after` (the scene now). Unchanged
 * paragraphs more than `context` away from a change are folded.
 */
export function diffProse(before: string, after: string, context = 1): ProseDiff {
  const a = paragraphs(before);
  const b = paragraphs(after);
  const ops: Op<string>[] = lcsDiff(a, b) ?? [
    ...a.map((item) => ({ kind: "removed" as const, item })),
    ...b.map((item) => ({ kind: "added" as const, item })),
  ];

  // Pair each block of removals with the additions right after it.
  const raw: DiffRow[] = [];
  let wordsAdded = 0;
  let wordsRemoved = 0;
  for (let k = 0; k < ops.length; ) {
    if (ops[k].kind === "same") {
      raw.push({ kind: "same", text: ops[k].item });
      k++;
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    while (k < ops.length && ops[k].kind !== "same") {
      if (ops[k].kind === "removed") removed.push(ops[k].item);
      else added.push(ops[k].item);
      k++;
    }
    const pairs = Math.min(removed.length, added.length);
    for (let p = 0; p < pairs; p++) {
      const segs = wordDiff(removed[p], added[p]);
      if (segs) {
        raw.push({ kind: "changed", segs });
        for (const s of segs) {
          if (s.kind === "added") wordsAdded += wordsIn(s.text);
          else if (s.kind === "removed") wordsRemoved += wordsIn(s.text);
        }
      } else {
        raw.push({ kind: "removed", text: removed[p] }, { kind: "added", text: added[p] });
        wordsRemoved += wordsIn(removed[p]);
        wordsAdded += wordsIn(added[p]);
      }
    }
    for (const text of removed.slice(pairs)) {
      raw.push({ kind: "removed", text });
      wordsRemoved += wordsIn(text);
    }
    for (const text of added.slice(pairs)) {
      raw.push({ kind: "added", text });
      wordsAdded += wordsIn(text);
    }
  }

  const identical = raw.every((r) => r.kind === "same");
  // Fold unchanged paragraphs that aren't near a change.
  const near = new Set<number>();
  raw.forEach((r, i) => {
    if (r.kind === "same") return;
    for (let d = -context; d <= context; d++) near.add(i + d);
  });
  const rows: DiffRow[] = [];
  let folded = 0;
  raw.forEach((r, i) => {
    if (r.kind === "same" && !near.has(i)) {
      folded++;
      return;
    }
    if (folded) rows.push({ kind: "fold", count: folded });
    folded = 0;
    rows.push(r);
  });
  if (folded) rows.push({ kind: "fold", count: folded });
  return { rows, wordsAdded, wordsRemoved, identical };
}
