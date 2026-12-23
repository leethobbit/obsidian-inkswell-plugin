/**
 * Pandoc output and the reference doc (data-safety review 2026-12 #9/#10/#17).
 * Pandoc wrote `-o <path>` over whatever was there (a .docx the writer re-saved
 * in Word with tracked changes), and "Regenerate reference doc" wrote pandoc's
 * default over the styled one. Same contract as built-in Word now (gotcha 25):
 * only an untouched previous output is replaced without asking.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as nodePath from "node:path";
import { OutputExistsError, runCompile } from "../src/compile/engine";
import { generateReferenceDoc } from "../src/compile/pandoc";
import { isOwnCompile, zip } from "../src/compile/docx/zip";
import { CompileConfig, DEFAULT_COMPILE_CONFIG } from "../src/compile/types";
import type { Project } from "../src/projects/types";
import { FileSystemAdapter } from "./fakes/obsidian";
import { FakeApp } from "./fakes/fake-app";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const same = (a: Uint8Array | undefined, b: Uint8Array): boolean =>
  !!a && a.length === b.length && a.every((v, i) => v === b[i]);

/** In-memory disk + the Node modules pandoc.ts reaches via window.require.
 *  `pandocOut` is what `pandoc -o` writes. */
function fakeNode(files: Map<string, Uint8Array>, pandocOut: () => Uint8Array) {
  const missing = (p: string) => Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
  const toBytes = (d: unknown): Uint8Array =>
    typeof d === "string" ? enc(d) : d instanceof Uint8Array ? new Uint8Array(d) : new Uint8Array(d as ArrayBuffer);
  const fs = {
    writeFileSync: (p: string, d: unknown) => void files.set(p, toBytes(d)),
    existsSync: (p: string) => files.has(p),
    unlinkSync: (p: string) => void files.delete(p),
    readFileSync: (p: string) => {
      const v = files.get(p);
      if (!v) throw missing(p);
      return Buffer.from(v);
    },
  };
  const child_process = {
    execFile: (_b: string, args: string[], _o: unknown, cb: (e: Error | null, out: string | Buffer, err: string) => void) => {
      setTimeout(() => {
        if (args.includes("--print-default-data-file")) return cb(null, Buffer.from("PANDOC DEFAULT"), "");
        const o = args.indexOf("-o");
        if (o >= 0) files.set(args[o + 1], pandocOut());
        cb(null, "", "");
      }, 0);
    },
  };
  const mods: Record<string, unknown> = { fs, child_process, path: nodePath.posix, os: { tmpdir: () => "/tmp" } };
  return (id: string) => mods[id];
}

/** A desktop adapter over the same in-memory disk (`/vault/<path>`). */
class FsAdapter extends FileSystemAdapter {
  constructor(private files: Map<string, Uint8Array>) {
    super();
  }
  getBasePath(): string {
    return "/vault";
  }
  async readBinary(path: string): Promise<ArrayBuffer> {
    const v = this.files.get(`/vault/${path}`) ?? new Uint8Array();
    return v.slice().buffer;
  }
  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    this.files.set(`/vault/${path}`, new Uint8Array(data));
  }
}

const book = (): FakeApp =>
  new FakeApp({
    "Book/Book.md": "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n    - One\n---\n",
    "Book/Scenes/One.md": "---\nstatus: draft\n---\nScene one prose.\n",
  });
const project: Project = {
  vaultPath: "Book/Book.md",
  draft: { format: "scenes", title: "Book", titleInFrontmatter: true, draftTitle: null, workflow: null, sceneFolder: "Scenes" } as never,
  scenes: [{ title: "One", path: "Book/Scenes/One.md", indent: 0 }] as never,
  unknownFiles: [],
  inkswell: null,
};
const pandoc = (to: string, extension: string): CompileConfig => ({
  ...DEFAULT_COMPILE_CONFIG,
  format: "pandoc",
  pandoc: { to, extension, extraArgs: [] },
});

describe("pandoc output guard", () => {
  let files: Map<string, Uint8Array>;
  let out: Uint8Array;
  let storage: Map<string, string>;
  let app: FakeApp;
  beforeEach(async () => {
    files = new Map();
    storage = new Map();
    out = await zip([{ name: "word/document.xml", data: enc("<w:document/>") }], { compress: false });
    vi.stubGlobal("window", {
      require: fakeNode(files, () => out),
      localStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) },
    });
    app = book();
    (app.vault as unknown as { adapter: unknown }).adapter = new FsAdapter(files);
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Put `bytes` at the output path, in the vault index and on disk. */
  const existing = (path: string, bytes: Uint8Array): void => {
    app.vault.setBinary(path, bytes);
    files.set(`/vault/${path}`, bytes);
  };

  it("refuses to replace a .docx the writer re-saved in Word; the file is untouched", async () => {
    const edited = enc("PK… re-saved in Word, tracked changes accepted");
    existing("Book/manuscript.docx", edited);
    await expect(runCompile(app.asApp(), project, pandoc("docx", "docx"))).rejects.toBeInstanceOf(OutputExistsError);
    expect(same(files.get("/vault/Book/manuscript.docx"), edited)).toBe(true);
    // Confirmed (the panel backs it up first) → replaced.
    await runCompile(app.asApp(), project, pandoc("docx", "docx"), { allowOverwrite: true });
    expect(isOwnCompile(files.get("/vault/Book/manuscript.docx")!)).toBe(true);
  });

  it("marks its own .docx (ZIP comment) and replaces it next time without asking", async () => {
    await runCompile(app.asApp(), project, pandoc("docx", "docx"));
    const first = files.get("/vault/Book/manuscript.docx")!;
    expect(isOwnCompile(first)).toBe(true);
    existing("Book/manuscript.docx", first);
    await expect(runCompile(app.asApp(), project, pandoc("docx", "docx"))).resolves.toBeTruthy();
  });

  it("a PDF: this device's record vouches for its own output; an edited one asks", async () => {
    out = enc("%PDF-1.7 compiled");
    await runCompile(app.asApp(), project, pandoc("pdf", "pdf"));
    existing("Book/manuscript.pdf", files.get("/vault/Book/manuscript.pdf")!);
    await expect(runCompile(app.asApp(), project, pandoc("pdf", "pdf"))).resolves.toBeTruthy();

    existing("Book/manuscript.pdf", enc("%PDF-1.7 compiled, then annotated"));
    await expect(runCompile(app.asApp(), project, pandoc("pdf", "pdf"))).rejects.toBeInstanceOf(OutputExistsError);
  });

  it("Generate reference doc never replaces an existing (styled) reference.docx", async () => {
    const styled = enc("PK… the writer's Word styles");
    files.set("/vault/Book/reference.docx", styled);
    await expect(generateReferenceDoc(app.asApp(), "Book/reference.docx")).rejects.toThrow();
    expect(same(files.get("/vault/Book/reference.docx"), styled)).toBe(true);
    await generateReferenceDoc(app.asApp(), "Book/reference 1.docx");
    expect(files.has("/vault/Book/reference 1.docx")).toBe(true);
  });
});
