/**
 * The import dialog's file step (import-source.ts): which reader a picked
 * file needs, its text decoding, and that every way a pick can fail comes
 * back as a worded problem, never a throw (plan §8.2 "clear errors").
 */
import { describe, expect, it } from "vitest";
import {
  MANUSCRIPT_NOTE_BYTES,
  SOURCE_PROBLEM_KEYS,
  decodeText,
  extensionOf,
  offersBookImport,
  readSource,
  sourceKindOf,
  titleFromFileName,
  tooLarge,
} from "../src/import/import-source";
import { MAX_IMPORT_BYTES } from "../src/import/zip-read";
import { en } from "../src/i18n/locales/en";
import { docxFixture, nodeInflate, plain, rawZip, styled, STYLES_EN } from "./helpers/docx-fixture";

const enc = new TextEncoder();
const deps = { inflate: nodeInflate, canInflate: true };

function ole(stream: string): Uint8Array {
  const b = new Uint8Array(2048);
  b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  for (let i = 0; i < stream.length; i++) b[1024 + 2 * i] = stream.charCodeAt(i);
  return b;
}

describe("sourceKindOf: the reader a picked file needs", () => {
  it("reads .docx as Word and .md/.markdown/.txt as Markdown, any case", () => {
    expect(sourceKindOf("Book.docx")).toBe("docx");
    expect(sourceKindOf("BOOK.DOCX")).toBe("docx");
    expect(sourceKindOf("draft.md")).toBe("md");
    expect(sourceKindOf("draft.Markdown")).toBe("md");
    expect(sourceKindOf("notes.TXT")).toBe("md");
  });

  it("gives older word-processor formats their own advice, and refuses the rest", () => {
    for (const name of ["a.doc", "a.dot", "a.pages", "a.odt", "a.rtf", "a.wps"]) expect(sourceKindOf(name)).toBe("legacy-word");
    for (const name of ["a.pdf", "a.epub", "a.docx.zip", "README", "a."]) expect(sourceKindOf(name)).toBe("other");
  });

  it("extensionOf takes only the last extension, and none from a folder name", () => {
    expect(extensionOf("my.book.docx")).toBe("docx");
    expect(extensionOf("folder.v2/README")).toBe("");
    expect(extensionOf("")).toBe("");
  });
});

describe("titleFromFileName", () => {
  it("drops the folder and the extension, and turns underscores into spaces", () => {
    expect(titleFromFileName("C:\\Users\\me\\The_Glass_Harbor.docx")).toBe("The Glass Harbor");
    expect(titleFromFileName("drafts/My Book v2.final.md")).toBe("My Book v2.final");
  });

  it("keeps a dot-file's whole name (it has no title part before the dot)", () => {
    expect(titleFromFileName(".hidden")).toBe(".hidden");
  });
});

describe("decodeText", () => {
  it("reads UTF-8 and drops its byte-order mark", () => {
    expect(decodeText(enc.encode("Café"))).toBe("Café");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode("Hi")]))).toBe("Hi");
  });

  it("reads UTF-16 by its byte-order mark, both byte orders", () => {
    const le = new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0xe9, 0x00]);
    const be = new Uint8Array([0xfe, 0xff, 0x00, 0x48, 0x00, 0xe9]);
    expect(decodeText(le)).toBe("Hé");
    expect(decodeText(be)).toBe("Hé");
  });

  it("never throws on invalid bytes", () => {
    expect(decodeText(new Uint8Array([0x41, 0xff, 0x42]))).toBe("A\ufffdB");
  });
});

describe("tooLarge: refused before the bytes are loaded (D11)", () => {
  it("allows exactly the limit and refuses a byte more", () => {
    expect(tooLarge(MAX_IMPORT_BYTES)).toBe(false);
    expect(tooLarge(MAX_IMPORT_BYTES + 1)).toBe(true);
  });
});

describe("readSource: a ReadResult or a worded problem, never a throw", () => {
  it("reads a Markdown file", async () => {
    const res = await readSource("book.md", enc.encode("# Chapter 1\n\nIt began.\n"), deps);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.kind).toBe("md");
    expect(res.read.from).toBe("md");
    expect(res.read.paras.some((p) => p.runs.some((r) => "text" in r && r.text === "It began."))).toBe(true);
  });

  it("reads a UTF-16 text file (Windows Notepad's 'Unicode')", async () => {
    const text = "Chapter 1\n\nIt began.\n";
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) bytes[2 + 2 * i] = text.charCodeAt(i);
    const res = await readSource("book.txt", bytes, deps);
    expect(res.ok && res.read.paras.filter((p) => !p.empty).length).toBe(2);
  });

  it("reads a .docx", async () => {
    const bytes = await docxFixture({ body: styled("Heading1", "Chapter 1") + plain("It began."), styles: STYLES_EN });
    const res = await readSource("book.docx", bytes, deps);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.kind).toBe("docx");
  });

  it("refuses by name before looking at the bytes", async () => {
    const bytes = await docxFixture({ body: plain("Real Word content.") });
    expect(await readSource("book.doc", bytes, deps)).toEqual({ ok: false, problem: "legacy-word" });
    expect(await readSource("book.pdf", bytes, deps)).toEqual({ ok: false, problem: "other" });
  });

  it("an empty file, or one with only blank lines, is 'empty'", async () => {
    expect(await readSource("a.md", new Uint8Array(0), deps)).toEqual({ ok: false, problem: "empty" });
    expect(await readSource("a.txt", enc.encode("\n\n   \n"), deps)).toEqual({ ok: false, problem: "empty" });
    const blank = await docxFixture({ body: plain("") + plain("  ") });
    expect(await readSource("a.docx", blank, deps)).toEqual({ ok: false, problem: "empty" });
  });

  it("a .docx on a device with no inflate is 'no-inflate' (Markdown still reads)", async () => {
    const bytes = await docxFixture({ body: plain("Text."), compress: true });
    expect(await readSource("a.docx", bytes, { ...deps, canInflate: false })).toEqual({ ok: false, problem: "no-inflate" });
    expect((await readSource("a.md", enc.encode("Text."), { ...deps, canInflate: false })).ok).toBe(true);
  });

  it("passes the reader's own error codes through: not a zip, encrypted, zip64, no document", async () => {
    expect(await readSource("a.docx", enc.encode("plain text, renamed"), deps)).toEqual({ ok: false, problem: "not-zip" });
    expect(await readSource("a.docx", ole("EncryptedPackage"), deps)).toEqual({ ok: false, problem: "encrypted" });
    const z64 = rawZip([{ name: "a", data: enc.encode("abc"), method: 0 }], { eocdCount: 0xffff });
    expect(await readSource("a.docx", z64, deps)).toEqual({ ok: false, problem: "zip64" });
    expect(await readSource("a.docx", await docxFixture({ noDocument: true }), deps)).toEqual({ ok: false, problem: "no-document" });
  });

  it("an unexpected throw from the reader is 'corrupt', not an exception", async () => {
    const bytes = await docxFixture({ body: plain("Text."), compress: true });
    const broken = { inflate: () => Promise.reject(new Error("boom")), canInflate: true };
    const res = await readSource("a.docx", bytes, broken);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.problem).toBe("corrupt");
  });

  it("every problem has an English message", () => {
    for (const key of Object.values(SOURCE_PROBLEM_KEYS)) expect(en[key]).toBeTruthy();
  });
});

describe("offersBookImport (a file already in the vault)", () => {
  it("any Word or text file; a Markdown note only when it's manuscript-sized; nothing the reader refuses", () => {
    expect(offersBookImport("Draft.docx", 900)).toBe(true);
    expect(offersBookImport("Draft.txt", 10)).toBe(true);
    expect(offersBookImport("Draft.markdown", 10)).toBe(true);
    expect(offersBookImport("Draft.md", MANUSCRIPT_NOTE_BYTES)).toBe(true);
    expect(offersBookImport("Draft.md", MANUSCRIPT_NOTE_BYTES - 1)).toBe(false);
    for (const name of ["Old.doc", "Scan.pdf", "map.png", "Board.canvas"]) expect(offersBookImport(name, 90_000)).toBe(false);
  });
});
