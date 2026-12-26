/**
 * Pure manuscript text analysis (no Obsidian imports — unit-testable):
 * Flesch–Kincaid readability, word frequency, and repeated-phrase (echo)
 * detection. Operates on prose with markdown stripped (via wordcount.stripMarkdown).
 */

import { stripFrontmatter } from "../lib/frontmatter";
import { CJK_SRC, stripMarkdown, tokenizeWords } from "../lib/wordcount";
import { ParaClass, compositionProfileOfProse } from "./composition";

const CJK_TOKEN_RE = new RegExp(`^[${CJK_SRC}]$`, "u");

export interface ManuscriptScene {
  title: string;
  /** Raw note text as read from disk (frontmatter included). */
  text: string;
}

export interface AssembledManuscript {
  /** Every scene body joined with a blank line (a paragraph boundary). */
  joined: string;
  /** Per-scene bodies with their own frontmatter removed. */
  scenes: { title: string; body: string }[];
}

/**
 * Turn raw scene notes into analyzable prose. Frontmatter is stripped PER
 * SCENE before joining — `stripMarkdown` only removes a *leading* block, so a
 * joined manuscript would otherwise carry every later scene's `status:` /
 * `synopsis:` / `act:` lines into word frequency, echoes, readability, and the
 * composition mix (quoted YAML values even scored as dialogue).
 */
export function assembleManuscriptText(scenes: ManuscriptScene[]): AssembledManuscript {
  const bodies = scenes.map((s) => ({ title: s.title, body: stripFrontmatter(s.text) }));
  return { joined: bodies.map((s) => s.body).join("\n\n"), scenes: bodies };
}

const STOPWORDS = new Set(
  ("a an the and or but if then else of to in on at by for with from as is are was were be been being " +
    "it its he she his her him they them their we us our you your i my me this that these those there here " +
    "not no so do does did has have had will would can could should may might must just into over under " +
    "out up down off about than too very can't won't don't").split(" ")
);

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Rough syllable count for an English word (vowel-group heuristic, min 1). */
export function countSyllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 1;
  let count = (w.match(/[aeiouy]+/g) || []).length;
  if (w.endsWith("e")) count -= 1;
  return Math.max(1, count);
}

export interface Readability {
  words: number;
  sentences: number;
  /** Flesch–Kincaid grade level. */
  grade: number;
  /** Flesch reading ease (higher = easier). */
  ease: number;
}

const SENTENCE_END_RE = /[.!?。！？]+/g;

/** Sentence-ending runs in markdown-stripped prose. */
function countSentenceEnds(prose: string): number {
  return (prose.match(SENTENCE_END_RE) || []).length;
}

/** Readability from running totals (`sentences` is the raw count; at least 1 is assumed). */
function readabilityFrom(wordCount: number, syllables: number, sentenceEnds: number): Readability {
  const sentences = Math.max(1, sentenceEnds);
  if (wordCount === 0) return { words: 0, sentences, grade: 0, ease: 0 };
  const wps = wordCount / sentences;
  const spw = syllables / wordCount;
  return {
    words: wordCount,
    sentences,
    grade: round1(0.39 * wps + 11.8 * spw - 15.59),
    ease: round1(206.835 - 1.015 * wps - 84.6 * spw),
  };
}

export function readability(text: string): Readability {
  const prose = stripMarkdown(text);
  const words = tokenizeWords(prose);
  return readabilityFrom(
    words.length,
    words.reduce((s, w) => s + countSyllables(w), 0),
    countSentenceEnds(prose)
  );
}

/**
 * The `k` entries a full sort by count (high first), then key (`localeCompare`),
 * would put first, in that order — without sorting the whole map. A long book's
 * phrase map holds millions of entries; sorting them all was most of a freeze.
 */
function topEntries(counts: Map<string, number>, k: number, min = 1): [string, number][] {
  const top: [string, number][] = [];
  const before = (a: [string, number], b: [string, number]) => a[1] > b[1] || (a[1] === b[1] && a[0].localeCompare(b[0]) < 0);
  for (const e of counts) {
    if (e[1] < min || k <= 0) continue;
    if (top.length === k) {
      const last = top[k - 1];
      if (e[1] < last[1] || !before(e, last)) continue;
    }
    let i = top.length;
    while (i > 0 && before(e, top[i - 1])) i--;
    top.splice(i, 0, e);
    if (top.length > k) top.pop();
  }
  return top;
}

/** A word that counts toward "Most-used words" (lowercased token). */
function isFrequencyWord(w: string): boolean {
  // Single CJK graphemes are morphemes — the length gate is Latin-only.
  return !((w.length <= 2 && !CJK_TOKEN_RE.test(w)) || STOPWORDS.has(w));
}

export interface Freq {
  word: string;
  count: number;
}

/** Top non-stopword words by frequency (length > 2). */
export function wordFrequency(text: string, topN = 20): Freq[] {
  const prose = stripMarkdown(text).toLowerCase();
  const counts = new Map<string, number>();
  for (const w of tokenizeWords(prose)) {
    if (isFrequencyWord(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return topEntries(counts, topN).map(([word, count]) => ({ word, count }));
}

export interface Echo {
  phrase: string;
  count: number;
}

/** Repeated n-word phrases (default trigrams) occurring at least `min` times. */
export function findEchoes(text: string, n = 3, min = 2, topN = 15): Echo[] {
  const words = tokenizeWords(stripMarkdown(text).toLowerCase());
  const counts = new Map<string, number>();
  for (let i = 0; i + n <= words.length; i++) {
    const phrase = words.slice(i, i + n).join(" ");
    counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
  }
  return topEntries(counts, topN, min).map(([phrase, count]) => ({ phrase, count }));
}

// --- Whole manuscript, one scene at a time --------------------------------------

/** Everything Revise → Analysis shows for a manuscript. */
export interface ManuscriptAnalysis {
  /** No scene had any text at all. */
  empty: boolean;
  readability: Readability;
  frequent: Freq[];
  echoes: Echo[];
  /** Share of each paragraph class over the whole manuscript (0..1). */
  mix: Record<ParaClass, number>;
  /** Scenes with balance flags, in manuscript order. */
  flagged: { title: string; flags: string[] }[];
}

const ECHO_N = 3;

/**
 * Revise → Analysis over a whole manuscript, fed one scene at a time so the
 * caller can yield to the UI between scenes (a 1M-word book froze Obsidian for
 * ~1 s, a 3M-grapheme one ~4 s). Each scene is stripped and tokenized ONCE for
 * every analyzer. The result equals running `readability`, `wordFrequency`,
 * `findEchoes` and `compositionProfile` over the scenes joined with blank lines
 * (tests/insight.test.ts holds the two together): echoes still span a scene
 * break, as they did in the joined text. Two documented differences: tokens are
 * taken from lowercased prose for readability too, which only matters for the
 * rare letters whose lowercase form is longer (Turkish İ), and whether single
 * line breaks separate paragraphs is decided scene by scene, not once for the book.
 */
export class ManuscriptAnalyzer {
  private hasText = false;
  private words = 0;
  private syllables = 0;
  private sentenceEnds = 0;
  private readonly freq = new Map<string, number>();
  /** Syllables per distinct token: a book repeats a few thousand words millions of times. */
  private readonly syllableMemo = new Map<string, number>();
  private readonly phrases = new Map<string, number>();
  /** The last ECHO_N − 1 tokens so far, so a phrase can run across a scene break. */
  private tail: string[] = [];
  private readonly paragraphs: Record<ParaClass, number> = { dialogue: 0, interiority: 0, narration: 0 };
  private readonly flagged: { title: string; flags: string[] }[] = [];

  /** Add the next scene's body (frontmatter already removed). */
  addScene(title: string, body: string): void {
    if (body.trim()) this.hasText = true;
    const prose = stripMarkdown(body);
    const tokens = tokenizeWords(prose.toLowerCase());
    this.words += tokens.length;
    for (const w of tokens) {
      let syl = this.syllableMemo.get(w);
      if (syl === undefined) {
        syl = countSyllables(w);
        this.syllableMemo.set(w, syl);
      }
      this.syllables += syl;
      if (isFrequencyWord(w)) this.freq.set(w, (this.freq.get(w) ?? 0) + 1);
    }
    this.sentenceEnds += countSentenceEnds(prose);

    const run = this.tail.length > 0 ? this.tail.concat(tokens) : tokens;
    for (let i = 0; i + ECHO_N <= run.length; i++) {
      const phrase = run.slice(i, i + ECHO_N).join(" ");
      this.phrases.set(phrase, (this.phrases.get(phrase) ?? 0) + 1);
    }
    this.tail = run.slice(Math.max(0, run.length - (ECHO_N - 1)));

    const profile = compositionProfileOfProse(prose);
    for (const k of Object.keys(this.paragraphs) as ParaClass[]) this.paragraphs[k] += profile.counts[k];
    if (profile.flags.length > 0) this.flagged.push({ title, flags: profile.flags });
  }

  result(): ManuscriptAnalysis {
    const total = this.paragraphs.dialogue + this.paragraphs.interiority + this.paragraphs.narration;
    const share = (n: number) => (total > 0 ? n / total : 0);
    return {
      empty: !this.hasText,
      readability: readabilityFrom(this.words, this.syllables, this.sentenceEnds),
      frequent: topEntries(this.freq, 20).map(([word, count]) => ({ word, count })),
      echoes: topEntries(this.phrases, 15, 2).map(([phrase, count]) => ({ phrase, count })),
      mix: {
        dialogue: share(this.paragraphs.dialogue),
        interiority: share(this.paragraphs.interiority),
        narration: share(this.paragraphs.narration),
      },
      flagged: [...this.flagged],
    };
  }
}
