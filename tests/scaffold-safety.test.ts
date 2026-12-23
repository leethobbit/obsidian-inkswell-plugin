/**
 * Scaffold structure only adopts this book's own notes and only writes
 * structure into an outline that is still empty when it runs (data-safety
 * review 2026-12, #23 #40).
 */
import { describe, expect, it } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { persistScaffoldIndex } from "../src/projects/index-writer";
import { analyzeScaffold, scaffoldFromTemplate } from "../src/outliner/scaffold";
import { readSceneMeta } from "../src/scenes/scene-meta";
import { parseNote } from "../src/lib/frontmatter";
import { FakeApp, flushAsync } from "./fakes/fake-app";

const settings = { baseFolder: "", codexFolder: "Codex", coLocateCodex: false };

async function loadStore(app: FakeApp): Promise<ProjectStore> {
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  return store;
}

function multi(title: string, opts: { sceneFolder?: string; ignored?: string[] } = {}): string {
  const ignored = opts.ignored ?? [];
  return [
    "---",
    "longform:",
    "  format: scenes",
    `  title: ${title}`,
    `  sceneFolder: ${opts.sceneFolder ?? "Scenes"}`,
    "  scenes: []",
    ignored.length ? "  ignoredFiles:" : "  ignoredFiles: []",
    ...ignored.map((s) => `    - ${s}`),
    "---",
    `# ${title}`,
    "",
  ].join("\n");
}

function inkswellOf(app: FakeApp, path: string): Record<string, unknown> {
  return (parseNote(app.vault.raw(path) ?? "").data["inkswell"] ?? {}) as Record<string, unknown>;
}

describe("Scaffold adopts only this book's scenes (#23)", () => {
  it("an ignored research note is not pulled into the manuscript", async () => {
    const RESEARCH = "Book/Scenes/Midpoint.md";
    const RESEARCH_TEXT = "---\ntags: research\n---\nMidpoint ideas for the sequel. Not manuscript.\n";
    const app = new FakeApp({ "Book/Book.md": multi("Book", { ignored: ["Midpoint"] }), [RESEARCH]: RESEARCH_TEXT });
    const store = await loadStore(app);
    const project = store.getProject("Book/Book.md")!;
    const analysis = analyzeScaffold(app.asApp(), store, project, "three-act", []);
    expect(analysis?.structured).toBe(true);
    // The dialog shows it as taken, not adopted, and counts no link for it.
    const item = analysis!.items.find((i) => i.title === "Midpoint")!;
    expect(item.blocked).toBe(true);
    expect(analysis!.willLink).toBe(analysis!.items.length - 1);

    const result = await scaffoldFromTemplate(app.asApp(), store, settings, project, "three-act", [], analysis);
    await flushAsync();

    const after = store.getProject("Book/Book.md")!;
    expect(after.scenes.map((s) => s.path)).not.toContain(RESEARCH);
    expect(after.scenes).toHaveLength(analysis!.items.length - 1);
    expect(result.scenes).toBe(analysis!.items.length - 1);
    expect(app.vault.raw(RESEARCH)).toBe(RESEARCH_TEXT);
    const beats = inkswellOf(app, "Book/Book.md")["beats"] as { assignments: Record<string, unknown> };
    expect(beats.assignments[item.beatId]).toBeUndefined();
  });

  it("a book titled like a beat never becomes a scene of itself", async () => {
    const INDEX = "Catalyst/Catalyst.md";
    const app = new FakeApp({ [INDEX]: multi("Catalyst", { sceneFolder: "/" }) });
    const store = await loadStore(app);
    const project = store.getProject(INDEX)!;
    const analysis = analyzeScaffold(app.asApp(), store, project, "save-the-cat", []);
    expect(analysis!.items.find((i) => i.path === INDEX)?.blocked).toBe(true);
    await scaffoldFromTemplate(app.asApp(), store, settings, project, "save-the-cat", [], analysis);
    await flushAsync();

    const after = store.getProject(INDEX)!;
    expect(after.scenes.map((s) => s.path)).not.toContain(INDEX);
    expect(readSceneMeta(app.asApp(), app.file(INDEX)).chapter).toBeUndefined();
  });

  it("another book's index note sitting in the scene folder is left alone", async () => {
    const OTHER = "Shorts/Midpoint.md";
    const OTHER_TEXT = "---\nlongform:\n  format: single\n  title: Midpoint\n---\nA short story.\n";
    const app = new FakeApp({ "Shorts/Book.md": multi("Book", { sceneFolder: "/" }), [OTHER]: OTHER_TEXT });
    const store = await loadStore(app);
    const project = store.getProject("Shorts/Book.md")!;
    const analysis = analyzeScaffold(app.asApp(), store, project, "three-act", []);
    await scaffoldFromTemplate(app.asApp(), store, settings, project, "three-act", [], analysis);
    await flushAsync();
    expect(store.getProject("Shorts/Book.md")!.scenes.map((s) => s.path)).not.toContain(OTHER);
    expect(app.vault.raw(OTHER)).toBe(OTHER_TEXT);
  });
});

describe("Scaffold writes structure only into an outline that is still empty (#40)", () => {
  it("chapters that arrive while the confirm dialog is open survive the scaffold", async () => {
    const INDEX = "Book/Book.md";
    const app = new FakeApp({ [INDEX]: multi("Book") });
    const store = await loadStore(app);
    const project = store.getProject(INDEX)!; // Beats panel's render-time snapshot

    // Click Scaffold: the dry run decides "empty outline → write structure".
    const analysis = analyzeScaffold(app.asApp(), store, project, "three-act", []);
    expect(analysis?.structured).toBe(true);

    // While the confirm dialog is open, Sync delivers this book's chapter plan.
    await app.fileManager.processFrontMatter(app.file(INDEX), (fm) => {
      fm["inkswell"] = {
        acts: [{ id: "act-synced", title: "Part One" }],
        chapters: [{ id: "ch-synced", title: "Prologue", actId: "act-synced", targetWords: 3000 }],
      };
    });

    // Confirm.
    const result = await scaffoldFromTemplate(app.asApp(), store, settings, project, "three-act", [], analysis);

    const ink = inkswellOf(app, INDEX);
    expect(ink["chapters"]).toEqual([{ id: "ch-synced", title: "Prologue", actId: "act-synced", targetWords: 3000 }]);
    expect(ink["acts"]).toEqual([{ id: "act-synced", title: "Part One" }]);
    // It fell back to scenes only: no chapter strings stamped on the new scenes.
    expect(result.structured).toBe(false);
    expect(result.chapters).toBe(0);
    const first = analysis!.items[0];
    expect(readSceneMeta(app.asApp(), app.file(first.path)).chapter).toBeUndefined();
    expect(result.scenes).toBe(analysis!.items.length);
  });

  it("persistScaffoldIndex keeps acts/chapters that are already there", async () => {
    const INDEX = "Book/Book.md";
    const app = new FakeApp({
      [INDEX]:
        "---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes: []\ninkswell:\n  chapters:\n    - id: ch-synced\n      title: Prologue\n---\n",
    });
    const out = await persistScaffoldIndex(app.asApp(), app.file(INDEX), {
      additions: [{ title: "Setup", indent: 0 }],
      acts: [{ id: "a1", title: "Act I" }],
      chapters: [{ id: "c1", title: "Chapter One", actId: "a1" }],
      beatLinks: new Map(),
      templateId: "three-act",
    });
    expect(out).toEqual({ addedScenes: 1, structureWritten: false });
    const ink = inkswellOf(app, INDEX);
    expect(ink["chapters"]).toEqual([{ id: "ch-synced", title: "Prologue" }]);
    expect(ink["acts"]).toBeUndefined();
  });
});
