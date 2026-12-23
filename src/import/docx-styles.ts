/**
 * The .docx reader's property model: run and paragraph properties, the styles
 * part (with its `basedOn` chains) and the numbering part (list labels,
 * including Word's auto-numbered "Chapter 1" headings). PURE.
 *
 * Every toggle (`w:b`, `w:i`, `w:vanish`, `w:pageBreakBefore`, …) honours its
 * `w:val`: Google Docs writes `<w:pageBreakBefore w:val="0"/>` on paragraphs
 * that must NOT break (plan §6.6).
 */
import type { ParaRole } from "./types";
import { OoxmlScanner, type XmlScanner } from "./xml-scan";

export interface RunProps {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  sup?: boolean;
  sub?: boolean;
  highlight?: boolean;
  hidden?: boolean;
}

export interface ParaProps {
  styleId?: string;
  numId?: string;
  ilvl?: number;
  /** `w:outlineLvl` as stored: 0–8 = heading level 1–9, 9 = body text. */
  outlineLvl?: number;
  jc?: string;
  pageBreakBefore?: boolean;
  /** A top or bottom paragraph border is set (true) or explicitly cleared (false). */
  border?: boolean;
  /** `w:sectPr` inside `w:pPr`: this paragraph ends a section; the value is its `w:type` (null = nextPage). */
  sect?: string | null;
  /** The paragraph mark is a tracked deletion. */
  markDeleted?: boolean;
  /** The paragraph mark is hidden. */
  markHidden?: boolean;
}

/** A toggle property is on unless its `w:val` says off. */
export function on(sc: XmlScanner): boolean {
  const v = sc.attr("w:val");
  if (v === null) return true;
  const l = v.toLowerCase();
  return !(l === "0" || l === "false" || l === "off" || l === "none");
}

function intAttr(sc: XmlScanner, name: string): number | undefined {
  const v = sc.attr(name);
  if (v === null) return undefined;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
}

export function mergeRun(into: RunProps, from: RunProps): RunProps {
  if (from.bold !== undefined) into.bold = from.bold;
  if (from.italic !== undefined) into.italic = from.italic;
  if (from.underline !== undefined) into.underline = from.underline;
  if (from.strike !== undefined) into.strike = from.strike;
  if (from.sup !== undefined) into.sup = from.sup;
  if (from.sub !== undefined) into.sub = from.sub;
  if (from.highlight !== undefined) into.highlight = from.highlight;
  if (from.hidden !== undefined) into.hidden = from.hidden;
  return into;
}

/** Read a `w:rPr` (scanner on its open tag) into `into`; consumes it. */
export function readRPr(sc: XmlScanner, into: RunProps): { rStyle?: string; deleted: boolean } {
  const out: { rStyle?: string; deleted: boolean } = { deleted: false };
  if (sc.selfClosing) return out;
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k === "close") {
      if (sc.name === "w:rPr") break;
      continue;
    }
    if (k !== "open") continue;
    switch (sc.name) {
      case "w:b":
        into.bold = on(sc);
        break;
      case "w:i":
        into.italic = on(sc);
        break;
      case "w:strike":
        into.strike = on(sc);
        break;
      case "w:dstrike":
        if (on(sc)) into.strike = true;
        break;
      case "w:u": {
        const v = sc.attr("w:val");
        into.underline = v === null || !(v === "none" || v === "0" || v === "false");
        break;
      }
      case "w:vertAlign": {
        const v = sc.attr("w:val");
        into.sup = v === "superscript";
        into.sub = v === "subscript";
        break;
      }
      case "w:highlight": {
        const v = sc.attr("w:val");
        into.highlight = !!v && v !== "none";
        break;
      }
      case "w:vanish":
        into.hidden = on(sc);
        break;
      case "w:rStyle":
        out.rStyle = sc.attr("w:val") ?? undefined;
        break;
      case "w:del":
      case "w:moveFrom":
        out.deleted = true;
        sc.skip();
        break;
      default:
        // w:rPrChange holds the OLD properties; every other child is presentation.
        sc.skip();
    }
  }
  return out;
}

function readBorder(sc: XmlScanner): boolean {
  let found = false;
  if (sc.selfClosing) return false;
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k === "close") {
      if (sc.name === "w:pBdr") break;
      continue;
    }
    if (k !== "open") continue;
    if (sc.name === "w:top" || sc.name === "w:bottom") {
      const v = (sc.attr("w:val") ?? "single").toLowerCase();
      if (v !== "none" && v !== "nil") found = true;
    }
    sc.skip();
  }
  return found;
}

/** Read a `w:sectPr` (scanner on its open tag); consumes it; returns its `w:type` or null. */
export function readSectType(sc: XmlScanner): string | null {
  let type: string | null = null;
  if (sc.selfClosing) return null;
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k === "close") {
      if (sc.name === "w:sectPr") break;
      continue;
    }
    if (k !== "open") continue;
    if (sc.name === "w:type") type = sc.attr("w:val");
    sc.skip(); // w:sectPrChange holds the old section: never read it
  }
  return type;
}

function readNumPr(sc: XmlScanner, p: ParaProps): void {
  if (sc.selfClosing) return;
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k === "close") {
      if (sc.name === "w:numPr") break;
      continue;
    }
    if (k !== "open") continue;
    if (sc.name === "w:numId") p.numId = sc.attr("w:val") ?? undefined;
    else if (sc.name === "w:ilvl") p.ilvl = intAttr(sc, "w:val");
    sc.skip();
  }
}

/** Read a `w:pPr` (scanner on its open tag); consumes it. */
export function readPPr(sc: XmlScanner): ParaProps {
  const p: ParaProps = {};
  if (sc.selfClosing) return p;
  for (;;) {
    const k = sc.next();
    if (k === "end") break;
    if (k === "close") {
      if (sc.name === "w:pPr") break;
      continue;
    }
    if (k !== "open") continue;
    switch (sc.name) {
      case "w:pStyle":
        p.styleId = sc.attr("w:val") ?? undefined;
        break;
      case "w:numPr":
        readNumPr(sc, p);
        continue;
      case "w:outlineLvl":
        p.outlineLvl = intAttr(sc, "w:val");
        break;
      case "w:jc":
        p.jc = sc.attr("w:val") ?? undefined;
        break;
      case "w:pageBreakBefore":
        p.pageBreakBefore = on(sc);
        break;
      case "w:pBdr":
        p.border = readBorder(sc);
        continue;
      case "w:sectPr":
        p.sect = readSectType(sc);
        continue;
      case "w:rPr": {
        const mark: RunProps = {};
        const res = readRPr(sc, mark);
        if (res.deleted) p.markDeleted = true;
        if (mark.hidden) p.markHidden = true;
        continue;
      }
    }
    // w:pPrChange (old properties), w:tabs, w:spacing, w:ind, …: never read.
    sc.skip();
  }
  return p;
}

// ---------------------------------------------------------------------------
// Styles

interface StyleDef {
  id: string;
  type: string;
  name?: string;
  basedOn?: string;
  p: ParaProps;
  r: RunProps;
}

export interface ResolvedStyle {
  name?: string;
  /** Heading level 1–9 from the chain's outlineLvl, else a `heading N` name. */
  level?: number;
  role: ParaRole;
  jc?: string;
  pageBreakBefore?: boolean;
  border?: boolean;
  numId?: string;
  ilvl?: number;
  /** docDefaults + the paragraph style chain's run properties. */
  runProps: RunProps;
}

const HEADING_NAME_RE = /^heading\s*([1-9])$/i;
const TOC_NAME_RE = /^(?:toc|contents)\s*(?:[1-9]|heading)$/i;
const QUOTE_NAME_RE = /^(?:quote|intense quote|block text|block ?quote|quotations?)$/i;

function roleOfName(name: string): ParaRole {
  const n = name.trim();
  if (/^title$/i.test(n)) return "title";
  if (/^subtitle$/i.test(n)) return "subtitle";
  if (TOC_NAME_RE.test(n)) return "toc";
  if (QUOTE_NAME_RE.test(n)) return "quote";
  return null;
}

export class Styles {
  private readonly byId = new Map<string, StyleDef>();
  private readonly folded = new Map<string, string>();
  private defaultPara: string | undefined;
  private readonly defaults: RunProps = {};
  private readonly cache = new Map<string, ResolvedStyle>();
  private readonly charCache = new Map<string, RunProps>();
  /** Style id → the numbering level that links to it (`w:lvl/w:pStyle`). */
  private lvlLinks = new Map<string, number>();

  /** Parse `word/styles.xml`. Duplicate styleIds: the FIRST definition wins (Word → Docs → Word). */
  static parse(xml: string | null): Styles {
    const st = new Styles();
    if (!xml) return st;
    const sc = new OoxmlScanner(xml);
    let inDefaults = false;
    for (;;) {
      const k = sc.next();
      if (k === "end") break;
      if (k === "close") {
        if (sc.name === "w:docDefaults") inDefaults = false;
        continue;
      }
      if (k !== "open") continue;
      if (sc.name === "w:docDefaults") inDefaults = !sc.selfClosing;
      else if (sc.name === "w:rPr" && inDefaults) readRPr(sc, st.defaults);
      else if (sc.name === "w:pPr" && inDefaults) sc.skip();
      else if (sc.name === "w:style") st.readStyle(sc);
    }
    return st;
  }

  private readStyle(sc: XmlScanner): void {
    const def: StyleDef = { id: sc.attr("w:styleId") ?? "", type: sc.attr("w:type") ?? "paragraph", p: {}, r: {} };
    const dflt = sc.attr("w:default");
    const isDefault = dflt === "1" || dflt === "true" || dflt === "on";
    if (!sc.selfClosing) {
      for (;;) {
        const k = sc.next();
        if (k === "end") break;
        if (k === "close") {
          if (sc.name === "w:style") break;
          continue;
        }
        if (k !== "open") continue;
        switch (sc.name) {
          case "w:name":
            def.name = sc.attr("w:val") ?? undefined;
            break;
          case "w:basedOn":
            def.basedOn = sc.attr("w:val") ?? undefined;
            break;
          case "w:pPr":
            def.p = readPPr(sc);
            continue;
          case "w:rPr":
            readRPr(sc, def.r);
            continue;
        }
        sc.skip();
      }
    }
    if (!def.id || this.byId.has(def.id)) return;
    this.byId.set(def.id, def);
    const key = def.id.toLowerCase();
    if (!this.folded.has(key)) this.folded.set(key, def.id);
    if (isDefault && def.type === "paragraph" && this.defaultPara === undefined) this.defaultPara = def.id;
  }

  /** Numbering styles (type "numbering") and the numId each carries, for `w:numStyleLink`. */
  numberingStyles(): [string, string][] {
    const out: [string, string][] = [];
    this.byId.forEach((s) => {
      if (s.type === "numbering" && s.p.numId !== undefined) out.push([s.id, s.p.numId]);
    });
    return out;
  }

  /** Called once numbering is read: `w:lvl/w:pStyle` links give a style's list level. */
  linkLevels(links: Map<string, number>): void {
    this.lvlLinks = links;
    this.cache.clear();
  }

  private get(id: string | undefined): StyleDef | undefined {
    if (id === undefined) return undefined;
    const exact = this.byId.get(id);
    if (exact) return exact;
    const folded = this.folded.get(id.toLowerCase());
    return folded === undefined ? undefined : this.byId.get(folded);
  }

  /** The style and its ancestors, nearest first (cycle-safe). */
  private chain(id: string | undefined): StyleDef[] {
    const out: StyleDef[] = [];
    const seen = new Set<string>();
    let cur = this.get(id);
    while (cur && !seen.has(cur.id) && out.length < 32) {
      seen.add(cur.id);
      out.push(cur);
      cur = this.get(cur.basedOn);
    }
    return out;
  }

  /** Effective paragraph-style data for `styleId` (the default paragraph style when absent or unknown). */
  resolve(styleId: string | undefined): ResolvedStyle {
    const id = this.get(styleId)?.id ?? this.defaultPara;
    const key = id ?? "";
    const hit = this.cache.get(key);
    if (hit) return hit;
    const chain = this.chain(id);
    const res: ResolvedStyle = { role: null, runProps: { ...this.defaults } };
    if (chain.length) res.name = chain[0].name;
    chain.forEach((s, i) => {
      // Title/Subtitle by the paragraph's OWN style only: pandoc bases Author and Date on Title.
      // Quote and TOC roles follow basedOn ("Letter" based on "Quote" is still a quote).
      if (res.role === null && s.name) {
        const r = roleOfName(s.name);
        if (i === 0 || r === "quote" || r === "toc") res.role = r;
      }
      if (res.jc === undefined && s.p.jc !== undefined) res.jc = s.p.jc;
      if (res.pageBreakBefore === undefined && s.p.pageBreakBefore !== undefined) res.pageBreakBefore = s.p.pageBreakBefore;
      if (res.border === undefined && s.p.border !== undefined) res.border = s.p.border;
      if (res.numId === undefined && s.p.numId !== undefined) {
        res.numId = s.p.numId;
        res.ilvl = s.p.ilvl ?? this.lvlLinks.get(s.id) ?? 0;
      }
    });
    const outline = chain.find((s) => s.p.outlineLvl !== undefined);
    if (outline) {
      const lvl = outline.p.outlineLvl as number;
      if (lvl >= 0 && lvl < 9) res.level = lvl + 1;
    } else {
      for (const s of chain) {
        const m = s.name ? HEADING_NAME_RE.exec(s.name.trim()) : null;
        if (m) {
          res.level = parseInt(m[1], 10);
          break;
        }
      }
    }
    for (let i = chain.length - 1; i >= 0; i--) mergeRun(res.runProps, chain[i].r);
    this.cache.set(key, res);
    return res;
  }

  /** A character style's run properties through its chain (root first, nearest last). */
  charProps(styleId: string): RunProps {
    const hit = this.charCache.get(styleId);
    if (hit) return hit;
    const chain = this.chain(styleId);
    const out: RunProps = {};
    for (let i = chain.length - 1; i >= 0; i--) mergeRun(out, chain[i].r);
    this.charCache.set(styleId, out);
    return out;
  }
}

// ---------------------------------------------------------------------------
// Numbering

export interface Level {
  start: number;
  fmt: string;
  text: string;
  /** "tab" (default), "space" or "nothing": what follows the label. */
  suff: string;
  /** `w:numFmt w:format` for fmt "custom" (e.g. "001, 002, 003, ..."). */
  format?: string;
}

interface AbstractNum {
  levels: (Level | undefined)[];
  numStyleLink?: string;
}

interface Num {
  abstractId: string;
  starts: Map<number, number>;
  levels: Map<number, Level>;
}

function readLevel(sc: XmlScanner): { ilvl: number; lvl: Level; pStyle?: string } {
  const ilvl = intAttr(sc, "w:ilvl") ?? 0;
  const lvl: Level = { start: 1, fmt: "decimal", text: "", suff: "tab" };
  let pStyle: string | undefined;
  if (!sc.selfClosing) {
    for (;;) {
      const k = sc.next();
      if (k === "end") break;
      if (k === "close") {
        if (sc.name === "w:lvl") break;
        continue;
      }
      if (k !== "open") continue;
      switch (sc.name) {
        case "w:start":
          lvl.start = intAttr(sc, "w:val") ?? 1;
          break;
        case "w:numFmt":
          lvl.fmt = sc.attr("w:val") ?? "decimal";
          lvl.format = sc.attr("w:format") ?? undefined;
          break;
        case "w:lvlText":
          lvl.text = sc.attr("w:val") ?? "";
          break;
        case "w:suff":
          lvl.suff = sc.attr("w:val") ?? "tab";
          break;
        case "w:pStyle":
          pStyle = sc.attr("w:val") ?? undefined;
          break;
      }
      sc.skip();
    }
  }
  return { ilvl, lvl, pStyle };
}

export class Numbering {
  private readonly abstracts = new Map<string, AbstractNum>();
  private readonly nums = new Map<string, Num>();
  /** Style id → numbering level linked to it. */
  readonly styleLevels = new Map<string, number>();
  /** numbering-style id → its numId (for `w:numStyleLink`). */
  readonly styleNums = new Map<string, string>();

  static parse(xml: string | null): Numbering {
    const nb = new Numbering();
    if (!xml) return nb;
    const sc = new OoxmlScanner(xml);
    for (;;) {
      const k = sc.next();
      if (k === "end") break;
      if (k !== "open") continue;
      if (sc.name === "w:abstractNum") nb.readAbstract(sc);
      else if (sc.name === "w:num") nb.readNum(sc);
    }
    return nb;
  }

  private readAbstract(sc: XmlScanner): void {
    const id = sc.attr("w:abstractNumId") ?? "";
    const abs: AbstractNum = { levels: [] };
    if (!sc.selfClosing) {
      for (;;) {
        const k = sc.next();
        if (k === "end") break;
        if (k === "close") {
          if (sc.name === "w:abstractNum") break;
          continue;
        }
        if (k !== "open") continue;
        if (sc.name === "w:lvl") {
          const { ilvl, lvl, pStyle } = readLevel(sc);
          if (ilvl >= 0 && ilvl < 9 && !abs.levels[ilvl]) abs.levels[ilvl] = lvl;
          if (pStyle && !this.styleLevels.has(pStyle)) this.styleLevels.set(pStyle, ilvl);
          continue;
        }
        if (sc.name === "w:numStyleLink") abs.numStyleLink = sc.attr("w:val") ?? undefined;
        sc.skip();
      }
    }
    if (!this.abstracts.has(id)) this.abstracts.set(id, abs);
  }

  private readNum(sc: XmlScanner): void {
    const id = sc.attr("w:numId") ?? "";
    const num: Num = { abstractId: "", starts: new Map(), levels: new Map() };
    if (!sc.selfClosing) {
      let ilvl = 0;
      for (;;) {
        const k = sc.next();
        if (k === "end") break;
        if (k === "close") {
          if (sc.name === "w:num") break;
          continue;
        }
        if (k !== "open") continue;
        switch (sc.name) {
          case "w:abstractNumId":
            num.abstractId = sc.attr("w:val") ?? "";
            break;
          case "w:lvlOverride":
            ilvl = intAttr(sc, "w:ilvl") ?? 0;
            continue;
          case "w:startOverride":
            num.starts.set(ilvl, intAttr(sc, "w:val") ?? 1);
            break;
          case "w:lvl": {
            const { lvl } = readLevel(sc);
            num.levels.set(ilvl, lvl);
            continue;
          }
        }
        sc.skip();
      }
    }
    if (!this.nums.has(id)) this.nums.set(id, num);
  }

  /** Numbering styles (type "numbering") carry a numId; `w:numStyleLink` points at them. */
  noteStyleNum(styleId: string, numId: string): void {
    if (!this.styleNums.has(styleId)) this.styleNums.set(styleId, numId);
  }

  num(numId: string): Num | undefined {
    return this.nums.get(numId);
  }

  /** The abstract definition behind a num, following one `w:numStyleLink`. */
  abstractOf(num: Num): { id: string; abs: AbstractNum } | undefined {
    let id = num.abstractId;
    let abs = this.abstracts.get(id);
    if (abs && abs.numStyleLink && !abs.levels.some(Boolean)) {
      const linked = this.nums.get(this.styleNums.get(abs.numStyleLink) ?? "");
      const target = linked ? this.abstracts.get(linked.abstractId) : undefined;
      if (linked && target) {
        id = linked.abstractId;
        abs = target;
      }
    }
    return abs ? { id, abs } : undefined;
  }
}

export interface NumberLabel {
  /** The rendered `lvlText` ("Chapter 3", "IV.", "•"). */
  text: string;
  fmt: string;
  /** What follows the label in a heading: " " or "". */
  sep: string;
  /** The lvlText has words of its own ("Chapter %1", "第%1章"), so it is text, not a list marker. */
  labeled: boolean;
}

/** List counters for one part (each part numbers on its own). */
export class Counters {
  private readonly counts = new Map<string, (number | undefined)[]>();
  private readonly started = new Set<string>();

  /** Advance `numId` at `ilvl` and render its label; null when the numbering is unknown. */
  advance(nb: Numbering, numId: string, ilvl: number): NumberLabel | null {
    const num = nb.num(numId);
    if (!num) return null;
    const found = nb.abstractOf(num);
    if (!found) return null;
    const levelAt = (i: number): Level | undefined => num.levels.get(i) ?? found.abs.levels[i];
    const lvl = levelAt(ilvl);
    if (!lvl) return null;
    const counts = this.counts.get(found.id) ?? [];
    this.counts.set(found.id, counts);
    if (!this.started.has(numId)) {
      this.started.add(numId);
      num.starts.forEach((start, i) => {
        counts[i] = start - 1;
        for (let d = i + 1; d < 9; d++) counts[d] = undefined;
      });
    }
    const prev = counts[ilvl];
    counts[ilvl] = prev === undefined ? lvl.start : prev + 1;
    for (let d = ilvl + 1; d < 9; d++) counts[d] = undefined;

    const text = lvl.fmt === "bullet" ? lvl.text : lvl.text.replace(/%([1-9])/g, (_m, digit: string) => {
      const i = parseInt(digit, 10) - 1;
      const l = levelAt(i);
      const n = counts[i] ?? l?.start ?? 1;
      return formatNumber(n, l?.fmt ?? "decimal", l?.format);
    });
    const words = lvl.text.replace(/%[1-9]/g, "");
    return {
      text,
      fmt: lvl.fmt,
      sep: lvl.suff === "nothing" ? "" : " ",
      labeled: lvl.fmt !== "bullet" && /[\p{L}]/u.test(words),
    };
  }
}

// ---------------------------------------------------------------------------
// Number formats

const ONES = [
  "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ORDINAL_WORDS: Record<string, string> = {
  one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth",
};

function cardinalWords(n: number): string {
  if (n <= 0 || n >= 1_000_000) return String(n);
  if (n >= 1000) {
    const rest = n % 1000;
    return `${cardinalWords(Math.floor(n / 1000))} thousand${rest ? ` ${cardinalWords(rest)}` : ""}`;
  }
  if (n >= 100) {
    const rest = n % 100;
    return `${ONES[Math.floor(n / 100)]} hundred${rest ? ` ${cardinalWords(rest)}` : ""}`;
  }
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
}

function ordinalWords(n: number): string {
  const card = cardinalWords(n);
  const m = /([a-z]+)$/.exec(card);
  if (!m) return card;
  const last = m[1];
  const ord = ORDINAL_WORDS[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`);
  return card.slice(0, card.length - last.length) + ord;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function roman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n);
  const table: [number, string][] = [
    [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
    [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
  ];
  let out = "";
  for (const [v, s] of table) {
    while (n >= v) {
      out += s;
      n -= v;
    }
  }
  return out;
}

function letters(n: number): string {
  if (n <= 0) return String(n);
  const ch = String.fromCharCode(65 + ((n - 1) % 26));
  return ch.repeat(Math.floor((n - 1) / 26) + 1);
}

const CJK_DIGITS = "〇一二三四五六七八九";

function cjkCounting(n: number): string {
  if (n <= 0 || n >= 100000) return String(n);
  const units = ["", "十", "百", "千", "万"];
  const digits = String(n).split("").map(Number);
  let out = "";
  digits.forEach((d, i) => {
    const unit = units[digits.length - 1 - i];
    if (d === 0) return;
    // 十 not 一十 for 10–19 (and as the leading digit generally).
    out += (d === 1 && unit && i === 0 ? "" : CJK_DIGITS[d]) + unit;
  });
  return out;
}

/** One counter value in a numbering format (`w:numFmt`). Unknown formats fall back to decimal. */
export function formatNumber(n: number, fmt: string, format?: string): string {
  switch (fmt) {
    case "decimal":
      return String(n);
    case "decimalZero":
      return n < 10 && n >= 0 ? `0${n}` : String(n);
    case "upperRoman":
      return roman(n);
    case "lowerRoman":
      return roman(n).toLowerCase();
    case "upperLetter":
      return letters(n);
    case "lowerLetter":
      return letters(n).toLowerCase();
    case "ordinal": {
      const t = n % 100;
      const suffix = t >= 11 && t <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
      return `${n}${suffix}`;
    }
    case "cardinalText":
      return capitalize(cardinalWords(n));
    case "ordinalText":
      return capitalize(ordinalWords(n));
    case "decimalFullWidth":
    case "decimalFullWidth2":
      return String(n).replace(/[0-9]/g, (d) => String.fromCharCode(0xff10 + Number(d)));
    case "ideographDigital":
      return String(n).replace(/[0-9]/g, (d) => CJK_DIGITS[Number(d)]);
    case "chineseCounting":
    case "chineseCountingThousand":
    case "japaneseCounting":
    case "taiwaneseCounting":
    case "taiwaneseCountingThousand":
      return cjkCounting(n);
    case "none":
      return "";
    case "custom": {
      const m = format ? /^\s*(0+)\d*/.exec(format) : null;
      return m ? String(n).padStart(m[0].trim().length, "0") : String(n);
    }
    default:
      return String(n);
  }
}
