/**
 * The XML files of an EPUB 3 book, with the older `toc.ncx` beside the contents
 * page for readers that only know EPUB 2. PURE.
 *
 * No words of ours go in the book (AGENTS.md: never localize what lands in the
 * vault): labels are the book's own title and headings.
 */
import { BlocksHtmlOptions, blocksHtml } from "../blocks-html";
import { xmlText } from "../docx/ooxml";
import type { BookLayout, Section, TocEntry } from "./sections";

export interface EpubImage {
  id: string;
  /** Path inside the book. */
  href: string;
  /** Media type. */
  type: string;
  /** Size in pixels. */
  w: number;
  h: number;
}

export interface EpubMeta {
  title: string;
  author: string;
  /** BCP 47 code. */
  language: string;
  /** `urn:uuid:…`, the same on every compile of the same book. */
  identifier: string;
  modified: Date;
}

export const CSS = `p { margin: 0; text-indent: 1.5em; }
p.first, p.plain, p.left, p.right, p.center, p.break { text-indent: 0; }
p.left { text-align: left; }
p.right { text-align: right; }
p.center { text-align: center; }
p.justify { text-align: justify; }
p.break { margin: 1em 0; text-align: center; }
h1, h2, h3, h4, h5, h6 { margin: 1.5em 0 1em; text-align: center; line-height: 1.3; page-break-after: avoid; break-after: avoid; }
.chapter { margin: 3em 0 2em; }
blockquote { margin: 1em 2em; }
ul, ol { margin: 1em 0; padding: 0 0 0 2em; }
li ul, li ol { margin: 0; }
code { font-family: monospace; white-space: pre-wrap; }
img { max-width: 100%; height: auto; }
.image { margin: 1em 0; text-align: center; page-break-inside: avoid; break-inside: avoid; }
.image img { max-height: 85vh; }
.cover { margin: 0; text-align: center; }
.cover svg { display: block; margin: 0 auto; max-height: 98vh; }
.titlepage { margin-top: 25%; text-align: center; }
.titlepage h1 { margin: 0 0 1.5em; }
.titlepage p { text-indent: 0; font-size: 1.2em; }
`;

const RTL = new Set(["ar", "arc", "ckb", "dv", "fa", "he", "iw", "ps", "sd", "ug", "ur", "yi"]);

/** Languages whose books are read right to left, pages included. */
export function isRtl(language: string): boolean {
  return RTL.has(language.toLowerCase().split("-")[0]);
}

const DECL = '<?xml version="1.0" encoding="utf-8"?>\n';

export function containerXml(): string {
  return (
    DECL +
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>' +
    '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>' +
    "</rootfiles></container>\n"
  );
}

/** One page of the book. */
function page(meta: EpubMeta, title: string, body: string): string {
  const lang = xmlText(meta.language);
  return (
    `${DECL}<!DOCTYPE html>\n` +
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}" xml:lang="${lang}"${isRtl(meta.language) ? ' dir="rtl"' : ""}>\n` +
    `<head>\n<meta charset="utf-8"/>\n<title>${xmlText(title)}</title>\n` +
    '<link rel="stylesheet" type="text/css" href="style.css"/>\n</head>\n' +
    `<body>\n${body}\n</body>\n</html>\n`
  );
}

/** The cover, inside an SVG: the one way every reader scales a picture to the page, both ways. */
export function coverXhtml(meta: EpubMeta, cover: EpubImage): string {
  return page(
    meta,
    meta.title,
    '<section epub:type="cover" class="cover">' +
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="100%" height="100%" viewBox="0 0 ${cover.w} ${cover.h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${xmlText(meta.title)}">` +
      `<image width="${cover.w}" height="${cover.h}" xlink:href="${cover.href}"/></svg></section>`
  );
}

export function titleXhtml(meta: EpubMeta): string {
  const author = meta.author ? `\n<p>${xmlText(meta.author)}</p>` : "";
  return page(
    meta,
    meta.title,
    `<section epub:type="titlepage" class="titlepage">\n<h1>${xmlText(meta.title)}</h1>${author}\n</section>`
  );
}

/** A chapter. `images`: the ones that made it into the book, by their source in the manuscript. */
export function sectionXhtml(
  meta: EpubMeta,
  section: Section,
  anchors: BookLayout["anchors"],
  images: ReadonlyMap<string, EpubImage>
): string {
  const opts: BlocksHtmlOptions = {
    escape: xmlText,
    paragraph: (b, prev) => {
      if (b.align) return ` class="${b.align}"`;
      if (b.plain) return ' class="plain"';
      // As in print: a chapter's or a scene's first paragraph isn't indented.
      return !prev || prev.kind !== "para" ? ' class="first"' : "";
    },
    heading: (b) => {
      const id = anchors.get(b);
      return (id ? ` id="${id}"` : "") + (b === section.blocks[0] && section.title ? ' class="chapter"' : "");
    },
    sceneBreak: '<p class="break">* * *</p>',
    image: (b) => {
      const image = images.get(b.src);
      return image ? `<div class="image"><img src="${image.href}" alt="${xmlText(b.alt)}"/></div>` : null;
    },
  };
  const type = section.title ? ' epub:type="chapter"' : "";
  return page(meta, section.title || meta.title, `<section${type}>\n${blocksHtml(section.blocks, opts)}\n</section>`);
}

/** The contents page readers build their own list from. */
export function navXhtml(meta: EpubMeta, toc: readonly TocEntry[]): string {
  const list = (entries: readonly TocEntry[]): string =>
    `<ol>\n${entries
      .map((e) => `<li><a href="${e.href}">${xmlText(e.label)}</a>${e.children.length ? `\n${list(e.children)}` : ""}</li>`)
      .join("\n")}\n</ol>`;
  return page(meta, meta.title, `<nav epub:type="toc">\n<h1>${xmlText(meta.title)}</h1>\n${list(toc)}\n</nav>`);
}

/** The same list for EPUB 2 readers. */
export function ncxXml(meta: EpubMeta, toc: readonly TocEntry[]): string {
  let n = 0;
  const points = (entries: readonly TocEntry[]): string =>
    entries
      .map((e) => {
        n++;
        return (
          `<navPoint id="n${n}" playOrder="${n}"><navLabel><text>${xmlText(e.label)}</text></navLabel>` +
          `<content src="${e.href}"/>${points(e.children)}</navPoint>`
        );
      })
      .join("\n");
  return (
    DECL +
    '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n<head>' +
    `<meta name="dtb:uid" content="${xmlText(meta.identifier)}"/></head>\n` +
    `<docTitle><text>${xmlText(meta.title)}</text></docTitle>\n<navMap>\n${points(toc)}\n</navMap>\n</ncx>\n`
  );
}

/** The package file: what the book is, what's in it, and in which order. */
export function packageOpf(
  meta: EpubMeta,
  sections: readonly Section[],
  images: readonly EpubImage[],
  cover: EpubImage | null
): string {
  const item = (id: string, href: string, type: string, properties = "") =>
    `<item id="${id}" href="${href}" media-type="${type}"${properties ? ` properties="${properties}"` : ""}/>`;
  const xhtml = "application/xhtml+xml";
  const manifest = [
    item("nav", "nav.xhtml", xhtml, "nav"),
    item("ncx", "toc.ncx", "application/x-dtbncx+xml"),
    item("css", "style.css", "text/css"),
    ...(cover ? [item("cover", "cover.xhtml", xhtml, "svg"), item(cover.id, cover.href, cover.type, "cover-image")] : []),
    item("title", "title.xhtml", xhtml),
    ...sections.map((s, i) => item(`s${i + 1}`, s.file, xhtml)),
    ...images.map((i) => item(i.id, i.href, i.type)),
  ];
  const spine = [...(cover ? ["cover"] : []), "title", ...sections.map((_s, i) => `s${i + 1}`)];
  return (
    DECL +
    `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${xmlText(meta.language)}">\n` +
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n' +
    `<dc:identifier id="book-id">${xmlText(meta.identifier)}</dc:identifier>\n` +
    `<dc:title>${xmlText(meta.title)}</dc:title>\n` +
    `<dc:language>${xmlText(meta.language)}</dc:language>\n` +
    (meta.author ? `<dc:creator>${xmlText(meta.author)}</dc:creator>\n` : "") +
    `<meta property="dcterms:modified">${meta.modified.toISOString().replace(/\.\d+Z$/, "Z")}</meta>\n` +
    // EPUB 2 readers and Kindle find the cover by this one.
    (cover ? `<meta name="cover" content="${cover.id}"/>\n` : "") +
    `</metadata>\n<manifest>\n${manifest.join("\n")}\n</manifest>\n` +
    `<spine toc="ncx"${isRtl(meta.language) ? ' page-progression-direction="rtl"' : ""}>\n` +
    `${spine.map((id) => `<itemref idref="${id}"/>`).join("\n")}\n</spine>\n</package>\n`
  );
}
