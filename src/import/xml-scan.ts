/**
 * Single-pass XML tokenizer for the .docx reader. PURE (no DOM, no Node).
 *
 * A pull scanner: `next()` steps to the next open tag, close tag or text node,
 * and the current token is read off the scanner's fields. Nothing is built
 * beyond the token in hand, so a 30-million-character `document.xml` costs one
 * string plus a few small objects (plan §4.2, D11: never build a DOM).
 *
 * What it handles: attributes in either quote style (a `>` inside a value
 * doesn't end the tag), self-closing tags, the five XML entities plus numeric
 * references, CDATA, comments, processing instructions and a DOCTYPE (skipped).
 *
 * **Namespaces.** Element and attribute names come back in a canonical
 * prefixed form ("w:p", "r:id", "o:hr"), whatever prefix the file bound. The
 * WordprocessingML prefix is resolved from the `xmlns` declarations in scope,
 * for both the Transitional and the Strict (ISO 29500 Strict) URIs, so a
 * Strict file reads exactly like a Transitional one. An undeclared prefix is
 * kept as written (lenient: fragments and sloppy producers still read).
 *
 * UTF-16 parts: {@link decodeXmlBytes} sniffs the BOM.
 */

/** Namespace URI → the canonical prefix this module reports names with. */
const CANONICAL: Record<string, string> = {
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main": "w",
  "http://purl.oclc.org/ooxml/wordprocessingml/main": "w",
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships": "r",
  "http://purl.oclc.org/ooxml/officeDocument/relationships": "r",
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing": "wp",
  "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing": "wp",
  "http://schemas.openxmlformats.org/drawingml/2006/main": "a",
  "http://purl.oclc.org/ooxml/drawingml/main": "a",
  "http://schemas.openxmlformats.org/drawingml/2006/picture": "pic",
  "http://purl.oclc.org/ooxml/drawingml/picture": "pic",
  "http://schemas.openxmlformats.org/officeDocument/2006/math": "m",
  "http://purl.oclc.org/ooxml/officeDocument/math": "m",
  "urn:schemas-microsoft-com:vml": "v",
  "urn:schemas-microsoft-com:office:office": "o",
  "urn:schemas-microsoft-com:office:word": "w10",
  "http://schemas.openxmlformats.org/markup-compatibility/2006": "mc",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingShape": "wps",
  "http://schemas.openxmlformats.org/package/2006/relationships": "pr",
  "http://schemas.openxmlformats.org/package/2006/content-types": "ct",
  "http://schemas.openxmlformats.org/package/2006/metadata/core-properties": "cp",
  "http://purl.org/dc/elements/1.1/": "dc",
  "http://purl.org/dc/terms/": "dcterms",
  "http://www.w3.org/XML/1998/namespace": "xml",
};
const RESERVED = new Set(Object.values(CANONICAL));

export type XmlKind = "open" | "close" | "text" | "end";

interface Frame {
  /** `open` count at which the binding was made; undone when that element closes. */
  depth: number;
  prefix: string;
  prev: string | undefined;
}

const enc = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>;
const ENTITY_RE = /&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]+);/g;

/** Decode XML entity and character references; unknown or invalid ones stay as written. */
export function decodeEntities(s: string): string {
  if (s.indexOf("&") < 0) return s;
  return s.replace(ENTITY_RE, (whole, body: string) => {
    if (body[0] !== "#") return enc[body] ?? whole;
    const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
    return String.fromCodePoint(code);
  });
}

/**
 * XML part bytes → string. UTF-8 by default; a UTF-16 BOM (either byte order),
 * or a BOM-less `<` in UTF-16, selects UTF-16. A UTF-8 BOM is dropped.
 */
export function decodeXmlBytes(b: Uint8Array): string {
  if (b.length >= 2) {
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2));
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2));
    if (b[0] === 0x3c && b[1] === 0x00) return new TextDecoder("utf-16le").decode(b);
    if (b[0] === 0x00 && b[1] === 0x3c) return new TextDecoder("utf-16be").decode(b);
  }
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder("utf-8").decode(b.subarray(3));
  return new TextDecoder("utf-8").decode(b);
}

const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;

export class XmlScanner {
  /** The current token's kind ("end" once the input is used up). */
  kind: XmlKind = "end";
  /** Canonical element name ("w:p") for "open" / "close"; "" for text. */
  name = "";
  /** The current "open" token is `<x/>`: no "close" follows it. */
  selfClosing = false;

  private pos = 0;
  /** Text span, or the attribute span of an open tag. */
  private s0 = 0;
  private s1 = 0;
  private cdata = false;
  private attrList: string[] | null = null;
  /** Elements currently open (an open tag not yet closed). */
  private open = 0;
  /** Raw prefix ("" = default namespace) → canonical prefix. */
  private readonly bind = new Map<string, string>([["xml", "xml"]]);
  private readonly frames: Frame[] = [];
  /** Every binding in scope maps a prefix to itself: names need no rewriting. */
  private identity = true;
  private popSelf = false;
  /** Cached forward search results (see `nextOf`); -1 = not searched yet. */
  private dqAt = -1;
  private sqAt = -1;
  private xmlnsAt = -1;

  constructor(private readonly src: string) {}

  /** Advance to the next token and return its kind. */
  next(): XmlKind {
    return this.step();
  }

  /** The raw tokenizer step (subclasses filter `next()`; `skip`/`textContent` stay raw). */
  protected step(): XmlKind {
    const s = this.src;
    const n = s.length;
    if (this.popSelf) {
      this.popSelf = false;
      this.popFrames(this.open + 1);
    }
    this.attrList = null;
    this.cdata = false;
    for (;;) {
      const i = this.pos;
      if (i >= n) {
        this.name = "";
        return (this.kind = "end");
      }
      if (s.charCodeAt(i) !== 60 /* < */) {
        let j = s.indexOf("<", i);
        if (j < 0) j = n;
        this.s0 = i;
        this.s1 = j;
        this.pos = j;
        this.name = "";
        return (this.kind = "text");
      }
      const c1 = s.charCodeAt(i + 1);
      if (c1 === 47 /* / */) {
        let j = s.indexOf(">", i + 2);
        if (j < 0) j = n;
        const tag = s.slice(i + 2, j);
        this.name = this.canon(isSpace(s.charCodeAt(j - 1)) ? tag.trim() : tag, true);
        this.pos = j + 1;
        this.selfClosing = false;
        this.popFrames(this.open);
        if (this.open > 0) this.open--;
        return (this.kind = "close");
      }
      if (c1 === 33 /* ! */) {
        if (s.startsWith("<!--", i)) {
          const j = s.indexOf("-->", i + 4);
          this.pos = j < 0 ? n : j + 3;
          continue;
        }
        if (s.startsWith("<![CDATA[", i)) {
          let j = s.indexOf("]]>", i + 9);
          if (j < 0) j = n;
          this.s0 = i + 9;
          this.s1 = j;
          this.pos = Math.min(n, j + 3);
          this.cdata = true;
          this.name = "";
          return (this.kind = "text");
        }
        this.pos = this.skipDeclaration(i);
        continue;
      }
      if (c1 === 63 /* ? */) {
        const j = s.indexOf("?>", i + 2);
        this.pos = j < 0 ? n : j + 2;
        continue;
      }

      // Open tag: the name, then attributes up to a `>` outside quotes.
      let j = i + 1;
      while (j < n) {
        const c = s.charCodeAt(j);
        if (c === 62 || c === 47 || isSpace(c)) break;
        j++;
      }
      const raw = s.slice(i + 1, j);
      // The tag ends at the first `>` outside a quoted value. Jump between
      // `>` and quote positions with indexOf instead of walking every
      // character: attribute spans are most of a bloated document.xml.
      let k = j;
      let gt = -1;
      for (;;) {
        if (gt < k) gt = s.indexOf(">", k);
        if (gt < 0) {
          k = n;
          break;
        }
        const dq = this.nextOf(34, k);
        const sq = this.nextOf(39, k);
        const q = dq < sq ? dq : sq;
        if (q > gt) {
          k = gt;
          break;
        }
        const close = s.indexOf(q === dq ? '"' : "'", q + 1);
        if (close < 0) {
          k = n;
          break;
        }
        k = close + 1;
      }
      const self = k > j && s.charCodeAt(k - 1) === 47;
      this.s0 = j;
      this.s1 = self ? k - 1 : k;
      this.pos = k + 1;
      this.selfClosing = self;
      // A false hit ("xmlns" inside a value) only costs a harmless re-parse.
      if (this.nextXmlns(j) < k) this.declare(this.open + 1);
      this.name = this.canon(raw, true);
      if (self) this.popSelf = true;
      else this.open++;
      return (this.kind = "open");
    }
  }

  /** The current text token, entity-decoded (CDATA verbatim). */
  get text(): string {
    if (this.kind !== "text") return "";
    const raw = this.src.slice(this.s0, this.s1);
    return this.cdata ? raw : decodeEntities(raw);
  }

  /** True when the current text token is only XML whitespace. */
  get blank(): boolean {
    for (let i = this.s0; i < this.s1; i++) if (!isSpace(this.src.charCodeAt(i))) return false;
    return true;
  }

  /** An attribute of the current open tag by canonical name ("w:val"), decoded; null when absent. */
  attr(name: string): string | null {
    if (this.kind !== "open") return null;
    const list = this.attrList ?? (this.attrList = this.parseAttrs());
    for (let i = 0; i < list.length; i += 2) if (list[i] === name) return list[i + 1];
    return null;
  }

  /** Consume the current open element's content through its close tag (no-op when self-closing). */
  skip(): void {
    if (this.kind !== "open" || this.selfClosing) return;
    let d = 1;
    while (d > 0) {
      const k = this.step();
      if (k === "end") return;
      if (k === "open") {
        if (!this.selfClosing) d++;
      } else if (k === "close") d--;
    }
  }

  /** The concatenated text inside the current open element (consumes it). */
  textContent(): string {
    if (this.kind !== "open" || this.selfClosing) return "";
    let out = "";
    let d = 1;
    while (d > 0) {
      const k = this.step();
      if (k === "end") break;
      if (k === "text") out += this.text;
      else if (k === "open") {
        if (!this.selfClosing) d++;
      } else if (k === "close") d--;
    }
    return out;
  }

  // --- internals ---------------------------------------------------------------

  /** `<!DOCTYPE …>` (with an optional `[…]` internal subset) or any other `<!…>`: skip it. */
  private skipDeclaration(i: number): number {
    const s = this.src;
    let bracket = 0;
    for (let k = i + 2; k < s.length; k++) {
      const c = s.charCodeAt(k);
      if (c === 91) bracket++;
      else if (c === 93) bracket--;
      else if (c === 62 && bracket <= 0) return k + 1;
    }
    return s.length;
  }

  /**
   * Position of the next `"` (34) or `'` (39) at or after `from`; `n` when none.
   * Cached per character: the scan only moves forward, so a position found
   * once stays the answer until `from` passes it (keeps a quote-free stretch
   * from being searched again for every tag in it).
   */
  private nextOf(code: 34 | 39, from: number): number {
    if (code === 34) {
      if (this.dqAt < from) this.dqAt = this.find('"', from);
      return this.dqAt;
    }
    if (this.sqAt < from) this.sqAt = this.find("'", from);
    return this.sqAt;
  }

  private nextXmlns(from: number): number {
    if (this.xmlnsAt < from) this.xmlnsAt = this.find("xmlns", from);
    return this.xmlnsAt;
  }

  private find(needle: string, from: number): number {
    const at = this.src.indexOf(needle, from);
    return at < 0 ? this.src.length : at;
  }

  private canon(raw: string, element: boolean): string {
    if (this.identity) return raw;
    const c = raw.indexOf(":");
    if (c < 0) {
      // Attributes without a prefix are in no namespace; elements take the default one.
      if (!element) return raw;
      const d = this.bind.get("");
      return d ? `${d}:${raw}` : raw;
    }
    const prefix = raw.slice(0, c);
    const mapped = this.bind.get(prefix);
    if (mapped === undefined || mapped === prefix) return raw;
    return mapped ? `${mapped}:${raw.slice(c + 1)}` : raw.slice(c + 1);
  }

  /** Apply the `xmlns` declarations of the tag just scanned; they last until it closes. */
  private declare(depth: number): void {
    const list = this.parseAttrs(true);
    for (let i = 0; i < list.length; i += 2) {
      const name = list[i];
      let prefix: string;
      if (name === "xmlns") prefix = "";
      else if (name.startsWith("xmlns:")) prefix = name.slice(6);
      else continue;
      const uri = list[i + 1];
      let canonical = CANONICAL[uri];
      if (canonical === undefined) {
        // An unknown namespace keeps its own prefix unless that would pose as a known one.
        canonical = prefix === "" ? "" : RESERVED.has(prefix) ? `~${prefix}` : prefix;
      }
      this.frames.push({ depth, prefix, prev: this.bind.get(prefix) });
      this.bind.set(prefix, canonical);
    }
    this.recomputeIdentity();
  }

  private popFrames(depth: number): void {
    let popped = false;
    while (this.frames.length && this.frames[this.frames.length - 1].depth >= depth) {
      const f = this.frames.pop() as Frame;
      if (f.prev === undefined) this.bind.delete(f.prefix);
      else this.bind.set(f.prefix, f.prev);
      popped = true;
    }
    if (popped) this.recomputeIdentity();
  }

  private recomputeIdentity(): void {
    let id = true;
    this.bind.forEach((canonical, prefix) => {
      if (canonical !== prefix) id = false;
    });
    this.identity = id;
  }

  /** Attribute span → [name, value, name, value, …]; names canonical unless `raw`. */
  private parseAttrs(raw = false): string[] {
    const s = this.src;
    const out: string[] = [];
    let i = this.s0;
    const end = this.s1;
    while (i < end) {
      while (i < end && isSpace(s.charCodeAt(i))) i++;
      if (i >= end) break;
      const n0 = i;
      while (i < end) {
        const c = s.charCodeAt(i);
        if (c === 61 /* = */ || isSpace(c)) break;
        i++;
      }
      const name = s.slice(n0, i);
      while (i < end && isSpace(s.charCodeAt(i))) i++;
      if (s.charCodeAt(i) !== 61) {
        // A bare name (not valid XML): record it with an empty value and move on.
        if (name) out.push(raw ? name : this.canon(name, false), "");
        if (i === n0) i++;
        continue;
      }
      i++;
      while (i < end && isSpace(s.charCodeAt(i))) i++;
      const q = s.charCodeAt(i);
      let value: string;
      if (q === 34 || q === 39) {
        let j = s.indexOf(q === 34 ? '"' : "'", i + 1);
        if (j < 0 || j > end) j = end;
        value = s.slice(i + 1, j);
        i = j + 1;
      } else {
        const v0 = i;
        while (i < end && !isSpace(s.charCodeAt(i))) i++;
        value = s.slice(v0, i);
      }
      out.push(raw ? name : this.canon(name, false), decodeEntities(value));
    }
    return out;
  }
}

/**
 * An {@link XmlScanner} that applies OOXML Markup Compatibility the way the
 * importer wants it: inside `mc:AlternateContent` only the first `mc:Choice`
 * is read (its tags are invisible, its content flows through) and every
 * `mc:Fallback` is skipped, so a text box written both ways isn't read twice.
 */
export class OoxmlScanner extends XmlScanner {
  /** Per open `mc:AlternateContent`: has a Choice been taken? */
  private readonly alternates: boolean[] = [];

  next(): XmlKind {
    for (;;) {
      const k = this.step();
      if (k === "open") {
        const n = this.name;
        if (n === "mc:AlternateContent") {
          if (!this.selfClosing) this.alternates.push(false);
          continue;
        }
        if (n === "mc:Choice") {
          const top = this.alternates.length - 1;
          if (!this.selfClosing && top >= 0 && !this.alternates[top]) this.alternates[top] = true;
          else this.skip();
          continue;
        }
        if (n === "mc:Fallback") {
          this.skip();
          continue;
        }
      } else if (k === "close") {
        if (this.name === "mc:AlternateContent") {
          this.alternates.pop();
          continue;
        }
        if (this.name === "mc:Choice") continue;
      }
      return k;
    }
  }
}
