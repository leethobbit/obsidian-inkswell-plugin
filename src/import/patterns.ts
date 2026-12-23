/**
 * Pattern tables for the manuscript importer's splitter (plan §6.3, §6.5). PURE.
 *
 * Everything here matches ONE line of text: the splitter (`split.ts`) decides
 * where a match counts (word limits, sequences, alignment). Both readers share
 * these rules, so a `.docx` and a Markdown file split the same way.
 *
 * Matching is case-insensitive on NFC text with whitespace collapsed
 * (`normalizeLine`). No regex lookbehind anywhere: it doesn't parse on
 * iOS < 16.4 (tests/ios-regex-compat.test.ts). Words that are written into the
 * vault (titles) come from the source text, never from these tables.
 */

/** NFC, zero-width characters removed, whitespace (incl. NBSP) collapsed, trimmed. */
export function normalizeLine(text: string): string {
  // NFC and zero-width removal only matter outside ASCII (a cheap test: this
  // runs on every paragraph of a 1M-word manuscript).
  const t = NON_ASCII.test(text) ? text.normalize("NFC").replace(ZERO_WIDTH, "") : text;
  return t.replace(/\s+/g, " ").trim();
}

const NON_ASCII = /[\u0080-\uffff]/;
const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;

// ---------------------------------------------------------------------------
// Numbers: digits, Roman numerals, English number words, CJK numerals

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const TEENS = [
  "ten", "eleven", "twelve", "thirteen", "fourteen",
  "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ORD_ONES = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"];
const ORD_TEENS = [
  "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth",
  "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth",
];
const ORD_TENS = [
  "", "", "twentieth", "thirtieth", "fortieth", "fiftieth",
  "sixtieth", "seventieth", "eightieth", "ninetieth",
];

/** "one" … "ninety-nine" (hyphen, space or nothing between tens and ones) → value. */
const CARDINALS = new Map<string, number>();
/** "first" … "ninety-ninth" → value (used after "the": "Chapter the First"). */
const ORDINALS = new Map<string, number>();
(function buildNumberWords() {
  for (let n = 1; n <= 9; n++) CARDINALS.set(ONES[n], n);
  TEENS.forEach((w, i) => CARDINALS.set(w, 10 + i));
  for (let n = 1; n <= 9; n++) ORDINALS.set(ORD_ONES[n], n);
  ORD_TEENS.forEach((w, i) => ORDINALS.set(w, 10 + i));
  for (let t = 2; t <= 9; t++) {
    const tens = [TENS[t]];
    if (t === 4) tens.push("fourty"); // common misspelling
    for (const word of tens) {
      CARDINALS.set(word, t * 10);
      for (let o = 1; o <= 9; o++) {
        for (const joint of ["-", " ", ""]) {
          CARDINALS.set(word + joint + ONES[o], t * 10 + o);
          ORDINALS.set(word + joint + ORD_ONES[o], t * 10 + o);
        }
      }
    }
    ORDINALS.set(ORD_TENS[t], t * 10);
  }
})();

const ROMAN_RE = /^m{0,4}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i;
const ROMAN_VALUES: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };

/** A valid Roman numeral (I … MMMMCMXCIX, either case) → value, else null. */
export function parseRoman(token: string): number | null {
  if (!token || !ROMAN_RE.test(token)) return null;
  const s = token.toLowerCase();
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN_VALUES[s[i]];
    const next = i + 1 < s.length ? ROMAN_VALUES[s[i + 1]] : 0;
    total += v < next ? -v : v;
  }
  return total;
}

/** English number words, one–ninety-nine ("Twenty-One", "twenty one"), else null. */
export function parseNumberWord(phrase: string): number | null {
  return CARDINALS.get(phrase.toLowerCase().replace(/\s+/g, " ").trim()) ?? null;
}

const CJK_DIGITS: Record<string, number> = {
  〇: 0, 零: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const CJK_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
const CJK_NUMERAL_SRC = "[0-9０-９〇零一二两兩三四五六七八九十百千]+";

/** Digits (ASCII or full-width) or CJK numerals ("十二", "一百零五") → value, else null. */
export function parseCjkNumber(token: string): number | null {
  if (!token) return null;
  const ascii = fullWidthToAscii(token);
  if (/^\d+$/.test(ascii)) return parseInt(ascii, 10);
  let total = 0;
  let digit = -1;
  for (const ch of token) {
    if (ch in CJK_DIGITS) {
      digit = CJK_DIGITS[ch];
    } else if (ch in CJK_UNITS) {
      total += (digit < 0 ? 1 : digit) * CJK_UNITS[ch];
      digit = -1;
    } else {
      return null;
    }
  }
  return total + (digit < 0 ? 0 : digit);
}

function fullWidthToAscii(s: string): string {
  return s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

interface NumberToken {
  value: number;
  /** Characters consumed from the start of the input. */
  length: number;
}

const DIGITS_RE = /^[0-9０-９]+/;
const LETTERS_RE = /^\p{L}+/u;
/** Up to two letter-words joined by a space or hyphen, for "twenty-one" / "the first". */
const WORD_PAIR_RE = /^(\p{L}+)(?:([\s-]+)(\p{L}+))?/u;

/**
 * A number at the very start of `s`: digits, a Roman numeral, an English
 * number word ("Twenty-One"), or "the" + an ordinal ("the First"). The token
 * must end at a non-letter (so "Ix" in "Ixion" is not a numeral).
 */
function numberAt(s: string): NumberToken | null {
  const digits = DIGITS_RE.exec(s);
  if (digits) {
    if (LETTERS_RE.test(s.slice(digits[0].length))) return null; // "1a"
    return { value: parseInt(fullWidthToAscii(digits[0]), 10), length: digits[0].length };
  }
  const the = /^the\s+/i.exec(s);
  if (the) {
    const rest = s.slice(the[0].length);
    const ord = wordNumberAt(rest, ORDINALS);
    return ord ? { value: ord.value, length: the[0].length + ord.length } : null;
  }
  const word = wordNumberAt(s, CARDINALS);
  if (word) return word;
  const letters = LETTERS_RE.exec(s);
  if (letters) {
    const roman = parseRoman(letters[0]);
    if (roman !== null) return { value: roman, length: letters[0].length };
  }
  return null;
}

function wordNumberAt(s: string, table: Map<string, number>): NumberToken | null {
  const m = WORD_PAIR_RE.exec(s);
  if (!m) return null;
  if (m[3] !== undefined) {
    const pair = table.get(`${m[1]}${m[2].includes("-") ? "-" : " "}${m[3]}`.toLowerCase());
    if (pair !== undefined) return { value: pair, length: m[0].length };
  }
  const single = table.get(m[1].toLowerCase());
  return single !== undefined ? { value: single, length: m[1].length } : null;
}

// ---------------------------------------------------------------------------
// Chapter, part and back-matter tables (plan §6.5)

/** "Chapter N" and its translations: a number must follow. Longest first. */
export const CHAPTER_WORDS = [
  "chapter", "kapitel", "chapitre", "capítulo", "capitulo", "capitolo",
  "hoofdstuk", "rozdział", "rozdzial", "глава", "ch.", "ch",
];
/** Units that may stand without a number ("Prologue", "Interlude 2"). */
export const SPECIAL_CHAPTER_WORDS = [
  "prologue", "prolog", "prólogo", "prologo", "proloog", "пролог",
  "epilogue", "epilog", "épilogue", "epílogo", "epilogo", "epiloog", "эпилог",
  "interlude", "intermission", "afterword",
];
/** "Part N" and its translations: a number must follow. */
export const PART_WORDS = [
  "part", "book", "volume", "vol.", "act", "teil", "partie", "parte", "livre", "buch",
];
/** Back-matter titles (plan §6.4): chapters after the last chapter matching these default to Skip. */
export const BACK_MATTER_TITLES = [
  "acknowledgments", "acknowledgements", "acknowledgment", "acknowledgement",
  "about the author", "about the authors", "also by", "books by", "other books by",
  "newsletter", "danksagung", "remerciements", "agradecimientos", "ringraziamenti",
  "dankwoord", "podziękowania",
];
/** Table-of-contents headings. */
export const CONTENTS_TITLES = [
  "contents", "table of contents", "toc", "inhalt", "inhaltsverzeichnis",
  "table des matières", "sommaire", "índice", "indice", "inhoud", "spis treści",
  "содержание", "оглавление", "目次", "目录", "目錄", "차례", "목차",
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const alternation = (words: string[]) =>
  [...words].sort((a, b) => b.length - a.length).map(escapeRe).join("|");

/**
 * The keyword, then a boundary: whitespace, a digit, a separator or the end.
 * (`\b` is ASCII-only in JS, so "Глава" needs this explicit lookahead.)
 */
const keywordRe = (words: string[]) =>
  new RegExp(`^(${alternation(words)})(?=[\\s\\d０-９.:：–—-]|$)\\s*`, "iu");

const CHAPTER_RE = keywordRe(CHAPTER_WORDS);
const SPECIAL_RE = keywordRe(SPECIAL_CHAPTER_WORDS);
const PART_RE = keywordRe(PART_WORDS);
const CJK_CHAPTER_RE = new RegExp(`^第\\s*(${CJK_NUMERAL_SRC})\\s*[章話话回]\\s*(.*)$`, "u");
const KO_CHAPTER_RE = /^제\s*([0-9０-９]+)\s*장\s*(.*)$/u;
const CJK_PART_RE = new RegExp(`^第\\s*(${CJK_NUMERAL_SRC})\\s*[部巻卷]\\s*(.*)$`, "u");
const SEPARATOR_RE = /^\s*[:：.．–—-]+\s*/;
const CJK_TITLE_LEAD = /^[\s:：.．、–—-]+/; // \s covers the ideographic space

export interface ChapterLine {
  /** `numbered`: "Chapter N" (and translations, CJK forms); `special`: Prologue, Epilogue, Interlude, … */
  kind: "numbered" | "special";
  number?: number;
  /** What follows the label ("Salt" in "Chapter 1: Salt"); "" when nothing does. */
  title: string;
  /** A CJK form (第N章 / 제N장): length limits count characters, not words. */
  cjk: boolean;
}

/** What follows a number: nothing, a separator + title, or whitespace + title. Null when glued on. */
function tailAfterNumber(after: string): string | null {
  if (!after) return "";
  const sep = SEPARATOR_RE.exec(after);
  if (sep) return after.slice(sep[0].length).trim();
  if (/^\s/.test(after)) return after.trim();
  return null;
}

/**
 * A chapter line (plan §6.5): `Chapter 7`, `CHAPTER SEVEN: The Storm`, `Ch. 3 – Rain`,
 * `Chapter the First`, `Kapitel 2`, `第十二章 出会い`, `제3장`, `Prologue`,
 * `Epilogue: After`, `Interlude 2`. The caller applies the length limit and
 * the sequence rule; this only reads the line. Null when it isn't one.
 */
export function matchChapterLine(text: string): ChapterLine | null {
  const t = normalizeLine(text);
  if (!t) return null;

  const cjk = CJK_CHAPTER_RE.exec(t) ?? KO_CHAPTER_RE.exec(t);
  if (cjk) {
    const n = parseCjkNumber(cjk[1]);
    if (n === null) return null;
    return { kind: "numbered", number: n, title: cjk[2].replace(CJK_TITLE_LEAD, "").trim(), cjk: true };
  }

  const chapter = CHAPTER_RE.exec(t);
  if (chapter) {
    const rest = t.slice(chapter[0].length);
    const num = numberAt(rest);
    if (!num) return null;
    const title = tailAfterNumber(rest.slice(num.length));
    return title === null ? null : { kind: "numbered", number: num.value, title, cjk: false };
  }

  const special = SPECIAL_RE.exec(t);
  if (special) {
    const rest = t.slice(special[0].length);
    const num = numberAt(rest);
    if (num) {
      const title = tailAfterNumber(rest.slice(num.length));
      if (title !== null) return { kind: "special", number: num.value, title, cjk: false };
    }
    // Without a number: the word alone, or a separator + title. "Prologue to
    // a disaster" is prose.
    if (!rest) return { kind: "special", title: "", cjk: false };
    const sep = SEPARATOR_RE.exec(t.slice(special[1].length));
    if (sep) return { kind: "special", title: t.slice(special[1].length + sep[0].length).trim(), cjk: false };
  }
  return null;
}

export interface PartLine {
  number: number;
  title: string;
  cjk: boolean;
}

/** A part line (plan §6.5): `Part One`, `BOOK II: The Return`, `Volume 3`, `Act I`, `Teil 2`, `第一部`. */
export function matchPartLine(text: string): PartLine | null {
  const t = normalizeLine(text);
  if (!t) return null;
  const cjk = CJK_PART_RE.exec(t);
  if (cjk) {
    const n = parseCjkNumber(cjk[1]);
    return n === null ? null : { number: n, title: cjk[2].replace(CJK_TITLE_LEAD, "").trim(), cjk: true };
  }
  const part = PART_RE.exec(t);
  if (!part) return null;
  const rest = t.slice(part[0].length);
  const num = numberAt(rest);
  if (!num) return null;
  const title = tailAfterNumber(rest.slice(num.length));
  return title === null ? null : { number: num.value, title, cjk: false };
}

/**
 * A bare chapter numeral: `7`, `VII`, `Seven`, `七` (a trailing period is
 * allowed). The splitter only counts one when it's centered, bold or right
 * after a page break (plan §6.2).
 */
export function matchBareNumber(text: string): number | null {
  const t = normalizeLine(text).replace(/\.$/, "");
  if (!t) return null;
  if (/^[0-9０-９]{1,4}$/.test(t)) return parseInt(fullWidthToAscii(t), 10);
  const roman = parseRoman(t);
  if (roman !== null) return roman;
  const word = parseNumberWord(t);
  if (word !== null) return word;
  if (new RegExp(`^${CJK_NUMERAL_SRC}$`, "u").test(t)) return parseCjkNumber(t);
  return null;
}

const BACK_MATTER_RE = new RegExp(`^(${alternation(BACK_MATTER_TITLES)})(?=[\\s:.,!–—-]|$)`, "iu");
const NEWSLETTER_RE = /\bnewsletter\b/i;

/** A back-matter title (Acknowledgments, About the Author, Also by…, a newsletter plug). */
export function isBackMatterTitle(text: string): boolean {
  const t = normalizeLine(text);
  return BACK_MATTER_RE.test(t) || NEWSLETTER_RE.test(t);
}

const CONTENTS_RE = new RegExp(`^(${alternation(CONTENTS_TITLES)})[:.]?$`, "iu");

/** A table-of-contents heading ("Contents", "Table of Contents", "目次"). */
export function isContentsTitle(text: string): boolean {
  return CONTENTS_RE.test(normalizeLine(text));
}

const COPYRIGHT_RE = /©|\(c\)\s*\d{4}|\bcopyright\b|all rights reserved|\bisbn\b|first published|work of fiction/i;

/** Copyright-page text (plan §6.4): ©, "copyright", "all rights reserved", ISBN, … */
export function looksLikeCopyright(text: string): boolean {
  return COPYRIGHT_RE.test(text);
}

/** A table-of-contents entry: the line ends in a page number (after dot leaders, a tab or a space). */
export function looksLikeTocLine(text: string): boolean {
  return /\d\s*$/.test(text.trim());
}

// ---------------------------------------------------------------------------
// Scene breaks (plan §6.3)

const INVISIBLE = /[\s\u200b-\u200d\u2060\ufeff]/g;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** Dialogue quotes: `"…"` on its own is a speechless reply, not a break. */
const QUOTE_CHARS = /["'“”‘’«»„‚‹›「」『』〝〞＂]/;
/** Sentence punctuation alone ("…", "?!") is prose, not a break. */
const SPEECHLESS = /^[.?!…,;:¿¡‽。？！、]+$/;
const ORNAMENT_LETTER = /^[oOxX0]$/;
const MIRROR: Record<string, string> = {
  "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<", "/": "\\", "\\": "/",
};

/** Longest break text, in non-space characters (plan §6.3). */
export const MAX_BREAK_CHARS = 12;

/**
 * A scene-break paragraph's text (plan §6.3): after removing whitespace and
 * NBSP, at most 12 characters with no letters or digits (`***`, `* * *`, `#`,
 * `§`, `~`, `❦`, `⁂`, `◆ ◆ ◆`, `—`, `+++`), or a fanfic letter ornament: only
 * o/O/0/x/X, alone or mixed with symbols, in a symmetric run of 3+ (`oOo`,
 * `xXx`, `-x-`, `~o~`, `0o0`). Never an ordinary word ("Oh", "Ox", "XOXO").
 * Quotes and sentence punctuation alone (`"…"`, `?!`) are prose.
 */
export function isBreakText(text: string): boolean {
  if (!fewVisibleChars(text)) return false;
  const s = text.replace(INVISIBLE, "");
  if (!s) return false;
  const chars = Array.from(s);
  if (chars.length > MAX_BREAK_CHARS) return false;
  if (QUOTE_CHARS.test(s) || SPEECHLESS.test(s)) return false;
  if (!LETTER_OR_DIGIT.test(s)) return true;
  return isLetterOrnament(chars);
}

/**
 * Fast reject for prose paragraphs: false once there are clearly more than
 * `MAX_BREAK_CHARS` visible characters (UTF-16 units, so ×2 for surrogate
 * pairs). Exact counting happens after, on the few short paragraphs left.
 */
function fewVisibleChars(text: string): boolean {
  let visible = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const space = c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || (c >= 0x2000 && c <= 0x200d) ||
      c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x2060 || c === 0x3000 || c === 0xfeff;
    if (!space && ++visible > MAX_BREAK_CHARS * 2) return false;
  }
  return true;
}

function isLetterOrnament(chars: string[]): boolean {
  if (chars.length < 3) return false;
  let letters = 0;
  for (const c of chars) {
    if (ORNAMENT_LETTER.test(c)) letters++;
    else if (LETTER_OR_DIGIT.test(c)) return false;
  }
  if (letters === 0) return false;
  const fold = chars.map((c) => (c === "0" ? "o" : c.toLowerCase()));
  for (let i = 0, j = fold.length - 1; i < j; i++, j--) {
    if (fold[i] !== (MIRROR[fold[j]] ?? fold[j])) return false;
  }
  return true;
}
