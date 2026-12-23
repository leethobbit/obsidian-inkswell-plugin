/**
 * Synthetic .docx fixtures for the importer's reader tests (plan §10): each
 * feature and producer quirk gets a small, readable XML fixture, zipped in-test
 * with the export's own `zip()` writer, so no binary fixture is committed.
 *
 *   await docxFixture({ body: para(run("Kapitel 1"), pStyle("berschrift1")), styles: STYLES_DE })
 */
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { crc32, zip, type ZipEntry } from "../../src/compile/docx/zip";
import type { Inflate } from "../../src/import/types";

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const W_STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";

/** Namespace declarations every fixture part carries (Transitional). */
export const NS =
  `xmlns:w="${W}" xmlns:r="${R}" ` +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" ' +
  'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" ' +
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ' +
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" ' +
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';

/** The test-side inflate (CI runs Node 20: no web streams here). */
export const nodeInflate: Inflate = (raw) => Promise.resolve(new Uint8Array(inflateRawSync(raw)));

// --- XML builders -------------------------------------------------------------

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** `<w:r>` with optional run properties and text (tabs become `<w:tab/>`). */
export function run(text: string, rPr = ""): string {
  const inner = text
    .split("\t")
    .map((part, i) => (i ? "<w:tab/>" : "") + (part ? `<w:t xml:space="preserve">${esc(part)}</w:t>` : ""))
    .join("");
  return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}${inner}</w:r>`;
}

/** `<w:p>` with optional paragraph properties. */
export function para(inner: string, pPr = ""): string {
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${inner}</w:p>`;
}

export const pStyle = (id: string) => `<w:pStyle w:val="${id}"/>`;
/** A paragraph of plain text in a style. */
export const styled = (id: string, text: string, extra = "") => para(run(text), pStyle(id) + extra);
export const plain = (text: string) => para(run(text));

export function style(id: string, name: string, opts: { type?: string; basedOn?: string; pPr?: string; rPr?: string; dflt?: boolean } = {}): string {
  return (
    `<w:style w:type="${opts.type ?? "paragraph"}"${opts.dflt ? ' w:default="1"' : ""} w:styleId="${id}">` +
    `<w:name w:val="${name}"/>` +
    (opts.basedOn ? `<w:basedOn w:val="${opts.basedOn}"/>` : "") +
    (opts.pPr ? `<w:pPr>${opts.pPr}</w:pPr>` : "") +
    (opts.rPr ? `<w:rPr>${opts.rPr}</w:rPr>` : "") +
    "</w:style>"
  );
}

/** Word's built-in English styles, as Word itself writes them. */
export const STYLES_EN =
  style("Normal", "Normal", { dflt: true }) +
  style("Heading1", "heading 1", { basedOn: "Normal", pPr: '<w:keepNext/><w:outlineLvl w:val="0"/>' }) +
  style("Heading2", "heading 2", { basedOn: "Normal", pPr: '<w:keepNext/><w:outlineLvl w:val="1"/>' }) +
  style("Heading3", "heading 3", { basedOn: "Normal", pPr: '<w:outlineLvl w:val="2"/>', rPr: "<w:i/>" }) +
  style("Title", "Title", { basedOn: "Normal", rPr: "<w:b/>" }) +
  style("Subtitle", "Subtitle", { basedOn: "Normal" }) +
  style("Quote", "Quote", { basedOn: "Normal", rPr: "<w:i/>" }) +
  style("TOC1", "toc 1", { basedOn: "Normal" }) +
  style("TOCHeading", "TOC Heading", { basedOn: "Heading1", pPr: '<w:outlineLvl w:val="9"/>' }) +
  style("Hyperlink", "Hyperlink", { type: "character", rPr: '<w:u w:val="single"/>' }) +
  style("Emphasis", "Emphasis", { type: "character", rPr: "<w:i/>" });

/** German-UI Word: localized style IDs, built-in English NAMES, and (here) no outlineLvl. */
export const STYLES_DE =
  style("Standard", "Normal", { dflt: true }) +
  style("berschrift1", "heading 1", { basedOn: "Standard" }) +
  style("berschrift2", "heading 2", { basedOn: "Standard" }) +
  style("Titel", "Title", { basedOn: "Standard" });

/** A minimal PNG header (enough for `imageInfo`); `salt` makes distinct images. */
export function png(w = 4, h = 3, salt = 0): Uint8Array {
  const b = new Uint8Array(40);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x89504e47);
  v.setUint32(4, 0x0d0a1a0a);
  v.setUint32(8, 13);
  v.setUint32(12, 0x49484452); // IHDR
  v.setUint32(16, w);
  v.setUint32(20, h);
  b[39] = salt & 0xff;
  return b;
}

/** An inline DrawingML picture run for relationship `rid`. */
export function drawing(rid: string, descr = ""): string {
  return (
    `<w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/>` +
    `<wp:docPr id="1" name="Picture 1"${descr ? ` descr="${esc(descr)}"` : ""}/>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>` +
    `<pic:blipFill><a:blip r:embed="${rid}"/></pic:blipFill>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

export const imageRel = (rid: string, target: string) => `<Relationship Id="${rid}" Type="${REL}/image" Target="${target}"/>`;
export const linkRel = (rid: string, url: string) =>
  `<Relationship Id="${rid}" Type="${REL}/hyperlink" Target="${esc(url)}" TargetMode="External"/>`;

// --- Package ------------------------------------------------------------------

export interface DocxFixture {
  /** Inner XML of `w:body`. */
  body?: string;
  /** Replaces `word/document.xml` entirely (for namespace/encoding fixtures). */
  documentXml?: string | Uint8Array;
  /** `w:style` elements (wrapped), or a whole part when it starts with `<?xml`. */
  styles?: string;
  /** Inner XML of `w:numbering`. */
  numbering?: string;
  /** Inner XML of `w:footnotes` / `w:endnotes` / `w:comments`. */
  footnotes?: string;
  endnotes?: string;
  comments?: string;
  /** Inner XML of each header / footer part. */
  headers?: string[];
  footers?: string[];
  /** Extra `Relationship` elements for document.xml.rels. */
  rels?: string;
  /** Extra `Relationship` elements for footnotes.xml.rels. */
  footnoteRels?: string;
  /** Package paths → bytes (e.g. "word/media/image1.png"). */
  media?: Record<string, Uint8Array>;
  core?: { title?: string; creator?: string };
  /** DEFLATE the parts (node:zlib, via {@link rawZip}); default STORED via the export's `zip()`. */
  compress?: boolean;
  /** Leave out word/document.xml and its relationship. */
  noDocument?: boolean;
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const enc = new TextEncoder();

/** Build a .docx from fixture parts. */
export async function docxFixture(f: DocxFixture): Promise<Uint8Array> {
  const entries: ZipEntry[] = [];
  const add = (name: string, data: string | Uint8Array) => entries.push({ name, data: typeof data === "string" ? enc.encode(data) : data });
  const docRels: string[] = [];

  add("[Content_Types].xml", `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`);
  add(
    "_rels/.rels",
    `${XML_HEAD}<Relationships xmlns="${PKG_REL}">` +
      (f.noDocument ? "" : `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/>`) +
      (f.core ? `<Relationship Id="rId2" Type="${PKG_REL}/metadata/core-properties" Target="docProps/core.xml"/>` : "") +
      "</Relationships>"
  );
  if (!f.noDocument) {
    add("word/document.xml", f.documentXml ?? `${XML_HEAD}<w:document ${NS}><w:body>${f.body ?? ""}</w:body></w:document>`);
  }
  if (f.styles !== undefined) {
    add("word/styles.xml", f.styles.startsWith("<?xml") ? f.styles : `${XML_HEAD}<w:styles ${NS}>${f.styles}</w:styles>`);
    docRels.push(`<Relationship Id="rIdStyles" Type="${REL}/styles" Target="styles.xml"/>`);
  }
  if (f.numbering !== undefined) {
    add("word/numbering.xml", `${XML_HEAD}<w:numbering ${NS}>${f.numbering}</w:numbering>`);
    docRels.push(`<Relationship Id="rIdNumbering" Type="${REL}/numbering" Target="numbering.xml"/>`);
  }
  if (f.footnotes !== undefined) {
    add("word/footnotes.xml", `${XML_HEAD}<w:footnotes ${NS}>${f.footnotes}</w:footnotes>`);
    docRels.push(`<Relationship Id="rIdFootnotes" Type="${REL}/footnotes" Target="footnotes.xml"/>`);
    if (f.footnoteRels) add("word/_rels/footnotes.xml.rels", `${XML_HEAD}<Relationships xmlns="${PKG_REL}">${f.footnoteRels}</Relationships>`);
  }
  if (f.endnotes !== undefined) {
    add("word/endnotes.xml", `${XML_HEAD}<w:endnotes ${NS}>${f.endnotes}</w:endnotes>`);
    docRels.push(`<Relationship Id="rIdEndnotes" Type="${REL}/endnotes" Target="endnotes.xml"/>`);
  }
  if (f.comments !== undefined) {
    add("word/comments.xml", `${XML_HEAD}<w:comments ${NS}>${f.comments}</w:comments>`);
    docRels.push(`<Relationship Id="rIdComments" Type="${REL}/comments" Target="comments.xml"/>`);
  }
  (f.headers ?? []).forEach((h, i) => {
    add(`word/header${i + 1}.xml`, `${XML_HEAD}<w:hdr ${NS}>${h}</w:hdr>`);
    docRels.push(`<Relationship Id="rIdH${i + 1}" Type="${REL}/header" Target="header${i + 1}.xml"/>`);
  });
  (f.footers ?? []).forEach((h, i) => {
    add(`word/footer${i + 1}.xml`, `${XML_HEAD}<w:ftr ${NS}>${h}</w:ftr>`);
    docRels.push(`<Relationship Id="rIdF${i + 1}" Type="${REL}/footer" Target="footer${i + 1}.xml"/>`);
  });
  if (f.rels) docRels.push(f.rels);
  if (!f.noDocument) {
    add("word/_rels/document.xml.rels", `${XML_HEAD}<Relationships xmlns="${PKG_REL}">${docRels.join("")}</Relationships>`);
  }
  if (f.core) {
    add(
      "docProps/core.xml",
      `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
        (f.core.title !== undefined ? `<dc:title>${esc(f.core.title)}</dc:title>` : "") +
        (f.core.creator !== undefined ? `<dc:creator>${esc(f.core.creator)}</dc:creator>` : "") +
        "</cp:coreProperties>"
    );
  }
  for (const [name, data] of Object.entries(f.media ?? {})) add(name, data);
  if (f.compress) return rawZip(entries.map((e) => ({ name: e.name, data: e.data })));
  return zip(entries, { compress: false, date: new Date(2026, 0, 1) });
}

// --- Raw ZIP writer for archive edge cases -------------------------------------

export interface RawEntry {
  name: string;
  data: Uint8Array;
  /** 0 = STORED, 8 = DEFLATE (node:zlib). Default 8. */
  method?: number;
  /** General-purpose flags; bit 3 (data descriptor) zeroes the local sizes and appends a descriptor. */
  flags?: number;
  /** Raw name bytes (default: UTF-8 of `name`). */
  nameBytes?: Uint8Array;
  crc?: number;
  size?: number;
  compressedSize?: number;
}

/** A hand-built ZIP: data descriptors, odd flags, lying headers. */
export function rawZip(entries: RawEntry[], opts: { eocdCount?: number; comment?: string; zip64Locator?: boolean } = {}): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const method = e.method ?? 8;
    const flags = e.flags ?? 0x0800;
    const name = e.nameBytes ?? enc.encode(e.name);
    const body = method === 8 ? new Uint8Array(deflateRawSync(e.data)) : e.data;
    const crc = e.crc ?? crc32(e.data);
    const size = e.size ?? e.data.length;
    const csize = e.compressedSize ?? body.length;
    const descriptor = (flags & 0x8) !== 0;
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, descriptor ? 0 : crc, true);
    lv.setUint32(18, descriptor ? 0 : csize, true);
    lv.setUint32(22, descriptor ? 0 : size, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    chunks.push(local, body);
    let len = local.length + body.length;
    if (descriptor) {
      const d = new Uint8Array(16);
      const dv = new DataView(d.buffer);
      dv.setUint32(0, 0x08074b50, true);
      dv.setUint32(4, crc, true);
      dv.setUint32(8, csize, true);
      dv.setUint32(12, size, true);
      chunks.push(d);
      len += 16;
    }
    const c = new Uint8Array(46 + name.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, csize, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    c.set(name, 46);
    central.push(c);
    offset += len;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const comment = enc.encode(opts.comment ?? "");
  const pre: Uint8Array[] = [];
  if (opts.zip64Locator) {
    const loc = new Uint8Array(20);
    new DataView(loc.buffer).setUint32(0, 0x07064b50, true);
    pre.push(loc);
  }
  const end = new Uint8Array(22 + comment.length);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, opts.eocdCount ?? entries.length, true);
  ev.setUint16(10, opts.eocdCount ?? entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, comment.length, true);
  end.set(comment, 22);
  const parts = [...chunks, ...central, ...pre, end];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// --- Invariant helper ----------------------------------------------------------

/**
 * The words of every `w:t` in an XML part that the reader must keep: tracked
 * deletions, `mc:Fallback`, field instructions and hidden runs removed first.
 * Paragraph, cell, tab and break boundaries separate words.
 */
export function keptWtText(xml: string): string {
  const cleaned = xml
    .replace(/<w:del\b[^>]*\/>/g, "")
    .replace(/<w:del\b[\s\S]*?<\/w:del>/g, " ")
    .replace(/<w:moveFrom\b[\s\S]*?<\/w:moveFrom>/g, " ")
    .replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, " ")
    .replace(/<w:instrText\b[\s\S]*?<\/w:instrText>/g, "")
    .replace(/<w:r>(?:(?!<\/w:r>)[\s\S])*?<w:vanish\s*\/>(?:(?!<\/w:r>)[\s\S])*<\/w:r>/g, "");
  let out = "";
  const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|(<w:noBreakHyphen\/>)|<\/w:p>|<\/w:tc>|<w:tab\/>|<w:br\/>|<w:cr\/>|<\/?w:txbxContent>/g;
  for (let m = re.exec(cleaned); m; m = re.exec(cleaned)) {
    if (m[1] !== undefined) out += m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    else out += m[2] ? "-" : " ";
  }
  return out;
}
