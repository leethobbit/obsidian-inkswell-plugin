/**
 * The text of `Import notes.md` (plan D7): where everything that isn't a scene
 * ends up. A header with the source, the date, the rules used and the counts;
 * one counted line per kind of left-out text; then each skipped front/back
 * matter segment verbatim. Pure, Obsidian-free.
 *
 * Vault text: English, the same on every device and language (AGENTS.md
 * "never localize anything written into the vault"), like the story bible.
 * Numbers are plain digits for the same reason.
 */

import type { ReadOmissions, SegmentKind, SplitRules } from "./types";

export interface SkippedSegment {
  title: string;
  kind: SegmentKind;
  position: "front" | "back";
  /** The segment rendered like a scene body. */
  markdown: string;
}

export interface ImportNotesInput {
  source: string;
  /** Local date and time of the import, shown as is (e.g. "2026-12-23 14:05"). */
  when: string;
  rules: SplitRules;
  chapters: number;
  scenes: number;
  words: number;
  images: number;
  droppedEmptyScenes: number;
  /** Comments left out ("Leave out" chosen), scenes and skipped segments together. */
  omittedComments: number;
  omissions: ReadOmissions;
  skipped: SkippedSegment[];
}

const KIND_LABEL: Record<SegmentKind, string> = {
  contents: "table of contents",
  copyright: "copyright page",
  "title-page": "title page",
  other: "front matter",
  "back-matter": "back matter",
};

function chapterRule(rules: SplitRules): string {
  switch (rules.chapters.by) {
    case "heading":
      return `Heading ${rules.chapters.level}`;
    case "lines":
      return `"Chapter" lines`;
    case "pageBreaks":
      return "page breaks";
    default:
      return "not split";
  }
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The whole note. Always ends with a newline. */
export function composeImportNotes(input: ImportNotesInput): string {
  const o = input.omissions;
  const lines: string[] = [
    "# Import notes",
    "",
    `Imported from "${input.source}" on ${input.when}. The book is a copy: the source file was not changed.`,
    "",
    "## How it was split",
    "",
    `- Chapters from: ${chapterRule(input.rules)}`,
    `- Parts from: ${input.rules.acts.by === "heading" ? `Heading ${input.rules.acts.level}` : "none"}`,
    `- Scenes: ${input.rules.splitScenes ? "split at scene breaks" : "one per chapter"}`,
    `- Blank-line gaps as scene breaks: ${input.rules.blankLineBreaks ? "yes" : "no"}`,
    `- Comments: ${input.rules.comments === "notes" ? "kept as [NOTE: …] markers in the text" : "left out"}`,
    "",
    "## What was made",
    "",
    `- ${plural(input.chapters, "chapter", "chapters")}`,
    `- ${plural(input.scenes, "scene", "scenes")}`,
    `- ${plural(input.words, "word", "words")}`,
    `- ${plural(input.images, "image", "images")} copied`,
    `- ${plural(input.droppedEmptyScenes, "empty scene", "empty scenes")} left out`,
    "",
    "## Not imported as prose",
    "",
    `- Deleted tracked changes: ${plural(o.deletedWords, "word", "words")} left out`,
    `- Tracked insertions kept as plain text: ${o.acceptedInsertions}`,
    `- Header and footer text: ${plural(o.headerFooterWords, "word", "words")} left out`,
    `- Hidden text: ${plural(o.hiddenWords, "word", "words")} left out`,
    `- Comments left out: ${input.omittedComments}`,
    `- Images that can't be shown: ${o.unsupportedImages.length ? o.unsupportedImages.join(", ") : "none"}`,
  ];
  for (const seg of input.skipped) {
    const where = seg.position === "front" ? "before the first chapter" : "after the last chapter";
    lines.push("", `## Skipped: ${seg.title || KIND_LABEL[seg.kind]} (${KIND_LABEL[seg.kind]}, ${where})`, "");
    lines.push(seg.markdown.replace(/\s+$/, ""));
  }
  return lines.join("\n") + "\n";
}
