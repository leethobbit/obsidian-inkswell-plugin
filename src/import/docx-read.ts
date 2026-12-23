/**
 * .docx bytes → {@link ReadResult}: the importer's Word reader. PURE (no DOM,
 * no Obsidian, no Node); the inflate is injected.
 *
 * One XML part is decompressed and scanned at a time (plan D11): relations,
 * styles, numbering, comments, footnotes, endnotes, headers/footers (counted,
 * never prose), then `document.xml`, then core properties, then the images the
 * document actually uses.
 *
 * What it keeps (plan §6.1, §6.6): heading levels (outlineLvl → style
 * `basedOn` chain → style NAME `heading N`, never the style id), roles
 * (Title/Subtitle/TOC/quote styles, TOC fields and TOC content controls),
 * alignment, page and section breaks, lists, tables, footnotes/endnotes,
 * comments, hyperlinks, images, bold/italic/underline/strike/sup/sub/
 * highlight, and the rule-line scene breaks Word and pandoc write instead of
 * text. Tracked insertions are accepted and deletions dropped (both counted);
 * hidden text and header/footer text are counted, not imported.
 *
 * Never drops prose: every `w:t` outside deletions, field instructions and
 * hidden runs lands in a paragraph, a note or a comment.
 */
import { imageInfo } from "../compile/docx";
import { crc32 } from "../compile/docx/zip";
import type { Align } from "../lib/html-tags";
import { countWords } from "../lib/wordcount";
import {
  Counters,
  Numbering,
  Styles,
  mergeRun,
  readPPr,
  readRPr,
  readSectType,
  type ParaProps,
  type ResolvedStyle,
  type RunProps,
} from "./docx-styles";
import {
  ImportReadError,
  type ImportRun,
  type ImportTextRun,
  type Inflate,
  type ParaRole,
  type ReadImage,
  type ReadOmissions,
  type ReadResult,
  type SourcePara,
} from "./types";
import { OoxmlScanner, decodeXmlBytes, type XmlScanner } from "./xml-scan";
import { openZip, type ZipReader } from "./zip-read";

// ---------------------------------------------------------------------------
// Package plumbing: relationships and part paths

interface Rel {
  type: string;
  /** Resolved part path inside the package (internal) or the raw URL (external). */
  target: string;
  external: boolean;
}

/** The last path segment of a relationship type URI ("…/relationships/styles" → "styles"). */
function relKind(type: string): string {
  const i = type.lastIndexOf("/");
  return i < 0 ? type : type.slice(i + 1);
}

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i + 1);
}

/** Resolve a relationship target against the source part's folder ("../media/x.png" etc.). */
export function resolvePartPath(baseDir: string, target: string): string {
  const joined = target.startsWith("/") ? target.slice(1) : baseDir + target;
  const out: string[] = [];
  for (const seg of joined.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

function relsPathFor(part: string): string {
  const dir = dirOf(part);
  return `${dir}_rels/${part.slice(dir.length)}.rels`;
}

function localName(name: string): string {
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(i + 1);
}

async function readXml(zip: ZipReader, path: string): Promise<string | null> {
  const bytes = await zip.read(path);
  return bytes ? decodeXmlBytes(bytes) : null;
}

async function readRels(zip: ZipReader, part: string): Promise<Map<string, Rel>> {
  const rels = new Map<string, Rel>();
  const xml = await readXml(zip, relsPathFor(part));
  if (!xml) return rels;
  const base = dirOf(part);
  const sc = new OoxmlScanner(xml);
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k !== "open" || localName(sc.name) !== "Relationship") continue;
    const id = sc.attr("Id");
    const target = sc.attr("Target");
    if (!id || target === null || rels.has(id)) continue;
    const external = (sc.attr("TargetMode") ?? "").toLowerCase() === "external";
    rels.set(id, {
      type: relKind(sc.attr("Type") ?? ""),
      target: external ? target : resolvePartPath(base, target),
      external,
    });
  }
  return rels;
}

function firstOfKind(rels: Map<string, Rel>, kind: string): Rel | undefined {
  for (const r of rels.values()) if (r.type === kind && !r.external) return r;
  return undefined;
}

// ---------------------------------------------------------------------------
// Reading state

/** Whole-document state shared by every part. */
interface Ctx {
  zip: ZipReader;
  styles: Styles;
  numbering: Numbering;
  /** Comment ids that exist (comments.xml), so anchors to missing ones are ignored. */
  commentIds: Set<string>;
  /** Comments already anchored (range start or reference, whichever comes first). */
  anchored: Set<string>;
  /** Image part paths the prose uses, in order of first use. */
  imageParts: Set<string>;
  unsupported: Set<string>;
  omissions: ReadOmissions;
}

interface Field {
  /** Still in the instruction part (between `begin` and `separate`). */
  instr: boolean;
  code: string;
  simple: boolean;
  toc?: boolean;
  href?: string;
}

/** Per-part reading state (fields, breaks and list counters never cross parts). */
interface Flow {
  rels: Map<string, Rel>;
  /** Image runs are collected (document and notes) or ignored (comments). */
  images: boolean;
  pending: { page: boolean; section: boolean };
  /** The paragraph that opened the current section, so a later `continuous` type can take its break back. */
  sectionStart: { para: SourcePara; hadPage: boolean } | null;
  fields: Field[];
  /** Per open block-level content control: is it a table of contents? */
  sdtToc: boolean[];
  counters: Counters;
  deleted: string[];
  hidden: string[];
}

function newFlow(rels: Map<string, Rel>, images: boolean): Flow {
  return {
    rels,
    images,
    pending: { page: false, section: false },
    sectionStart: null,
    fields: [],
    sdtToc: [],
    counters: new Counters(),
    deleted: [],
    hidden: [],
  };
}

function finishFlow(flow: Flow, ctx: Ctx): void {
  if (flow.deleted.length) ctx.omissions.deletedWords += countWords(flow.deleted.join(" "), { stripFrontmatter: false });
  if (flow.hidden.length) ctx.omissions.hiddenWords += countWords(flow.hidden.join(" "), { stripFrontmatter: false });
  flow.deleted = [];
  flow.hidden = [];
}

const tocActive = (flow: Flow) => flow.fields.some((f) => f.toc && !f.instr) || flow.sdtToc.some(Boolean);

/** `HYPERLINK "url" \l "anchor"` → "url#anchor"; an anchor-only (internal) link → undefined. */
export function hyperlinkFieldTarget(code: string): string | undefined {
  const m = /^\s*HYPERLINK\b(.*)$/i.exec(code);
  if (!m) return undefined;
  const tokens = m[1].match(/"[^"]*"|\S+/g) ?? [];
  let url: string | undefined;
  let anchor: string | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.startsWith("\\")) {
      const sw = t.slice(1).toLowerCase();
      if (sw === "l" || sw === "o" || sw === "t") {
        const arg = tokens[++i];
        if (sw === "l" && arg) anchor = arg.replace(/^"|"$/g, "");
      }
      continue;
    }
    if (url === undefined) url = t.replace(/^"|"$/g, "");
  }
  if (!url) return undefined;
  return anchor ? `${url}#${anchor}` : url;
}

// ---------------------------------------------------------------------------
// Runs

/** Visible text: anything but whitespace (NBSP included) and zero-width spaces. */
const VISIBLE_RE = /[^\s\u200b\u2060]/;

function pushText(runs: ImportRun[], text: string, rp: RunProps, href: string | undefined, merge: boolean): void {
  if (!text) return;
  const last = runs[runs.length - 1];
  if (
    merge &&
    last &&
    "text" in last &&
    !!last.bold === !!rp.bold &&
    !!last.italic === !!rp.italic &&
    !!last.underline === !!rp.underline &&
    !!last.strike === !!rp.strike &&
    !!last.sup === !!rp.sup &&
    !!last.sub === (!!rp.sub && !rp.sup) &&
    !!last.highlight === !!rp.highlight &&
    last.href === href
  ) {
    last.text += text;
    return;
  }
  const run: ImportTextRun = { text };
  if (rp.bold) run.bold = true;
  if (rp.italic) run.italic = true;
  if (rp.underline) run.underline = true;
  if (rp.strike) run.strike = true;
  if (rp.sup) run.sup = true;
  else if (rp.sub) run.sub = true;
  if (rp.highlight) run.highlight = true;
  if (href) run.href = href;
  runs.push(run);
}

function hasContent(runs: ImportRun[]): boolean {
  for (const r of runs) {
    if ("text" in r) {
      if (VISIBLE_RE.test(r.text)) return true;
    } else if ("image" in r || "note" in r) return true;
  }
  return false;
}

/** Content, or a comment anchor (an anchor must never be lost with an empty piece). */
function worthKeeping(runs: ImportRun[]): boolean {
  return hasContent(runs) || runs.some((r) => "comment" in r);
}

/** Plain text of runs (line breaks as spaces), for comments and word counts. */
function runsText(runs: ImportRun[]): string {
  let out = "";
  for (const r of runs) {
    if ("text" in r) out += r.text;
    else if ("br" in r) out += " ";
  }
  return out;
}

/** A table's rows flattened into one run list: cells " · ", rows as line breaks. */
function flattenTable(p: SourcePara): ImportRun[] {
  const out: ImportRun[] = [];
  (p.rows ?? []).forEach((row, ri) => {
    if (ri) out.push({ br: true });
    row.forEach((cell, ci) => {
      if (ci) out.push({ text: " · " });
      out.push(...cell);
    });
  });
  return out;
}

function alignOf(jc: string | undefined): Align | undefined {
  switch (jc) {
    case "center":
      return "center";
    case "right":
    case "end":
      return "right";
    case "both":
    case "distribute":
    case "justify":
      return "justify";
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// Block content: paragraphs, tables, content controls

function takePending(flow: Flow): { page: boolean; section: boolean } {
  const p = flow.pending;
  flow.pending = { page: false, section: false };
  return p;
}

function setBreak(para: SourcePara, carry: { page: boolean; section: boolean }, flow: Flow): void {
  if (carry.section) {
    para.breakBefore = "section";
    flow.sectionStart = { para, hadPage: carry.page };
  } else if (carry.page) para.breakBefore = "page";
}

/** A `w:sectPr` ends a section. Its type says how THAT section began, so `continuous` takes the start break back. */
function onSectPr(flow: Flow, type: string | null, final: boolean): void {
  const s = flow.sectionStart;
  if (s && (type === "continuous" || type === "nextColumn") && s.para.breakBefore === "section") {
    if (s.hadPage) s.para.breakBefore = "page";
    else delete s.para.breakBefore;
  }
  flow.sectionStart = null;
  if (!final) flow.pending.section = true;
}

function readSdtPrIsToc(sc: XmlScanner): boolean {
  let toc = false;
  if (sc.selfClosing) return false;
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k === "close") {
      if (sc.name === "w:sdtPr") break;
      continue;
    }
    if (k === "open" && sc.name === "w:docPartGallery") toc = /table of contents/i.test(sc.attr("w:val") ?? "");
  }
  return toc;
}

/** Read block content up to the close of `endName` (body, cell, text box, note, comment). */
function readBlocks(sc: XmlScanner, ctx: Ctx, flow: Flow, endName: string, out: SourcePara[]): void {
  for (;;) {
    const k = sc.next();
    if (k === "end") return;
    if (k === "close") {
      if (sc.name === endName) return;
      if (sc.name === "w:sdt") flow.sdtToc.pop();
      continue;
    }
    if (k !== "open") continue;
    switch (sc.name) {
      case "w:p":
        for (const p of readParagraph(sc, ctx, flow)) out.push(p);
        break;
      case "w:tbl":
        out.push(readTable(sc, ctx, flow));
        break;
      case "w:sdt":
        if (!sc.selfClosing) flow.sdtToc.push(false);
        break;
      case "w:sdtPr":
        if (readSdtPrIsToc(sc) && flow.sdtToc.length) flow.sdtToc[flow.sdtToc.length - 1] = true;
        break;
      case "w:sectPr":
        onSectPr(flow, readSectType(sc), true);
        break;
      case "w:sdtEndPr":
      case "w:altChunk":
      case "w:background":
        sc.skip();
        break;
      default:
        // Transparent containers (w:customXml, w:sdtContent, …): their paragraphs flow through.
        break;
    }
  }
}

function readTable(sc: XmlScanner, ctx: Ctx, flow: Flow): SourcePara {
  const carry = takePending(flow);
  const rows: ImportRun[][][] = [];
  let row: ImportRun[][] | null = null;
  if (!sc.selfClosing) {
    for (;;) {
      const k = sc.next();
      if (k === "end") break;
      if (k === "close") {
        if (sc.name === "w:tbl") break;
        if (sc.name === "w:tr") row = null;
        continue;
      }
      if (k !== "open") continue;
      switch (sc.name) {
        case "w:tr":
          row = [];
          rows.push(row);
          break;
        case "w:tc": {
          const paras: SourcePara[] = [];
          if (!sc.selfClosing) readBlocks(sc, ctx, flow, "w:tc", paras);
          const cell: ImportRun[] = [];
          for (const p of paras) {
            const runs = p.kind === "table" ? flattenTable(p) : p.runs;
            if (!worthKeeping(runs)) continue;
            if (cell.length) cell.push({ br: true });
            cell.push(...runs);
          }
          if (!row) {
            row = [];
            rows.push(row);
          }
          row.push(cell);
          break;
        }
        case "w:tblPr":
        case "w:tblGrid":
        case "w:trPr":
        case "w:tblPrEx":
          sc.skip();
          break;
      }
    }
  }
  const para: SourcePara = {
    kind: "table",
    runs: [],
    rows,
    role: null,
    empty: !rows.some((r) => r.some(hasContent)),
  };
  setBreak(para, carry, flow);
  return para;
}

/** Text boxes: their paragraphs come out after the anchoring paragraph, isolated from its breaks and fields. */
function readNested(sc: XmlScanner, ctx: Ctx, flow: Flow, out: SourcePara[]): void {
  const pending = flow.pending;
  const fields = flow.fields;
  const sectionStart = flow.sectionStart;
  flow.pending = { page: false, section: false };
  flow.fields = [];
  readBlocks(sc, ctx, flow, sc.name, out);
  flow.pending = pending;
  flow.fields = fields;
  flow.sectionStart = sectionStart;
}

function readRuby(sc: XmlScanner): { base: string; rt: string } {
  let base = "";
  let rt = "";
  let mode: "base" | "rt" | null = null;
  if (sc.selfClosing) return { base, rt };
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k === "close") {
      if (sc.name === "w:ruby") break;
      if (sc.name === "w:rt" || sc.name === "w:rubyBase") mode = null;
      continue;
    }
    if (k !== "open") continue;
    if (sc.name === "w:rt") mode = "rt";
    else if (sc.name === "w:rubyBase") mode = "base";
    else if (sc.name === "w:rubyPr") sc.skip();
    else if (sc.name === "w:t") {
      const t = sc.textContent();
      if (mode === "rt") rt += t;
      else base += t;
    }
  }
  return { base, rt };
}

const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const isHr = (sc: XmlScanner) => {
  const v = (sc.attr("o:hr") ?? "").toLowerCase();
  return v === "t" || v === "true";
};

/** Image formats Obsidian can show. Anything else (EMF, WMF, TIFF…) is reported, not copied. */
const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
};

function extOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot < 0 ? "" : base.slice(dot + 1).toLowerCase();
}

function readParagraph(sc: XmlScanner, ctx: Ctx, flow: Flow): SourcePara[] {
  let pp: ParaProps = {};
  let style: ResolvedStyle | null = null;
  let base: RunProps | null = null;
  let rp: RunProps = {};
  const runs: ImportRun[] = [];
  const breaks: number[] = [];
  const nested: SourcePara[] = [];
  const hrefs: (string | undefined)[] = [];
  let del = 0;
  let vml = false;
  let syms = 0;
  let other = false;
  let alt: string | undefined;
  let toc = tocActive(flow);
  let delText = "";
  let hidText = "";

  const getStyle = () => style ?? (style = ctx.styles.resolve(pp.styleId));
  const levelOf = (): number | undefined => {
    if (pp.outlineLvl !== undefined) return pp.outlineLvl >= 0 && pp.outlineLvl < 9 ? pp.outlineLvl + 1 : undefined;
    return getStyle().level;
  };
  /** Paragraph-style run formatting is inherited by body text, not by headings/titles (their look is presentation). */
  const getBase = (): RunProps => {
    if (base) return base;
    const s = getStyle();
    const presentational = levelOf() !== undefined || s.role === "title" || s.role === "subtitle" || s.role === "toc";
    base = presentational ? { hidden: s.runProps.hidden } : { ...s.runProps };
    return base;
  };
  /**
   * Inside a field's instruction part. Only a NESTED field's result counts
   * (Word shows neither); `w:t` while the innermost field is still in its
   * instruction part is malformed, and kept rather than lost.
   */
  const inInstr = (): boolean => {
    const fields = flow.fields;
    for (let i = 0; i < fields.length - 1; i++) if (fields[i].instr) return true;
    return false;
  };
  const currentHref = (): string | undefined => {
    for (let i = hrefs.length - 1; i >= 0; i--) if (hrefs[i]) return hrefs[i];
    for (let i = flow.fields.length - 1; i >= 0; i--) if (!flow.fields[i].instr && flow.fields[i].href) return flow.fields[i].href;
    return undefined;
  };
  /** Text kept as prose unless it's deleted, an instruction or hidden; returns whether it was kept. */
  const addText = (text: string, sym = false): void => {
    if (!text) return;
    if (del > 0) {
      delText += text;
      return;
    }
    if (inInstr()) return;
    if (rp.hidden) {
      hidText += text;
      return;
    }
    if (delText && !delText.endsWith(" ")) delText += " ";
    if (hidText && !hidText.endsWith(" ")) hidText += " ";
    if (tocActive(flow)) toc = true;
    if (sym) syms++;
    else if (VISIBLE_RE.test(text)) other = true;
    // Never merge across a page break: the paragraph splits there.
    pushText(runs, text, rp, currentHref(), breaks[breaks.length - 1] !== runs.length);
  };
  const suppressed = () => del > 0 || inInstr() || !!rp.hidden;
  const addImage = (embed: string | null, link: string | null): void => {
    if (!flow.images || suppressed()) return;
    const id = embed ?? link;
    const rel = id ? flow.rels.get(id) : undefined;
    if (!rel) return;
    if (rel.external || !embed) {
      ctx.unsupported.add(rel.target);
      return;
    }
    let stored = ctx.zip.resolve(rel.target);
    if (stored === null) {
      try {
        stored = ctx.zip.resolve(decodeURIComponent(rel.target));
      } catch {
        stored = null;
      }
    }
    if (stored === null || !IMAGE_MIME[extOf(stored)]) {
      ctx.unsupported.add(stored ?? rel.target);
      return;
    }
    ctx.imageParts.add(stored);
    runs.push(alt ? { image: stored, alt } : { image: stored });
    other = true;
  };
  const anchorComment = (id: string | null): void => {
    if (id === null || !ctx.commentIds.has(id) || ctx.anchored.has(id) || inInstr()) return;
    ctx.anchored.add(id);
    runs.push({ comment: id });
  };
  const fieldChar = (type: string | null): void => {
    if (type === "begin") flow.fields.push({ instr: true, code: "", simple: false });
    else if (type === "separate" || type === "end") {
      for (let i = flow.fields.length - 1; i >= 0; i--) {
        const f = flow.fields[i];
        if (f.simple) continue;
        if (type === "separate") {
          if (f.instr) {
            f.instr = false;
            f.toc = /^\s*TOC\b/i.test(f.code);
            f.href = hyperlinkFieldTarget(f.code);
            if (f.toc) toc = true;
          }
        } else flow.fields.splice(i, 1);
        break;
      }
    }
  };

  if (!sc.selfClosing) {
    for (;;) {
      const k = sc.next();
      if (k === "end") break;
      if (k === "close") {
        const n = sc.name;
        if (n === "w:p") break;
        if (n === "w:hyperlink") hrefs.pop();
        else if (n === "w:del" || n === "w:moveFrom") {
          del = Math.max(0, del - 1);
          if (delText && !delText.endsWith(" ")) delText += " ";
        }
        else if (n === "w:fldSimple") {
          const top = flow.fields[flow.fields.length - 1];
          if (top && top.simple) flow.fields.pop();
        } else if (n === "w:drawing" || n === "w:pict" || n === "w:object") alt = undefined;
        continue;
      }
      if (k !== "open") continue;
      switch (sc.name) {
        case "w:pPr":
          pp = readPPr(sc);
          style = null;
          base = null;
          break;
        case "w:r":
          rp = { ...getBase() };
          break;
        case "w:rPr": {
          const direct: RunProps = {};
          const info = readRPr(sc, direct);
          rp = { ...getBase() };
          if (info.rStyle) {
            const cs = { ...ctx.styles.charProps(info.rStyle) };
            if (hrefs.length) delete cs.underline; // the Hyperlink style's underline is link chrome
            mergeRun(rp, cs);
          }
          mergeRun(rp, direct);
          break;
        }
        case "w:t": {
          const t = sc.textContent();
          addText(t.indexOf("\n") < 0 && t.indexOf("\r") < 0 ? t : t.replace(/\r\n?|\n/g, " "));
          break;
        }
        case "w:delText":
          delText += sc.textContent();
          break;
        case "w:instrText": {
          const t = sc.textContent();
          for (let i = flow.fields.length - 1; i >= 0; i--) {
            const f = flow.fields[i];
            if (f.simple) continue;
            if (f.instr) f.code += t;
            break;
          }
          break;
        }
        case "w:tab":
        case "w:ptab":
          addText("\t");
          break;
        case "w:br":
          if (sc.attr("w:type") === "page") {
            if (!suppressed()) breaks.push(runs.length);
          } else if (!suppressed()) runs.push({ br: true });
          break;
        case "w:cr":
          if (!suppressed()) runs.push({ br: true });
          break;
        case "w:noBreakHyphen":
          addText("-");
          break;
        case "w:sym": {
          const ch = parseInt(sc.attr("w:char") ?? "", 16);
          if (ch > 0 && ch <= 0x10ffff && !(ch >= 0xd800 && ch <= 0xdfff)) addText(String.fromCodePoint(ch), true);
          break;
        }
        case "w:footnoteReference":
        case "w:endnoteReference": {
          const id = sc.attr("w:id");
          if (id !== null && !suppressed()) {
            runs.push({ note: (sc.name === "w:footnoteReference" ? "fn" : "en") + id });
            other = true;
          }
          break;
        }
        case "w:commentRangeStart":
        case "w:commentReference":
          anchorComment(sc.attr("w:id"));
          break;
        case "w:fldChar":
          fieldChar(sc.attr("w:fldCharType"));
          break;
        case "w:fldSimple":
          if (!sc.selfClosing) {
            const code = sc.attr("w:instr") ?? "";
            const isToc = /^\s*TOC\b/i.test(code);
            flow.fields.push({ instr: false, code, simple: true, toc: isToc, href: hyperlinkFieldTarget(code) });
          }
          break;
        case "w:hyperlink":
          if (!sc.selfClosing) {
            const id = sc.attr("r:id");
            const rel = id ? flow.rels.get(id) : undefined;
            const anchor = sc.attr("w:anchor");
            hrefs.push(rel && rel.external ? rel.target + (anchor ? `#${anchor}` : "") : undefined);
          }
          break;
        case "w:del":
        case "w:moveFrom":
          if (!sc.selfClosing) del++;
          break;
        case "w:ins":
        case "w:moveTo":
          if (!sc.selfClosing) ctx.omissions.acceptedInsertions++;
          break;
        case "w:ruby": {
          const { base: rb, rt } = readRuby(sc);
          const [open, close] = CJK_RE.test(rb) ? ["（", "）"] : ["(", ")"];
          addText(rb + (rt ? open + rt + close : ""));
          break;
        }
        case "wp:docPr":
          alt = sc.attr("descr") || sc.attr("title") || undefined;
          break;
        case "a:blip":
          addImage(sc.attr("r:embed"), sc.attr("r:link"));
          break;
        case "v:shape":
          alt = sc.attr("alt") || alt;
          if (isHr(sc)) vml = true;
          break;
        case "v:imagedata":
          if (!alt) alt = sc.attr("o:title") || undefined;
          addImage(sc.attr("r:id"), null);
          break;
        case "v:rect":
        case "v:line":
        case "v:roundrect":
          if (isHr(sc)) vml = true;
          break;
        case "w:txbxContent":
          if (!sc.selfClosing) readNested(sc, ctx, flow, nested);
          break;
        case "m:t":
          addText(sc.textContent());
          break;
        case "w:sdtPr":
        case "w:sdtEndPr":
        case "w:fldData":
        case "w:ffData":
        case "w:delInstrText":
        case "w:pPrChange":
        case "w:rPrChange":
          sc.skip();
          break;
        default:
          // Transparent: w:smartTag, w:customXml, w:sdt/w:sdtContent, w:dir, w:bdo, w:drawing, w:pict, …
          break;
      }
    }
  }

  // Instructions never span paragraphs; a field left open in its instruction part is
  // malformed, and must not swallow the rest of the document's text.
  for (const f of flow.fields) {
    if (f.instr) {
      f.instr = false;
      f.toc = /^\s*TOC\b/i.test(f.code);
    }
  }
  if (delText) flow.deleted.push(delText);
  if (hidText) flow.hidden.push(hidText);
  if (tocActive(flow)) toc = true;

  const s = getStyle();
  const level = levelOf();
  const role: ParaRole = toc ? "toc" : s.role;
  const align = alignOf(pp.jc ?? s.jc);
  const border = pp.border ?? s.border ?? false;

  // Numbering: list items, or label text (Word's auto-numbered "Chapter 1" headings).
  let label: { text: string; sep: string } | null = null;
  let list: SourcePara["list"];
  const numId = pp.numId ?? s.numId;
  const ilvl = pp.ilvl ?? (pp.numId === undefined ? s.ilvl : undefined) ?? 0;
  const gone = (pp.markDeleted || pp.markHidden) && !worthKeeping(runs);
  if (numId && numId !== "0" && !gone) {
    const res = flow.counters.advance(ctx.numbering, numId, Math.min(8, Math.max(0, ilvl)));
    if (res && res.fmt !== "none") {
      if (level !== undefined || res.labeled) label = res.text ? { text: res.text, sep: res.sep } : null;
      else list = { depth: Math.max(0, ilvl), ordered: res.fmt !== "bullet" };
    }
  }

  const makePara = (piece: ImportRun[], carry: { page: boolean; section: boolean }): SourcePara => {
    const content = hasContent(piece);
    const para: SourcePara = { kind: "para", runs: piece, role, empty: !content };
    if (level !== undefined && content) para.level = level;
    if (s.name) para.styleName = s.name;
    if (align) para.align = align;
    if (list) para.list = list;
    setBreak(para, carry, flow);
    const anchors = piece.filter((r) => "comment" in r);
    const texty = piece.some((r) => "text" in r && VISIBLE_RE.test(r.text));
    const images = piece.filter((r) => "image" in r).length;
    const notes = piece.some((r) => "note" in r);
    if (vml && !content) {
      para.kind = "rule";
      para.rule = "vml";
      para.runs = anchors;
    } else if (syms > 0 && !other) {
      para.kind = "rule";
      para.rule = "sym";
      para.runs = anchors;
      para.empty = false;
    } else if (!texty && !notes && images === 1) {
      para.kind = "image";
    } else if (!content && border) {
      para.kind = "rule";
      para.rule = "border";
    }
    if (para.kind === "rule") delete para.level;
    return para;
  };

  const carry = takePending(flow);
  if (pp.pageBreakBefore ?? s.pageBreakBefore) carry.page = true;

  const out: SourcePara[] = [];
  if (gone && !breaks.length) {
    flow.pending = carry;
  } else {
    const pieces: ImportRun[][] = [];
    let at = 0;
    for (const b of breaks) {
      pieces.push(runs.slice(at, b));
      at = b;
    }
    pieces.push(runs.slice(at));
    const whole = pieces.length === 1;
    let labelled = false;
    pieces.forEach((piece, i) => {
      if (i > 0) carry.page = true;
      if (!whole && !worthKeeping(piece)) return;
      if (label && !labelled) {
        piece.unshift({ text: hasContent(piece) ? label.text + label.sep : label.text });
        labelled = true;
      }
      out.push(makePara(piece, carry));
      carry.page = false;
      carry.section = false;
    });
    flow.pending = carry;
  }

  if (pp.sect !== undefined) onSectPr(flow, pp.sect, false);
  for (const n of nested) out.push(n);
  return out;
}

// ---------------------------------------------------------------------------
// Parts

async function readNotes(
  zip: ZipReader,
  ctx: Ctx,
  path: string,
  tag: "w:footnote" | "w:endnote",
  prefix: string,
  notes: Map<string, ImportRun[][]>
): Promise<void> {
  const xml = await readXml(zip, path);
  if (!xml) return;
  const flow = newFlow(await readRels(zip, path), true);
  const sc = new OoxmlScanner(xml);
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k !== "open" || sc.name !== tag) continue;
    const id = sc.attr("w:id");
    const type = sc.attr("w:type");
    // Separators are found by TYPE: Google Docs' real first footnote has id 0.
    if (id === null || (type && type !== "normal")) {
      sc.skip();
      continue;
    }
    const paras: SourcePara[] = [];
    if (!sc.selfClosing) readBlocks(sc, ctx, flow, tag, paras);
    const body = paras.map((p) => (p.kind === "table" ? flattenTable(p) : p.runs)).filter(worthKeeping);
    const first = body[0]?.[0];
    if (first && "text" in first) first.text = first.text.replace(/^\s+/, "");
    if (!notes.has(prefix + id)) notes.set(prefix + id, body);
  }
  finishFlow(flow, ctx);
}

async function readComments(
  zip: ZipReader,
  ctx: Ctx,
  path: string,
  comments: Map<string, { author?: string; text: string }>
): Promise<void> {
  const xml = await readXml(zip, path);
  if (!xml) return;
  const flow = newFlow(new Map(), false);
  const sc = new OoxmlScanner(xml);
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k !== "open" || sc.name !== "w:comment") continue;
    const id = sc.attr("w:id");
    const author = sc.attr("w:author") || undefined;
    const paras: SourcePara[] = [];
    if (!sc.selfClosing) readBlocks(sc, ctx, flow, "w:comment", paras);
    if (id === null || comments.has(id)) continue;
    const text = paras
      .map((p) => runsText(p.kind === "table" ? flattenTable(p) : p.runs).replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(" ");
    comments.set(id, author ? { author, text } : { text });
    ctx.commentIds.add(id);
  }
  finishFlow(flow, ctx);
}

/** Words in a header/footer part (reported, never imported). */
function headerFooterWords(xml: string): number {
  const sc = new OoxmlScanner(xml);
  const parts: string[] = [];
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k === "open" && sc.name === "w:t") parts.push(sc.textContent());
    else if (k === "close" && sc.name === "w:p") parts.push(" ");
  }
  return countWords(parts.join(""), { stripFrontmatter: false });
}

async function readCore(zip: ZipReader, path: string): Promise<{ title?: string; creator?: string }> {
  const meta: { title?: string; creator?: string } = {};
  const xml = await readXml(zip, path);
  if (!xml) return meta;
  const sc = new OoxmlScanner(xml);
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k !== "open") continue;
    if (sc.name === "dc:title" || sc.name === "dc:creator") {
      const key = sc.name === "dc:title" ? "title" : "creator";
      const v = sc.textContent().replace(/\s+/g, " ").trim();
      if (v && meta[key] === undefined) meta[key] = v;
    }
  }
  return meta;
}

const FILE_NAME_BAD = /[\\/:*?"<>|#^[\]]/g;

/** A media part's stem as a vault-safe file name (no link-breaking or control characters). */
function safeStem(stem: string): string {
  let out = "";
  for (const ch of stem.replace(FILE_NAME_BAD, "_")) if (ch.charCodeAt(0) >= 0x20) out += ch;
  return out.trim() || "image";
}

/** Load every image the prose uses; name them uniquely (case-insensitive); find reused ornaments. */
async function loadImages(zip: ZipReader, ctx: Ctx, paras: SourcePara[]): Promise<Map<string, ReadImage>> {
  const images = new Map<string, ReadImage>();
  const taken = new Set<string>();
  const fingerprint = new Map<string, string>();
  for (const part of ctx.imageParts) {
    const data = await zip.read(part);
    if (!data) {
      ctx.unsupported.add(part);
      continue;
    }
    let ext = extOf(part);
    const info = imageInfo(data);
    if (info) ext = info.type === "jpeg" ? (ext === "jpg" ? "jpg" : "jpeg") : info.type;
    const mime = IMAGE_MIME[ext] ?? "application/octet-stream";
    const rawBase = part.slice(part.lastIndexOf("/") + 1);
    const stem = safeStem(rawBase.lastIndexOf(".") > 0 ? rawBase.slice(0, rawBase.lastIndexOf(".")) : rawBase);
    let name = `${stem}.${ext}`;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem}-${n}.${ext}`;
    taken.add(name.toLowerCase());
    images.set(part, { name, mime, data });
    fingerprint.set(part, `${data.length}:${crc32(data)}`);
  }

  // An image that is a paragraph's only content in ≥ 2 places is a scene-break ornament.
  const uses = new Map<string, number>();
  const imageOnly = (p: SourcePara) => (p.kind === "image" ? p.runs.find((r) => "image" in r) : undefined);
  for (const p of paras) {
    const r = imageOnly(p);
    if (r && "image" in r) {
      const fp = fingerprint.get(r.image);
      if (fp) uses.set(fp, (uses.get(fp) ?? 0) + 1);
    }
  }
  for (const p of paras) {
    const r = imageOnly(p);
    if (r && "image" in r && (uses.get(fingerprint.get(r.image) ?? "") ?? 0) >= 2) {
      p.kind = "rule";
      p.rule = "ornament";
    }
  }
  // Drop runs whose image couldn't be loaded.
  for (const p of paras) {
    if (p.runs.some((r) => "image" in r && !images.has(r.image))) {
      p.runs = p.runs.filter((r) => !("image" in r) || images.has(r.image));
    }
  }
  return images;
}

// ---------------------------------------------------------------------------
// Entry point

/**
 * Read a .docx. Throws {@link ImportReadError} for files it can't read (not a
 * ZIP, encrypted, damaged, too large, not a Word document); never a raw error
 * from deep inside.
 */
export async function readDocx(bytes: Uint8Array, inflate: Inflate): Promise<ReadResult> {
  try {
    return await readDocxInner(bytes, inflate);
  } catch (err) {
    if (err instanceof ImportReadError) throw err;
    const detail = err instanceof Error ? err.message : String(err);
    throw new ImportReadError("corrupt", `The file could not be read: ${detail}`);
  }
}

async function readDocxInner(bytes: Uint8Array, inflate: Inflate): Promise<ReadResult> {
  const zip = openZip(bytes, inflate);

  const rootRels = await readRels(zip, "");
  const mainRel = firstOfKind(rootRels, "officeDocument");
  const main = mainRel && zip.has(mainRel.target) ? mainRel.target : zip.has("word/document.xml") ? "word/document.xml" : null;
  if (main === null) throw new ImportReadError("no-document", "This archive has no Word document in it");
  const rels = await readRels(zip, main);

  const omissions: ReadOmissions = {
    deletedWords: 0,
    acceptedInsertions: 0,
    headerFooterWords: 0,
    hiddenWords: 0,
    unsupportedImages: [],
  };
  const stylesRel = firstOfKind(rels, "styles");
  const numberingRel = firstOfKind(rels, "numbering");
  const styles = Styles.parse(stylesRel ? await readXml(zip, stylesRel.target) : null);
  const numbering = Numbering.parse(numberingRel ? await readXml(zip, numberingRel.target) : null);
  for (const [styleId, numId] of styles.numberingStyles()) numbering.noteStyleNum(styleId, numId);
  styles.linkLevels(numbering.styleLevels);

  const ctx: Ctx = {
    zip,
    styles,
    numbering,
    commentIds: new Set(),
    anchored: new Set(),
    imageParts: new Set(),
    unsupported: new Set(),
    omissions,
  };

  const comments = new Map<string, { author?: string; text: string }>();
  const commentsRel = firstOfKind(rels, "comments");
  if (commentsRel) await readComments(zip, ctx, commentsRel.target, comments);

  const notes = new Map<string, ImportRun[][]>();
  const footRel = firstOfKind(rels, "footnotes");
  if (footRel) await readNotes(zip, ctx, footRel.target, "w:footnote", "fn", notes);
  const endRel = firstOfKind(rels, "endnotes");
  if (endRel) await readNotes(zip, ctx, endRel.target, "w:endnote", "en", notes);

  const seen = new Set<string>();
  for (const r of rels.values()) {
    if ((r.type !== "header" && r.type !== "footer") || r.external || seen.has(r.target)) continue;
    seen.add(r.target);
    const xml = await readXml(zip, r.target);
    if (xml) omissions.headerFooterWords += headerFooterWords(xml);
  }

  // The document itself: one string, one pass, dropped when done.
  const paras: SourcePara[] = [];
  {
    const xml = await readXml(zip, main);
    if (xml === null) throw new ImportReadError("no-document", "This archive has no Word document in it");
    const sc = new OoxmlScanner(xml);
    const flow = newFlow(rels, true);
    let root = true;
    for (;;) {
      const k = sc.next();
      if (k === "end") break;
      if (k !== "open") continue;
      if (root) {
        root = false;
        if (localName(sc.name) !== "document" || !sc.name.startsWith("w:")) {
          throw new ImportReadError("no-document", "This archive isn't a Word document");
        }
        continue;
      }
      if (sc.name === "w:body") {
        readBlocks(sc, ctx, flow, "w:body", paras);
        break;
      }
      if (sc.name === "w:background") sc.skip();
    }
    if (root) throw new ImportReadError("no-document", "The Word document is empty or damaged");
    finishFlow(flow, ctx);
  }

  const coreRel = firstOfKind(rootRels, "core-properties");
  const meta = await readCore(zip, coreRel ? coreRel.target : "docProps/core.xml");
  const images = await loadImages(zip, ctx, paras);
  omissions.unsupportedImages = [...ctx.unsupported];

  return { from: "docx", paras, notes, comments, images, meta, omissions };
}
