import { describe, expect, it } from "vitest";
import {
  isBackMatterTitle,
  isBreakText,
  isContentsTitle,
  looksLikeCopyright,
  looksLikeTocLine,
  matchBareNumber,
  matchChapterLine,
  matchPartLine,
  normalizeLine,
  parseCjkNumber,
  parseNumberWord,
  parseRoman,
} from "../src/import/patterns";

describe("numbers", () => {
  it.each([
    ["I", 1], ["iv", 4], ["IX", 9], ["XIV", 14], ["XL", 40], ["xcix", 99], ["MCMLXXXIV", 1984],
  ])("Roman %s = %i", (s, n) => expect(parseRoman(s)).toBe(n));

  it.each(["", "IIII", "VX", "IC", "Ixion", "civil", "Mid"])("%s is not a Roman numeral", (s) => {
    expect(parseRoman(s)).toBeNull();
  });

  it.each([
    ["one", 1], ["Seven", 7], ["TWELVE", 12], ["twenty", 20], ["twenty-one", 21],
    ["Twenty One", 21], ["ninety-nine", 99], ["fourty-two", 42],
  ])("number word %s = %i", (s, n) => expect(parseNumberWord(s)).toBe(n));

  it.each(["zero", "hundred", "one hundred", "oneself"])("%s is not a number word (1–99)", (s) => {
    expect(parseNumberWord(s)).toBeNull();
  });

  it.each([
    ["12", 12], ["１２", 12], ["一", 1], ["十", 10], ["十二", 12], ["二十", 20], ["二十一", 21],
    ["一百零五", 105], ["两", 2],
  ])("CJK number %s = %i", (s, n) => expect(parseCjkNumber(s)).toBe(n));
});

describe("matchChapterLine (plan §6.5)", () => {
  it.each([
    ["Chapter 1", 1, ""],
    ["Chapter 1: Salt", 1, "Salt"],
    ["CHAPTER ONE", 1, ""],
    ["Chapter Twenty-One: The Fall", 21, "The Fall"],
    ["Chapter One - The Storm", 1, "The Storm"],
    ["Chapter 12 — Ashes", 12, "Ashes"],
    ["Chapter VII", 7, ""],
    ["Chapter the First", 1, ""],
    ["Chapter the Twenty-Second: Home", 22, "Home"],
    ["Ch. 3", 3, ""],
    ["Ch 4 Rain", 4, "Rain"],
    ["chapter 9.", 9, ""],
    ["Kapitel 2", 2, ""],
    ["Chapitre 3 : La pluie", 3, "La pluie"],
    ["Capítulo 4", 4, ""],
    ["Capitolo 5", 5, ""],
    ["Hoofdstuk 6", 6, ""],
    ["Rozdział 7", 7, ""],
    ["Глава 8", 8, ""],
    ["ГЛАВА 9: Снег", 9, "Снег"],
  ])("%s → chapter %i", (text, n, title) => {
    expect(matchChapterLine(text)).toEqual({ kind: "numbered", number: n, title, cjk: false });
  });

  it.each([
    ["第一章", 1, ""],
    ["第十二章 出会い", 12, "出会い"],
    ["第3話「始まり」", 3, "「始まり」"],
    ["第105回", 105, ""],
    ["第２章：雨", 2, "雨"],
    ["제3장", 3, ""],
    ["제 12 장 바다", 12, "바다"],
  ])("CJK %s → chapter %i", (text, n, title) => {
    expect(matchChapterLine(text)).toEqual({ kind: "numbered", number: n, title, cjk: true });
  });

  it.each([
    ["Prologue", undefined, ""],
    ["PROLOGUE", undefined, ""],
    ["Epilogue: After", undefined, "After"],
    ["Interlude 2", 2, ""],
    ["Intermission", undefined, ""],
    ["Afterword.", undefined, ""],
    ["Prólogo", undefined, ""],
    ["Épilogue", undefined, ""],
  ])("special %s", (text, n, title) => {
    const m = matchChapterLine(text);
    expect(m?.kind).toBe("special");
    expect(m?.number).toBe(n);
    expect(m?.title).toBe(title);
  });

  it.each([
    "Chapter and verse were all she had.",
    "Chapters",
    "Chapterhouse",
    "Chapter",
    "Chapter 1a",
    "Chocolate",
    "Prologue to a disaster",
    "The chapter 3 notes",
    "Chapter Xavier",
    "",
  ])("%s is not a chapter line", (text) => {
    expect(matchChapterLine(text)).toBeNull();
  });
});

describe("matchPartLine", () => {
  it.each([
    ["Part One", 1, ""],
    ["PART II: The Return", 2, "The Return"],
    ["Book 3", 3, ""],
    ["Volume I", 1, ""],
    ["Act III", 3, ""],
    ["Teil 2", 2, ""],
    ["Partie 1", 1, ""],
    ["Parte 4", 4, ""],
    ["Livre II", 2, ""],
    ["Buch 1", 1, ""],
  ])("%s → part %i", (text, n, title) => {
    expect(matchPartLine(text)).toEqual({ number: n, title, cjk: false });
  });

  it.each([["第一部", 1], ["第2巻", 2], ["第三卷 終わり", 3]])("CJK %s → part %i", (text, n) => {
    expect(matchPartLine(text)?.number).toBe(n);
    expect(matchPartLine(text)?.cjk).toBe(true);
  });

  it.each(["Part of me wanted to stay.", "Book of Shadows", "Act now", "Parts", "Volume"])(
    "%s is not a part line",
    (text) => expect(matchPartLine(text)).toBeNull()
  );
});

describe("matchBareNumber", () => {
  it.each([["7", 7], ["VII", 7], ["Seven", 7], ["12.", 12], ["七", 7], ["  3  ", 3]])("%s → %i", (t, n) => {
    expect(matchBareNumber(t)).toBe(n);
  });
  it.each(["Seven days", "7 dwarfs", "", "The end"])("%s isn't a bare numeral", (t) => {
    expect(matchBareNumber(t)).toBeNull();
  });
});

describe("isBreakText (plan §6.3)", () => {
  it.each([
    "***", "* * *", "#", "§", "~", "❦", "⁂", "◆ ◆ ◆", "—", "+++", "~~~", "- - -", "###",
    "*\u00a0*\u00a0*", "\u00a0#\u00a0", "············",
    // fanfic letter ornaments
    "oOo", "xXx", "-x-", "~o~", "0o0", "OOO", "xxx", "o-o-o", "(o)", "~*~o~*~",
  ])("%j is a scene break", (t) => expect(isBreakText(t)).toBe(true));

  it.each([
    "", "   ", "\u00a0",
    "Oh", "Ox", "No", "XOXO", "xx", "Oxford", "ok", "x", "O.",
    "1", "1.", "2026",
    // speechless prose and dialogue
    "…", "...", "?", "?!", "!", "\"…\"", "“…”", "'?'", "「…」",
    // too long (13 non-space characters)
    "*************", "* * * * * * * * * * * * *",
  ])("%j is not a scene break", (t) => expect(isBreakText(t)).toBe(false));
});

describe("front/back-matter tables", () => {
  it.each(["Acknowledgments", "ACKNOWLEDGEMENTS", "About the Author", "Also by Jane Roe", "Books by Jane Roe", "Sign up for my newsletter!", "Danksagung", "Remerciements"])(
    "%s is back matter",
    (t) => expect(isBackMatterTitle(t)).toBe(true)
  );
  it.each(["Epilogue", "Afterword", "Author's Note", "About Time", "Chapter 9"])("%s is not back matter", (t) =>
    expect(isBackMatterTitle(t)).toBe(false)
  );
  it.each(["Contents", "Table of Contents", "CONTENTS:", "Inhaltsverzeichnis", "Table des matières", "目次"])(
    "%s is a contents title",
    (t) => expect(isContentsTitle(t)).toBe(true)
  );
  it("copyright and TOC lines", () => {
    expect(looksLikeCopyright("Copyright © 2026 Jane Roe")).toBe(true);
    expect(looksLikeCopyright("ISBN 978-0-00-000000-0")).toBe(true);
    expect(looksLikeCopyright("This is a work of fiction.")).toBe(true);
    expect(looksLikeCopyright("All rights reserved.")).toBe(true);
    expect(looksLikeCopyright("She wrote her name on the wall.")).toBe(false);
    expect(looksLikeTocLine("Chapter 1: Salt ........ 5")).toBe(true);
    expect(looksLikeTocLine("Salt\t12")).toBe(true);
    expect(looksLikeTocLine("Salt")).toBe(false);
  });
  it("normalizeLine collapses whitespace, NBSP and zero-width characters, NFC", () => {
    expect(normalizeLine("  Chapter\u00a0 1\u200b:\tSalt ")).toBe("Chapter 1: Salt");
    expect(normalizeLine("Capi\u0301tulo")).toBe("Capítulo");
  });
});
