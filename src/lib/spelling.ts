/**
 * Spelling suggestions in Write's right-click menu: the text side. Pure. The
 * platform's spellchecker (src/views/spelling.ts) says WHICH word is misspelled
 * but not where it sits in the document, so the word is looked up again around
 * the click.
 */

export interface WordRange {
  from: number;
  to: number;
}

/**
 * Where `word` stands in `text` around `pos` (either end counts), or null when
 * it isn't there: a word with formatting inside it ("mis**spel**t") reads
 * differently on screen than in the file, and replacing by guess would touch
 * the wrong characters.
 */
export function wordRangeAt(text: string, pos: number, word: string): WordRange | null {
  if (!word) return null;
  let from = text.indexOf(word, Math.max(0, pos - word.length));
  while (from !== -1 && from <= pos) {
    const to = from + word.length;
    if (to >= pos && !insideLongerWord(text, from, to)) return { from, to };
    from = text.indexOf(word, from + 1);
  }
  return null;
}

const LETTER = /[\p{L}\p{M}\p{N}]/u;

/** "teh" inside "tehy" isn't the word the spellchecker meant. */
function insideLongerWord(text: string, from: number, to: number): boolean {
  return LETTER.test(text.charAt(from - 1)) || LETTER.test(text.charAt(to));
}

/**
 * A suggestion as it should land in the text. Dictionaries spell with the
 * straight apostrophe; use the curly one where the writer does (the word has
 * one already, or smart quotes are on).
 */
export function fitSuggestion(suggestion: string, word: string, smartQuotes: boolean): string {
  return smartQuotes || word.includes("’") ? suggestion.replace(/'/g, "’") : suggestion;
}
