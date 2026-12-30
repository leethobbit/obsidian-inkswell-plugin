/**
 * Built-in .epub export: compiled manuscript markdown → an e-book, as bytes.
 * PURE (no Obsidian, no Node), like the Word writer it shares its parser, ZIP
 * writer and image rules with, so it runs on every device.
 *
 * After changing what it writes, run a book through the W3C's epubcheck: an
 * e-reader may refuse a file over a mistake the others put up with.
 */
import { ImageResolver, ZIP_MARKER, imageInfo, parseManuscript } from "../docx";
import { ZipEntry, zip } from "../docx/zip";
import {
  CSS,
  EpubImage,
  EpubMeta,
  containerXml,
  coverXhtml,
  navXhtml,
  ncxXml,
  packageOpf,
  sectionXhtml,
  titleXhtml,
} from "./parts";
import { layoutBook } from "./sections";

export interface EpubOptions {
  title: string;
  /** Name readers see; "" when the writer hasn't given one. */
  author: string;
  language: string;
  /** What tells this book from any other one: the same text gives the same book id. */
  identity: string;
  /** Heading level the compile steps give chapters, when one adds headings. */
  chapterLevel?: number;
  /** The cover image, as the resolver takes it. */
  cover?: string;
}

export interface BuildEpubResult {
  bytes: Uint8Array;
  /** Tables, footnotes and code blocks flattened to paragraphs. */
  unsupported: number;
  /** Image sources that couldn't be found or aren't PNG/JPEG/GIF, the cover included. */
  skippedImages: string[];
}

/** A language code readers accept, in its usual spelling; English when it isn't one. */
export function bookLanguage(code: string): string {
  try {
    return Intl.getCanonicalLocales(code.trim().replace(/_/g, "-"))[0] ?? "en";
  } catch {
    return "en";
  }
}

/**
 * A book id made from `identity`. EPUB wants the id to stay the same across
 * versions of a book and to differ between books, so it can't be random, and
 * nothing has to be stored for it.
 */
export function stableUuid(identity: string): string {
  const bytes = new TextEncoder().encode(identity);
  const lanes = [0x9e3779b9, 0x243f6a88, 0xb7e15162, 0xdeadbeef];
  const primes = [0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1];
  for (const b of bytes) {
    for (let k = 0; k < 4; k++) lanes[k] = Math.imul(lanes[k] ^ b, primes[k]) ^ (lanes[(k + 1) & 3] >>> 15);
  }
  // Final mixing, so close inputs end far apart.
  for (let round = 0; round < 2; round++) {
    for (let k = 0; k < 4; k++) {
      let h = lanes[k] ^ lanes[(k + 3) & 3];
      h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
      h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
      lanes[k] = h ^ (h >>> 16);
    }
  }
  const hex = lanes.map((l) => (l >>> 0).toString(16).padStart(8, "0")).join("");
  // Version 8 ("made some other way") and the standard variant bits (RFC 9562).
  const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`;
}

/** Build the .epub. `now` is injectable for reproducible tests. */
export async function buildEpub(
  markdown: string,
  opts: EpubOptions,
  resolveImage: ImageResolver = () => Promise.resolve(null),
  now: Date = new Date(),
  compress = true
): Promise<BuildEpubResult> {
  const { blocks, unsupported } = parseManuscript(markdown);
  const meta: EpubMeta = {
    title: opts.title.trim() || "Untitled",
    author: opts.author.trim(),
    language: bookLanguage(opts.language),
    identifier: `urn:uuid:${stableUuid(opts.identity)}`,
    modified: now,
  };

  const media: ZipEntry[] = [];
  const skippedImages: string[] = [];
  /** Put an image in the book, or list it as left out. */
  const add = async (src: string, id: string): Promise<EpubImage | null> => {
    const bytes = await resolveImage(src);
    const info = bytes ? imageInfo(bytes) : null;
    if (!bytes || !info || info.w <= 0 || info.h <= 0) {
      skippedImages.push(src);
      return null;
    }
    const href = `images/${id}.${info.type}`;
    media.push({ name: `OEBPS/${href}`, data: bytes });
    return { id, href, type: `image/${info.type}`, w: info.w, h: info.h };
  };
  const cover = opts.cover ? await add(opts.cover, "cover-image") : null;
  const images = new Map<string, EpubImage>();
  for (const b of blocks) {
    if (b.kind !== "image" || images.has(b.src) || skippedImages.includes(b.src)) continue;
    const image = await add(b.src, `image${images.size + 1}`);
    if (image) images.set(b.src, image);
  }

  // An image left out leaves no gap: no empty chapter, no lost indent rule.
  const { sections, toc, anchors } = layoutBook(
    blocks.filter((b) => b.kind !== "image" || images.has(b.src)),
    opts.chapterLevel
  );
  // The contents list can't be empty: a book without headings lists its title.
  const contents = toc.length
    ? toc
    : [{ level: 1, label: meta.title, href: sections[0]?.file ?? "title.xhtml", children: [] }];

  const enc = new TextEncoder();
  const text = (name: string, s: string): ZipEntry => ({ name, data: enc.encode(s) });
  const entries: ZipEntry[] = [
    // First and uncompressed: it's how a reader recognizes the file.
    { ...text("mimetype", "application/epub+zip"), store: true },
    text("META-INF/container.xml", containerXml()),
    text("OEBPS/content.opf", packageOpf(meta, sections, [...images.values()], cover)),
    text("OEBPS/nav.xhtml", navXhtml(meta, contents)),
    text("OEBPS/toc.ncx", ncxXml(meta, contents)),
    text("OEBPS/style.css", CSS),
    ...(cover ? [text("OEBPS/cover.xhtml", coverXhtml(meta, cover))] : []),
    text("OEBPS/title.xhtml", titleXhtml(meta)),
    ...sections.map((s) => text(`OEBPS/${s.file}`, sectionXhtml(meta, s, anchors, images))),
    ...media,
  ];
  return { bytes: await zip(entries, { comment: ZIP_MARKER, date: now, compress }), unsupported, skippedImages };
}
