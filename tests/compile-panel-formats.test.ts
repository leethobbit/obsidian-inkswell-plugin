// @vitest-environment happy-dom
/** Publish → Compile: which formats are offered, what's said about pandoc (#111), and the EPUB options. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetPandocProbe } from "../src/compile/pandoc";
import { ProjectStore } from "../src/projects/project-store";
import { CompilePanel } from "../src/views/compile-panel";
import { parseNote } from "../src/lib/frontmatter";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import { FileSystemAdapter } from "./fakes/obsidian";
import { installObsidianDom } from "./fakes/obsidian-dom";

beforeAll(installObsidianDom);
afterEach(() => {
  document.body.replaceChildren();
  delete (window as { require?: unknown }).require;
});

const INDEX = "Book/Book.md";
let installed: string[];
beforeEach(() => {
  resetPandocProbe();
  installed = [];
});

/** The panel over a book with this `inkswell` block, on a computer or a phone. */
async function open(inkswell = "", { desktop = true, authorName = "" } = {}) {
  const app = new FakeApp({
    [INDEX]: `---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n    - One\n${inkswell}---\n`,
    "Book/Scenes/One.md": "Prose.\n",
  });
  if (desktop) {
    (app.vault as unknown as { adapter: unknown }).adapter = new FileSystemAdapter();
    (window as { require?: unknown }).require = (id: string) =>
      ({
        child_process: {
          execFile: (bin: string, _a: unknown, _o: unknown, cb: (e: Error | null) => void) =>
            cb(installed.includes(bin) ? null : new Error("ENOENT")),
        },
        fs: { statSync: () => ({ isDirectory: () => false }), readdirSync: () => [] },
        os: { homedir: () => "/home/jane" },
        process: { platform: "linux", env: { PATH: "/usr/bin" } },
      })[id];
  }
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  const plugin = {
    settings: { authorName, authorContact: "", defaultCompileFormat: "md", listOverrides: {}, sceneHeadingLevel: 1 },
    activeProject: { get: () => INDEX },
    selfWrites: { mark: vi.fn() },
  };
  const el = document.body.createDiv();
  new CompilePanel(app.asApp(), plugin as never, store).render(el);
  await flushAsync();
  const format = () => el.querySelector("select") as HTMLSelectElement;
  return {
    el,
    options: () => [...format().options].map((o) => `${o.value}${o.disabled ? " off" : ""}`),
    choose: async (value: string) => {
      format().value = value;
      format().onchange?.(new Event("change"));
      await flushAsync();
    },
    button: (text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === text),
    saved: () => (parseNote(app.vault.raw(INDEX) ?? "").data as { inkswell?: { compile?: Record<string, unknown> } }).inkswell?.compile,
  };
}

const EPUB = "inkswell:\n  compile:\n    version: 3\n    sceneSteps: []\n    manuscriptSteps: []\n    separator: x\n    targetBasename: m\n    format: epub\n";
const PANDOC_EPUB = EPUB.replace("format: epub", "format: pandoc\n    pandoc:\n      to: epub\n      extension: epub\n      extraArgs: []");

describe("Compile: formats and pandoc", () => {
  it("explains the greyed-out formats whatever is selected, and looks again on request", async () => {
    const p = await open();
    expect(p.options()).toEqual(["md", "html", "docx", "epub", "pandoc:docx off", "pandoc:pdf off"]);
    expect(p.el.textContent).toContain("Install it from pandoc.org, then check again.");

    installed = ["pandoc", "typst"];
    p.button("Check again")?.click();
    await flushAsync();
    expect(p.options()).toEqual(["md", "html", "docx", "epub", "pandoc:docx", "pandoc:pdf"]);
    expect(p.el.textContent).not.toContain("pandoc.org");
    expect(p.button("Check again")).toBeUndefined();
  });

  it("on a phone says pandoc needs a computer; EPUB stays available", async () => {
    const p = await open("", { desktop: false });
    expect(p.options()).toContain("epub");
    expect(p.el.textContent).toContain("only runs on a computer");
    expect(p.button("Check again")).toBeUndefined();
  });

  it("PDF without an engine says so", async () => {
    installed = ["pandoc"];
    const p = await open(PANDOC_EPUB.replace(/epub/g, "pdf"));
    expect(p.el.textContent).toContain("also needs a PDF engine");
    expect(p.button("Check again")).toBeDefined();
  });

  it("a book set to pandoc's EPUB keeps it, and is told about the built-in one", async () => {
    installed = ["pandoc"];
    const p = await open(PANDOC_EPUB);
    expect(p.options()).toContain("pandoc:epub");
    expect(p.el.textContent).toContain("EPUB no longer needs pandoc");
    await p.choose("epub");
    expect(p.saved()).toMatchObject({ format: "epub" });
    expect(p.saved()).not.toHaveProperty("pandoc");
  });
});

describe("Compile: EPUB options", () => {
  const language = (el: HTMLElement) =>
    [...el.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "de")) as HTMLSelectElement;

  it("follows Obsidian's language until the writer picks one, and stores only that", async () => {
    const p = await open(EPUB);
    const sel = language(p.el);
    expect(sel.value).toBe("");
    expect(sel.options[0].textContent).toBe("Same as Obsidian (English)");
    sel.value = "de";
    sel.onchange?.(new Event("change"));
    await flushAsync();
    expect(p.saved()?.epub).toEqual({ language: "de" });
    sel.value = "";
    sel.onchange?.(new Event("change"));
    await flushAsync();
    expect(p.saved()).not.toHaveProperty("epub");
  });

  it("shows a language typed by hand that isn't in the list", async () => {
    const p = await open(`${EPUB}    epub:\n      language: gsw\n`);
    expect(language(p.el).value).toBe("gsw");
    expect(language(p.el).selectedOptions[0].textContent).toBe("Swiss German");
  });

  it("asks for a name only when neither the settings nor the book has one", async () => {
    const missing = "so e-readers show who wrote the book";
    expect((await open(EPUB)).el.textContent).toContain(missing);
    expect((await open(EPUB, { authorName: "Jane" })).el.textContent).not.toContain(missing);
    expect((await open(`${EPUB}    docx:\n      byline: J. Pen\n`)).el.textContent).not.toContain(missing);
  });

  it("says which cover goes in, or why it can't", async () => {
    const cover = (path: string) => `${EPUB}  overview:\n    cover: ${path}\n`;
    expect((await open(EPUB)).el.textContent).toContain("No cover yet");
    expect((await open(cover("Book/cover.JPG"))).el.textContent).toContain("Cover: Book/cover.JPG");
    expect((await open(cover("Book/cover.webp"))).el.textContent).toContain("(Book/cover.webp) will be left out");
  });
});
