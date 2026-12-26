/**
 * Shared shapes for the manuscript importer (Word .docx and Markdown/.txt into
 * a NEW project). Design: docs/plans/2026-12-docx-import.md (agreed
 * 2026-12-23; its §13 decisions override the rest of the doc).
 *
 * Pipeline, one module per stage, all pure except import-io / remove-import /
 * import-modal:
 *
 *   bytes ──zip-read + xml-scan + docx-read──┐
 *   text  ──md-read──────────────────────────┴─> ReadResult
 *   ReadResult + SplitRules + SplitEdits ──split──> ImportPlan
 *   ReadResult + PlanScene.body ──to-markdown──> scene note body
 *   ImportPlan + rendered bodies ──plan-paths + import-io──> vault (create-only)
 *
 * This file is the contract between those modules. Change it only together
 * with every module that uses it.
 */
import type { TextRun } from "../compile/docx/blocks";
import type { Align } from "../lib/html-tags";

/**
 * Raw DEFLATE (no zlib header) → bytes. Production passes the platform's
 * `DecompressionStream("deflate-raw")`; tests pass `node:zlib` `inflateRawSync`
 * (CI runs Node 20, so tests must not rely on Node's web streams).
 */
export type Inflate = (raw: Uint8Array) => Promise<Uint8Array>;

// ---------------------------------------------------------------------------
// Stage 1: readers → ReadResult

/** A text run with every formatting flag the importer keeps (plan §2 "Content"). */
export interface ImportTextRun extends TextRun {
  sup?: boolean;
  sub?: boolean;
  highlight?: boolean;
  /** Link target when the run sits inside a hyperlink. */
  href?: string;
}

export type ImportRun =
  | ImportTextRun
  /** Manual line break inside a paragraph (`w:br` with no type, `w:cr`). */
  | { br: true }
  /** Footnote/endnote reference; the key is in `ReadResult.notes`. */
  | { note: string }
  /** Comment anchor (where the comment starts); the key is in `ReadResult.comments`. */
  | { comment: string }
  /** Inline image; the key is in `ReadResult.images`. */
  | { image: string; alt?: string };

/**
 * - `para`: ordinary paragraph (including headings and text ornaments such as
 *   `***`, `#`, `oOo`: the splitter recognises those through `patterns.ts`, so
 *   both readers share one rule).
 * - `rule`: a scene-break signal that carries no text, or is Markdown syntax:
 *   see `rule` below for which.
 * - `table`: a table, cells in `rows`.
 * - `image`: a paragraph whose only content is one image.
 */
export type ParaKind = "para" | "table" | "image" | "rule";

export type ParaRole = "title" | "subtitle" | "toc" | "quote" | null;

export interface SourcePara {
  kind: ParaKind;
  runs: ImportRun[];
  /** Heading outline level 1–9 (1 = top), from outlineLvl / style chain / style NAME. Absent = body text. */
  level?: number;
  styleName?: string;
  role: ParaRole;
  align?: Align;
  /** A page or section break falls immediately before this paragraph. */
  breakBefore?: "page" | "section";
  /** No visible text and no image (whitespace and NBSP only). Borders don't count as content. */
  empty: boolean;
  /** List item: depth 0 = top level. */
  list?: { depth: number; ordered: boolean };
  /** kind "table": rows → cells → the cell's runs (cell paragraphs joined with `{br: true}`). */
  rows?: ImportRun[][][];
  /**
   * kind "rule": which signal made it one.
   * - `border`: an empty paragraph with a top/bottom border (Word AutoFormat turned `***` into a line).
   * - `vml`: a VML/DrawingML horizontal rule (`o:hr="t"`, pandoc's thematic break).
   * - `sym`: the paragraph's only content is a `w:sym` dingbat.
   * - `ornament`: an image-only paragraph whose image is used ≥ 2 times in the document.
   * - `markdown`: a Markdown thematic break line (`---` only after a blank line).
   */
  rule?: "border" | "vml" | "sym" | "ornament" | "markdown";
  /** Markdown source only: [start, end) character offsets of this paragraph's lines in `ReadResult.source`. */
  src?: [number, number];
}

/** Counted, never silently dropped (plan §7 D7). */
export interface ReadOmissions {
  /** Words in tracked deletions (`w:del`/`w:delText`/`w:moveFrom`), dropped. */
  deletedWords: number;
  /** Tracked insertions/moves kept as plain text. */
  acceptedInsertions: number;
  /** Words in headers and footers (never read as prose). */
  headerFooterWords: number;
  /** Words in hidden (`w:vanish`) runs. */
  hiddenWords: number;
  /** Images that can't be embedded (EMF, WMF, …), by part name. */
  unsupportedImages: string[];
}

export interface ReadImage {
  /** File name to use in the vault (basename only, already unique within the document). */
  name: string;
  mime: string;
  data: Uint8Array;
}

export interface ReadResult {
  from: "docx" | "md";
  paras: SourcePara[];
  /** Footnotes and endnotes by key; each entry is the note's paragraphs. */
  notes: Map<string, ImportRun[][]>;
  /**
   * Markdown only: each of `notes`' definitions as written (its label, and
   * [start, end) offsets of its lines in `source`), in source order. Its lines
   * are in no paragraph: the renderer copies them into every note that uses them.
   */
  noteSource?: Map<string, { label: string; src: [number, number] }>;
  /** Comments by key; `text` is the comment's plain text, paragraphs joined with a space. */
  comments: Map<string, { author?: string; text: string }>;
  images: Map<string, ReadImage>;
  /** From `docProps/core.xml` (`dc:title`, `dc:creator`) or Markdown front matter. */
  meta: { title?: string; creator?: string };
  omissions: ReadOmissions;
  /** Markdown only: the full source text. Scene bodies are exact slices of it, never re-serialized. */
  source?: string;
}

/** A reader failure the dialog can explain. Readers return these instead of throwing from deep inside. */
export type ReadErrorCode =
  | "not-zip"
  | "zip64"
  | "corrupt"
  | "encrypted"
  | "no-document"
  | "too-large"
  | "no-inflate";

export class ImportReadError extends Error {
  constructor(
    readonly code: ReadErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ImportReadError";
  }
}

// ---------------------------------------------------------------------------
// Stage 2: split → ImportPlan

export type ChapterRule =
  | { by: "heading"; level: number }
  | { by: "lines" }
  | { by: "pageBreaks" }
  | { by: "none" };

export interface SplitRules {
  chapters: ChapterRule;
  /**
   * - `heading` above the chapter level: every heading at that level is an act.
   * - `heading` AT the chapter level: only its "Part N"-style headings are acts
   *   (parts and chapters both set as Heading 1); the rest stay chapters.
   * - `lines`: "Part One"-style paragraphs (no heading style) are acts.
   */
  acts: { by: "none" } | { by: "heading"; level: number } | { by: "lines" };
  /** Default on for novels, off for serials (decision 2). */
  splitScenes: boolean;
  /** Also split at ≥ 2 consecutive empty paragraphs. Never on by default. */
  blankLineBreaks: boolean;
  /** Decision 3: default "notes" (inline `[NOTE: …]` markers). */
  comments: "notes" | "omit";
}

/**
 * Manual fixes from the preview, keyed to paragraph indexes in
 * `ReadResult.paras` (the start paragraph of the unit). Changing a rule
 * afterwards resets them (the dialog warns).
 */
export interface SplitEdits {
  /** Chapter starts merged into the previous chapter. */
  mergeChapter?: number[];
  /** Scene starts merged with the previous scene. */
  mergeScene?: number[];
  /** Chapter starts whose scenes aren't split. */
  noSceneSplit?: number[];
  /** Title overrides (chapter or scene) by start index. */
  rename?: Record<number, string>;
  /** Front/back-matter keep/skip overrides by segment start index. */
  segment?: Record<number, "keep" | "skip">;
}

export type PlanFlag =
  | "very-short"
  | "very-long"
  | "looks-like-toc"
  | "first-chapter-heavy"
  | "short-median";

export interface PlanScene {
  /** Index of the scene's first paragraph (its heading or first body paragraph): the edit key. */
  start: number;
  title: string;
  /**
   * Indexes into `ReadResult.paras` that make up the scene's prose, in order.
   * Chapter headings, subtitles and the break paragraphs that split scenes are
   * NOT in it. A break paragraph that is in it (scenes not split) is rendered
   * as `* * *`.
   */
  body: number[];
  words: number;
  /** First ~80 characters of prose, for the preview. */
  firstLine: string;
  flags: PlanFlag[];
}

export interface PlanChapter {
  /**
   * The chapter's heading/line paragraph. For a page-break chapter with no
   * title line, its first prose paragraph (shared with its first scene: a
   * `rename` on it renames the chapter). For a chapter made from the prose
   * under an act heading, the act's start.
   */
  start: number;
  /**
   * Full title, e.g. "Chapter 1: Salt" (heading + subtitle joined, plan §6.2).
   * "" = chapterless (rule `none`): write the scenes with no chapter run.
   */
  title: string;
  /** Index into `ImportPlan.acts`. */
  act?: number;
  scenes: PlanScene[];
  words: number;
  flags: PlanFlag[];
}

export interface PlanAct {
  start: number;
  title: string;
}

export type SegmentKind = "contents" | "copyright" | "title-page" | "other" | "back-matter";

/** Front matter (before chapter 1) or back matter (after the last chapter). */
export interface PlanSegment {
  start: number;
  /** Paragraph indexes, in order. */
  body: number[];
  kind: SegmentKind;
  /** Shown in the preview; a kept "other" segment becomes a chapterless scene with this title ("Opening"). */
  title: string;
  action: "keep" | "skip";
  position: "front" | "back";
  words: number;
}

export interface DetectedCounts {
  /** Heading count per outline level (excluding Title/TOC). */
  headingLevels: { level: number; count: number }[];
  chapterLines: number;
  pageBreaks: number;
  sceneBreaks: number;
  blankGaps: number;
}

export interface ImportPlan {
  rules: SplitRules;
  detected: DetectedCounts;
  acts: PlanAct[];
  /** Kept front matter, as chapterless scenes before chapter 1. */
  opening: PlanScene[];
  /**
   * Every chapter to write, in order. Kept back matter is here too (and in
   * `segments` with action "keep"); skipped back matter is only in `segments`.
   * A chapter always has ≥ 1 scene: an empty one keeps a single empty scene
   * (a placeholder) whose `start` is the chapter's.
   */
  chapters: PlanChapter[];
  /** Every front/back-matter segment, kept or skipped (skipped ones go to Import notes verbatim). */
  segments: PlanSegment[];
  suggestedTitle?: string;
  /** Plan-level sanity flags (never auto-fixed). */
  flags: PlanFlag[];
  /** Scenes with no words, dropped and counted. */
  droppedEmptyScenes: number;
  words: number;
}

// ---------------------------------------------------------------------------
// Stage 3: rendering

export interface RenderOptions {
  comments: "notes" | "omit";
  /** Vault link text for an image key, e.g. "Images/image-1.png" → used as `![[…]]`. */
  imageLink: (key: string) => string;
}

export interface RenderedScene {
  /** Markdown prose for the scene note's body (no frontmatter). */
  markdown: string;
  /** Comments left out because `comments` was "omit". */
  omittedComments: number;
}
