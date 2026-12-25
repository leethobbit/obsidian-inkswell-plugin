/**
 * The import dialog's first step: which reader a picked file needs, reading
 * it, and the message for each way that can fail. PURE (the inflate is
 * injected), so the same code serves the file picker and a vault file
 * (`readBinary`, the file menu).
 *
 * D1: only the bytes the caller already took out of the file are read here;
 * the file itself is never touched.
 */
import type { MessageKey } from "../i18n";
import { readDocx } from "./docx-read";
import { readMarkdown } from "./md-read";
import { ImportReadError, type Inflate, type ReadErrorCode, type ReadResult } from "./types";
import { MAX_IMPORT_BYTES } from "./zip-read";

/** What the dialog can read; `.txt` is read as Markdown (plan §2). */
export type SourceKind = "docx" | "md";

/** Formats people pick that v1 can't read, each with its own advice. */
export type UnsupportedKind = "legacy-word" | "other";

/** The picker's `accept`: extensions plus MIME types (Android pickers honour those better). */
export const IMPORT_ACCEPT = [
  ".docx",
  ".md",
  ".markdown",
  ".txt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/markdown",
  "text/plain",
].join(",");

const EXTENSION = /\.([^./\\]+)$/;

/** The lower-case extension of a file name, without the dot ("" when none). */
export function extensionOf(name: string): string {
  return EXTENSION.exec(name)?.[1]?.toLowerCase() ?? "";
}

/**
 * The reader a file needs, judged by its extension (pickers don't always
 * honour `accept`, so the choice is made again here). `.doc`, `.pages`,
 * `.odt` and `.rtf` get "save it as .docx" advice; anything else is refused.
 */
export function sourceKindOf(name: string): SourceKind | UnsupportedKind {
  switch (extensionOf(name)) {
    case "docx":
      return "docx";
    case "md":
    case "markdown":
    case "txt":
      return "md";
    case "doc":
    case "dot":
    case "pages":
    case "odt":
    case "rtf":
    case "wps":
      return "legacy-word";
    default:
      return "other";
  }
}

/**
 * A Markdown note at least this long may be a manuscript (about 3,500 English
 * words). Shorter ones don't get an import item in their menu: every note in
 * the vault would.
 */
export const MANUSCRIPT_NOTE_BYTES = 20_000;

/** Whether a file in the vault is worth offering to the importer, by its name and size. */
export function offersBookImport(name: string, size: number): boolean {
  if (sourceKindOf(name) === "other" || sourceKindOf(name) === "legacy-word") return false;
  return extensionOf(name) !== "md" || size >= MANUSCRIPT_NOTE_BYTES;
}

/** The file name without its extension: the last-resort book title. */
export function titleFromFileName(name: string): string {
  const base = name.replace(/^.*[\\/]/, "");
  const ext = EXTENSION.exec(base);
  return (ext && ext.index > 0 ? base.slice(0, ext.index) : base).replace(/[_]+/g, " ").trim();
}

/**
 * Text from bytes: UTF-16 by its byte-order mark, otherwise UTF-8 (a UTF-8
 * BOM is dropped). Never throws: invalid bytes become U+FFFD.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  return new TextDecoder("utf-8").decode(bytes);
}

/** Why a picked file can't be previewed. */
export type SourceProblem = ReadErrorCode | UnsupportedKind | "empty";

export type SourceRead =
  | { ok: true; read: ReadResult; kind: SourceKind }
  | { ok: false; problem: SourceProblem };

export interface ReadSourceDeps {
  /** Raw-DEFLATE inflate (`platformInflate` in the app). */
  inflate: Inflate;
  /** `hasPlatformInflate()` in the app: false = this device can't open .docx. */
  canInflate: boolean;
}

/**
 * Size check before the bytes are loaded: a file over the limit is refused
 * without reading it into memory (D11).
 */
export function tooLarge(size: number): boolean {
  return size > MAX_IMPORT_BYTES;
}

/**
 * Read a picked file's bytes into a ReadResult. Never throws: every failure
 * comes back as a problem the dialog can word.
 */
export async function readSource(name: string, bytes: Uint8Array, deps: ReadSourceDeps): Promise<SourceRead> {
  const kind = sourceKindOf(name);
  if (kind === "legacy-word" || kind === "other") return { ok: false, problem: kind };
  if (tooLarge(bytes.length)) return { ok: false, problem: "too-large" };
  if (bytes.length === 0) return { ok: false, problem: "empty" };
  if (kind === "md") {
    const read = readMarkdown(decodeText(bytes));
    return read.paras.some((p) => !p.empty) ? { ok: true, read, kind } : { ok: false, problem: "empty" };
  }
  if (!deps.canInflate) return { ok: false, problem: "no-inflate" };
  try {
    const read = await readDocx(bytes, deps.inflate);
    return read.paras.some((p) => !p.empty) ? { ok: true, read, kind } : { ok: false, problem: "empty" };
  } catch (error) {
    return { ok: false, problem: error instanceof ImportReadError ? error.code : "corrupt" };
  }
}

/** The dialog's message for each problem. */
export const SOURCE_PROBLEM_KEYS: Record<SourceProblem, MessageKey> = {
  "not-zip": "import.error.notZip",
  zip64: "import.error.zip64",
  corrupt: "import.error.corrupt",
  encrypted: "import.error.encrypted",
  "no-document": "import.error.noDocument",
  "too-large": "import.error.tooLarge",
  "no-inflate": "import.error.noInflate",
  "legacy-word": "import.error.legacyWord",
  other: "import.error.otherFormat",
  empty: "import.error.empty",
};
