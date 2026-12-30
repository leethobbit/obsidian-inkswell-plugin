/**
 * Manuscript blocks → the files of an e-book and its table of contents. PURE.
 *
 * An e-reader starts a new page only where a new file starts, so what counts as
 * a chapter decides the page breaks.
 */
import type { Block, Run } from "../docx/blocks";
import type { HeadingBlock } from "../blocks-html";

export interface Section {
  /** File name inside the book. */
  file: string;
  /** Text of the heading that opens it; "" for text before the first chapter. */
  title: string;
  blocks: Block[];
}

export interface TocEntry {
  level: number;
  label: string;
  href: string;
  children: TocEntry[];
}

export interface BookLayout {
  sections: Section[];
  toc: TocEntry[];
  /** `id` attributes for headings the table of contents points into a file at. */
  anchors: Map<Block, string>;
}

/** A heading's text on one line, for the table of contents. */
export function plainText(runs: readonly Run[]): string {
  return runs
    .map((r) => ("br" in r ? " " : r.text))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Headings up to this level start a chapter. The level the compile gives its
 * own chapter headings (`fromSteps`) when there are any at that level;
 * otherwise the first level used more than once, so a manuscript that opens
 * with its title as a lone `#` still breaks at the `##` chapters.
 */
export function splitLevel(blocks: readonly Block[], fromSteps?: number): number {
  const counts = new Map<number, number>();
  for (const b of blocks) if (b.kind === "heading") counts.set(b.level, (counts.get(b.level) ?? 0) + 1);
  if (fromSteps !== undefined && counts.has(fromSteps)) return fromSteps;
  const levels = [...counts.keys()].sort((a, b) => a - b);
  return levels.find((l) => (counts.get(l) ?? 0) > 1) ?? levels[0] ?? 1;
}

/** Split the manuscript into one file per chapter and work out the contents list. */
export function layoutBook(all: readonly Block[], fromSteps?: number): BookLayout {
  // A heading without text would be an empty line in the contents.
  const blocks = all.filter((b) => b.kind !== "heading" || plainText(b.runs) !== "");
  const level = splitLevel(blocks, fromSteps);

  const groups: { heading: HeadingBlock | null; blocks: Block[] }[] = [];
  for (const b of blocks) {
    const opens = b.kind === "heading" && b.level <= level;
    if (opens || groups.length === 0) groups.push({ heading: b.kind === "heading" ? b : null, blocks: [b] });
    else groups[groups.length - 1].blocks.push(b);
  }

  const sections: Section[] = [];
  const flat: Omit<TocEntry, "children">[] = [];
  const anchors = new Map<Block, string>();
  for (const g of groups) {
    const body = trimBreaks(g.blocks);
    if (body.length === 0) continue;
    const file = `section-${String(sections.length + 1).padStart(3, "0")}.xhtml`;
    const title = g.heading ? plainText(g.heading.runs) : "";
    sections.push({ file, title, blocks: body });
    for (const b of body) {
      if (b.kind !== "heading") continue;
      if (b === g.heading) {
        flat.push({ level: b.level, label: title, href: file });
      } else if (b.level === level + 1) {
        const id = `h${anchors.size + 1}`;
        anchors.set(b, id);
        flat.push({ level: b.level, label: plainText(b.runs), href: `${file}#${id}` });
      }
    }
  }
  return { sections, toc: nest(flat), anchors };
}

/** A scene break at a chapter's edge is the page turn itself. */
function trimBreaks(blocks: readonly Block[]): Block[] {
  let from = 0;
  let to = blocks.length;
  while (from < to && blocks[from].kind === "sceneBreak") from++;
  while (to > from && blocks[to - 1].kind === "sceneBreak") to--;
  return blocks.slice(from, to);
}

/** Entries under the nearest one above them with a shallower heading. */
function nest(flat: readonly Omit<TocEntry, "children">[]): TocEntry[] {
  const roots: TocEntry[] = [];
  const open: TocEntry[] = [];
  for (const f of flat) {
    const entry: TocEntry = { ...f, children: [] };
    while (open.length > 0 && open[open.length - 1].level >= entry.level) open.pop();
    (open.length > 0 ? open[open.length - 1].children : roots).push(entry);
    open.push(entry);
  }
  return roots;
}
