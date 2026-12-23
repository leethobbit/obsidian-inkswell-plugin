/**
 * Cross-scene search — the pure matching core (no Obsidian imports, unit-testable).
 * Mirrors `placeholders.ts`: the panel reads scene bodies, calls in here, and gets
 * back positioned hits it can group and jump to.
 *
 * Matching is a LITERAL substring scan (`indexOf`), never a user-supplied RegExp —
 * so a query like `a.b*c` or `[TODO]` matches those characters exactly and there's
 * no regex-injection surface. The only regex used is a fixed single-character
 * Unicode word-class for whole-word boundary tests, which never contains user input.
 */

import type { SceneMeta, SceneStatus } from "../scenes/scene-meta";

/** Which text a hit came from: the prose body or the `synopsis` frontmatter field. */
export type SearchTarget = "body" | "synopsis";

export interface SearchOptions {
  /** The literal query. Empty → no matches. */
  query: string;
  caseSensitive: boolean;
  /** Require a non-word char (or edge) on both sides of the match. */
  wholeWord: boolean;
}

export interface SearchMatch {
  /** Start offset (inclusive) into the searched string. */
  from: number;
  /** End offset (exclusive). */
  to: number;
  /** 1-based line number within the searched string. */
  line: number;
  /** The match's line, trimmed (and truncated if long), for list display. */
  excerpt: string;
  target: SearchTarget;
}

const EXCERPT_MAX = 120;
/** A word character for whole-word tests: letters, digits, `_`, combining marks
 *  (a Devanagari vowel sign, an NFD accent) and the zero-width joiners Indic
 *  scripts use inside words. A mark after a hit means the word goes on. */
const WORD_CHAR = /[\p{L}\p{N}\p{M}_\u200C\u200D]/u;

/** The whole character (code point) ending at `i`, or undefined at the start. */
function charBefore(text: string, i: number): string | undefined {
  if (i <= 0) return undefined;
  const low = text.charCodeAt(i - 1);
  if (low >= 0xdc00 && low <= 0xdfff && i >= 2) {
    const high = text.charCodeAt(i - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(i - 2, i);
  }
  return text[i - 1];
}

/** The whole character (code point) starting at `i`, or undefined at the end. */
function charAt(text: string, i: number): string | undefined {
  const cp = text.codePointAt(i);
  return cp === undefined ? undefined : String.fromCodePoint(cp);
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

/**
 * Case-fold for matching: lowercase, with final sigma folded to σ (JS lowercases
 * a word-final Σ to ς in context, so text and query could disagree).
 */
function fold(s: string): string {
  return s.toLowerCase().replace(/ς/g, "σ");
}

/**
 * The folded text to search in, and a way back to offsets in the ORIGINAL text.
 * Folding usually keeps the length, so offsets carry over. A Turkish İ lowercases
 * to two code units, which would shift every later hit (#19): then the text is
 * folded per character with a map back, and a hit that starts or ends inside one
 * character's folded form is no hit (`toText` gives null).
 */
function foldForSearch(text: string): {
  hay: string;
  toText: ((from: number, to: number) => [number, number] | null) | null;
} {
  const hay = fold(text);
  if (hay.length === text.length) return { hay, toText: null };
  let built = "";
  const origin: number[] = []; // folded offset → offset of the character it came from
  for (let i = 0; i < text.length; ) {
    const ch = charAt(text, i) ?? "";
    const folded = fold(ch);
    for (let k = 0; k < folded.length; k++) origin.push(i);
    built += folded;
    i += ch.length;
  }
  origin.push(text.length);
  const startsChar = (j: number): boolean => j === 0 || origin[j - 1] !== origin[j];
  return {
    hay: built,
    toText: (from, to) => (startsChar(from) && startsChar(to) ? [origin[from], origin[to]] : null),
  };
}

/**
 * Every non-overlapping occurrence of `opts.query` in `text`, ascending by offset.
 * Case-insensitive by matching case-folded copies; offsets and excerpts always
 * refer to the original text. Whole-word checks look at the characters flanking
 * each hit.
 */
export function findMatches(text: string, opts: SearchOptions, target: SearchTarget): SearchMatch[] {
  const needle = opts.query;
  if (!needle) return [];
  const { hay, toText } = opts.caseSensitive ? { hay: text, toText: null } : foldForSearch(text);
  const find = opts.caseSensitive ? needle : fold(needle);

  const spans: Array<[number, number]> = [];
  let pos = 0;
  for (;;) {
    const i = hay.indexOf(find, pos);
    if (i === -1) break;
    const end = i + find.length;
    const span: [number, number] | null = toText ? toText(i, end) : [i, end];
    const whole =
      span !== null &&
      (!opts.wholeWord || (!isWordChar(charBefore(text, span[0])) && !isWordChar(charAt(text, span[1]))));
    if (span !== null && whole) {
      spans.push(span);
      pos = end; // non-overlapping: skip past this hit
    } else {
      pos = i + 1; // not a hit here; try the next start position
    }
  }
  return annotate(text, spans, target);
}

/**
 * Assign a line number + line excerpt to each ascending span in a single walk
 * over `text` (same shape as `findGaps` in placeholders.ts).
 */
function annotate(text: string, spans: Array<[number, number]>, target: SearchTarget): SearchMatch[] {
  const out: SearchMatch[] = [];
  let idx = 0;
  let line = 1;
  let lineStart = 0;
  for (const [from, to] of spans) {
    while (idx < from) {
      if (text[idx] === "\n") {
        line++;
        lineStart = idx + 1;
      }
      idx++;
    }
    let lineEnd = text.indexOf("\n", from);
    if (lineEnd === -1) lineEnd = text.length;
    const raw = text.slice(lineStart, lineEnd).trim();
    const excerpt = raw.length > EXCERPT_MAX ? `${raw.slice(0, EXCERPT_MAX - 1)}…` : raw;
    out.push({ from, to, line, excerpt, target });
  }
  return out;
}

/**
 * Replace every literal occurrence of `opts.query` in `text` with `replacement`
 * (empty replacement = deletion). Reuses the exact matcher `findMatches` uses, so
 * a preview count always equals the applied count. Body-only callers pass the body.
 */
export function replaceMatches(
  text: string,
  opts: SearchOptions,
  replacement: string
): { text: string; count: number } {
  const matches = findMatches(text, opts, "body");
  if (!matches.length) return { text, count: 0 };
  let out = "";
  let last = 0;
  for (const m of matches) {
    out += text.slice(last, m.from) + replacement;
    last = m.to;
  }
  out += text.slice(last);
  return { text: out, count: matches.length };
}

/**
 * Categorical filters applied to a scene BEFORE its body is read (cheap — reads
 * only the metadata cache). Every set field is an OR-within / AND-across filter:
 * a scene passes when it matches at least one selected value in each active field.
 * Empty arrays = "don't filter on this field".
 */
export interface SearchFilters {
  status?: SceneStatus[];
  pov?: string[];
  chapter?: string[];
  /** Plotline titles (plain, matching `plotlines` frontmatter). */
  plotline?: string[];
  /** Character wikilink strings (e.g. "[[Anna]]"), matched verbatim. */
  character?: string[];
  /** Include archived (`inactive: true`) scenes. */
  includeInactive: boolean;
}

/** Whether a scene's metadata satisfies the active filters. */
export function sceneMatchesFilters(meta: SceneMeta, f: SearchFilters): boolean {
  if (!f.includeInactive && meta.inactive) return false;
  if (f.status?.length && !(meta.status && f.status.includes(meta.status))) return false;
  if (f.pov?.length && !(meta.pov && f.pov.includes(meta.pov))) return false;
  if (f.chapter?.length && !(meta.chapter && f.chapter.includes(meta.chapter))) return false;
  if (f.plotline?.length) {
    const pls = meta.plotlines ?? [];
    if (!f.plotline.some((p) => pls.includes(p))) return false;
  }
  if (f.character?.length) {
    const chars = meta.characters ?? [];
    if (!f.character.some((c) => chars.includes(c))) return false;
  }
  return true;
}
