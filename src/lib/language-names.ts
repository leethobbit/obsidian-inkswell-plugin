/**
 * Languages by name, for picking the language a book is written in. PURE: the
 * names come from the platform (`Intl.DisplayNames`), so nothing here needs
 * translating.
 */

/** Common book languages (BCP 47). Any other code can be typed in the book's frontmatter. */
export const BOOK_LANGUAGES: readonly string[] = [
  "af", "ar", "bg", "bn", "ca", "cs", "cy", "da", "de", "el", "en", "en-GB", "en-US", "eo", "es", "et", "eu", "fa",
  "fi", "fil", "fr", "fr-CA", "ga", "gl", "he", "hi", "hr", "hu", "hy", "id", "is", "it", "ja", "ka", "ko", "la",
  "lt", "lv", "mk", "ms", "nb", "nl", "nn", "pl", "pt", "pt-BR", "pt-PT", "ro", "ru", "sk", "sl", "sq", "sr", "sv",
  "sw", "ta", "th", "tr", "uk", "ur", "vi", "zh-Hans", "zh-Hant",
];

/** `code` in the language of `locale` ("pt-BR" → "Brazilian Portuguese"); the code itself when unknown. */
export function languageName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale, "en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The list for a dropdown, sorted by name. `current` joins it when it isn't in there. */
export function languageChoices(locale: string, current?: string): { code: string; name: string }[] {
  const codes = current && !BOOK_LANGUAGES.includes(current) ? [...BOOK_LANGUAGES, current] : BOOK_LANGUAGES;
  return codes
    .map((code) => ({ code, name: languageName(code, locale) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}
