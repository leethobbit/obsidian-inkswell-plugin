/**
 * Manuscript importer, stage 3: a scene's source paragraphs → the Markdown of
 * its note body, and the text of `Import notes.md`. PURE: no Obsidian, DOM or
 * Node API. Design: docs/plans/2026-12-docx-import.md §3, §6.1, §7 D7, §10.
 *
 * `.docx` runs are serialized with MINIMAL escaping: a character is escaped
 * only where, next to the characters actually written beside it, it would
 * read as Markdown, Obsidian syntax or compile's link flattening, so `f***ing`
 * becomes `f\*\*\*ing` but `5 * 3` stays as typed. Formatting uses the syntax
 * the Write editor, reading view and compile all read: `**bold**`, `*italic*`,
 * `~~strike~~`, `<u>`, `<sup>`, `<sub>`, `<mark>`, `` `code` ``,
 * `[text](url)`, `<p align="center">`. Delimiters are chosen by CommonMark's
 * flanking rules, then every chunk is checked as it's written: compile's own
 * parser (`parseInline`) must read back the same runs, and a span that
 * wouldn't is written with HTML tags (`<b>`, `<i>`, `<s>`), which it always
 * reads. Compile strips comment markers before it parses, so a marker never
 * sits where its removal would change what's around it (`settleComments`).
 *
 * `.md`/`.txt` prose is never re-serialized: a scene is the exact source slice
 * (plan §6.1); break lines become `* * *` and decoded data-URI images become
 * `![[…]]` embeds. A footnote's definition, wherever the source keeps it, is
 * copied to the end of every scene that refers to it (it stays in place when it
 * already sits inside that scene).
 */
import { parseInline, type Run, type TextRun } from "../compile/docx/blocks";
import { inlineImageKey, refImageKey } from "./md-read";
import type {
  ImportPlan,
  ImportRun,
  ImportTextRun,
  PlanScene,
  PlanSegment,
  ReadResult,
  RenderOptions,
  RenderedScene,
  SegmentKind,
  SourcePara,
  SplitRules,
} from "./types";

export interface SceneRenderOptions extends RenderOptions {
  /**
   * Which body paragraphs are scene breaks, written as `* * *` (they're in a
   * body only when scenes weren't split). Pass the splitter's own rule so the
   * two agree. Default: `kind: "rule"` and the lines that are Markdown or
   * compile syntax for a break (`***`, `---`, `___`, `#`, `§`…).
   */
  isBreak?: (para: SourcePara) => boolean;
}

/** The scene-break line every break paragraph becomes. */
export const BREAK_LINE = "* * *";

/** The to-do marker keyword comments become (a shipped marker: matched forever, gotcha 22). */
export const COMMENT_KEYWORD = "NOTE";

// ---------------------------------------------------------------------------
// Scene rendering

/** Render one scene (or any list of paragraphs) as note-body Markdown. */
export function renderScene(read: ReadResult, body: number[], opts: SceneRenderOptions): RenderedScene {
  const ctx = newContext(read, opts);
  const markdown = renderBody(ctx, body);
  return { markdown: joinWithNotes(markdown, renderNoteDefs(ctx)), omittedComments: ctx.omittedComments };
}

interface NoteState {
  numbers: Map<string, number>;
  /** Keys numbered but not yet defined, in number order. */
  pending: string[];
  next: number;
}

interface Ctx {
  read: ReadResult;
  opts: SceneRenderOptions;
  isBreak: (para: SourcePara) => boolean;
  notes: NoteState;
  omittedComments: number;
}

function newContext(read: ReadResult, opts: SceneRenderOptions, notes?: NoteState): Ctx {
  return {
    read,
    opts,
    isBreak: opts.isBreak ?? defaultIsBreak,
    notes: notes ?? { numbers: new Map(), pending: [], next: 1 },
    omittedComments: 0,
  };
}

function renderBody(ctx: Ctx, body: number[]): string {
  return ctx.read.from === "md" ? renderMdBody(ctx, body) : renderDocxBody(ctx, body);
}

function joinWithNotes(markdown: string, defs: string): string {
  if (!defs) return markdown;
  return markdown ? `${markdown}\n\n${defs}` : defs;
}

// Compile's scene-break lines (blocks.ts SCENE_BREAK_RE) plus Markdown's.
const MD_BREAK_TEXT_RE = /^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,}|(?:~\s*){3,}|#|§)$/;

/** The default break rule (see {@link SceneRenderOptions.isBreak}). */
export function defaultIsBreak(para: SourcePara): boolean {
  if (para.kind === "rule") return true;
  if (para.kind !== "para") return false;
  const text = plainText(para.runs).replace(/[\s\u00a0]+/g, " ").trim();
  return MD_BREAK_TEXT_RE.test(text);
}

/**
 * The text of a run list: line breaks, footnote references and images read
 * as spaces; a comment's anchor takes no room (it sits inside the text).
 */
export function plainText(runs: ImportRun[]): string {
  let out = "";
  for (const r of runs) out += "text" in r ? r.text : "comment" in r ? "" : " ";
  return out;
}

// ---------------------------------------------------------------------------
// .docx: paragraphs → blocks

interface ListLevel {
  ordered: boolean;
  /** Width of this level's marker plus its space: where its content starts. */
  width: number;
  count: number;
}

function renderDocxBody(ctx: Ctx, body: number[]): string {
  const out: string[] = [];
  let list: ListLevel[] = [];
  let prev: "list" | "quote" | "block" | null = null;
  for (const index of body) {
    const para = ctx.read.paras[index];
    if (!para) continue;
    const quote = para.role === "quote" && para.kind === "para" && !para.level;
    const isList = !!para.list && para.kind === "para" && !para.level && !ctx.isBreak(para);
    const lines = isList ? renderListItem(ctx, para, list) : renderBlock(ctx, para);
    // A dropped (empty) paragraph between items doesn't end the list.
    if (!lines.length) continue;
    if (!isList) list = [];
    const prefixed = quote ? lines.map((l) => (l ? `> ${l}` : ">")) : lines;
    const kind = isList ? "list" : quote ? "quote" : "block";
    if (out.length) {
      // A list's items stay one tight list; quote paragraphs stay one quote.
      if (kind === "list" && prev === "list") out.push("\n");
      else if (kind === "quote" && prev === "quote") out.push("\n>\n");
      else out.push("\n\n");
    }
    out.push(prefixed.join("\n"));
    prev = kind;
  }
  return out.join("");
}

/** One non-list paragraph → its lines (empty when nothing is left to write). */
function renderBlock(ctx: Ctx, para: SourcePara): string[] {
  if (ctx.isBreak(para)) {
    // A footnote, comment or image on the break line follows it.
    const atoms = paraAtoms(para)
      .map((a) => renderAtom(ctx, a))
      .join("");
    return atoms ? [BREAK_LINE, "", atoms] : [BREAK_LINE];
  }
  if (para.kind === "table") return renderTable(ctx, para.rows ?? []);
  if (para.level) {
    const text = joinLines(renderLines(ctx, para.runs, HEADING_FRAME), " ").trim();
    if (!text) return [];
    return [`${"#".repeat(Math.min(6, Math.max(1, para.level)))} ${escapeTrailingHashes(text)}`];
  }
  if (para.align === "center" || para.align === "right") {
    const text = joinLines(renderLines(ctx, para.runs, HTML_FRAME), "<br>");
    return text.trim() ? [`<p align="${para.align}">${text}</p>`] : [];
  }
  return hardBreakLines(renderLines(ctx, para.runs, LINE_FRAME), "");
}

function renderListItem(ctx: Ctx, para: SourcePara, list: ListLevel[]): string[] {
  const spec = para.list ?? { depth: 0, ordered: false };
  const depth = Math.max(0, Math.min(8, spec.depth));
  // Missing parent levels (a list that starts deep) get a bullet's width.
  while (list.length < depth) list.push({ ordered: false, width: 2, count: 0 });
  list.length = depth + 1;
  const level = list[depth];
  if (!level || level.ordered !== spec.ordered) list[depth] = { ordered: spec.ordered, width: 2, count: 0 };
  const cur = list[depth];
  cur.count++;
  const marker = spec.ordered ? `${cur.count}.` : "-";
  cur.width = marker.length + 1;
  const lines = renderLines(ctx, para.runs, LINE_FRAME);
  if (!lines.some((l) => l.trim())) {
    cur.count--;
    return [];
  }
  // Children indent to the parent's content column: CommonMark nests them,
  // and compile's list reader (two spaces a level) reads the same depth.
  const indent = " ".repeat(list.slice(0, depth).reduce((n, l) => n + l.width, 0));
  const cont = indent + " ".repeat(cur.width);
  return hardBreakLines(lines, cont).map((l, i) => (i === 0 ? `${indent}${marker} ${l.slice(cont.length)}` : l));
}

/**
 * Lines joined by Markdown hard breaks (a trailing `\`, which compile reads
 * as a line break too); `indent` prefixes every line.
 */
function hardBreakLines(lines: string[], indent: string): string[] {
  if (!lines.some((l) => l.trim())) return [];
  return lines.map((l, i) => `${indent}${i < lines.length - 1 ? `${l}\\` : l}`);
}

function joinLines(lines: string[], sep: string): string {
  return lines.filter((l) => l.trim()).join(sep);
}

function renderTable(ctx: Ctx, rows: ImportRun[][][]): string[] {
  const cells = rows.map((row) => row.map((cell) => joinLines(renderLines(ctx, cell, CELL_FRAME), "<br>").trim()));
  if (!cells.some((r) => r.some((c) => c))) return [];
  const width = Math.max(1, ...cells.map((r) => r.length));
  const line = (r: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ")} |`.replace(/ {2}\|/g, " |");
  return [line(cells[0]), `| ${Array.from({ length: width }, () => "---").join(" | ")} |`, ...cells.slice(1).map(line)];
}

/** A heading's closing `#`s would be read as syntax and dropped. */
function escapeTrailingHashes(text: string): string {
  return /(?:^|\s)#+$/.test(text) ? text.replace(/#+$/, (h) => `\\${h}`) : text;
}

// ---------------------------------------------------------------------------
// Inline: runs → lines

type Atom = { note: string } | { comment: string } | { image: string; alt?: string };

/**
 * A run list → one rendered string per line (a `{br}` starts the next). Lines
 * are split into chunks at footnote references, comments and images, which
 * close any open formatting (so Write, whose scanner works per line and keeps
 * emphasis out of to-do markers, shows the same thing).
 */
function renderLines(ctx: Ctx, runs: ImportRun[], frame: LineFrame): string[] {
  const lines: ImportRun[][] = [[]];
  for (const r of runs) {
    if ("br" in r) lines.push([]);
    else lines[lines.length - 1].push(r);
  }
  const out = lines.map((line) => renderLine(ctx, line, frame));
  // Breaks at the very start or end of a paragraph show nothing.
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out;
}

/** Where a rendered line lands, for the escaping at its edges. */
interface LineFrame {
  /** The line starts an output line: line-start syntax (`# `, `- `, `1. `) is escaped. */
  lineStart: boolean;
  /** The output character just before / after each line; undefined at a line's edge. */
  lead?: string;
  tail?: string;
  /** Inside a table cell: `|` is escaped. */
  table?: boolean;
}

/** Paragraph, list item, quote and footnote lines. */
const LINE_FRAME: LineFrame = { lineStart: true };
/** A heading's text, after `# `. */
const HEADING_FRAME: LineFrame = { lineStart: false, lead: " " };
/** Lines between HTML tags (`<p align>`, `<br>`, `</p>`). */
const HTML_FRAME: LineFrame = { lineStart: false, lead: ">", tail: "<" };
/** Table cell lines (between `| ` or `<br>` and ` |` or `<br>`: the tags are the stricter neighbours). */
const CELL_FRAME: LineFrame = { lineStart: false, lead: ">", tail: "<", table: true };

function renderLine(ctx: Ctx, runs: ImportRun[], frame: LineFrame): string {
  // Footnote references, comments and images split the line into chunks of
  // text; one that writes nothing (a comment left out) doesn't.
  const parts: { atom?: string; stripped?: boolean; runs?: ImportTextRun[] }[] = [];
  let chunk: ImportTextRun[] = [];
  const line = ctx.opts.comments === "notes" ? settleComments(runs) : runs;
  for (const r of line) {
    if ("text" in r) {
      chunk.push(r);
      continue;
    }
    if ("br" in r) continue;
    const atom = renderAtom(ctx, r);
    if (!atom) continue;
    if (chunk.length) parts.push({ runs: chunk });
    chunk = [];
    // Compile strips comment markers: what follows one may start the line.
    parts.push({ atom, stripped: "comment" in r });
  }
  if (chunk.length) parts.push({ runs: chunk });
  let out = "";
  let bare = true; // only comment markers so far
  parts.forEach((part, i) => {
    if (part.atom !== undefined) {
      out += part.atom;
      bare &&= !!part.stripped;
      return;
    }
    const next = parts[i + 1]?.atom;
    out += renderChunk(part.runs ?? [], {
      lineStart: frame.lineStart && bare,
      lineEnd: next === undefined,
      lead: out ? out[out.length - 1] : frame.lead,
      tail: next === undefined ? frame.tail : next[0],
      table: !!frame.table,
    });
    bare = false;
  });
  return out;
}

/**
 * Compile strips comment markers, so `*a*[NOTE: …]*b*` would reach it (and
 * pandoc) as `*a**b*`, which no parser reads as two italics, and
 * `word[NOTE: …]~~x~~` as `word~~x~~`, whose `~~` no longer opens. A marker
 * (or a row of them) inside a word, next to Markdown delimiters, moves to the
 * end of that word: then whitespace, an object or the line's end follows it.
 */
function settleComments(runs: ImportRun[]): ImportRun[] {
  const out = runs.slice();
  for (let i = 0; i < out.length; i++) {
    if (!("comment" in out[i])) continue;
    let g = i;
    while (g < out.length && "comment" in out[g]) g++;
    const before = out[i - 1];
    const after = out[g];
    if (!before || !after || !("text" in before) || !("text" in after) || !(delimited(before) || delimited(after))) {
      i = g - 1;
      continue;
    }
    if (/\s$/.test(before.text) || /^\s/.test(after.text)) {
      i = g - 1;
      continue;
    }
    const group = out.splice(i, g - i);
    // The word ends at the first whitespace, a line break, an object or the line's end.
    let j = i;
    let cut = -1;
    for (; j < out.length; j++) {
      const r = out[j];
      if (!("text" in r)) break;
      cut = r.text.search(/\s/);
      if (cut >= 0) break;
    }
    if (cut > 0) {
      const r = out[j] as ImportTextRun;
      out.splice(j, 1, { ...r, text: r.text.slice(0, cut) }, ...group, { ...r, text: r.text.slice(cut) });
      i = j + group.length;
    } else {
      out.splice(j, 0, ...group);
      i = j + group.length - 1;
    }
  }
  return out;
}

/** Is the run written with Markdown delimiters (whose flanking depends on its neighbours)? */
function delimited(r: ImportTextRun): boolean {
  return !!(r.bold || r.italic || r.strike || r.code || r.href);
}

function renderAtom(ctx: Ctx, atom: Atom): string {
  if ("note" in atom) {
    if (!ctx.read.notes.has(atom.note)) return "";
    const n = noteNumber(ctx.notes, atom.note);
    // A Markdown source keeps its own labels.
    return `[^${ctx.read.noteSource?.get(atom.note)?.label ?? n}]`;
  }
  if ("comment" in atom) {
    const text = commentText(ctx.read, atom.comment);
    if (!text) return "";
    if (ctx.opts.comments === "omit") {
      ctx.omittedComments++;
      return "";
    }
    return commentMarker(text);
  }
  if (!ctx.read.images.has(atom.image)) return "";
  return `![[${ctx.opts.imageLink(atom.image)}]]`;
}

function noteNumber(state: NoteState, key: string): number {
  let n = state.numbers.get(key);
  if (n === undefined) {
    n = state.next++;
    state.numbers.set(key, n);
    state.pending.push(key);
  }
  return n;
}

/**
 * A comment's marker text: its words, then ` — author`. Whitespace collapses
 * to single spaces and brackets become parentheses, because a marker is one
 * line ending at the first `]` (`lib/placeholders.ts`): anything after it
 * would leak into the manuscript. Empty for a missing or blank comment.
 */
export function commentText(read: ReadResult, key: string): string {
  const c = read.comments.get(key);
  if (!c) return "";
  const clean = (s: string) => s.replace(/\[/g, "(").replace(/\]/g, ")").replace(/\s+/g, " ").trim();
  const text = clean(c.text);
  if (!text) return "";
  const author = clean(c.author ?? "");
  return author ? `${text} — ${author}` : text;
}

/** `[NOTE: …]`: shows in Revise → Todos, stripped from every export. */
export function commentMarker(text: string): string {
  return `[${COMMENT_KEYWORD}: ${text}]`;
}

/** Footnote definitions for every note numbered so far (and notes they reference). */
function renderNoteDefs(ctx: Ctx): string {
  const defs: string[] = [];
  while (ctx.notes.pending.length) {
    const key = ctx.notes.pending.shift() as string;
    const at = ctx.read.noteSource?.get(key);
    if (at) {
      defs.push(mdNoteDef(ctx, at.src));
      for (const k of noteKeys(ctx.read.notes.get(key)?.flat() ?? [])) noteNumber(ctx.notes, k);
      continue;
    }
    const n = ctx.notes.numbers.get(key) as number;
    const paras = (ctx.read.notes.get(key) ?? [])
      .map((runs) => hardBreakLines(renderLines(ctx, runs, LINE_FRAME), ""))
      .filter((lines) => lines.length);
    const label = `[^${n}]: `;
    if (!paras.length) {
      defs.push(label.trimEnd());
      continue;
    }
    // Continuation lines and later paragraphs are indented four spaces.
    const body = paras
      .map((lines, i) => lines.map((l, j) => (i === 0 && j === 0 ? label + l : `    ${l}`)).join("\n"))
      .join("\n\n");
    defs.push(body);
  }
  return defs.join("\n\n");
}

// ---------------------------------------------------------------------------
// Inline: one chunk of text runs

type Mark = "link" | "strike" | "underline" | "highlight" | "sup" | "sub" | "bold" | "italic";
/** Outer first when two marks start and end together. */
const MARK_ORDER: readonly Mark[] = ["link", "strike", "underline", "highlight", "sup", "sub", "bold", "italic"];
/** Marks whose Markdown delimiters follow CommonMark's flanking rules. */
const FLANKED: ReadonlySet<Mark> = new Set<Mark>(["bold", "italic", "strike"]);

interface Piece {
  text: string;
  code: boolean;
  marks: Set<Mark>;
  href?: string;
}

interface ChunkContext {
  /** The chunk starts its output line (no syntax before it on the line). */
  lineStart: boolean;
  /** The chunk ends its output line. */
  lineEnd: boolean;
  /** The output character just before / after the chunk; undefined at a line's edge. */
  lead: string | undefined;
  tail: string | undefined;
  /** Inside a table cell: `|` is escaped. */
  table: boolean;
}

function toPiece(r: ImportTextRun): Piece {
  const marks = new Set<Mark>();
  if (r.bold) marks.add("bold");
  if (r.italic) marks.add("italic");
  if (r.strike) marks.add("strike");
  if (r.underline) marks.add("underline");
  if (r.highlight) marks.add("highlight");
  if (r.sup) marks.add("sup");
  else if (r.sub) marks.add("sub");
  if (r.href) marks.add("link");
  return { text: r.text, code: !!r.code, marks, href: r.href || undefined };
}

const isWs = (s: string) => /^\s+$/.test(s);

/**
 * Pieces in the form they're written: whitespace split off code and off the
 * edges of bold/italic/strike spans (a closing `**` can't follow a space),
 * line-edge whitespace trimmed (a leading tab would start a code block),
 * neighbours with the same format merged.
 */
function normalizePieces(runs: ImportTextRun[], cx: ChunkContext): Piece[] {
  const split: Piece[] = [];
  const push = (p: Piece, text: string, code: boolean) => {
    if (text) split.push({ ...p, text, code, marks: new Set(p.marks) });
  };
  for (const r of runs) {
    if (!r.text) continue;
    const p = toPiece(r);
    if (p.code && p.text.trim()) {
      // Code keeps its inner spaces; its edge whitespace is plain text.
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(p.text) as RegExpExecArray;
      push(p, m[1], false);
      push(p, m[2], true);
      push(p, m[3], false);
      continue;
    }
    for (const part of p.text.match(/\s+|\S+/g) ?? []) push(p, part, false);
  }
  // Whitespace keeps a flanked mark only inside the span, never at its edge.
  for (let i = 0; i < split.length; i++) {
    const p = split[i];
    if (p.code || !isWs(p.text)) continue;
    const before = findSolid(split, i, -1);
    const after = findSolid(split, i, 1);
    for (const m of FLANKED) {
      if (p.marks.has(m) && !(before?.marks.has(m) && after?.marks.has(m))) p.marks.delete(m);
    }
  }
  let pieces = split;
  if (cx.lineStart) {
    while (pieces.length && isWs(pieces[0].text)) pieces = pieces.slice(1);
  }
  if (cx.lineEnd) {
    while (pieces.length && isWs(pieces[pieces.length - 1].text)) pieces = pieces.slice(0, -1);
  }
  const merged: Piece[] = [];
  for (const p of pieces) {
    const prev = merged[merged.length - 1];
    if (prev && prev.code === p.code && sameFormat(prev, p)) prev.text += p.text;
    else merged.push({ ...p, marks: new Set(p.marks) });
  }
  // Code holding "``" needs a fence of three or more backticks, which at a
  // line's start compile reads as a code block: there it's written as text.
  if (cx.lineStart && merged[0]?.code && merged[0].text.includes("``")) merged[0].code = false;
  return merged;
}

function findSolid(pieces: Piece[], from: number, step: 1 | -1): Piece | undefined {
  for (let i = from + step; i >= 0 && i < pieces.length; i += step) {
    if (pieces[i].code || !isWs(pieces[i].text)) return pieces[i];
  }
  return undefined;
}

function sameFormat(a: Piece, b: Piece): boolean {
  return a.code === b.code && samePieceMarks(a, b);
}

function samePieceMarks(a: Piece, b: Piece): boolean {
  if (a.marks.size !== b.marks.size || a.href !== b.href) return false;
  for (const m of a.marks) if (!b.marks.has(m)) return false;
  return true;
}

type Tok =
  /** Text as it reads (escaped only when written), or a finished code span. */
  | { t: "text"; s: string; code: boolean }
  | { t: "open"; span: number }
  | { t: "close"; span: number };

interface Span {
  mark: Mark;
  href?: string;
  /** Written as HTML tags instead of Markdown delimiters. */
  html: boolean;
}

interface Built {
  toks: Tok[];
  spans: Span[];
}

/** Nest the marks: keep what continues, close the rest, open the longest-lasting first. */
function buildTokens(pieces: Piece[]): Built {
  const toks: Tok[] = [];
  const spans: Span[] = [];
  const stack: number[] = [];
  const has = (p: Piece, s: Span) => p.marks.has(s.mark) && (s.mark !== "link" || p.href === s.href);
  pieces.forEach((p, k) => {
    let keep = 0;
    while (keep < stack.length && has(p, spans[stack[keep]])) keep++;
    while (stack.length > keep) toks.push({ t: "close", span: stack.pop() as number });
    const open = new Set(stack.map((i) => spans[i].mark));
    const extent = (m: Mark) => {
      let n = 0;
      while (k + n < pieces.length && pieces[k + n].marks.has(m) && (m !== "link" || pieces[k + n].href === p.href)) n++;
      return n;
    };
    const missing = MARK_ORDER.filter((m) => p.marks.has(m) && !open.has(m));
    missing.sort((a, b) => extent(b) - extent(a) || MARK_ORDER.indexOf(a) - MARK_ORDER.indexOf(b));
    for (const m of missing) {
      const span = spans.length;
      // Link text with brackets can't be a Markdown link compile flattens;
      // nor can a link after `!`, which compile keeps as an image (it
      // doesn't read the escape in `\![text](url)`).
      const last = toks[toks.length - 1];
      const bang = last?.t === "text" && !last.code && last.s.endsWith("!");
      const html = m === "link" && (bang || linkNeedsHtml(pieces, k, p.href));
      spans.push({ mark: m, href: m === "link" ? p.href : undefined, html });
      stack.push(span);
      toks.push({ t: "open", span });
    }
    toks.push({ t: "text", s: p.code ? codeSpan(p.text) : p.text, code: p.code });
  });
  while (stack.length) toks.push({ t: "close", span: stack.pop() as number });
  return { toks, spans };
}

function linkNeedsHtml(pieces: Piece[], from: number, href: string | undefined): boolean {
  for (let i = from; i < pieces.length && pieces[i].marks.has("link") && pieces[i].href === href; i++) {
    if (/[[\]]/.test(pieces[i].text)) return true;
  }
  return false;
}

function codeSpan(text: string): string {
  let longest = 0;
  for (const m of text.match(/`+/g) ?? []) longest = Math.max(longest, m.length);
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

function delimiter(span: Span, closing: boolean): string {
  if (span.mark === "link") {
    const url = linkDestination(span.href ?? "");
    if (span.html) return closing ? "</a>" : `<a href="${url.replace(/"/g, "%22")}">`;
    return closing ? `](${url})` : "[";
  }
  if (!span.html) {
    if (span.mark === "bold") return "**";
    if (span.mark === "italic") return "*";
    if (span.mark === "strike") return "~~";
  }
  const tag = HTML_TAG[span.mark];
  return closing ? `</${tag}>` : `<${tag}>`;
}

const HTML_TAG: Record<Exclude<Mark, "link">, string> = {
  bold: "b",
  italic: "i",
  strike: "s",
  underline: "u",
  highlight: "mark",
  sup: "sup",
  sub: "sub",
};

/** A link target that reads back whole: spaces and angle brackets encoded, unbalanced parentheses too. */
function linkDestination(href: string): string {
  let url = href.replace(/\s/g, (c) => encodeURIComponent(c)).replace(/</g, "%3C").replace(/>/g, "%3E");
  let depth = 0;
  let balanced = true;
  for (const c of url) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) balanced = false;
  }
  if (!balanced || depth !== 0) url = url.replace(/\(/g, "%28").replace(/\)/g, "%29");
  return url;
}

/**
 * Serialize one chunk. Markdown delimiters where CommonMark reads them as
 * written; otherwise HTML tags. Then the check: compile's `parseInline` must
 * read back the chunk's runs; if it doesn't, spans are moved to HTML one at a
 * time until it does.
 */
function renderChunk(runs: ImportTextRun[], cx: ChunkContext): string {
  const pieces = normalizePieces(runs, cx);
  if (!pieces.length) return "";
  const built = buildTokens(pieces);
  chooseDelimiters(built, cx);
  const expected = canonicalRuns(pieces);
  if (readsBack(built, cx, expected)) return writeTokens(built, cx, false);
  const flanked = built.spans.map((s, i) => (FLANKED.has(s.mark) && !s.html ? i : -1)).filter((i) => i >= 0);
  for (const i of flanked) {
    built.spans[i].html = true;
    if (readsBack(built, cx, expected)) return writeTokens(built, cx, false);
    built.spans[i].html = false;
  }
  for (const i of flanked) built.spans[i].html = true;
  return writeTokens(built, cx, false);
}

/**
 * The chunk as written: delimiters, code spans, and text escaped against the
 * characters that actually surround it. `flattenLinks` leaves Markdown link
 * syntax out (escapes unchanged), as compile's `flatten-links` step does.
 */
function writeTokens(built: Built, cx: ChunkContext, flattenLinks: boolean): string {
  const strs = built.toks.map((tok) => (tok.t === "text" ? tok.s : delimiter(built.spans[tok.span], tok.t === "close")));
  let out = "";
  let shown = "";
  built.toks.forEach((tok, i) => {
    let s = strs[i];
    if (tok.t === "text" && !tok.code) {
      const prev = out ? out[out.length - 1] : cx.lead;
      const next = i + 1 < strs.length ? strs[i + 1][0] : cx.tail;
      s = escapeText(s, prev, next, cx.table, cx.lineStart && out === "");
    }
    out += s;
    const span = tok.t === "text" ? undefined : built.spans[tok.span];
    if (!(flattenLinks && span?.mark === "link" && !span.html)) shown += s;
  });
  return shown;
}

/** Compile flattens links before it parses (`flatten-links`), so the check does too. */
function readsBack(built: Built, cx: ChunkContext, expected: TextRun[]): boolean {
  return sameRuns(parseInline(writeTokens(built, cx, true)), expected);
}

/** The runs compile should read back: what `parseInline` knows, merged as it merges. */
function canonicalRuns(pieces: Piece[]): TextRun[] {
  const out: TextRun[] = [];
  for (const p of pieces) {
    const run: TextRun = { text: p.text };
    if (p.code) run.code = true;
    else {
      if (p.marks.has("bold")) run.bold = true;
      if (p.marks.has("italic")) run.italic = true;
      if (p.marks.has("strike")) run.strike = true;
      if (p.marks.has("underline")) run.underline = true;
    }
    const prev = out[out.length - 1];
    if (prev && sameRunFormat(prev, run)) prev.text += run.text;
    else out.push(run);
  }
  return out;
}

function sameRunFormat(a: TextRun, b: TextRun): boolean {
  return (
    !!a.bold === !!b.bold &&
    !!a.italic === !!b.italic &&
    !!a.strike === !!b.strike &&
    !!a.underline === !!b.underline &&
    !!a.code === !!b.code
  );
}

function sameRuns(got: Run[], want: TextRun[]): boolean {
  if (got.length !== want.length) return false;
  return got.every((r, i) => !("br" in r) && r.text === want[i].text && sameRunFormat(r, want[i]));
}

// --- Delimiter choice (CommonMark flanking) ---------------------------------

/** Unicode punctuation or symbol (CommonMark 0.31's "punctuation character"). */
const PUNCT_RE = /[\p{P}\p{S}]/u;

type Around = "space" | "punct" | "other";

/** A line's edge counts as whitespace (CommonMark). */
function classify(c: string | undefined): Around {
  if (c === undefined || /\s/.test(c)) return "space";
  return PUNCT_RE.test(c) ? "punct" : "other";
}

/**
 * Pick Markdown or HTML for each bold/italic/strike span: Markdown when its
 * delimiters are left-flanking (opening) and right-flanking (closing) where
 * they land, and no two delimiter runs of the same character touch except
 * openers together (`***x`) or closers together (`x***`). Settles in a few
 * passes: a span only ever moves to HTML.
 */
function chooseDelimiters(built: Built, cx: ChunkContext): void {
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < built.spans.length; i++) {
      const span = built.spans[i];
      if (!FLANKED.has(span.mark) || span.html) continue;
      if (!markdownFits(built, i, cx)) {
        span.html = true;
        changed = true;
      }
    }
  }
}

function family(span: Span): string | null {
  if (span.html || !FLANKED.has(span.mark)) return null;
  return span.mark === "strike" ? "~" : "*";
}

function markdownFits(built: Built, spanIndex: number, cx: ChunkContext): boolean {
  const { toks, spans } = built;
  const openAt = toks.findIndex((t) => t.t === "open" && t.span === spanIndex);
  const closeAt = toks.findIndex((t) => t.t === "close" && t.span === spanIndex);
  const fam = family(spans[spanIndex]);
  const run = (at: number) => {
    let a = at;
    let b = at;
    const same = (t: Tok | undefined) => !!t && t.t !== "text" && family(spans[t.span]) === fam;
    while (same(toks[a - 1])) a--;
    while (same(toks[b + 1])) b++;
    const members = toks.slice(a, b + 1) as { t: "open" | "close"; span: number }[];
    const length = members.reduce((n, t) => n + delimiter(spans[t.span], t.t === "close").length, 0);
    return { a, b, members, length };
  };
  // Escaping only ever puts a `\` before ASCII punctuation, so these classes
  // hold for the text as written too.
  const charAt = (at: number, dir: 1 | -1): Around => {
    for (let i = at; i >= 0 && i < toks.length; i += dir) {
      const t = toks[i];
      const s = t.t === "text" ? t.s : delimiter(spans[t.span], t.t === "close");
      if (s) return classify(dir === 1 ? s[0] : s[s.length - 1]);
    }
    return classify(dir === 1 ? cx.tail : cx.lead);
  };
  const opener = run(openAt);
  const closer = run(closeAt);
  // A run that closes one span and opens the next (`*b***c**`): the span it
  // opens is the one that moves to HTML.
  if (opener.members.some((t) => t.t === "close")) return false;
  const limit = fam === "~" ? 2 : 3;
  if (opener.length > limit || closer.length > limit) return false;
  const flank = (r: { a: number; b: number }) => {
    const prev = charAt(r.a - 1, -1);
    const next = charAt(r.b + 1, 1);
    const left = next !== "space" && (next !== "punct" || prev !== "other");
    const right = prev !== "space" && (prev !== "punct" || next !== "other");
    return { left, right };
  };
  const o = flank(opener);
  const c = flank(closer);
  if (!o.left || !c.right) return false;
  // An opener that could also close would close an enclosing span of its
  // family instead (`***x*` then `*y***`: the second `*` ends the bold).
  if (o.right) {
    for (let s = 0; s < spans.length; s++) {
      if (s === spanIndex || family(spans[s]) !== fam) continue;
      const so = toks.findIndex((t) => t.t === "open" && t.span === s);
      const sc = toks.findIndex((t) => t.t === "close" && t.span === s);
      if (so < opener.a && sc > opener.b) return false;
    }
  }
  // CommonMark's "rule of 3" for runs that could both open and close.
  if ((o.right || c.left) && (opener.length + closer.length) % 3 === 0) {
    if (!(opener.length % 3 === 0 && closer.length % 3 === 0)) return false;
  }
  return true;
}

// --- Escaping -----------------------------------------------------------------

const ASCII_PUNCT = new Set("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~");
const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const ENTITY_AHEAD_RE = /^&(?:#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]*);/i;
const TAG_CHAR_RE = /[\p{L}\p{N}_/-]/u;

/**
 * Escape one text token. `lead`/`tail` are the characters written just before
 * and after it (a delimiter, a footnote reference, a tag), undefined at a
 * line's edge; `lineStart` means nothing precedes it on its output line.
 */
function escapeText(
  text: string,
  lead: string | undefined,
  tail: string | undefined,
  table: boolean,
  lineStart: boolean,
): string {
  // A line of just `§` is a scene break to compile, and `\§` isn't an escape
  // it reads: a span (dropped by compile, hidden by Write) breaks the match.
  if (lineStart && tail === undefined && text === "§") return "<span>§</span>";
  const force = lineStart ? lineStartEscape(text) : -1;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const prev = i > 0 ? text[i - 1] : lead;
    const next = i + 1 < text.length ? text[i + 1] : tail;
    if (c === "&") {
      // `\&` isn't an escape compile reads; the entity is read by both.
      out += ENTITY_AHEAD_RE.test(text.slice(i)) ? "&amp;" : c;
      continue;
    }
    out += i === force || escapeChar(c, prev, next, text, i, table) ? `\\${c}` : c;
  }
  return out;
}

/**
 * Does `c` (at `i` in `text`, between the written characters `prev` and
 * `next`) need a backslash? Only where it could pair with a neighbour into
 * syntax that CommonMark, Obsidian or compile's own link flattening reads.
 */
function escapeChar(
  c: string,
  prev: string | undefined,
  next: string | undefined,
  text: string,
  i: number,
  table: boolean,
): boolean {
  const space = (s: string | undefined) => s !== undefined && /\s/.test(s);
  const atEnd = i === text.length - 1;
  switch (c) {
    case "\\":
      // A backslash at a line's end is a hard break.
      return next === undefined || ASCII_PUNCT.has(next);
    case "*":
      return !(space(prev) && space(next));
    case "_":
      return !((space(prev) && space(next)) || (isWordChar(prev) && isWordChar(next)));
    case "~":
      return prev === "~" || next === "~";
    case "=":
      return prev === "=" || next === "=";
    case "`":
      return true;
    case "[":
      // `[[` (the second bracket: compile's link flattening ignores a
      // backslash before the first), `[^` and `^[` footnotes, and a bracket
      // written against a footnote reference or comment.
      return prev === "[" || prev === "^" || next === "^" || (atEnd && next === "[");
    case "]":
      // `][` (a reference link), and a bracket closing `]]` against a
      // footnote reference or comment written before it.
      return next === "[" || (i === 0 && prev === "]");
    case "(":
      // `](`: an inline link compile would flatten to its text.
      return prev === "]";
    case "!":
      // `![` against a Markdown link, footnote reference or comment: an image.
      return atEnd && next === "[";
    case "<":
      return next === undefined || /[A-Za-z/!?]/.test(next);
    case "|":
      return table;
    case "#":
      return !isWordChar(prev) && isTag(text, i);
    default:
      return false;
  }
}

function isWordChar(c: string | undefined): boolean {
  return c !== undefined && WORD_CHAR_RE.test(c);
}

/** Is the `#` at `i` an Obsidian tag (`#word`: tag characters, at least one not a digit)? */
function isTag(text: string, i: number): boolean {
  for (let j = i + 1; j < text.length && TAG_CHAR_RE.test(text[j]); j++) {
    if (!/\d/.test(text[j])) return true;
  }
  return false;
}

/**
 * Line-start syntax the first character(s) would start: an ATX heading, a
 * quote, a list item, a thematic break or setext underline, a link reference
 * definition, a table delimiter row. Returns the index to escape, or -1.
 * Only characters compile's parser also unescapes are chosen.
 */
function lineStartEscape(raw: string): number {
  if (/^#{1,6}(?:\s|$)/.test(raw)) return 0;
  // A quote needs no space after `>` (CommonMark, and compile's QUOTE_RE).
  if (raw.startsWith(">")) return 0;
  if (/^[+-](?:\s|$)/.test(raw)) return 0;
  const ordered = /^(\d{1,9})[.)](?:\s|$)/.exec(raw);
  if (ordered) return ordered[1].length;
  if (/^(?:[-=_*~]\s*)+$/.test(raw)) return 0;
  if (/^\[[^\]]*\]:/.test(raw)) return 0;
  if (raw.includes("|") && /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(raw)) return raw.indexOf("-");
  return -1;
}

/** Markdown-safe inline text for vault text this module writes (headings, the notes header). */
export function escapeInline(text: string, tail?: string): string {
  const cx: ChunkContext = { lineStart: false, lineEnd: true, lead: " ", tail, table: false };
  return renderChunk([{ text }], cx);
}

// ---------------------------------------------------------------------------
// .md: exact source slices

/** A data-URI image written inline: `![alt](data:…)` or `![alt](<data:…>)`. */
const DATA_IMAGE_INLINE_RE = /!\[[^\]\n]*\]\(\s*<?data:[^)>\s]*>?\s*\)/g;
/** Any image by reference: `![alt][label]`, `![alt][]`, `![label]`. */
const IMAGE_REF_RE = /!\[([^\]\n]*)\](?:\[([^\]\n]*)\])?/g;
/** A reference definition whose target is a data URI (Google Docs puts images there). */
const DATA_DEF_RE = /^ {0,3}\[([^\]\n]+)\]:[ \t]*<?data:[^\n]*(?:\n|$)/gm;

function renderMdBody(ctx: Ctx, body: number[]): string {
  const src = ctx.read.source ?? "";
  const dataLabels = dataImageLabels(ctx.read);
  const notes = notesUsed(ctx.read, body);
  const parts: string[] = [];
  let group: number[] = [];
  const flush = () => {
    if (group.length) {
      const part = mdSlice(ctx, src, group, dataLabels, notes);
      if (part.trim()) parts.push(part);
    }
    group = [];
  };
  for (const index of body) {
    const para = ctx.read.paras[index];
    if (!para) continue;
    if (!para.src) {
      // No source offsets: written like a .docx paragraph rather than lost.
      flush();
      const md = renderDocxBody(ctx, [index]);
      if (md.trim()) parts.push(md);
      continue;
    }
    const last = group[group.length - 1];
    if (last !== undefined && !onlyEmptyBetween(ctx.read.paras, last, index)) flush();
    group.push(index);
  }
  flush();
  for (const key of notes) noteNumber(ctx.notes, key); // the ones not in a slice: `renderNoteDefs` writes them
  return parts.join("\n\n");
}

/** The footnotes a run list refers to. */
function noteKeys(runs: ImportRun[]): string[] {
  return runs.flatMap((r) => ("note" in r ? [r.note] : []));
}

/** Every footnote `body` needs, in order of use: its paragraphs' own, then the ones those refer to. */
function notesUsed(read: ReadResult, body: number[]): Set<string> {
  const used = new Set<string>();
  if (!read.noteSource?.size) return used;
  for (const index of body) {
    const para = read.paras[index];
    if (!para) continue;
    for (const k of noteKeys(para.kind === "table" ? (para.rows ?? []).flat(2) : para.runs)) used.add(k);
  }
  // A Set visits what's added while it's being walked.
  for (const k of used) for (const nested of noteKeys(read.notes.get(k)?.flat() ?? [])) used.add(nested);
  return used;
}

/** A footnote definition as written, its data-URI images as embeds. */
function mdNoteDef(ctx: Ctx, at: [number, number]): string {
  const src = ctx.read.source ?? "";
  return trimBlankEdges(applyEdits(src, at[0], at[1], imageEdits(ctx, src, at, dataImageLabels(ctx.read))));
}

function onlyEmptyBetween(paras: SourcePara[], a: number, b: number): boolean {
  for (let i = a + 1; i < b; i++) if (!paras[i]?.empty) return false;
  return true;
}

const DATA_LABELS = new WeakMap<ReadResult, Set<string>>();

/** Labels of reference definitions that hold a data URI (lower-cased, whitespace collapsed). One scan per source. */
function dataImageLabels(read: ReadResult): Set<string> {
  const known = DATA_LABELS.get(read);
  if (known) return known;
  const src = read.source ?? "";
  const labels = new Set<string>();
  DATA_DEF_RE.lastIndex = 0;
  for (let m = DATA_DEF_RE.exec(src); m; m = DATA_DEF_RE.exec(src)) labels.add(normalizeLabel(m[1]));
  DATA_LABELS.set(read, labels);
  return labels;
}

function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

interface Edit {
  from: number;
  to: number;
  text: string;
}

/** One contiguous run of paragraphs, sliced from the source with the substitutions. `notes`: what the whole body needs. */
function mdSlice(ctx: Ctx, src: string, group: number[], dataLabels: Set<string>, notes: Set<string>): string {
  const paras = ctx.read.paras;
  const from = (paras[group[0]].src as [number, number])[0];
  const to = (paras[group[group.length - 1]].src as [number, number])[1];
  const edits: Edit[] = [];
  for (const index of group) {
    const para = paras[index];
    const [a, b] = para.src as [number, number];
    if (ctx.isBreak(para)) {
      // The whole line, its indent too; its line ending stays.
      const tail = /[\r\n]*$/.exec(src.slice(a, b))?.[0].length ?? 0;
      edits.push({ from: a, to: b - tail, text: BREAK_LINE });
      continue;
    }
    edits.push(...imageEdits(ctx, src, [a, b], dataLabels));
  }
  // Footnote definitions between these paragraphs: one this body uses stays
  // where the writer put it; another scene's goes with that scene.
  const cuts: [number, number][] = [];
  for (const [key, at] of ctx.read.noteSource ?? []) {
    if (at.src[0] < from || at.src[0] >= to) continue;
    if (notes.has(key) && !ctx.notes.numbers.has(key)) {
      ctx.notes.numbers.set(key, ctx.notes.next++);
      edits.push(...imageEdits(ctx, src, at.src, dataLabels));
      continue;
    }
    const last = cuts[cuts.length - 1];
    if (last && !src.slice(last[1], at.src[0]).trim()) last[1] = at.src[1];
    else cuts.push([...at.src]);
  }
  for (const [a, b] of cuts) {
    // The cut leaves one blank line between its neighbours: the one above it, or else the one below.
    const blankAbove = /(?:^|\n)[ \t]*\r?\n$/.test(src.slice(Math.max(from, a - 200), a));
    const after = (blankAbove ? /^(?:[ \t]*\r?\n)+/ : /^[ \t]*\r?\n/).exec(src.slice(b, to));
    edits.push({ from: a, to: b + (after?.[0].length ?? 0), text: "" });
  }
  // Definitions of decoded data-URI images: megabytes of base64, never prose.
  // (Searched in the slice alone: from here to the next match can be the whole book.)
  const slice = src.slice(from, to);
  DATA_DEF_RE.lastIndex = 0;
  for (let m = DATA_DEF_RE.exec(slice); m; m = DATA_DEF_RE.exec(slice)) {
    edits.push({ from: from + m.index, to: from + m.index + m[0].length, text: "" });
  }
  return trimBlankEdges(applyEdits(src, from, to, edits));
}

function applyEdits(src: string, from: number, to: number, edits: Edit[]): string {
  edits.sort((x, y) => x.from - y.from || x.to - y.to);
  let out = "";
  let at = from;
  for (const e of edits) {
    if (e.from < at) continue;
    out += src.slice(at, e.from) + e.text;
    at = e.to;
  }
  return out + src.slice(at, to);
}

/** Leading blank lines and trailing whitespace go; the first line keeps its indent. */
function trimBlankEdges(text: string): string {
  return text.replace(/^(?:[ \t]*\r?\n)+/, "").replace(/\s+$/, "");
}

/**
 * The data-URI image references in source lines [a, b) → `![[…]]`, each looked up by the
 * key the Markdown reader gave it (`data@<offset>` inline, `ref:<label>` by
 * reference; md-read's `inlineImageKey`/`refImageKey`), never by position: an
 * undecodable image emits no run, so pairing by order would hand its neighbour's
 * embed to it. A reference with no decoded image is removed: its base64 never
 * lands in a scene.
 */
function imageEdits(ctx: Ctx, src: string, [a, b]: [number, number], dataLabels: Set<string>): Edit[] {
  const text = src.slice(a, b);
  const edits: Edit[] = [];
  const embed = (from: number, to: number, key: string): void => {
    edits.push({ from, to, text: ctx.read.images.has(key) ? `![[${ctx.opts.imageLink(key)}]]` : "" });
  };
  DATA_IMAGE_INLINE_RE.lastIndex = 0;
  for (let m = DATA_IMAGE_INLINE_RE.exec(text); m; m = DATA_IMAGE_INLINE_RE.exec(text)) {
    embed(a + m.index, a + m.index + m[0].length, inlineImageKey(a + m.index));
  }
  if (dataLabels.size) {
    IMAGE_REF_RE.lastIndex = 0;
    for (let m = IMAGE_REF_RE.exec(text); m; m = IMAGE_REF_RE.exec(text)) {
      if (text[m.index + m[0].length] === "(") continue; // an inline image, not a reference
      // The reader's choice of label: the reference, unless it's empty (`![alt][]`).
      const label = m[2] !== undefined && m[2].trim() ? m[2] : m[1];
      if (dataLabels.has(normalizeLabel(label))) embed(a + m.index, a + m.index + m[0].length, refImageKey(label));
    }
  }
  return edits;
}

// ---------------------------------------------------------------------------
// Import notes (plan §7 D7)

export interface ImportNotesInfo {
  /** The source file's name, as picked. */
  sourceName: string;
  /** When the import ran, `YYYY-MM-DDTHH:mm`. */
  at: string;
}

export interface ImportNotesSection {
  /** 2 = a top-level section; 3 = one entry under the previous level-2 section. */
  level: 2 | 3;
  /**
   * What the section holds, for the dialog's final report: a skipped segment,
   * the "On headings" group and its entries, or prose no scene took.
   */
  kind: "skipped" | "on-headings" | "on-heading" | "unplaced";
  /** Heading text, already Markdown (written after the `##`). */
  heading: string;
  /** The section's content: source text as imported (verbatim for .md). */
  markdown: string;
}

export interface ImportNotesParts {
  /** Title, source, rules and counts. */
  header: string;
  sections: ImportNotesSection[];
}

/**
 * The body of `Import notes.md`: an English header (source, date, rules,
 * counts), then every SKIPPED front/back-matter segment verbatim under its
 * own heading, then what hung on a chapter, part or scene heading (which
 * became a title): its footnotes, comments and images. Never localized (vault
 * text). `opts` supplies image links and the break rule; comments follow
 * `plan.rules.comments`.
 */
export function renderImportNotes(
  read: ReadResult,
  plan: ImportPlan,
  info: ImportNotesInfo,
  opts?: Partial<SceneRenderOptions>,
): string {
  return joinImportNotes(importNotesParts(read, plan, info, opts));
}

/** The text of `Import notes.md` from its parts (what {@link renderImportNotes} returns). */
export function joinImportNotes(parts: ImportNotesParts): string {
  const out = [parts.header];
  for (const s of parts.sections) {
    out.push(`${"#".repeat(s.level)} ${s.heading}`);
    if (s.markdown) out.push(s.markdown);
  }
  return `${out.join("\n\n")}\n`;
}

/** {@link renderImportNotes} as parts: the never-drops-prose check reads the sections' content. */
export function importNotesParts(
  read: ReadResult,
  plan: ImportPlan,
  info: ImportNotesInfo,
  opts?: Partial<SceneRenderOptions>,
): ImportNotesParts {
  const full: SceneRenderOptions = {
    comments: plan.rules.comments,
    imageLink: opts?.imageLink ?? ((key) => read.images.get(key)?.name ?? key),
    isBreak: opts?.isBreak,
  };
  // One footnote numbering for the whole note: it's one Obsidian note.
  const notes: NoteState = { numbers: new Map(), pending: [], next: 1 };
  const sections: ImportNotesSection[] = [];
  let omitted = 0;

  for (const seg of plan.segments) {
    if (seg.action !== "skip") continue;
    const ctx = newContext(read, full, notes);
    const md = joinWithNotes(renderBody(ctx, seg.body), renderNoteDefs(ctx));
    omitted += ctx.omittedComments;
    sections.push({ level: 2, kind: "skipped", heading: `Skipped: ${escapeInline(segmentTitle(seg))}`, markdown: md });
  }

  const placed = placedParagraphs(plan);
  // Compared on letters and digits alone: the splitter normalizes titles,
  // and a heading's footnote may or may not have left a space in one.
  const titles = planTitles(plan).map(titleKey);
  const isBreak = full.isBreak ?? defaultIsBreak;
  const onHeadings: ImportNotesSection[] = [];
  const unplaced: number[] = [];
  read.paras.forEach((para, index) => {
    if (placed.has(index)) return;
    const text = squash(paraText(para));
    const isTitle = !!text && titles.some((t) => t.includes(titleKey(text)));
    const brk = isBreak(para);
    if (text && !isTitle && !brk) {
      unplaced.push(index);
      return;
    }
    const atoms = paraAtoms(para);
    if (!atoms.length) return;
    const ctx = newContext(read, full, notes);
    const items = atoms.map((a) => renderAtom(ctx, a)).filter(Boolean);
    omitted += ctx.omittedComments;
    // Footnote references ride on the heading line; comments and images below it.
    const refs = items.filter((s) => s.startsWith("[^")).join("");
    const rest = items.filter((s) => !s.startsWith("[^"));
    const defs = renderNoteDefs(ctx);
    const label = brk ? `Scene break (paragraph ${index + 1})` : text ? "" : `Paragraph ${index + 1}`;
    const heading = (label || escapeInline(text, refs ? "[" : undefined)) + refs;
    if (!rest.length && !defs) return;
    onHeadings.push({ level: 3, kind: "on-heading", heading, markdown: joinWithNotes(rest.join("\n\n"), defs) });
  });
  if (onHeadings.length) {
    sections.push({ level: 2, kind: "on-headings", heading: "On headings", markdown: "" });
    sections.push(...onHeadings);
  }
  if (unplaced.length) {
    const ctx = newContext(read, full, notes);
    const md = joinWithNotes(renderBody(ctx, unplaced), renderNoteDefs(ctx));
    omitted += ctx.omittedComments;
    if (md.trim()) sections.push({ level: 2, kind: "unplaced", heading: "Not placed in a scene", markdown: md });
  }

  const sceneComments = plan.rules.comments === "omit" ? countSceneComments(read, plan) : 0;
  return { header: notesHeader(read, plan, info, omitted + sceneComments), sections };
}

/** The "Comments" header line's count: in "omit" mode, every comment a scene would have shown. */
function countSceneComments(read: ReadResult, plan: ImportPlan): number {
  let n = 0;
  for (const scene of allScenes(plan)) {
    const ctx = newContext(read, { comments: "omit", imageLink: () => "" });
    renderBody(ctx, scene.body);
    renderNoteDefs(ctx);
    n += ctx.omittedComments;
  }
  return n;
}

/** Every scene the import writes: kept front matter, then each chapter's. */
export function allScenes(plan: ImportPlan): PlanScene[] {
  return [...plan.opening, ...plan.chapters.flatMap((c) => c.scenes)];
}

/** Paragraphs that land in a scene or a skipped segment. */
function placedParagraphs(plan: ImportPlan): Set<number> {
  const placed = new Set<number>();
  for (const s of allScenes(plan)) for (const i of s.body) placed.add(i);
  for (const seg of plan.segments) if (seg.action === "skip") for (const i of seg.body) placed.add(i);
  return placed;
}

function planTitles(plan: ImportPlan): string[] {
  return [
    ...plan.acts.map((a) => a.title),
    ...plan.chapters.map((c) => c.title),
    ...allScenes(plan).map((s) => s.title),
    ...plan.segments.map((s) => s.title),
    plan.suggestedTitle ?? "",
  ].filter(Boolean);
}

function paraText(para: SourcePara): string {
  if (para.kind === "table") return (para.rows ?? []).flat().map(plainText).join(" ");
  return plainText(para.runs);
}

function paraAtoms(para: SourcePara): Atom[] {
  const runs = para.kind === "table" ? (para.rows ?? []).flat(2) : para.runs;
  return runs.filter((r): r is Atom => "note" in r || "comment" in r || "image" in r);
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const titleKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const SEGMENT_LABEL: Record<SegmentKind, string> = {
  contents: "Contents",
  copyright: "Copyright",
  "title-page": "Title page",
  other: "Front matter",
  "back-matter": "Back matter",
};

function segmentTitle(seg: PlanSegment): string {
  return squash(seg.title) || SEGMENT_LABEL[seg.kind];
}

function notesHeader(read: ReadResult, plan: ImportPlan, info: ImportNotesInfo, omittedComments: number): string {
  const scenes = allScenes(plan);
  const sceneWords = scenes.reduce((n, s) => n + s.words, 0);
  const skipped = plan.segments.filter((s) => s.action === "skip");
  const skippedWords = skipped.reduce((n, s) => n + s.words, 0);
  const o = read.omissions;
  const unsupported = o.unsupportedImages.length
    ? `${count(o.unsupportedImages.length)} (${o.unsupportedImages.map((n) => escapeInline(n)).join(", ")})`
    : "0";
  const when = info.at.replace("T", " ");
  return [
    "# Import notes",
    `Imported from ${escapeInline(info.sourceName)} on ${escapeInline(when)}. This note keeps what didn't become a scene: skipped front and back matter, and the footnotes, comments and images of headings that became titles. Deleting it changes nothing in the book.`,
    "## How it was split",
    [
      `- Chapters: ${chapterRule(plan.rules)}`,
      `- Parts: ${plan.rules.acts.by === "heading" ? `Heading ${plan.rules.acts.level}` : "none"}`,
      `- Scenes: ${plan.rules.splitScenes ? "split at scene breaks" : "one note per chapter"}`,
      `- Blank-line gaps: ${plan.rules.blankLineBreaks ? "scene breaks" : "kept as prose"}`,
      `- Comments: ${plan.rules.comments === "notes" ? "NOTE markers in the text" : "left out"}`,
    ].join("\n"),
    "## Counts",
    [
      `- Chapters: ${count(plan.chapters.length)}`,
      `- Scenes: ${count(scenes.length)}`,
      `- Words in scenes: ${count(sceneWords)}`,
      `- Skipped sections: ${count(skipped.length)} (${count(skippedWords)} words)`,
      `- Empty scenes dropped: ${count(plan.droppedEmptyScenes)}`,
      `- Deleted tracked-change words (dropped): ${count(o.deletedWords)}`,
      `- Tracked insertions (accepted): ${count(o.acceptedInsertions)}`,
      `- Header and footer words (not imported): ${count(o.headerFooterWords)}`,
      `- Hidden words (not imported): ${count(o.hiddenWords)}`,
      `- Comments left out: ${count(omittedComments)}`,
      `- Images not supported: ${unsupported}`,
    ].join("\n"),
  ].join("\n\n");
}

function chapterRule(rules: SplitRules): string {
  switch (rules.chapters.by) {
    case "heading":
      return `Heading ${rules.chapters.level}`;
    case "lines":
      return `"Chapter" lines`;
    case "pageBreaks":
      return "page breaks";
    default:
      return "not split";
  }
}

/** English digit grouping, the same on every device (vault text). */
function count(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
