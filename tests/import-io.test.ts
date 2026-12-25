/**
 * runImport against the FakeApp vault: the data-safety rules of
 * docs/plans/2026-12-docx-import.md §7 (D2–D8, D12, D13) and decision 9.
 *
 * - Preflight: any planned path that exists (any case) → nothing written.
 * - Create-only, one write per note, the index LAST with its whole frontmatter.
 * - Cancel / failure trash exactly what the run created.
 * - The store's refreshes are held, and released after the cache indexed every note.
 * - The real ProjectStore discovers the book with the right outline.
 * - Imported words are never "written today" (gotcha 5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { ImportDeps, ImportRequest, composeSceneNote, preflightImport, runImport } from "../src/import/import-io";
import { JournalStorage, readJournals } from "../src/import/import-journal";
import { parseImported, parseImportedAt } from "../src/import/imported";
import { planImportPaths } from "../src/import/plan-paths";
import { buildOutline, chapterRuns } from "../src/outliner/outline";
import { ProjectStore } from "../src/projects/project-store";
import { readSceneMeta } from "../src/scenes/scene-meta";
import { WritingTracker } from "../src/tracking/writing-tracker";
import { emptyLog } from "../src/tracking/types";
import { parseYaml } from "./fakes/obsidian";
import { FakeApp, flushAsync } from "./fakes/fake-app";
import type { ReadImage } from "../src/import/types";
import { buildPlan, sampleSpec } from "./fakes/import-plan";

const FOLDER = "Writing/The Glass Harbor";
const INDEX = `${FOLDER}/The Glass Harbor.md`;
const SCENES = `${FOLDER}/Draft 1`;
const NEIGHBOUR = "Writing/Other/Note.md";
const NEIGHBOUR_TEXT = "---\nstatus: draft\n---\nA neighbour's prose.\r\n";

function memoryStorage(): JournalStorage & { text: string | null; writes: number } {
  const s = {
    text: null as string | null,
    writes: 0,
    read: () => s.text,
    write: (t: string | null) => {
      s.text = t;
      s.writes++;
    },
  };
  return s;
}

interface Harness {
  app: FakeApp;
  deps: ImportDeps;
  storage: ReturnType<typeof memoryStorage>;
  holds: { taken: number; open: number; log: string[] };
  /** Vault events in order: "create <path>", "modify <path>", "delete <path>". */
  events: string[];
}

function harness(seed: Record<string, string> = { [NEIGHBOUR]: NEIGHBOUR_TEXT }, settings: Partial<ImportDeps["settings"]> = {}): Harness {
  const app = new FakeApp(seed);
  const events: string[] = [];
  for (const name of ["create", "modify", "delete", "rename"]) {
    app.vault.on(name, (f) => events.push(`${name} ${(f as { path: string }).path}`));
  }
  const holds = { taken: 0, open: 0, log: [] as string[] };
  const storage = memoryStorage();
  const deps: ImportDeps = {
    app: app.asApp(),
    settings: { baseFolder: "Writing", codexFolder: "Codex", coLocateCodex: false, ...settings },
    holdRefresh: () => {
      holds.taken++;
      holds.open++;
      holds.log.push("hold");
      return () => {
        holds.open--;
        holds.log.push("release");
      };
    },
    journal: storage,
    yieldToUi: async () => {},
  };
  return { app, deps, storage, holds, events };
}

function request(
  overrides: Partial<ImportRequest> = {},
  spec = sampleSpec(),
  images: Record<string, ReadImage> = {}
): ImportRequest {
  const { plan, read, render, renderNotes } = buildPlan(spec, images);
  return {
    plan,
    read,
    source: "The Glass Harbor.docx",
    book: { title: "The Glass Harbor", baseFolder: "Writing", sceneFolder: "Draft 1" },
    renderScene: render,
    renderNotes,
    ...overrides,
  };
}

function frontmatterOf(app: FakeApp, path: string): Record<string, unknown> {
  const raw = app.vault.raw(path) ?? "";
  const m = /^---\n([\s\S]*?)---\n/.exec(raw);
  return m ? (parseYaml(m[1]) as Record<string, unknown>) : {};
}

function bodyOf(app: FakeApp, path: string): string {
  return (app.vault.raw(path) ?? "").replace(/^---\n[\s\S]*?---\n/, "");
}

describe("runImport: a new book, create-only, index last", () => {
  it("creates the folder, the scenes in manuscript order, Import notes, then the index LAST", async () => {
    const h = harness();
    const result = await runImport(h.deps, request());
    expect(result.kind).toBe("created");
    const creates = h.events.filter((e) => e.startsWith("create")).map((e) => e.slice(7));
    expect(creates).toEqual([
      `${SCENES}/Opening.md`,
      `${SCENES}/Chapter 1 - Salt – 1.md`,
      `${SCENES}/Chapter 1 - Salt – 2.md`,
      `${SCENES}/Anna.md`,
      `${SCENES}/Anna 2.md`,
      `${FOLDER}/Import notes.md`,
      INDEX,
    ]);
    // Create-only: not one modify, rename or delete anywhere.
    expect(h.events.filter((e) => !e.startsWith("create"))).toEqual([]);
    if (result.kind !== "created") return;
    expect(result.created.slice(0, 2)).toEqual([FOLDER, SCENES]);
    expect(result).toMatchObject({ index: INDEX, folder: FOLDER, scenes: 5, chapters: 3, images: 0 });
  });

  it("writes each note in ONE create (never createSceneFile's create + frontmatter write)", async () => {
    const h = harness();
    const process = vi.spyOn(h.app.vault, "process");
    const modify = vi.spyOn(h.app.vault, "modify");
    const fm = vi.spyOn(h.app.fileManager, "processFrontMatter");
    await runImport(h.deps, request());
    expect(process).not.toHaveBeenCalled();
    expect(modify).not.toHaveBeenCalled();
    expect(fm).not.toHaveBeenCalled();
  });

  it("composes the index's whole frontmatter: longform, chapters anchored, acts, imported", async () => {
    const h = harness();
    const before = Date.now();
    await runImport(h.deps, request());
    const fm = frontmatterOf(h.app, INDEX);
    expect(fm["longform"]).toEqual({
      format: "scenes",
      title: "The Glass Harbor",
      sceneFolder: "Draft 1",
      scenes: ["Opening", "Chapter 1 - Salt – 1", "Chapter 1 - Salt – 2", "Anna", "Anna 2"],
      ignoredFiles: [],
    });
    const ink = fm["inkswell"] as Record<string, unknown>;
    const acts = ink["acts"] as { id: string; title: string }[];
    const chapters = ink["chapters"] as { id: string; title: string; actId?: string; firstScene: string }[];
    expect(acts.map((a) => a.title)).toEqual(["Part One", "Part Two"]);
    expect(chapters.map((c) => [c.title, c.firstScene])).toEqual([
      ["Chapter 1: Salt", "Chapter 1 - Salt – 1"],
      ["Anna", "Anna"],
      ["Anna", "Anna 2"],
    ]);
    expect(chapters.map((c) => c.actId)).toEqual([acts[0].id, acts[1].id, acts[1].id]);
    const ids = [...acts, ...chapters].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^sg-/.test(id))).toBe(true);
    const imported = parseImported(ink["imported"]);
    expect(imported).toMatchObject({ from: "docx", source: "The Glass Harbor.docx" });
    const at = parseImportedAt(imported!.at)!;
    expect(at).toBeGreaterThan(before - 60_000);
    expect(at).toBeLessThanOrEqual(Date.now());
    expect(ink["form"]).toBeUndefined();
    expect(bodyOf(h.app, INDEX)).toBe("");
  });

  it("writes scene notes: chapter/act/status frontmatter + the rendered prose", async () => {
    const h = harness();
    await runImport(h.deps, request());
    expect(frontmatterOf(h.app, `${SCENES}/Chapter 1 - Salt – 2.md`)).toEqual({
      chapter: "Chapter 1: Salt",
      act: "Part One",
      status: "draft",
    });
    expect(bodyOf(h.app, `${SCENES}/Chapter 1 - Salt – 2.md`)).toBe("By noon the harbor was empty.\n");
    // The opening is chapterless.
    expect(frontmatterOf(h.app, `${SCENES}/Opening.md`)).toEqual({ status: "draft" });
  });

  it("writes form and series, and lets Import notes beside the scenes be ignored", async () => {
    const h = harness();
    await runImport(
      h.deps,
      request({
        book: {
          title: "The Glass Harbor",
          baseFolder: "Writing",
          sceneFolder: "/",
          form: "serial",
          series: { name: " Harbor Cycle ", order: 2 },
        },
      })
    );
    const fm = frontmatterOf(h.app, INDEX);
    const ink = fm["inkswell"] as Record<string, unknown>;
    expect(ink["form"]).toBe("serial");
    expect(ink["series"]).toEqual({ name: "Harbor Cycle", order: 2 });
    expect((fm["longform"] as Record<string, unknown>)["ignoredFiles"]).toEqual(["Import notes"]);
    expect(h.app.vault.raw(`${FOLDER}/Opening.md`)).toBeDefined();
  });

  it("Import notes holds skipped front/back matter verbatim and the counts", async () => {
    const h = harness();
    await runImport(h.deps, request());
    const notes = h.app.vault.raw(`${FOLDER}/Import notes.md`) ?? "";
    expect(notes).toMatch(/^# Import notes\n\nImported from The Glass Harbor\.docx on \d{4}-\d\d-\d\d \d\d:\d\d\./);
    expect(notes).toContain("- Chapters: Heading 1");
    expect(notes).toContain("- Chapters: 3");
    expect(notes).toContain("- Scenes: 5");
    expect(notes).toContain("## Skipped: Contents\n\nChapter 1 ... 3\n");
    expect(notes).toContain("## Skipped: Acknowledgments\n\nThanks to everyone.\n");
  });

  it("copies an image only Import notes links (in skipped matter)", async () => {
    const h = harness();
    const spec = sampleSpec();
    spec.segments![1].text = "Thanks to everyone. {img:rId8}";
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 8]);
    const result = await runImport(h.deps, request({}, spec, { rId8: { name: "thanks.png", mime: "image/png", data: png } }));
    expect(result).toMatchObject({ kind: "created", images: 1 });
    expect(h.app.vault.binary(`${FOLDER}/Images/thanks.png`)).toEqual(png);
    expect(h.app.vault.raw(`${FOLDER}/Import notes.md`)).toContain(`![[${FOLDER}/Images/thanks.png]]`);
  });

  it("copies the images the text links (createBinary, bytes intact), and no others", async () => {
    const h = harness();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const spec = sampleSpec();
    spec.chapters[0].scenes[0].text = "A map: {img:rId7}";
    const result = await runImport(
      h.deps,
      request({}, spec, {
        rId7: { name: "image1.png", mime: "image/png", data: png },
        rId9: { name: "ornament.png", mime: "image/png", data: new Uint8Array([9]) },
      })
    );
    expect(result).toMatchObject({ kind: "created", images: 1 });
    expect(h.app.vault.binary(`${FOLDER}/Images/image1.png`)).toEqual(png);
    expect(h.app.vault.getAbstractFileByPath(`${FOLDER}/Images/ornament.png`)).toBeNull();
    expect(bodyOf(h.app, `${SCENES}/Chapter 1 - Salt – 1.md`)).toBe(`A map: ![[${FOLDER}/Images/image1.png]]\n`);
    // Images come after the scenes and before Import notes.
    const creates = h.events.filter((e) => e.startsWith("create")).map((e) => e.slice(7));
    expect(creates.indexOf(`${FOLDER}/Images/image1.png`)).toBe(creates.indexOf(`${FOLDER}/Import notes.md`) - 1);
  });

  it("makes no Images folder when no image is copied; an Images scene folder is still made first", async () => {
    const ornament = { rId9: { name: "ornament.png", mime: "image/png", data: new Uint8Array([9]) } };
    const h = harness();
    expect(await runImport(h.deps, request({}, sampleSpec(), ornament))).toMatchObject({ kind: "created", images: 0 });
    expect(h.app.vault.getAbstractFileByPath(`${FOLDER}/Images`)).toBeNull();

    const inImages = harness();
    const book = { title: "The Glass Harbor", baseFolder: "Writing", sceneFolder: "Images" };
    const result = await runImport(inImages.deps, request({ book }, sampleSpec(), ornament));
    if (result.kind !== "created") throw new Error(result.kind);
    expect(result.created.indexOf(`${FOLDER}/Images`)).toBe(1); // before its scenes
    expect(result.created[2]).toBe(`${FOLDER}/Images/Opening.md`);
  });

  it("leaves a neighbouring note byte-identical (and its mtime unchanged)", async () => {
    const h = harness();
    const mtime = h.app.file(NEIGHBOUR).stat.mtime;
    await runImport(h.deps, request());
    expect(h.app.vault.raw(NEIGHBOUR)).toBe(NEIGHBOUR_TEXT);
    expect(h.app.file(NEIGHBOUR).stat.mtime).toBe(mtime);
  });

  it("creates the missing base folder levels too", async () => {
    const h = harness({});
    const result = await runImport(h.deps, request({ book: { title: "The Glass Harbor", baseFolder: "Books/Novels", sceneFolder: "Draft 1" } }));
    expect(result.kind === "created" && result.created.slice(0, 3)).toEqual([
      "Books",
      "Books/Novels",
      "Books/Novels/The Glass Harbor",
    ]);
  });
});

describe("runImport: preflight refuses before the first write (D2, D4)", () => {
  /** Vault snapshot: every path and its bytes. */
  const snapshot = (app: FakeApp): string =>
    JSON.stringify(
      app.vault
        .getFiles()
        .map((f) => [f.path, app.vault.raw(f.path)])
        .sort()
    );

  it("a pre-existing file at ANY planned path, in any case, aborts with nothing written", async () => {
    const req = request();
    const paths = planImportPaths({ plan: req.plan, title: "The Glass Harbor", folder: FOLDER, sceneFolder: "Draft 1" });
    const variants = (p: string) => [p, p.toUpperCase().replace(/\.MD$/, ".md"), p.toLowerCase()];
    let checked = 0;
    for (const planned of paths.files) {
      for (const at of variants(planned)) {
        const h = harness({ [NEIGHBOUR]: NEIGHBOUR_TEXT, [at]: "the writer's own note\n" });
        const before = snapshot(h.app);
        const result = await runImport(h.deps, { ...req, book: { ...req.book, folder: FOLDER } });
        expect(result.kind, at).toBe("refused");
        expect(result.kind === "refused" && result.code).toBe("path-exists");
        expect(h.events, at).toEqual([]);
        expect(h.holds.taken).toBe(0);
        expect(h.storage.text).toBeNull(); // no journal either
        expect(snapshot(h.app)).toBe(before);
        checked++;
      }
    }
    expect(checked).toBe(paths.files.length * 3);
  });

  it("on a case-sensitive disk, the vault's own tree still catches every case variant", async () => {
    const h = harness({ [NEIGHBOUR]: NEIGHBOUR_TEXT, "WRITING/THE GLASS HARBOR/DRAFT 1/ANNA.md": "x\n" });
    h.app.vault.adapter.exists = async () => false; // Linux: the disk says nothing
    const result = await runImport(h.deps, request({ book: { ...request().book, folder: FOLDER } }));
    expect(result).toMatchObject({ kind: "refused", code: "path-exists" });
    expect(result.kind === "refused" && result.paths).toContain(FOLDER);
    expect(result.kind === "refused" && result.paths).toContain(`${SCENES}/Anna.md`);
    expect(h.events).toEqual([]);
  });

  it("an existing folder (any case) moves an automatic choice to '<Title> 2'", async () => {
    const h = harness({ "writing/the glass harbor/Old.md": "old\n" });
    const result = await runImport(h.deps, request());
    expect(result).toMatchObject({ kind: "created", folder: "writing/The Glass Harbor 2" });
    expect(h.app.vault.raw("writing/the glass harbor/Old.md")).toBe("old\n");
  });

  it("a folder only the disk knows (adapter.exists) is taken too", async () => {
    const h = harness();
    const exists = h.app.vault.adapter.exists;
    h.app.vault.adapter.exists = async (p: string, s?: boolean) => p === FOLDER || exists(p, s);
    const explicit = await runImport(h.deps, request({ book: { ...request().book, folder: FOLDER } }));
    expect(explicit).toMatchObject({ kind: "refused", code: "path-exists", paths: [FOLDER] });
    const auto = await runImport(h.deps, request());
    expect(auto).toMatchObject({ kind: "created", folder: `${FOLDER} 2` });
  });

  it("refuses a title an existing story uses (it would become its draft, gotcha 8)", async () => {
    const h = harness({
      "Elsewhere/Book.md": "---\nlongform:\n  format: scenes\n  title: the glass harbor\n  sceneFolder: /\n  scenes: []\n---\n",
    });
    const result = await runImport(h.deps, request());
    expect(result).toEqual({ kind: "refused", code: "title-taken", paths: ["Elsewhere/Book.md"] });
    expect(h.events).toEqual([]);
  });

  it("refuses a title another index note has as its basename (gotcha 14)", async () => {
    const h = harness({
      "Elsewhere/The Glass Harbor.md": "---\nlongform:\n  format: scenes\n  title: Something else\n  sceneFolder: /\n  scenes: []\n---\n",
    });
    expect(await runImport(h.deps, request())).toMatchObject({ kind: "refused", code: "index-name-taken" });
  });

  it("refuses a title with no usable name, and a plan with no scenes", async () => {
    const h = harness();
    expect(await runImport(h.deps, request({ book: { title: "###", baseFolder: "", sceneFolder: "/" } }))).toMatchObject({
      kind: "refused",
      code: "no-title",
    });
    const empty = buildPlan({ chapters: [] });
    expect(await runImport(h.deps, request({ plan: empty.plan, renderScene: empty.render }))).toMatchObject({
      kind: "refused",
      code: "nothing-to-import",
    });
    expect(h.events).toEqual([]);
  });

  it("preflightImport is what the dialog shows ahead of the click", async () => {
    const h = harness();
    const pre = await preflightImport(h.app.asApp(), request());
    expect(pre.ok && pre.paths.folder).toBe(FOLDER);
    expect(pre.ok && pre.ancestors).toEqual([]);
  });
});

describe("runImport: cancel and failure trash only what the run created (D6)", () => {
  it("cancel mid-run: exactly the created paths go to the trash, the journal is cleared", async () => {
    const h = harness({ [NEIGHBOUR]: NEIGHBOUR_TEXT, "Writing/Keep.md": "keep\n" });
    const ctrl = new AbortController();
    const result = await runImport(h.deps, {
      ...request(),
      signal: ctrl.signal,
      onProgress: (done) => {
        if (done === 3) ctrl.abort();
      },
    });
    expect(result.kind).toBe("cancelled");
    if (result.kind !== "cancelled") return;
    const created = h.events.filter((e) => e.startsWith("create")).map((e) => e.slice(7));
    expect(created).toHaveLength(3);
    expect(result.left).toEqual([]);
    // Scenes newest first, then the folders the run made: in one move.
    expect(result.trashed).toEqual([...created.reverse(), SCENES, FOLDER]);
    expect(h.app.fileManager.trashed).toEqual([FOLDER]);
    expect(h.app.vault.getAbstractFileByPath(FOLDER)).toBeNull();
    expect(h.app.vault.raw(NEIGHBOUR)).toBe(NEIGHBOUR_TEXT);
    expect(h.app.vault.raw("Writing/Keep.md")).toBe("keep\n");
    expect(h.storage.text).toBeNull();
    expect(h.holds).toMatchObject({ taken: 1, open: 0 });
  });

  it("a create that fails stops the run (no retry, no overwrite) and cleans up", async () => {
    const h = harness();
    const create = h.app.vault.create.bind(h.app.vault);
    let n = 0;
    h.app.vault.create = async (path: string, text: string) => {
      if (++n === 4) throw new Error("disk full");
      return create(path, text);
    };
    const result = await runImport(h.deps, request());
    expect(result.kind).toBe("failed");
    if (result.kind !== "failed") return;
    expect((result.error as Error).message).toBe("disk full");
    expect(n).toBe(4);
    expect(result.trashed).toHaveLength(3 + 2); // three scenes, two folders
    expect(h.app.vault.getAbstractFileByPath(FOLDER)).toBeNull();
    expect(h.app.vault.raw(NEIGHBOUR)).toBe(NEIGHBOUR_TEXT);
  });

  it("a renderer that throws is a failure too, cleaned up the same way", async () => {
    const h = harness();
    const base = request();
    let calls = 0;
    const result = await runImport(h.deps, {
      ...base,
      renderScene: (body, options) => {
        if (++calls === 2) throw new Error("bad run");
        return base.renderScene(body, options);
      },
    });
    expect(result.kind).toBe("failed");
    expect(h.app.vault.getAbstractFileByPath(FOLDER)).toBeNull();
  });

  it("a folder something else wrote into during the run is left (only empty folders go)", async () => {
    const h = harness();
    const ctrl = new AbortController();
    const result = await runImport(h.deps, {
      ...request(),
      signal: ctrl.signal,
      onProgress: (done) => {
        if (done === 2) {
          h.app.vault.seed(`${FOLDER}/Synced.md`, "arrived meanwhile\n");
          ctrl.abort();
        }
      },
    });
    expect(result).toMatchObject({ kind: "cancelled", left: [FOLDER] });
    // The scene folder held only ours, so it still goes in one move.
    expect(h.app.fileManager.trashed).toEqual([SCENES]);
    expect(h.app.vault.raw(`${FOLDER}/Synced.md`)).toBe("arrived meanwhile\n");
    // Something of ours is still there: the journal stays for the next import to offer.
    expect(readJournals(h.storage)).toHaveLength(1);
  });
});

describe("runImport: cleaning up, in detail (D6)", () => {
  /** Cancel after two scenes, with `before` run just ahead of the cancel. */
  const cancelled = async (h: ReturnType<typeof harness>, before: () => void = () => {}) => {
    const ctrl = new AbortController();
    const result = await runImport(h.deps, {
      ...request(),
      signal: ctrl.signal,
      onProgress: (done) => {
        if (done !== 2) return;
        before();
        ctrl.abort();
      },
    });
    if (result.kind !== "cancelled") throw new Error(result.kind);
    return result;
  };

  it("a file on disk the vault doesn't know yet (sync just wrote it) keeps its folder", async () => {
    const h = harness();
    const { adapter } = h.app.vault;
    const list = adapter.list;
    adapter.list = async (path) => {
      const res = await list(path);
      return path === SCENES ? { ...res, files: [...res.files, `${SCENES}/Arriving.md`] } : res;
    };
    const result = await cancelled(h);
    expect(result.left).toEqual([SCENES, FOLDER]);
    expect(result.trashed).toHaveLength(2);
    expect(h.app.fileManager.trashed).toEqual(result.trashed); // our two scenes, never a folder
  });

  it("a folder that can't be listed is never moved whole", async () => {
    const h = harness();
    h.app.vault.adapter.list = () => Promise.reject(new Error("EPERM"));
    const result = await cancelled(h);
    expect(result.left).toEqual([SCENES, FOLDER]);
    expect(h.app.fileManager.trashed).toHaveLength(2);
  });

  it("a folder move that fails falls back to file by file", async () => {
    const h = harness();
    const fm = h.app.fileManager;
    const trash = fm.trashFile.bind(fm);
    let refused = 0;
    fm.trashFile = (f) => (f.path === FOLDER && refused++ === 0 ? Promise.reject(new Error("busy")) : trash(f));
    const result = await cancelled(h);
    expect(result.left).toEqual([]);
    expect(result.trashed.slice(-2)).toEqual([SCENES, FOLDER]);
    expect(h.app.vault.getAbstractFileByPath(FOLDER)).toBeNull();
  });
});

describe("runImport: store hold, cache indexing, statuses, tracker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("holds the store's refreshes once and releases them only after the cache indexed every note", async () => {
    vi.stubGlobal("window", globalThis);
    const h = harness();
    const mc = h.app.metadataCache as unknown as { trigger: (name: string, ...args: unknown[]) => void };
    const trigger = mc.trigger.bind(mc);
    const late: string[] = [];
    mc.trigger = (name, ...args) => {
      if (name !== "changed") return trigger(name, ...args);
      setTimeout(() => {
        late.push((args[0] as { path: string }).path);
        trigger(name, ...args);
      }, 15);
    };
    const deps = {
      ...h.deps,
      holdRefresh: () => {
        const release = h.deps.holdRefresh();
        return () => {
          h.holds.log.push(`indexed ${late.length}`);
          release();
        };
      },
    };
    const result = await runImport(deps, request());
    expect(result.kind).toBe("created");
    expect(h.holds.log).toEqual(["hold", "indexed 7", "release"]);
    expect(h.holds.open).toBe(0);
  });

  it("status: default draft, the chosen one, and never a hidden one (gotcha 17)", async () => {
    const draft = harness();
    await runImport(draft.deps, request());
    expect(frontmatterOf(draft.app, `${SCENES}/Anna.md`)["status"]).toBe("draft");

    const written = harness();
    await runImport(written.deps, request({ book: { ...request().book, status: "written" } }));
    expect(frontmatterOf(written.app, `${SCENES}/Anna.md`)["status"]).toBe("written");

    const hidden = harness(undefined, { listOverrides: { "scene.status": { hidden: ["draft"] } } });
    await runImport(hidden.deps, request());
    expect(frontmatterOf(hidden.app, `${SCENES}/Anna.md`)).not.toHaveProperty("status");
  });

  it("builds scenes on the scene template: its keys kept, {{title}} filled, field definitions dropped", async () => {
    const h = harness({
      "Writing/Templates/Scene.md":
        "---\npov: ''\naliases:\n  - '{{title}}'\nstatus: idea\nchapter: Template chapter\nscene-fields:\n  - mood\ncodex-fields:\n  - x\n---\nTemplate body that the prose replaces.\n",
    });
    await runImport(h.deps, request());
    expect(frontmatterOf(h.app, `${SCENES}/Anna 2.md`)).toEqual({
      pov: "",
      aliases: ["Anna 2"],
      status: "draft",
      chapter: "Anna",
      act: "Part Two",
    });
    expect(bodyOf(h.app, `${SCENES}/Anna 2.md`)).toBe("Anna slept late.\n");
    // A chapterless scene drops the template's chapter.
    expect(frontmatterOf(h.app, `${SCENES}/Opening.md`)).not.toHaveProperty("chapter");
    // A hidden chosen status leaves the template's own status alone.
    const hidden = harness(
      { "Writing/Templates/Scene.md": "---\nstatus: idea\n---\n" },
      { listOverrides: { "scene.status": { hidden: ["draft"] } } }
    );
    await runImport(hidden.deps, request());
    expect(frontmatterOf(hidden.app, `${SCENES}/Anna.md`)["status"]).toBe("idea");
  });

  it("composeSceneNote guards prose that opens with a --- divider", () => {
    expect(composeSceneNote({ frontmatter: null }, "S", {}, "---\nDawn: the city wakes.\n---\n")).toBe(
      "---\n---\n---\nDawn: the city wakes.\n---\n"
    );
    expect(composeSceneNote({ frontmatter: null }, "S", {}, "Plain.\n")).toBe("Plain.\n");
  });

  it("imported words are not 'written today': creates only set baselines (D8, gotcha 5)", async () => {
    const h = harness();
    const log = emptyLog();
    const tracker = new WritingTracker(h.app as unknown as App, log, () => {}, () => "scene", () => new Set());
    tracker.load();
    await runImport(h.deps, request());
    await flushAsync();
    expect(log.daily).toEqual({});
    expect(tracker.todayWords()).toBe(0);
    expect(log.baselines[`${SCENES}/Chapter 1 - Salt – 2.md`]).toBe(6);
    // The first real typing afterwards still counts normally.
    tracker.noteLiveContent(`${SCENES}/Anna.md`, `${h.app.vault.raw(`${SCENES}/Anna.md`)} two more`);
    expect(tracker.todayWords()).toBe(2);
  });
});

describe("the created book, read back by the real ProjectStore", () => {
  let h: Harness;
  let store: ProjectStore;

  beforeEach(async () => {
    h = harness();
    store = new ProjectStore(h.app.asApp());
    store.load();
    await flushAsync();
  });

  it("is discovered with its scenes, chapter runs (same-named chapters apart) and acts", async () => {
    const result = await runImport({ ...h.deps, holdRefresh: () => store.holdRefresh() }, request());
    expect(result.kind).toBe("created");
    await flushAsync();
    const project = store.getProject(INDEX);
    expect(project?.draft.title).toBe("The Glass Harbor");
    expect(project?.scenes.map((s) => s.path)).toEqual([
      `${SCENES}/Opening.md`,
      `${SCENES}/Chapter 1 - Salt – 1.md`,
      `${SCENES}/Chapter 1 - Salt – 2.md`,
      `${SCENES}/Anna.md`,
      `${SCENES}/Anna 2.md`,
    ]);
    expect(project?.unknownFiles).toEqual([]);
    const scenes = project!.scenes.map((s) => ({ ...s, ...readSceneMeta(h.app.asApp(), h.app.file(s.path!)) }));
    const runs = chapterRuns(scenes, project!.inkswell?.chapters);
    expect(runs.runs.map((r) => [r.title, r.indices])).toEqual([
      ["Chapter 1: Salt", [1, 2]],
      ["Anna", [3]],
      ["Anna", [4]],
    ]);
    expect(runs.runs.every((r) => r.cfg)).toBe(true);
    expect(runs.unassigned).toEqual([0]);
    const tree = buildOutline(project!.inkswell?.acts, project!.inkswell?.chapters, scenes);
    expect(tree.acts.map((a) => [a.title, a.chapters.map((c) => c.scenes.length)])).toEqual([
      ["Part One", [2]],
      ["Part Two", [1, 1]],
    ]);
    expect(tree.looseChapters).toEqual([]);
  });
});
