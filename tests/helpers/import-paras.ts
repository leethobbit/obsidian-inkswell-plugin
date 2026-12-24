/**
 * Small SourcePara / ReadResult builders for the import dialog's pure-module
 * tests (state, outline, report, run). Same shapes as import-split.test.ts.
 */
import type { ReadResult, SourcePara } from "../../src/import/types";

type Extra = Partial<SourcePara>;

export const para = (text: string, extra: Extra = {}): SourcePara => ({
  kind: "para",
  runs: text ? [{ text }] : [],
  role: null,
  empty: !text.replace(/[\s\u00a0]/g, ""),
  ...extra,
});
export const H = (level: number, text: string, extra: Extra = {}) => para(text, { level, styleName: `heading ${level}`, ...extra });
export const sceneBreak = () => para("* * *");

let seed = 0;
/** A prose paragraph of `n` distinct words. */
export const prose = (n = 30, extra: Extra = {}): SourcePara => {
  const words: string[] = [];
  for (let i = 0; i < n; i++) words.push(`w${(seed++).toString(36)}`);
  return para(`${words.join(" ")}.`, extra);
};

export function docx(paras: SourcePara[], extra: Partial<ReadResult> = {}): ReadResult {
  return {
    from: "docx",
    paras,
    notes: new Map(),
    comments: new Map(),
    images: new Map(),
    meta: {},
    omissions: { deletedWords: 0, acceptedInsertions: 0, headerFooterWords: 0, hiddenWords: 0, unsupportedImages: [] },
    ...extra,
  };
}

/**
 * A book of `chapters` Heading-1 chapters, each with `scenes` scenes split by
 * `* * *` (paragraph indexes: see `chapterStart`).
 */
export function book(chapters: number, scenes = 2, words = 30): ReadResult {
  const paras: SourcePara[] = [];
  for (let c = 0; c < chapters; c++) {
    paras.push(H(1, `Chapter ${c + 1}`));
    for (let s = 0; s < scenes; s++) {
      if (s > 0) paras.push(sceneBreak());
      paras.push(prose(words));
    }
  }
  return docx(paras);
}

/** Index of chapter `c`'s heading in `book(_, scenes)`. */
export const chapterStart = (c: number, scenes = 2) => c * (scenes * 2);
