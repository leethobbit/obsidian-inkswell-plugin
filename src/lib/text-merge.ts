/**
 * Three-way merge of a short text, line by line (pure, Obsidian-free).
 *
 * For prose the writer edits in a copy (a Plan → Overview box) while the note
 * behind it may change elsewhere (Sync from another device, the same note open
 * in a markdown tab). `base` is the text the copy started from, `mine` the
 * writer's version, `theirs` what the note holds now. Each side's changes are
 * worked out against `base` as hunks (runs of replaced lines); hunks that touch
 * different lines are both applied, so a fixed typo in one paragraph and a
 * paragraph added after it on the phone both survive. Where both sides changed
 * the same lines differently, nothing is guessed and nothing is dropped: their
 * version is kept, then the writer's (`conflict` reports it).
 */

export interface MergeResult {
  text: string;
  /** Both sides changed the same lines differently; both versions were kept. */
  conflict: boolean;
}

/** Replace `base[start..end)` with `lines` (an insertion when start === end). */
interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

/** Above this many cells the line LCS isn't worked out (two ~2,000-line
 *  texts): the whole text is then one hunk per side. */
const MAX_CELLS = 4_000_000;

/** For each line of `a`, the index of the line of `b` it's paired with by a
 *  longest common subsequence, or -1. Pairs are strictly increasing. */
function matchLines(a: string[], b: string[]): Int32Array {
  const n = a.length;
  const m = b.length;
  const match = new Int32Array(n).fill(-1);
  if (n === 0 || m === 0 || n * m > MAX_CELLS) return match;
  const w = m + 1;
  const len = new Uint32Array((n + 1) * w); // LCS length of a[i..], b[j..]
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      len[i * w + j] =
        a[i] === b[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      match[i] = j;
      i++;
      j++;
    } else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++;
    else j++;
  }
  return match;
}

/** `other`'s changes against `base`, in base order, never overlapping. */
function hunksOf(base: string[], other: string[]): Hunk[] {
  const match = matchLines(base, other);
  const out: Hunk[] = [];
  let i = 0;
  let k = 0;
  while (i < base.length || k < other.length) {
    if (i < base.length && match[i] === k) {
      i++;
      k++;
      continue;
    }
    let j = i;
    while (j < base.length && match[j] < 0) j++;
    const ke = j < base.length ? match[j] : other.length;
    out.push({ start: i, end: j, lines: other.slice(k, ke) });
    i = j;
    k = ke;
  }
  return out;
}

/** Whether hunk `x` applies wholly before `y` (two insertions at one point don't). */
function before(x: Hunk, y: Hunk): boolean {
  if (x.start === x.end && y.start === y.end && x.start === y.start) return false;
  return x.end <= y.start;
}

/** `base[from..to)` with one side's hunks (all inside that range) applied. */
function sideVersion(base: string[], from: number, to: number, hunks: Hunk[]): string[] {
  const out: string[] = [];
  let pos = from;
  for (const h of hunks) {
    out.push(...base.slice(pos, h.start), ...h.lines);
    pos = h.end;
  }
  out.push(...base.slice(pos, to));
  return out;
}

function sameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

/** Both versions of a conflicting stretch: theirs, then the writer's, apart. */
function keepBoth(theirs: string[], mine: string[]): string[] {
  if (theirs.length === 0) return mine;
  if (mine.length === 0) return theirs;
  const gap = theirs[theirs.length - 1].trim() !== "" && mine[0].trim() !== "";
  return gap ? [...theirs, "", ...mine] : [...theirs, ...mine];
}

/** Merge `mine` and `theirs`, both edited from `base`. Line breaks are "\n". */
export function mergeText(base: string, mine: string, theirs: string): MergeResult {
  if (mine === theirs || theirs === base) return { text: mine, conflict: false };
  if (mine === base) return { text: theirs, conflict: false };

  const o = base.split("\n");
  const ours = hunksOf(o, mine.split("\n"));
  const others = hunksOf(o, theirs.split("\n"));
  const out: string[] = [];
  let conflict = false;
  let pos = 0;
  let a = 0;
  let b = 0;
  while (a < ours.length || b < others.length) {
    const ha = ours[a] as Hunk | undefined;
    const hb = others[b] as Hunk | undefined;
    const first = !hb || (ha && before(ha, hb)) ? ha : !ha || before(hb, ha) ? hb : null;
    if (first) {
      out.push(...o.slice(pos, first.start), ...first.lines);
      pos = first.end;
      if (first === ha) a++;
      else b++;
      continue;
    }
    // ha and hb overlap: take every hunk that reaches into the stretch they cover.
    const mineHunks = [ha as Hunk];
    const theirHunks = [hb as Hunk];
    const from = Math.min((ha as Hunk).start, (hb as Hunk).start);
    let to = Math.max((ha as Hunk).end, (hb as Hunk).end);
    a++;
    b++;
    const reaches = (h: Hunk | undefined): h is Hunk => !!h && (h.start < to || (from === to && h.start === to));
    for (;;) {
      if (reaches(ours[a])) {
        to = Math.max(to, ours[a].end);
        mineHunks.push(ours[a++]);
      } else if (reaches(others[b])) {
        to = Math.max(to, others[b].end);
        theirHunks.push(others[b++]);
      } else break;
    }
    const mineSide = sideVersion(o, from, to, mineHunks);
    const theirSide = sideVersion(o, from, to, theirHunks);
    out.push(...o.slice(pos, from));
    if (sameLines(mineSide, theirSide)) out.push(...mineSide);
    else {
      conflict = true;
      out.push(...keepBoth(theirSide, mineSide));
    }
    pos = to;
  }
  out.push(...o.slice(pos));
  return { text: out.join("\n"), conflict };
}
