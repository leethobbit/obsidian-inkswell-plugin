/**
 * Chapter numbering for compile (#93). The number comes from the chapter's
 * position, never from its title, so moving chapters around while revising
 * never leaves a stale number behind. Pure (no Obsidian): the
 * `group-by-chapter` step and the Compile panel's preview both call it.
 *
 * Stored in the `group-by-chapter` step's options (SCHEMA.md):
 *   number        "digits" | "words" | "roman"; absent = chapters aren't numbered
 *   numberFormat  heading pattern with {n} and {title}; absent = DEFAULT_NUMBER_FORMAT
 *   unnumbered    chapter names that get no number; absent = DEFAULT_UNNUMBERED
 *
 * The defaults are manuscript text, so they're English in every UI language
 * (compile output is never localized); the writer edits them in the panel.
 */

import type { StepOptions } from "./types";

export type NumberStyle = "digits" | "words" | "roman";

export const NUMBER_STYLES: readonly NumberStyle[] = ["digits", "words", "roman"];

export const DEFAULT_NUMBER_FORMAT = "Chapter {n}: {title}";

export const DEFAULT_UNNUMBERED: readonly string[] = ["Prologue", "Epilogue", "Interlude"];

export interface ChapterNumbering {
  style: NumberStyle;
  format: string;
  unnumbered: readonly string[];
}

/** The numbering a step's options ask for, or null when chapters aren't numbered. */
export function readNumbering(options: StepOptions): ChapterNumbering | null {
  const style = options.number;
  if (typeof style !== "string" || !(NUMBER_STYLES as readonly string[]).includes(style)) return null;
  const format =
    typeof options.numberFormat === "string" && options.numberFormat.trim()
      ? options.numberFormat.trim()
      : DEFAULT_NUMBER_FORMAT;
  const unnumbered = Array.isArray(options.unnumbered)
    ? options.unnumbered.filter((s): s is string => typeof s === "string" && s.trim() !== "").map((s) => s.trim())
    : DEFAULT_UNNUMBERED;
  return { style: style as NumberStyle, format, unnumbered };
}

/** The skip list as the panel shows it: comma-separated. */
export function unnumberedText(options: StepOptions): string {
  const list = Array.isArray(options.unnumbered)
    ? options.unnumbered.filter((s): s is string => typeof s === "string")
    : DEFAULT_UNNUMBERED;
  return list.join(", ");
}

/** Parse the panel's comma-separated skip list (empty entries dropped). */
export function parseUnnumbered(text: string): string[] {
  return text
    .split(/[,，、]/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/**
 * True when a chapter takes no number: its title starts with one of the names
 * (case-insensitive) followed by the end of the title or a non-letter, so
 * "Prologue" and "Prologue: The Fall" are skipped but "Prologues" isn't.
 */
export function isUnnumbered(title: string, names: readonly string[]): boolean {
  const lower = title.trim().toLocaleLowerCase();
  return names.some((name) => {
    const n = name.trim().toLocaleLowerCase();
    if (!n || !lower.startsWith(n)) return false;
    const next = lower.slice(n.length).charAt(0);
    return next === "" || !/[\p{L}\p{N}]/u.test(next);
  });
}

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

/** 1 → "One", 21 → "Twenty-One", 101 → "One Hundred One"; 1–9,999, else digits. */
export function englishNumber(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 9999) return String(n);
  const parts: string[] = [];
  let rest = n;
  if (rest >= 1000) {
    parts.push(`${ONES[Math.floor(rest / 1000)]} Thousand`);
    rest %= 1000;
  }
  if (rest >= 100) {
    parts.push(`${ONES[Math.floor(rest / 100)]} Hundred`);
    rest %= 100;
  }
  if (rest >= 20) {
    const unit = rest % 10;
    parts.push(unit ? `${TENS[Math.floor(rest / 10)]}-${ONES[unit]}` : TENS[Math.floor(rest / 10)]);
  } else if (rest > 0) {
    parts.push(ONES[rest]);
  }
  return parts.join(" ");
}

const ROMAN: [number, string][] = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];

/** 1 → "I", 14 → "XIV"; 1–3,999, else digits. */
export function romanNumeral(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 3999) return String(n);
  let rest = n;
  let out = "";
  for (const [value, glyph] of ROMAN) {
    while (rest >= value) {
      out += glyph;
      rest -= value;
    }
  }
  return out;
}

export function chapterNumeral(n: number, style: NumberStyle): string {
  if (style === "words") return englishNumber(n);
  if (style === "roman") return romanNumeral(n);
  return String(n);
}

/**
 * The heading for each chapter title, in order. Numbered chapters count 1, 2,
 * 3…; a chapter on the skip list keeps its plain title and takes no number.
 * Without numbering every heading is the title, as before.
 */
export function chapterHeadings(titles: readonly string[], numbering: ChapterNumbering | null): string[] {
  if (!numbering) return [...titles];
  let n = 0;
  return titles.map((title) => {
    if (isUnnumbered(title, numbering.unnumbered)) return title;
    n += 1;
    return numbering.format
      .split("{n}")
      .join(chapterNumeral(n, numbering.style))
      .split("{title}")
      .join(title);
  });
}

/**
 * True when a chapter title already carries a number ("Chapter 3",
 * "12. The Fall", "IV: Ashes"), which numbering would double
 * ("Chapter 3: Chapter 3"). Roman numerals count only when punctuation follows,
 * so "I Am Here" isn't flagged.
 */
export function titleHasNumber(title: string): boolean {
  return /^\s*(?:chapter\b|ch\.|\d+(?![\p{L}\p{N}])|[ivxlcdm]+\s*[.:)\u2013\u2014-])/iu.test(title);
}
