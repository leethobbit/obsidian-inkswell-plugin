/**
 * Compile some chapters (#112): what the picker lists, and the file name a
 * partial compile gets. Pure, no Obsidian import.
 *
 * An excerpt is chosen per run and never stored in the compile config: a saved
 * selection would quietly leave chapters out of the next full compile.
 */

import type { ReleaseUnit } from "../serial/units";
import { ChapterNumbering, chapterHeadings } from "./chapter-numbers";

/** One run's selection. */
export interface CompileExcerpt {
  /** The scene notes to include, by path. */
  paths: ReadonlySet<string>;
  /** Output basename; never the full manuscript's (`sameOutputName`). */
  basename: string;
}

/** A row of the picker: a chapter, or a scene that has no chapter. */
export interface ExcerptChapter {
  /** The heading the compile gives it (numbered when the book numbers its chapters), or the scene's title. */
  label: string;
  /** Its scene notes, manuscript order. */
  paths: string[];
}

/**
 * The book's chapters as the compile heads them, in manuscript order. A chapter
 * whose notes are all missing is left out BEFORE numbering, as the compile does.
 */
export function excerptChapters(
  units: readonly ReleaseUnit[],
  pathAt: (index: number) => string | null,
  numbering: ChapterNumbering | null
): ExcerptChapter[] {
  const found = units
    .map((unit) => ({ unit, paths: unit.indices.map(pathAt).filter((p): p is string => p !== null) }))
    .filter((c) => c.paths.length > 0);
  const headings = chapterHeadings(
    found.filter((c) => c.unit.kind === "chapter").map((c) => c.unit.title),
    numbering
  );
  let next = 0;
  return found.map(({ unit, paths }) => ({
    label: unit.kind === "chapter" ? headings[next++] : unit.title,
    paths,
  }));
}

/** Longest chapter name used in a file name. */
const NAME_MAX = 50;
/** Longest list of names before it's shortened to a count. */
const LIST_MAX = 110;

/** Chapter names for a file name: colons read as dashes, long ones cut, and a
 *  second chapter of the same name told apart ("Anna", "Anna (2)"). */
function fileLabels(labels: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const clean = label.replace(/\s*:\s+/g, " - ").replace(/\s+/g, " ").trim();
    const chars = Array.from(clean);
    const name = chars.length > NAME_MAX ? chars.slice(0, NAME_MAX).join("").trim() : clean;
    const key = name.toLowerCase();
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return nth > 1 ? `${name} (${nth})` : name;
  });
}

/**
 * The suggested file name: the manuscript's name plus the chapters picked, so
 * each selection gets its own file. Chapters in a row read "First to Last".
 * File names are the same in every UI language.
 */
export function excerptBasename(base: string, labels: readonly string[], picked: ReadonlySet<number>): string {
  const indices = [...picked].filter((i) => i >= 0 && i < labels.length).sort((a, b) => a - b);
  if (indices.length === 0) return base;
  const names = fileLabels(labels);
  const runs: [number, number][] = [];
  for (const i of indices) {
    const last = runs[runs.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else runs.push([i, i]);
  }
  const parts = runs.map(([from, to]) => (from === to ? names[from] : `${names[from]} to ${names[to]}`)); // i18n-ignore: file name
  const list = parts.join(", ");
  const rest = indices.length - 1;
  const text = parts.length > 1 && list.length > LIST_MAX ? `${names[indices[0]]} and ${rest} more` : list; // i18n-ignore: file name
  return `${base} - ${text}`;
}

/** The two names are the same file on a disk that ignores case (Windows, macOS). */
export function sameOutputName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
