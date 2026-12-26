/**
 * `line-paragraphs` compile step (#104): prose typed with one Enter between
 * paragraphs, the way Word and Scrivener do it. PURE, no Obsidian import.
 *
 * Markdown joins lines that have no blank line between them, so Word, PDF and
 * EPUB would run such a scene together into one paragraph, although Obsidian
 * and Write show every line on its own. The step puts the blank lines in on the
 * way to the output; the scene files are never touched. Revise → Analysis finds
 * a scene's paragraphs with the same rule (`src/insight/composition.ts`).
 *
 * More than paragraphs depends on those blank lines. Without them pandoc reads
 * a `***` break as part of the sentence, turns the paragraph above a `---` into
 * a heading, and loses `#` headings, lists and tables. So the rule is "a blank
 * line between any two blocks", and what belongs together stays together: a
 * list, a table, a fenced code block, an HTML block, a comment, and a line the
 * writer ended with `\` or `<br>`. Two trailing spaces are NOT such a line:
 * they're far more often a habit after a full stop, and `trim-blank-lines`
 * removes them anyway.
 *
 * Indentation in front of a paragraph goes: after a blank line, a tab or four
 * spaces would make it a code block. (Not U+3000, the full-width space that
 * opens a Chinese or Japanese paragraph: Markdown gives it no meaning.)
 */

import { htmlTagRe, isBlockHtmlTag } from "../lib/html-tags";
import { HEADING_RE, SCENE_BREAK_RE } from "./docx/blocks";

const FENCE_RE = /^(`{3,}|~{3,})/;
const QUOTE_RE = /^>[ \t]?/;
const LIST_RE = /^(?:[-*+]|\d{1,9}[.)])[ \t]+\S/;
const FOOTNOTE_DEF_RE = /^\[\^[^\]]+\]:/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const INDENT_RE = /^[ \t]+/;
const HARD_BREAK_RE = /(?:\\|<br\s*\/?>)[ \t]*$/i;

export interface LineCounts {
  /** Neighbouring lines of prose that read as separate paragraphs but have no blank line between them. */
  joined: number;
  /** Neighbouring lines that read as ONE wrapped paragraph: the sentence runs on into the next line. */
  wrapped: number;
  /** Paragraphs that do have a blank line between them. */
  separated: number;
}

interface Separated extends LineCounts {
  lines: string[];
}

/** One stretch of lines that stays together. */
interface Chunk {
  lines: string[];
  prose: boolean;
}

/** `body` with a blank line between every two blocks. Frontmatter must be split off already. */
export function separateLines(body: string): string {
  return separate(body.split(/\r\n?|\n/)).lines.join("\n");
}

/** How a scene's paragraphs are typed, for the pre-export check and the notice after a compile. */
export function countLines(body: string): LineCounts {
  const { joined, wrapped, separated } = separate(body.split(/\r\n?|\n/));
  return { joined, wrapped, separated };
}

/**
 * Paragraphs a Word, PDF or EPUB export would run together. 0 for prose
 * hard-wrapped at a fixed width, whose lines SHOULD be joined.
 */
export function paragraphsRunTogether(counts: LineCounts): number {
  return counts.joined > counts.wrapped ? counts.joined : 0;
}

/** True when single line breaks are how this scene separates its paragraphs, not a verse or a letter in it. */
export function isLinePerParagraph(counts: LineCounts): boolean {
  return paragraphsRunTogether(counts) > counts.separated;
}

function separate(src: string[]): Separated {
  const lines: string[] = [];
  const counts: LineCounts = { joined: 0, wrapped: 0, separated: 0 };
  /** The last chunk written, and whether blank lines followed it in the source. */
  let prev: Chunk | null = null;
  let gap = false;
  /** What an indented line would carry on: the list item or footnote above it. */
  let inside: "list" | "note" | null = null;

  for (let i = 0; i < src.length; ) {
    if (!src[i].trim()) {
      lines.push("");
      gap = true;
      i++;
      continue;
    }

    const continues = inside !== null && INDENT_RE.test(src[i]);
    const chunk: Taken = continues
      ? { lines: [src[i]], prose: false, taken: 1, opens: inside }
      : blockChunk(src, i, counts);

    if (prev && !gap) {
      // A list stays tight; every other pair of blocks gets its blank line.
      const tight = continues || (inside === "list" && chunk.opens === "list");
      if (!tight) lines.push("");
      if (prev.prose && chunk.prose) {
        if (runsOn(prev.lines[prev.lines.length - 1], chunk.lines[0])) counts.wrapped++;
        else counts.joined++;
      }
    } else if (prev && gap && prev.prose && chunk.prose) {
      counts.separated++;
    }

    lines.push(...chunk.lines);
    inside = chunk.opens ?? null;
    prev = chunk;
    gap = false;
    i += chunk.taken;
  }
  return { lines, ...counts };
}

interface Taken extends Chunk {
  /** Source lines used up. */
  taken: number;
  /** Set for a list item or a footnote: indented lines after it belong to it. */
  opens?: "list" | "note" | null;
}

function blockChunk(src: string[], i: number, counts: LineCounts): Taken {
  const line = src[i].replace(INDENT_RE, "");
  const asTyped = (end: number): Taken => ({ lines: src.slice(i, end), prose: false, taken: end - i });

  const fence = FENCE_RE.exec(line);
  if (fence) {
    const close = new RegExp(`^[ \\t]*\\${fence[1][0]}{${fence[1].length},}[ \\t]*$`);
    const end = src.findIndex((l, j) => j > i && close.test(l));
    // Never closed: not a code block the writer meant, so the prose below still counts as prose.
    if (end > 0) return asTyped(end + 1);
  }

  // A comment over several lines (only here when "Remove comments" is off): a
  // blank line inside an inline one would end it and show its text.
  const comment = spanEnd(src, i, "%%", "%%") ?? spanEnd(src, i, "<!--", "-->");
  if (comment !== null) return asTyped(comment + 1);

  const html = htmlBlockEnd(src, i, line);
  if (html !== null) return asTyped(html + 1);

  if (line.includes("|") && i + 1 < src.length && src[i + 1].includes("|") && TABLE_SEP_RE.test(src[i + 1])) {
    let end = i + 2;
    while (end < src.length && src[end].trim() && src[end].includes("|")) end++;
    return asTyped(end);
  }

  // Before lists: `* * *` and `- - -` look like items too.
  if (SCENE_BREAK_RE.test(line) || HEADING_RE.test(line)) return { lines: [line], prose: false, taken: 1 };

  // As typed: an item's indentation says how deep it sits.
  if (LIST_RE.test(line)) return { lines: [src[i]], prose: false, taken: 1, opens: "list" };

  if (FOOTNOTE_DEF_RE.test(line)) return { lines: [line], prose: false, taken: 1, opens: "note" };

  if (QUOTE_RE.test(line)) {
    let end = i;
    const inner: string[] = [];
    for (; end < src.length; end++) {
      const l = src[end].replace(INDENT_RE, "");
      if (!QUOTE_RE.test(l)) break;
      inner.push(l.replace(QUOTE_RE, ""));
    }
    const quoted = separate(inner);
    counts.joined += quoted.joined;
    counts.wrapped += quoted.wrapped;
    counts.separated += quoted.separated;
    return { lines: quoted.lines.map((l) => (l ? `> ${l}` : ">")), prose: false, taken: end - i };
  }

  // Prose: one line, plus the lines it was deliberately broken into.
  const lines = [line];
  let end = i + 1;
  while (HARD_BREAK_RE.test(lines[lines.length - 1]) && end < src.length && src[end].trim()) {
    lines.push(src[end].replace(INDENT_RE, ""));
    end++;
  }
  return { lines, prose: true, taken: end - i };
}

/** The line on which a span opened (and left open) on line `i` closes, or null. */
function spanEnd(src: string[], i: number, open: string, close: string): number | null {
  let inside = false;
  for (let at = 0; ; ) {
    const next = src[i].indexOf(inside ? close : open, at);
    if (next < 0) break;
    at = next + (inside ? close : open).length;
    inside = !inside;
  }
  if (!inside) return null;
  const end = src.findIndex((l, j) => j > i && l.includes(close));
  return end < 0 ? null : end;
}

/** `<p align="right">`, `<center>`, `<div>`: to the line with its closing tag, or the last before a blank line. */
function htmlBlockEnd(src: string[], i: number, line: string): number | null {
  const m = htmlTagRe().exec(line);
  if (!m || m.index !== 0 || m[1] === "/" || !isBlockHtmlTag(m[2])) return null;
  if (m[2].toLowerCase() === "hr") return i;
  const close = new RegExp(`</${m[2]}\\s*>`, "i");
  for (let j = i; j < src.length && src[j].trim(); j++) {
    if (close.test(src[j]) || j + 1 >= src.length || !src[j + 1].trim()) return j;
  }
  return i;
}

const SENTENCE_END_RE = /[.!?…:;。！？」』”’"')\]*_—–-]\s*$/;

/** True when `next` carries on the sentence `line` left open, as in text wrapped at a fixed width. */
function runsOn(line: string, next: string): boolean {
  return /^\p{Ll}/u.test(next) && !SENTENCE_END_RE.test(line);
}
