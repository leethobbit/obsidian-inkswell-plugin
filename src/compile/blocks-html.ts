/**
 * The manuscript parser's blocks as HTML. PURE. Shared by Copy for posting
 * (src/serial/post-copy.ts) and the built-in EPUB (src/compile/epub/): the
 * tags are the same small set, well-formed enough for XHTML, and what differs
 * (attributes, scene breaks, images) comes in as options.
 */

import type { Block, Run } from "./docx/blocks";

export type ParaBlock = Extract<Block, { kind: "para" }>;
export type HeadingBlock = Extract<Block, { kind: "heading" }>;
export type ImageBlock = Extract<Block, { kind: "image" }>;

type Flag = "bold" | "italic" | "underline" | "strike" | "code";
/** Outermost first, so a bold sentence with an italic word nests as `<strong>… <em>…</em> …</strong>`. */
const FLAG_ORDER: readonly Flag[] = ["bold", "italic", "underline", "strike", "code"];
const FLAG_TAG: Record<Flag, string> = { bold: "strong", italic: "em", underline: "u", strike: "s", code: "code" };

/** Escape text for an HTML body (quotes stay as typed: this never goes in an attribute). */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Flat formatted runs → nested inline tags, closing only what changes. */
export function runsHtml(runs: readonly Run[], escape: (text: string) => string = escapeHtml): string {
  let out = "";
  const open: Flag[] = [];
  const closeTo = (depth: number) => {
    while (open.length > depth) {
      const f = open.pop();
      if (f) out += `</${FLAG_TAG[f]}>`;
    }
  };
  for (const r of runs) {
    if ("br" in r) {
      out += "<br />";
      continue;
    }
    const want = FLAG_ORDER.filter((f) => r[f]);
    let keep = 0;
    while (keep < open.length && keep < want.length && open[keep] === want[keep]) keep++;
    closeTo(keep);
    for (const f of want.slice(keep)) {
      out += `<${FLAG_TAG[f]}>`;
      open.push(f);
    }
    out += escape(r.text);
  }
  closeTo(0);
  return out;
}

type ListTag = "ul" | "ol";
type ListItem = { tag: ListTag; depth: number; start: number; html: string };

/**
 * Consecutive list items as real `<ul>` / `<ol>` lists, an indented item nested
 * inside the item above it. An item's text never ends a line (a nested list or
 * a closing tag follows it on the same line), so AO3's HTML editor, which turns
 * a newline after text into a `<br />`, adds nothing.
 */
class ListWriter {
  /** Open lists, outermost first; each has its last `<li>` still open. */
  private open: { tag: ListTag; depth: number }[] = [];

  constructor(private lines: string[]) {}

  item(it: ListItem): void {
    while (this.top && this.top.depth > it.depth) this.closeOne();
    if (this.top && this.top.depth === it.depth && this.top.tag !== it.tag) this.closeOne();
    if (this.top && this.top.depth === it.depth) {
      this.append("</li>");
    } else {
      const start = it.tag === "ol" && it.start !== 1 ? ` start="${it.start}"` : "";
      if (this.top) this.append(`<${it.tag}${start}>`);
      else this.lines.push(`<${it.tag}${start}>`);
      this.open.push({ tag: it.tag, depth: it.depth });
    }
    this.lines.push(`<li>${it.html}`);
  }

  closeAll(): void {
    while (this.top) this.closeOne();
  }

  private get top(): { tag: ListTag; depth: number } | undefined {
    return this.open[this.open.length - 1];
  }

  private closeOne(): void {
    const list = this.open.pop();
    if (!list) return;
    this.append("</li>");
    this.lines.push(`</${list.tag}>`);
  }

  private append(html: string): void {
    this.lines[this.lines.length - 1] += html;
  }
}

/** What differs between the places this HTML goes. */
export interface BlocksHtmlOptions {
  escape: (text: string) => string;
  /** A paragraph's attributes, with a leading space, or "". `prev` = the block before it. */
  paragraph: (block: ParaBlock, prev: Block | undefined) => string;
  /** A heading's attributes, with a leading space. */
  heading?: (block: HeadingBlock) => string;
  /** The line that stands for a scene break. */
  sceneBreak: string;
  /** An image's line, or null to leave it out. */
  image?: (block: ImageBlock) => string | null;
}

/** One block per line, the way AO3's own HTML editor lays a chapter out. */
export function blocksHtml(blocks: readonly Block[], opts: BlocksHtmlOptions): string {
  const lines: string[] = [];
  const lists = new ListWriter(lines);
  let inQuote = false;
  blocks.forEach((b, at) => {
    const list = b.kind === "para" ? b.list : undefined;
    if (!list) lists.closeAll();
    const quote = b.kind === "para" && b.quote === true;
    if (quote !== inQuote) {
      lines.push(quote ? "<blockquote>" : "</blockquote>");
      inQuote = quote;
    }
    if (b.kind === "para" && list) {
      const ordered = /^\d+/.exec(list.marker);
      lists.item({
        tag: ordered ? "ol" : "ul",
        depth: list.depth,
        start: ordered ? Number(ordered[0]) : 1,
        html: runsHtml(b.runs, opts.escape),
      });
      return;
    }
    if (b.kind === "heading") {
      const level = Math.min(6, Math.max(1, b.level));
      lines.push(`<h${level}${opts.heading?.(b) ?? ""}>${runsHtml(b.runs, opts.escape)}</h${level}>`);
    } else if (b.kind === "sceneBreak") {
      lines.push(opts.sceneBreak);
    } else if (b.kind === "image") {
      const image = opts.image?.(b);
      if (image) lines.push(image);
    } else {
      lines.push(`<p${opts.paragraph(b, blocks[at - 1])}>${runsHtml(b.runs, opts.escape)}</p>`);
    }
  });
  lists.closeAll();
  if (inQuote) lines.push("</blockquote>");
  return lines.join("\n");
}
