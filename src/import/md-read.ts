/**
 * Stage 1 for Markdown and plain text (`.md`, `.markdown`, `.txt`): source
 * text → `ReadResult`. PURE (no Obsidian, no DOM, no Node).
 *
 * Plan §6.1 and §5. Line-based. Every paragraph carries `src`, its
 * [start, end) offsets in `ReadResult.source`, and the Markdown renderer
 * slices scene bodies from the source: **Markdown prose is never
 * re-serialized.** The runs exist for the splitter (pattern matching, titles,
 * the preview's first lines), not for output.
 *
 * - ATX headings → `level`; setext headings too (`===` / `---` under a
 *   paragraph line). A `---` line is a scene break only when no paragraph line
 *   sits directly above it.
 * - Thematic breaks (`***`, `* * *`, `---`, `___`) → kind `rule`, rule
 *   `markdown`. Text ornaments (`#`, `§`, `~~~`, `oOo`) stay `para`: the
 *   splitter recognises them through `patterns.ts`, like a Word file's.
 * - YAML front matter → `meta` (title, author), never prose. MultiMarkdown's
 *   bare `Title: …` / `Author: …` lines at the very top → `meta` too, and stay
 *   as title-page paragraphs (skipped into Import notes like a Word title page).
 * - Footnote definitions (`[^1]: …`) that something refers to → `notes`, out of
 *   the prose; references → `{ note }` runs (`md-notes.ts` pairs them).
 * - Google Docs' images: base64 data-URI reference definitions
 *   (`[image1]: <data:image/png;base64,…>`) are decoded into `images` and left
 *   out of every paragraph; references become `{ image }` runs. Inline
 *   `![](data:…)` images likewise. `rewriteMarkdownImages` swaps them for
 *   vault embeds in a scene slice.
 * - A run of 2+ blank lines becomes that many empty paragraphs (the splitter's
 *   optional "blank-line gap" break).
 * - A text file with almost no blank lines (one paragraph per line) is read
 *   line by line, so "Chapter 2" on its own line is still found.
 */
import { HEADING_RE, parseInline, SCENE_BREAK_RE } from "../compile/docx/blocks";
import { htmlTagRe, isBlockHtmlTag, tagAlignment } from "../lib/html-tags";
import type { Align } from "../lib/html-tags";
import { noteLabel, settleNotes, splitNoteRefs, type NoteDef } from "./md-notes";
import { isBreakText, matchChapterLine, matchPartLine } from "./patterns";
import type { ImportRun, ReadImage, ReadResult, SourcePara } from "./types";

interface Line {
  text: string;
  /** Offset of the line's first character in the source. */
  start: number;
  /** Offset just past the line's last character (before "\r\n" / "\n"). */
  end: number;
}

const BLANK_RE = /^[ \t]*$/;
/** CommonMark thematic breaks: these are Markdown syntax (an `<hr>`), not text. */
const THEMATIC_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const SETEXT_2_RE = /^ {0,3}-+[ \t]*$/;
const SETEXT_1_RE = /^ {0,3}=+[ \t]*$/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const QUOTE_RE = /^ {0,3}>[ \t]?(.*)$/;
const LIST_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const PAGE_BREAK_RE =
  /^\s*(?:\\newpage|\\pagebreak|\\clearpage|<(div|p|br|hr)\b[^>]*page-break-(?:before|after)\s*:\s*always[^>]*>(?:\s*<\/\1>)?)\s*$/i;
const HARD_BREAK_RE = /(?: {2,}|\\)$/;
/** `![alt][label]`, `![label][]`, `![label]`, or `![alt](data:…)`. Data URIs never contain ")" or whitespace. */
const IMAGE_RE = /!\[([^\]\n]*)\](?:\[([^\]\n]*)\]|\(\s*<?(data:[^)>\s]+)>?\s*\))?/g;
/** A footnote definition's first line. */
const NOTE_DEF_RE = /^ {0,3}\[\^([^\]\n]+)\]:[ \t]*(.*)$/;
/** Indented far enough to continue a footnote definition after a blank line. */
const INDENTED_RE = /^(?: {4}| {0,3}\t)/;
/** Fewer than one blank line per this many text lines (and 20+ lines): one paragraph per line. */
const LINE_MODE_RATIO = 10;
const LINE_MODE_MIN_LINES = 20;

const IMAGE_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/avif": "avif",
};

/**
 * Key for a reference-style image (`[image1]: <data:…>`): the label, normalized
 * like CommonMark. The renderer looks images up by these keys (to-markdown).
 */
export const refImageKey = (label: string) => `ref:${label.trim().replace(/\s+/g, " ").toLowerCase()}`;
/** Key for an inline data-URI image: its `!` offset in the source. */
export const inlineImageKey = (offset: number) => `data@${offset}`;

function splitLines(src: string, from: number): Line[] {
  const out: Line[] = [];
  let s = from;
  for (;;) {
    let e = src.indexOf("\n", s);
    if (e < 0) e = src.length;
    const te = e > s && src.charCodeAt(e - 1) === 13 ? e - 1 : e;
    out.push({ text: src.slice(s, te), start: s, end: te });
    if (e >= src.length) break;
    s = e + 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Front matter

const YAML_KEY_RE = /^([A-Za-z_][\w .-]*):(?:[ \t]+(.*))?$/;

function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) {
    return t.slice(1, -1).trim();
  }
  return t;
}

/** A leading YAML block (`---` … `---`/`...`) that reads as key: value lines. Returns the line after it. */
function readFrontMatter(lines: Line[]): { next: number; meta: ReadResult["meta"] } | null {
  if (!lines.length || lines[0].text.trimEnd() !== "---") return null;
  let close = -1;
  for (let k = 1; k < lines.length; k++) {
    const t = lines[k].text.trimEnd();
    if (t === "---" || t === "...") {
      close = k;
      break;
    }
  }
  if (close < 0) return null;
  const meta: ReadResult["meta"] = {};
  let keys = 0;
  let listFor: "author" | null = null;
  for (let k = 1; k < close; k++) {
    const t = lines[k].text;
    if (BLANK_RE.test(t) || /^\s*#/.test(t)) continue;
    const key = YAML_KEY_RE.exec(t);
    if (key) {
      keys++;
      const name = key[1].trim().toLowerCase();
      const value = key[2] ?? "";
      listFor = null;
      if (name === "title" && value.trim()) meta.title = unquote(value);
      if ((name === "author" || name === "creator") && meta.creator === undefined) {
        const inline = /^\[(.*)\]$/.exec(value.trim());
        if (inline) meta.creator = unquote(inline[1].split(",")[0] ?? "") || undefined;
        else if (value.trim()) meta.creator = unquote(value);
        else listFor = "author";
      }
      continue;
    }
    const item = /^\s*-\s+(.*)$/.exec(t);
    if (item) {
      if (listFor === "author" && meta.creator === undefined) meta.creator = unquote(item[1]);
      continue;
    }
    if (/^\s+\S/.test(t)) continue; // indented continuation
    return null; // a prose line: this `---` pair is a scene divider, not front matter
  }
  if (!keys) return null;
  return { next: close + 1, meta };
}

/**
 * MultiMarkdown metadata: `Key: value` lines from the very first line to the
 * first blank one (Scrivener's MultiMarkdown compile writes `Title:` and
 * `Author:`). Prose can open with "Note: …" too, so every line must be a key
 * or an indented continuation, one key must be the title or the author, and
 * none may be a chapter or part line. Each key becomes a paragraph with a
 * title-page role: the splitter skips it, and Import notes keeps its text.
 */
function readMetadataLines(
  lines: Line[]
): { next: number; meta: ReadResult["meta"]; paras: SourcePara[] } | null {
  const entries: { name: string; value: string; from: number; to: number }[] = [];
  let k = 0;
  for (; k < lines.length && !BLANK_RE.test(lines[k].text); k++) {
    const t = lines[k].text;
    const last = entries[entries.length - 1];
    if (last && /^[ \t]/.test(t)) {
      last.value = `${last.value} ${t.trim()}`.trim();
      last.to = k;
      continue;
    }
    const key = YAML_KEY_RE.exec(t);
    if (!key || isUnitLine(t)) return null;
    entries.push({ name: key[1].trim().toLowerCase(), value: (key[2] ?? "").trim(), from: k, to: k });
  }
  const title = entries.find((e) => e.name === "title");
  const author = entries.find((e) => e.name === "author" || e.name === "creator");
  if (!title && !author) return null;
  const meta: ReadResult["meta"] = {};
  if (title?.value) meta.title = title.value;
  if (author?.value) meta.creator = author.value;
  const paras = entries.map((e): SourcePara => {
    const named = e === title && !!e.value;
    const text = named ? e.value : lines.slice(e.from, e.to + 1).map((l) => l.text.trim()).join(" ");
    return {
      kind: "para",
      runs: [{ text }],
      role: named ? "title" : "subtitle",
      empty: false,
      src: [lines[e.from].start, lines[e.to].end],
    };
  });
  return { next: k, meta, paras };
}

// ---------------------------------------------------------------------------
// Images

function decodeBase64(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64.replace(/\s+/g, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** `data:image/png;base64,AAAA` → mime + bytes, or null. */
function parseDataUri(uri: string): { mime: string; data: Uint8Array } | null {
  const m = /^data:([\w.+-]+\/[\w.+-]+)(?:;[\w=.-]+)*;base64,(.*)$/is.exec(uri.trim());
  if (!m) return null;
  const data = decodeBase64(m[2]);
  return data ? { mime: m[1].toLowerCase(), data } : null;
}

/** `[label]: <data:…>` (up to 3 spaces of indent) → label + URI, or null. Hand-parsed: the URI can be megabytes. */
function dataDefinition(text: string): { label: string; uri: string } | null {
  const lead = /^ {0,3}\[/.exec(text);
  if (!lead) return null;
  const close = text.indexOf("]:", lead[0].length);
  if (close < 0) return null;
  const label = text.slice(lead[0].length, close);
  if (!label.trim() || label.includes("]")) return null;
  let rest = text.slice(close + 2).trim();
  if (rest.startsWith("<")) {
    const end = rest.indexOf(">");
    if (end < 0) return null;
    rest = rest.slice(1, end);
  } else {
    rest = rest.split(/\s/)[0];
  }
  return /^data:/i.test(rest) ? { label, uri: rest } : null;
}

class ImageNames {
  private used = new Set<string>();
  name(base: string, mime: string): string {
    const stem = base.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "") || "image";
    const ext = IMAGE_EXT[mime] ?? "bin";
    let name = `${stem}.${ext}`;
    for (let k = 2; this.used.has(name.toLowerCase()); k++) name = `${stem}-${k}.${ext}`;
    this.used.add(name.toLowerCase());
    return name;
  }
}

// ---------------------------------------------------------------------------
// The reader

/** Read Markdown or plain text into source paragraphs (plan §6.1). Never throws. */
export function readMarkdown(text: string): ReadResult {
  const source = text;
  const from = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const lines = splitLines(source, from);
  const images = new Map<string, ReadImage>();
  const unsupportedImages: string[] = [];
  const names = new ImageNames();

  let first = 0;
  let meta: ReadResult["meta"] = {};
  const fm = readFrontMatter(lines);
  const bare = fm ? null : readMetadataLines(lines);
  const head = fm ?? bare;
  if (head) {
    first = head.next;
    meta = head.meta;
  }

  // Pass 1: data-URI reference definitions (Google Docs puts them at the end,
  // after the text that uses them). Never prose, wherever they sit.
  const skip = new Set<number>();
  for (let k = first; k < lines.length; k++) {
    const def = dataDefinition(lines[k].text);
    if (!def) continue;
    skip.add(k);
    const key = refImageKey(def.label);
    if (images.has(key)) continue;
    const decoded = parseDataUri(def.uri);
    if (decoded && IMAGE_EXT[decoded.mime]) {
      images.set(key, { name: names.name(def.label, decoded.mime), mime: decoded.mime, data: decoded.data });
    } else {
      unsupportedImages.push(def.label.trim());
    }
  }

  const reader = new Reader(source, lines, first, skip, images, names, unsupportedImages);
  if (bare) reader.paras.push(...bare.paras);
  reader.run();
  const { paras, notes, noteSource } = settleNotes(reader.paras, reader.noteDefs);
  return {
    from: "md",
    paras,
    notes,
    noteSource,
    comments: new Map(),
    images,
    meta,
    omissions: { deletedWords: 0, acceptedInsertions: 0, headerFooterWords: 0, hiddenWords: 0, unsupportedImages },
    source,
  };
}

type Extra = { role?: "quote"; list?: SourcePara["list"]; align?: Align; level?: number };

class Reader {
  paras: SourcePara[] = [];
  /** Every footnote definition, each also read as one paragraph (`settleNotes` takes out the ones in use). */
  noteDefs: NoteDef[] = [];
  /** First line → last line of each footnote definition. */
  private defLines: Map<number, number>;
  private noteLabels: Set<string>;
  /** Line indexes of the plain paragraph being collected. */
  private open: number[] = [];
  /** Line indexes of the current run of blank lines. */
  private blankRun: number[] = [];
  private pageBreak = false;
  private lineMode: boolean;
  private inlineCount = 0;

  constructor(
    private source: string,
    private lines: Line[],
    private first: number,
    private skip: Set<number>,
    private images: Map<string, ReadImage>,
    private names: ImageNames,
    private unsupported: string[]
  ) {
    let blank = 0;
    let text = 0;
    for (let k = first; k < lines.length; k++) {
      if (BLANK_RE.test(lines[k].text)) blank++;
      else text++;
    }
    this.lineMode = text >= LINE_MODE_MIN_LINES && blank * LINE_MODE_RATIO < text;
    this.defLines = findNoteDefs(lines, first, skip, this.lineMode);
    this.noteLabels = new Set([...this.defLines.keys()].map((k) => noteLabel(NOTE_DEF_RE.exec(lines[k].text)?.[1] ?? "")));
  }

  run(): void {
    const L = this.lines;
    for (let i = this.first; i < L.length; i++) {
      const t = L[i].text;
      if (this.skip.has(i)) {
        this.flush();
        continue;
      }
      if (BLANK_RE.test(t)) {
        this.flush();
        this.blankRun.push(i);
        continue;
      }
      const defEnd = this.defLines.get(i);
      if (defEnd !== undefined) {
        this.flush();
        this.emitBlankRun();
        this.noteDef(i, defEnd);
        i = defEnd;
        continue;
      }
      this.emitBlankRun();
      i = this.line(i, t);
    }
    this.flush();
  }

  /** A footnote definition, lines a…b: one paragraph, and an entry in `noteDefs`. */
  private noteDef(a: number, b: number): void {
    const [, label = "", firstLine = ""] = NOTE_DEF_RE.exec(this.lines[a].text) ?? [];
    const runs: ImportRun[][] = [];
    let idx: number[] = [];
    const close = () => {
      if (idx.length) runs.push(this.inlineRuns(idx.map((j) => (j === a ? firstLine : this.lines[j].text)), idx));
      idx = [];
    };
    for (const j of range(a, b)) {
      if (BLANK_RE.test(this.lines[j].text)) close();
      else idx.push(j);
    }
    close();
    const text = runs.flatMap((r): ImportRun[] => [{ text: " " }, ...r]);
    this.emit({ kind: "para", runs: [{ text: `[^${label}]:` }, ...text], role: null, empty: false }, a, b);
    this.noteDefs.push({ label, src: [this.lines[a].start, this.lines[b].end], runs, para: this.paras.length - 1 });
  }

  /** Handle the non-blank line `i`; returns the last line it consumed. */
  private line(i: number, t: string): number {
    const L = this.lines;

    const fenceEnd = closingFence(L, i);
    if (fenceEnd > i) {
      this.flush();
      const body = L.slice(i + 1, fenceEnd).map((l) => l.text).join("\n");
      this.emit({ kind: "para", runs: [{ text: body, code: true }], role: null, empty: !body.trim() }, i, fenceEnd);
      return fenceEnd;
    }

    const heading = HEADING_RE.exec(t);
    if (heading && heading[2].trim()) {
      this.flush();
      this.emitText([heading[2]], [i], i, i, { level: heading[1].length });
      return i;
    }

    if (THEMATIC_RE.test(t)) {
      if (SETEXT_2_RE.test(t) && this.open.length) return this.setext(2, i);
      this.flush();
      this.emit({ kind: "rule", rule: "markdown", runs: [], role: null, empty: true }, i, i);
      return i;
    }
    if (SCENE_BREAK_RE.test(t)) {
      // `#`, `§`, `~~~`: text ornaments, recognised by the splitter.
      this.flush();
      this.emitText([t], [i], i, i);
      return i;
    }
    if (SETEXT_1_RE.test(t) && this.open.length) return this.setext(1, i);

    if (PAGE_BREAK_RE.test(t)) {
      this.flush();
      this.pageBreak = true;
      return i;
    }

    if (TABLE_ROW_RE.test(t) && i + 1 < L.length && TABLE_SEP_RE.test(L[i + 1].text)) {
      this.flush();
      let k = i;
      const rows: ImportRun[][][] = [];
      for (; k < L.length && TABLE_ROW_RE.test(L[k].text); k++) {
        if (k === i + 1) continue; // the separator row
        const cells = L[k].text.trim().replace(/^\||\|$/g, "").split("|");
        rows.push(cells.map((c) => splitNoteRefs(parseInline(c.trim()), this.noteLabels)));
      }
      this.emit({ kind: "table", runs: [], rows, role: null, empty: false }, i, k - 1);
      return k - 1;
    }

    if (QUOTE_RE.test(t)) {
      this.flush();
      let k = i;
      while (k + 1 < L.length && !this.skip.has(k + 1) && QUOTE_RE.test(L[k + 1].text)) k++;
      const idx = range(i, k);
      this.emitText(idx.map((j) => QUOTE_RE.exec(L[j].text)?.[1] ?? L[j].text), idx, i, k, { role: "quote" });
      return k;
    }

    const list = LIST_RE.exec(t);
    if (list) {
      this.flush();
      let k = i;
      while (
        k + 1 < L.length &&
        !this.skip.has(k + 1) &&
        !BLANK_RE.test(L[k + 1].text) &&
        /^[ \t]+/.test(L[k + 1].text) &&
        !LIST_RE.test(L[k + 1].text)
      ) {
        k++;
      }
      const depth = Math.min(4, Math.floor(list[1].replace(/\t/g, "    ").length / 2));
      const idx = range(i, k);
      const texts = idx.map((j) => (j === i ? list[3] : L[j].text));
      this.emitText(texts, idx, i, k, { list: { depth, ordered: /\d/.test(list[2]) } });
      return k;
    }

    const aligned = openingAlignment(t);
    if (aligned) {
      this.flush();
      let k = i;
      while (
        !closesBlock(L[k].text, aligned.name, k === i ? aligned.end : 0) &&
        k + 1 < L.length &&
        !this.skip.has(k + 1) &&
        !BLANK_RE.test(L[k + 1].text)
      ) {
        k++;
      }
      const idx = range(i, k).filter((j) => stripBlockTags(L[j].text).trim());
      this.emitText(idx.map((j) => stripBlockTags(L[j].text)), idx, i, k, { align: aligned.align });
      return k;
    }

    // Lines that stand on their own even inside a paragraph: an ornament
    // ("oOo", "❦"), or a "Chapter 2" / "Part One" line opening a paragraph.
    if (isBreakText(t) || (!this.open.length && isUnitLine(t) && this.continues(i))) {
      this.flush();
      this.emitText([t], [i], i, i);
      return i;
    }

    if (this.lineMode) {
      this.emitText([t], [i], i, i);
      return i;
    }
    this.open.push(i);
    return i;
  }

  /** The next line would continue this one's paragraph (text, not blank, not a setext underline). */
  private continues(i: number): boolean {
    const next = this.lines[i + 1];
    if (!next || this.skip.has(i + 1)) return false;
    const t = next.text;
    return !BLANK_RE.test(t) && !SETEXT_1_RE.test(t) && !SETEXT_2_RE.test(t);
  }

  private setext(level: number, underline: number): number {
    const idx = this.open;
    this.open = [];
    this.emitText(idx.map((j) => this.lines[j].text.trim()), idx, idx[0], underline, { level });
    return underline;
  }

  private flush(): void {
    if (!this.open.length) return;
    const idx = this.open;
    this.open = [];
    this.emitText(idx.map((j) => this.lines[j].text), idx, idx[0], idx[idx.length - 1]);
  }

  /** 2+ blank lines in a row: one empty paragraph each (a single blank line only separates). */
  private emitBlankRun(): void {
    const run = this.blankRun;
    this.blankRun = [];
    if (run.length < 2 || !this.paras.length) return;
    for (const j of run) this.emit({ kind: "para", runs: [], role: null, empty: true }, j, j);
  }

  /** A text paragraph from `texts` (the lines' text, markers stripped), covering source lines a…b. */
  private emitText(texts: string[], idx: number[], a: number, b: number, extra: Extra = {}): void {
    const runs = this.inlineRuns(texts, idx);
    let images = 0;
    let visible = false;
    let words = false;
    for (const r of runs) {
      if ("image" in r) {
        images++;
        visible = true;
      } else if ("text" in r && r.text.replace(/[\s\u00a0]/g, "")) {
        visible = true;
        words = true;
      } else if ("br" in r) {
        words = true;
      } else if ("note" in r) {
        visible = true;
        words = true;
      }
    }
    const onlyImage = images === 1 && !words && !extra.list && extra.level === undefined;
    const para: SourcePara = { kind: onlyImage ? "image" : "para", runs, role: extra.role ?? null, empty: !visible };
    if (extra.level !== undefined) para.level = extra.level;
    if (extra.list) para.list = extra.list;
    if (extra.align) para.align = extra.align;
    this.emit(para, a, b);
  }

  private emit(para: SourcePara, a: number, b: number): void {
    para.src = [this.lines[a].start, this.lines[b].end];
    if (this.pageBreak) {
      para.breakBefore = "page";
      this.pageBreak = false;
    }
    this.paras.push(para);
  }

  /**
   * Inline runs for the splitter: soft-wrapped lines join with a space; a
   * trailing two spaces or `\` is a line break. Decoded images become
   * `{ image }` runs whose keys match `rewriteMarkdownImages`.
   */
  private inlineRuns(texts: string[], idx: number[]): ImportRun[] {
    const runs: ImportRun[] = [];
    let buf = "";
    const flushText = () => {
      if (buf) runs.push(...splitNoteRefs(parseInline(buf), this.noteLabels));
      buf = "";
    };
    texts.forEach((raw, k) => {
      const last = k === texts.length - 1;
      const hard = !last && HARD_BREAK_RE.test(raw);
      const text = (hard ? raw.replace(HARD_BREAK_RE, "") : raw).trim();
      let at = 0;
      let searchFrom = this.lines[idx[k]].start;
      IMAGE_RE.lastIndex = 0;
      for (let m = IMAGE_RE.exec(text); m; m = IMAGE_RE.exec(text)) {
        let offset = -1;
        if (m[3] !== undefined) {
          // The key is the image's offset in the source (the line text may be
          // a stripped copy), found by searching the raw line.
          offset = this.source.indexOf(m[0], searchFrom);
          if (offset >= 0) searchFrom = offset + 1;
        }
        const key = this.imageKey(m, offset);
        if (!key && m[3] === undefined) continue; // not ours: stays text
        buf += text.slice(at, m.index);
        at = m.index + m[0].length;
        if (!key) continue; // an undecodable data URI: counted, never prose
        flushText();
        runs.push(m[1] ? { image: key, alt: m[1] } : { image: key });
      }
      buf += text.slice(at);
      if (!last) buf += hard ? "<br>" : " ";
    });
    flushText();
    return runs;
  }

  /** The key for an `IMAGE_RE` match (decoding an inline data URI on first sight); null when it isn't one we decoded. */
  private imageKey(m: RegExpExecArray, offset: number): string | null {
    if (m[3] !== undefined) {
      if (offset < 0) return null;
      const key = inlineImageKey(offset);
      if (this.images.has(key)) return key;
      const decoded = parseDataUri(m[3]);
      if (!decoded || !IMAGE_EXT[decoded.mime]) {
        this.unsupported.push(decoded ? decoded.mime : m[1] || "data URI");
        return null;
      }
      const name = this.names.name(`image-${++this.inlineCount}`, decoded.mime);
      this.images.set(key, { name, mime: decoded.mime, data: decoded.data });
      return key;
    }
    const label = m[2] !== undefined && m[2].trim() ? m[2] : m[1];
    const key = refImageKey(label);
    return this.images.has(key) ? key : null;
  }
}

/** The line closing the code fence that line `i` opens, or -1 when it opens none. */
function closingFence(lines: Line[], i: number): number {
  const fence = FENCE_OPEN_RE.exec(lines[i].text);
  if (!fence || (fence[1][0] === "`" ? fence[2].includes("`") : fence[2].trim() === "")) return -1;
  const close = new RegExp(`^ {0,3}${fence[1][0] === "`" ? "`" : "~"}{${fence[1].length},}[ \\t]*$`);
  for (let k = i + 1; k < lines.length; k++) if (close.test(lines[k].text)) return k;
  return -1;
}

/**
 * Footnote definitions outside code fences: first line → last line. The line
 * right below one continues it unless it starts something of its own; after a
 * blank line only indented text does. In a file that indents its paragraphs,
 * or has one paragraph per line, those lines are the next paragraph instead.
 */
function findNoteDefs(lines: Line[], first: number, skip: Set<number>, lineMode: boolean): Map<number, number> {
  const out = new Map<number, number>();
  let hanging: boolean | undefined;
  for (let i = first; i < lines.length; i++) {
    const fenceEnd = closingFence(lines, i);
    if (fenceEnd > i) {
      i = fenceEnd;
      continue;
    }
    if (skip.has(i) || !NOTE_DEF_RE.test(lines[i].text)) continue;
    hanging ??= !indentsProse(lines, first, lineMode);
    let end = i;
    for (let k = i + 1; k < lines.length && !skip.has(k); k++) {
      const t = lines[k].text;
      if (BLANK_RE.test(t)) continue;
      if (NOTE_DEF_RE.test(t)) break;
      const lazy = k === end + 1 && !lineMode && !INDENTED_RE.test(t) && !startsBlock(t);
      if (!lazy && !(hanging && INDENTED_RE.test(t))) break;
      end = k;
    }
    out.set(i, end);
    i = end;
  }
  return out;
}

/** Do at least half the file's paragraphs start with an indent? */
function indentsProse(lines: Line[], first: number, lineMode: boolean): boolean {
  let opening = 0;
  let indented = 0;
  for (let i = first; i < lines.length; i++) {
    const t = lines[i].text;
    if (BLANK_RE.test(t) || !(lineMode || i === first || BLANK_RE.test(lines[i - 1].text))) continue;
    if (NOTE_DEF_RE.test(t) || HEADING_RE.test(t)) continue;
    opening++;
    if (INDENTED_RE.test(t)) indented++;
  }
  return indented > 0 && indented * 2 >= opening;
}

/** A line that never continues the paragraph above it. */
function startsBlock(t: string): boolean {
  return (
    HEADING_RE.test(t) || THEMATIC_RE.test(t) || SCENE_BREAK_RE.test(t) || QUOTE_RE.test(t) || LIST_RE.test(t) ||
    FENCE_OPEN_RE.test(t) || PAGE_BREAK_RE.test(t) || TABLE_ROW_RE.test(t) || openingAlignment(t) !== null ||
    isBreakText(t) || isUnitLine(t)
  );
}

function range(a: number, b: number): number[] {
  const out: number[] = [];
  for (let k = a; k <= b; k++) out.push(k);
  return out;
}

function isUnitLine(t: string): boolean {
  if (t.trim().split(/\s+/).length > 10) return false;
  return matchChapterLine(t) !== null || matchPartLine(t) !== null;
}

// --- Aligned HTML blocks (`<center>`, `<p align="right">`) ------------------

function openingAlignment(line: string): { align: Align; name: string; end: number } | null {
  const lead = /^\s*/.exec(line)?.[0].length ?? 0;
  const re = htmlTagRe();
  re.lastIndex = lead;
  const m = re.exec(line);
  if (!m || m.index !== lead || m[1] === "/" || !isBlockHtmlTag(m[2])) return null;
  const align = tagAlignment(m[2], m[0]);
  return align ? { align, name: m[2].toLowerCase(), end: m.index + m[0].length } : null;
}

function closesBlock(line: string, name: string, from: number): boolean {
  const re = htmlTagRe();
  re.lastIndex = from;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m[1] === "/" && m[2].toLowerCase() === name) return true;
  }
  return false;
}

function stripBlockTags(text: string): string {
  return text.replace(htmlTagRe(), (whole, _slash: string, name: string) => (isBlockHtmlTag(name) ? "" : whole));
}

// ---------------------------------------------------------------------------
// For the renderer

/**
 * `source[start, end)` with every image `readMarkdown` decoded (data-URI
 * references and inline data URIs) replaced by `embed(key, alt)`, e.g.
 * `![[Images/image1.png]]`. A data-URI image that couldn't be decoded (counted
 * in `omissions.unsupportedImages`) is removed, so no base64 ever reaches a
 * scene. Other images and all other text are untouched.
 */
export function rewriteMarkdownImages(
  read: ReadResult,
  start: number,
  end: number,
  embed: (key: string, alt: string) => string
): string {
  const slice = (read.source ?? "").slice(start, end);
  const unsupportedRefs = new Set(read.omissions.unsupportedImages.map(refImageKey));
  return slice.replace(
    IMAGE_RE,
    (whole: string, alt: string, ref: string | undefined, uri: string | undefined, at: number) => {
      const key = uri !== undefined ? inlineImageKey(start + at) : refImageKey(ref !== undefined && ref.trim() ? ref : alt);
      if (read.images.has(key)) return embed(key, alt);
      return uri !== undefined || unsupportedRefs.has(key) ? "" : whole;
    }
  );
}
