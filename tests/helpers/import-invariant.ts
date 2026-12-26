/**
 * The importer's never-drops-prose invariant, render side (plan §7 D7, §10):
 * for any ReadResult + ImportPlan, the words of every rendered scene plus the
 * sections of Import notes (minus the syntax the renderer added) are exactly
 * the words of the paragraphs, footnotes and comments, minus what is counted
 * as left out. The word MULTISETS must match, not just their totals, so a
 * lost word can't hide behind a duplicated one.
 *
 * The expected side is computed from the source alone (paragraph runs, notes,
 * comments, the plan's bodies and titles), never from the renderer's output.
 * Paragraphs in no scene and no skipped segment must be a title (a chapter,
 * part or scene heading, a subtitle) or a scene break: their text lives in
 * the title, and their footnotes, comments and images must reach Import notes.
 *
 * Usage: `expectNoProseDropped(read, plan, opts)` in any test that has a
 * ReadResult (constructed, or from the readers).
 */
import { expect } from "vitest";
import {
  allScenes,
  defaultIsBreak,
  importNotesParts,
  plainText,
  renderScene,
  type SceneRenderOptions,
} from "../../src/import/to-markdown";
import type { ImportPlan, ImportRun, ReadResult, SourcePara } from "../../src/import/types";
import { flattenLinkSyntax } from "../../src/compile/steps";
import { scanPlaceholders } from "../../src/lib/placeholders";
import { stripMarkdown, tokenizeWords } from "../../src/lib/wordcount";

export interface InvariantReport {
  expected: string[];
  actual: string[];
  /** Comments left out, as renderScene reported them (scenes only). */
  sceneOmitted: number;
  /** Comments left out, as the Import notes header counts them (everything). */
  headerOmitted: number;
  /** Comment anchors with text: in scene bodies, and in the whole document. */
  sceneAnchors: number;
  allAnchors: number;
}

export function expectNoProseDropped(
  read: ReadResult,
  plan: ImportPlan,
  opts: Partial<SceneRenderOptions> = {},
): InvariantReport {
  const r = checkNoProseDropped(read, plan, opts);
  expect(diff(r.actual, r.expected), "words rendered that aren't in the source").toEqual([]);
  expect(diff(r.expected, r.actual), "words in the source that weren't rendered").toEqual([]);
  const omit = (opts.comments ?? plan.rules.comments) === "omit";
  expect(r.sceneOmitted, "scenes count the comments they leave out").toBe(omit ? r.sceneAnchors : 0);
  expect(r.headerOmitted, "Import notes counts every comment left out").toBe(omit ? r.allAnchors : 0);
  return r;
}

export function checkNoProseDropped(
  read: ReadResult,
  plan: ImportPlan,
  partial: Partial<SceneRenderOptions> = {},
): InvariantReport {
  const opts: SceneRenderOptions = {
    comments: plan.rules.comments,
    imageLink: (key) => `Images/${key}`,
    ...partial,
  };
  const isBreak = opts.isBreak ?? defaultIsBreak;

  // --- Rendered side ---------------------------------------------------------
  const actual: string[] = [];
  let sceneOmitted = 0;
  for (const scene of allScenes(plan)) {
    const r = renderScene(read, scene.body, opts);
    sceneOmitted += r.omittedComments;
    actual.push(...renderedWords(read, r.markdown));
  }
  const parts = importNotesParts(read, plan, { sourceName: "x.docx", at: "2026-12-23T10:00" }, opts);
  for (const s of parts.sections) actual.push(...renderedWords(read, s.markdown));
  const line = /- Comments left out: ([\d,]+)/.exec(parts.header);
  const headerOmitted = line ? Number(line[1].replace(/,/g, "")) : NaN;

  // --- Expected side ---------------------------------------------------------
  const expected: string[] = [];
  let anchors = 0;
  const atomWords = (runs: ImportRun[], seen: Set<string>) => {
    for (const r of runs) {
      if ("comment" in r) {
        const c = read.comments.get(r.comment);
        if (!c || !c.text.trim()) continue;
        anchors++;
        if (opts.comments === "notes") expected.push("NOTE", ...tokenizeWords(`${c.text} ${c.author ?? ""}`));
      } else if ("note" in r && read.notes.has(r.note) && !seen.has(r.note)) {
        seen.add(r.note);
        // A Markdown footnote is copied as written, label included.
        const at = read.noteSource?.get(r.note);
        if (at) expected.push(...mdWords((read.source ?? "").slice(at.src[0], at.src[1])));
        for (const p of read.notes.get(r.note) ?? []) {
          if (!at) expected.push(...tokenizeWords(plainText(p)));
          atomWords(p, seen);
        }
      }
    }
  };
  const runsOf = (p: SourcePara) => (p.kind === "table" ? (p.rows ?? []).flat(2) : p.runs);
  // A table's cells are separate words: never run one cell's text into the next.
  const textOf = (p: SourcePara) =>
    p.kind === "table" ? (p.rows ?? []).map((row) => row.map(plainText).join(" ")).join(" ") : plainText(p.runs);
  const prose = (p: SourcePara) => (read.from === "md" ? mdParaWords(read, p) : tokenizeWords(textOf(p)));
  const take = (body: number[], seen: Set<string>) => {
    for (const i of body) {
      const p = read.paras[i];
      if (!isBreak(p)) expected.push(...prose(p));
      atomWords(runsOf(p), seen);
    }
  };

  const scenes = allScenes(plan);
  for (const s of scenes) take(s.body, new Set()); // footnotes number per scene
  const sceneAnchors = anchors;
  const skipped = plan.segments.filter((s) => s.action === "skip");
  const notesSeen = new Set<string>(); // Import notes is one note
  for (const seg of skipped) take(seg.body, notesSeen);
  const placed = new Set([...scenes.flatMap((s) => s.body), ...skipped.flatMap((s) => s.body)]);
  const titles = [
    ...plan.acts.map((a) => a.title),
    ...plan.chapters.map((c) => c.title),
    ...scenes.map((s) => s.title),
    ...plan.segments.map((s) => s.title),
    plan.suggestedTitle ?? "",
  ].map(titleKey);
  read.paras.forEach((p, i) => {
    if (placed.has(i)) return;
    const text = textOf(p).trim();
    const structural = !text || isBreak(p) || titles.some((t) => t.includes(titleKey(text)));
    if (structural) atomWords(runsOf(p), notesSeen);
    else take([i], notesSeen); // "Not placed in a scene"
  });

  return {
    expected: [...expected].sort(),
    actual: [...actual].sort(),
    sceneOmitted,
    headerOmitted,
    sceneAnchors,
    allAnchors: anchors,
  };
}

/** Titles compare on letters and digits (the splitter normalizes them; a heading's note may leave a space). */
const titleKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Multiset difference a − b. */
function diff(a: string[], b: string[]): string[] {
  const left = new Map<string, number>();
  for (const w of b) left.set(w, (left.get(w) ?? 0) + 1);
  const out: string[] = [];
  for (const w of a) {
    const n = left.get(w) ?? 0;
    if (n) left.set(w, n - 1);
    else out.push(w);
  }
  return out;
}

// --- Reading rendered Markdown back to words ---------------------------------

const ASCII_PUNCT = new Set("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~");
const TAG_RE = /^<(\/?)([a-z]+)\b[^<>]*>/i;

/** The words of rendered Markdown, with the renderer's syntax taken out. */
export function renderedWords(read: ReadResult, md: string): string[] {
  if (read.from === "md") return mdWords(md);
  const words: string[] = [];
  // To-do markers (comments, and bracketed markers that were prose) are read
  // raw, as the scanner reads them: the renderer doesn't escape inside them.
  let text = "";
  let at = 0;
  // A marker takes no room: a comment's anchor sits inside the text.
  for (const m of scanPlaceholders(md)) {
    text += md.slice(at, m.from);
    words.push(...tokenizeWords(md.slice(m.from, m.to)));
    at = m.to;
  }
  text += md.slice(at);
  text = text
    .replace(/!\[\[[^\]]*\]\]/g, " ")
    .replace(/^(\s*)\[\^\d+\]:/gm, "$1 ")
    // A footnote reference, unless its bracket is escaped (then it's prose).
    .replace(/(\\*)\[\^\d+\]/g, (m: string, slashes: string) => (slashes.length % 2 ? m : `${slashes} `))
    .replace(/^(\s*(?:>\s*)?)\d{1,9}\.(?=\s)/gm, "$1 ")
    .replace(/^\|(?:\s*-{3}\s*\|)+\s*$/gm, " ");
  // Links read as their text, as compile reads them.
  words.push(...tokenizeWords(unmark(flattenLinkSyntax(text))));
  return words;
}

/** Remove emphasis delimiters, tags and code fences; unescape. */
function unmark(md: string): string {
  let out = "";
  let i = 0;
  while (i < md.length) {
    const c = md[i];
    if (c === "\\" && i + 1 < md.length && ASCII_PUNCT.has(md[i + 1])) {
      out += md[i + 1];
      i += 2;
    } else if (c === "`") {
      let n = 1;
      while (md[i + n] === "`") n++;
      const ticks = "`".repeat(n);
      const end = md.indexOf(ticks, i + n);
      if (end < 0) {
        out += ticks;
        i += n;
      } else {
        out += md.slice(i + n, end).trim();
        i = end + n;
      }
    } else if (c === "*") {
      i++;
    } else if (c === "~" && md[i + 1] === "~") {
      i += 2;
    } else if (c === "<" && TAG_RE.test(md.slice(i))) {
      const tag = TAG_RE.exec(md.slice(i)) as RegExpExecArray;
      out += tag[2].toLowerCase() === "br" ? " " : "";
      i += tag[0].length;
    } else if (md.startsWith("&amp;", i)) {
      out += "&";
      i += 5;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

// --- Markdown sources -----------------------------------------------------------

const DATA_DEF_RE = /^ {0,3}\[[^\]\n]+\]:[ \t]*<?data:[^\n]*$/gm;
// Reference-style images (`![alt][label]`, `![alt][]`, `![label]`): a data-URI
// one becomes an embed, so none of them count.
const IMAGE_REF_RE = /!\[[^\]\n]*\](?:\[[^\]\n]*\])?(?!\()/g;

/** Words of Markdown source or output, the same way on both sides. */
function mdWords(md: string): string[] {
  const text = md.replace(/!\[\[[^\]]*\]\]/g, " ").replace(DATA_DEF_RE, " ").replace(IMAGE_REF_RE, " ");
  return tokenizeWords(stripMarkdown(text, { stripFrontmatter: false }));
}

function mdParaWords(read: ReadResult, p: SourcePara): string[] {
  if (!p.src || read.source === undefined) return tokenizeWords(plainText(p.runs));
  return mdWords(read.source.slice(p.src[0], p.src[1]));
}
