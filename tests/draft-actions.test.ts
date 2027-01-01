/**
 * Draft actions against current state (data-safety review 2026-12): New draft
 * plans its copy from the index as it reads when the copy starts and renames
 * the original with a field-level write (#32 #44); Delete draft on the base
 * hands the story's details to the draft that takes over (#30).
 */
import { describe, expect, it, vi } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { baseDraftFor, draftsOldestFirst } from "../src/projects/stories";
import { createDraft, deleteDraft } from "../src/projects/draft-actions";
import { renameSceneInIndex, updateScenes } from "../src/projects/index-writer";
import { parseNote } from "../src/lib/frontmatter";
import { findPlanningNote } from "../src/plan/planning-note";
import { confirmDelete } from "../src/scenes/scene-actions";
import { Project } from "../src/projects/types";
import { FakeApp, flushAsync } from "./fakes/fake-app";

// Delete draft asks through a modal; the fake Modal never resolves, so the
// writer's "Delete" click is simulated here. Everything else in the module is real.
vi.mock("../src/scenes/scene-actions", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/scenes/scene-actions")>();
  return { ...mod, confirmDelete: vi.fn(async () => true) };
});

async function startStore(app: FakeApp): Promise<ProjectStore> {
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  return store;
}

function longformOf(app: FakeApp, path: string): { scenes?: string[]; draftTitle?: string } {
  return (parseNote(app.vault.raw(path) ?? "").data["longform"] ?? {}) as { scenes?: string[]; draftTitle?: string };
}

function book(scenes: string[]): string {
  return `---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n${scenes
    .map((s) => `    - ${s}`)
    .join("\n")}\n---\n# Book\n`;
}

describe("New draft leaves the original's creation date alone (#115)", () => {
  const INDEX = "Book/Book.md";
  const created = (app: FakeApp, path: string) =>
    (parseNote(app.vault.raw(path) ?? "").data["inkswell"] as { draftCreated?: string } | undefined)?.draftCreated;
  const split = async (index: string) => {
    const app = new FakeApp({ [INDEX]: index, "Book/Scenes/One.md": "One.\n" });
    const store = await startStore(app);
    const source = store.getProject(INDEX) as Project;
    const made = await createDraft(app.asApp(), source, source, "Second", "First");
    await flushAsync();
    return { app, made: made!.path };
  };

  it("an original without one gets none: it only has to be older than its copy", async () => {
    const { app, made } = await split(book(["One"]));
    expect(longformOf(app, INDEX).draftTitle).toBe("First");
    expect(created(app, INDEX)).toBeUndefined();
    expect(Date.parse(created(app, made)!)).toBeGreaterThan(0);

    const store = await startStore(app);
    const drafts = draftsOldestFirst({ title: "Book", drafts: [store.getProject(made)!, store.getProject(INDEX)!] });
    expect(drafts.map((d) => d.project.vaultPath)).toEqual([INDEX, made]);
  });

  it("an original that has one keeps it", async () => {
    const stamped = book(["One"]).replace("---\n# Book", "inkswell:\n  draftCreated: 2026-07-01T09:00:00.000Z\n---\n# Book");
    const { app, made } = await split(stamped);
    expect(Date.parse(String(created(app, INDEX)))).toBe(Date.parse("2026-07-01T09:00:00.000Z"));
    expect(Date.parse(created(app, made)!)).toBeGreaterThan(Date.parse("2026-07-01T09:00:00.000Z"));
  });
});

describe("New draft works from the index as it is now (#32 #44)", () => {
  it("the first New draft keeps a scene added to the original after the menu opened", async () => {
    const INDEX = "Books/Novel/Novel.md";
    const app = new FakeApp({
      [INDEX]: "---\nlongform:\n  format: scenes\n  title: Novel\n  sceneFolder: Scenes\n  scenes:\n    - One\n    - Two\n---\n",
      "Books/Novel/Scenes/One.md": "One.\n",
      "Books/Novel/Scenes/Two.md": "Two.\n",
    });
    const store = await startStore(app);
    // Header menu → New draft: `source` is captured here.
    const source = store.getProject(INDEX) as Project;
    const anchor = baseDraftFor(store.getProjects(), source);
    expect(source.draft.draftTitle).toBeNull(); // first split

    // While the modal is open, a new scene lands in the original index
    // (synced from the phone, or created in Write).
    await app.vault.create("Books/Novel/Scenes/Three.md", "Three — the phone's new scene.\n");
    await updateScenes(app.asApp(), app.file(INDEX), (s) => [...s, { title: "Three", indent: 0 }]);
    await flushAsync();

    const made = await createDraft(app.asApp(), source, anchor, "Second", "First");
    expect(made).not.toBeNull();

    const original = longformOf(app, INDEX);
    expect(original.draftTitle).toBe("First");
    expect(original.scenes).toEqual(["One", "Two", "Three"]);
    // The copy has it too: it was planned from the index as it read then.
    const copy = longformOf(app, made!.path);
    expect(copy.scenes).toEqual(["One", "Two", "Three"]);
    expect(app.vault.raw("Books/Novel/Drafts/Second/Scenes/Three.md")).toBe("Three — the phone's new scene.\n");
  });

  it("a scene added while the scenes are copying stays in the original's manuscript", async () => {
    const INDEX = "Book/Book.md";
    const app = new FakeApp({
      [INDEX]: book(["One", "Two"]),
      "Book/Scenes/One.md": "One prose.\n",
      "Book/Scenes/Two.md": "Two prose.\n",
    });
    const store = await startStore(app);
    const source = store.getProject(INDEX)!; // the header's render-time snapshot

    // While the copy loop runs, the writer adds a scene in Write (or Sync
    // delivers one) through the real delta writer.
    const vault = app.vault as unknown as { create: (p: string, c: string) => Promise<unknown> };
    const realCreate = vault.create.bind(app.vault);
    let injected = false;
    vault.create = async (path: string, content: string) => {
      const f = await realCreate(path, content);
      if (!injected && path.startsWith("Book/Drafts/") && path.endsWith("/Scenes/One.md")) {
        injected = true;
        await realCreate("Book/Scenes/Three.md", "Three prose, written today.\n");
        await updateScenes(app.asApp(), app.file(INDEX), (s) => [...s, { title: "Three", indent: 0 }]);
      }
      return f;
    };

    const created = await createDraft(app.asApp(), source, source, "Second draft", "First draft");
    expect(created).not.toBeNull();
    expect(injected).toBe(true);
    const original = longformOf(app, INDEX);
    expect(original.scenes).toEqual(["One", "Two", "Three"]);
    expect(original.draftTitle).toBe("First draft");
    expect(app.vault.raw("Book/Scenes/Three.md")).toBe("Three prose, written today.\n");
  });

  it("a scene renamed after the header rendered is copied under its new name", async () => {
    const INDEX = "Book/Book.md";
    const app = new FakeApp({
      [INDEX]: book(["One", "Two"]),
      "Book/Scenes/One.md": "One prose.\n",
      "Book/Scenes/Two.md": "Two prose.\n",
    });
    const store = await startStore(app);
    const source = store.getProject(INDEX)!;

    // Renamed in the file explorer; the store heals the index title.
    await app.vault.rename(app.file("Book/Scenes/Two.md"), "Book/Scenes/Deux.md");
    await renameSceneInIndex(app.asApp(), app.file(INDEX), "Two", "Deux");

    const created = await createDraft(app.asApp(), source, source, "Second", "First");
    expect(created).not.toBeNull();
    expect(longformOf(app, created!.path).scenes).toEqual(["One", "Deux"]);
    expect(app.vault.raw("Book/Drafts/Second/Scenes/Deux.md")).toBe("Two prose.\n");
    // The original keeps the rename (not reverted to the snapshot's "Two").
    expect(longformOf(app, INDEX).scenes).toEqual(["One", "Deux"]);
  });
});

describe("Delete draft on the base hands the book's details over (#30)", () => {
  const D2 = "Book/Drafts/D2/Book — D2.md";
  function index(draftTitle: string, inkswell: string): string {
    return `---\nlongform:\n  format: scenes\n  title: Book\n  draftTitle: ${draftTitle}\n  sceneFolder: Scenes\n  scenes:\n    - One\n${inkswell}---\n# Book\n`;
  }
  function seed(extra: Record<string, string> = {}): FakeApp {
    return new FakeApp({
      // Draft 1 = base: story-level edits made through December live here.
      "Book/Book.md": index(
        "Draft 1",
        "inkswell:\n  overview:\n    logline: December logline\n    theme: Grief\n  beats:\n    template: three-act\n    assignments: {}\n"
      ),
      "Book/Scenes/One.md": "Draft 1 prose.\n",
      // Draft 2 = March byte copy of the index (story-level keys frozen then).
      [D2]: index(
        "D2",
        "inkswell:\n  overview:\n    logline: March logline\n  goals:\n    target: 50000\n  nextUp: Fix the ending\n"
      ),
      "Book/Drafts/D2/Scenes/One.md": "Draft 2 prose.\n",
      ...extra,
    });
  }
  function inkswellOf(app: FakeApp, path: string): Record<string, unknown> {
    return (parseNote(app.vault.raw(path) ?? "").data["inkswell"] ?? {}) as Record<string, unknown>;
  }

  it("deleting Draft 1 (the base) keeps the story's current overview; the heir keeps its own per-draft data", async () => {
    const app = seed();
    const store = await startStore(app);
    const d1 = store.getProject("Book/Book.md")!;
    expect(baseDraftFor(store.getProjects(), d1).vaultPath).toBe("Book/Book.md");

    const deleted = await deleteDraft(app.asApp(), d1, false, () => store.getProjects());
    await flushAsync();
    expect(deleted).toBe(true);
    expect(app.vault.raw("Book/Book.md")).toBeUndefined();

    const projects = store.getProjects();
    expect(projects.map((p) => p.vaultPath)).toEqual([D2]);
    const base = baseDraftFor(projects, projects[0]);
    expect(base.inkswell?.overview?.logline).toBe("December logline");
    expect(base.inkswell?.overview?.theme).toBe("Grief");
    // Goals were cleared on the base since March: the stale copy doesn't come back.
    expect(base.inkswell?.goals).toBeUndefined();
    // Per-draft keys stay the heir's own.
    expect(inkswellOf(app, D2)["nextUp"]).toBe("Fix the ending");
    expect(inkswellOf(app, D2)["beats"]).toBeUndefined();
    // The dialog said where the details go.
    expect(vi.mocked(confirmDelete).mock.calls.at(-1)?.[1]).toContain('they move to "D2"');
  });

  it("the heir points at the book's planning note, and Codex entries for the book stay with it", async () => {
    const app = seed({
      "Book/Book — Plan.md": "## Synopsis\n\nThe real synopsis.\n",
      "Codex/Anna.md": '---\ncodex: character\ncodex-project: "[[Book]]"\ncodex-pinned:\n  - "[[Book]]"\n---\nAnna.\n',
      "Codex/Bram.md": '---\ncodex: character\ncodex-project:\n  - "[[Book]]"\n  - "[[Other]]"\n---\nBram.\n',
      "Codex/Cole.md": '---\ncodex: character\ncodex-project: "[[Other]]"\n---\nCole.\n',
    });
    const store = await startStore(app);
    const d1 = store.getProject("Book/Book.md")!;
    await deleteDraft(app.asApp(), d1, false, () => store.getProjects());
    await flushAsync();

    const heir = store.getProject(D2)!;
    expect(heir.inkswell?.overview?.planningNote).toBe("Book/Book — Plan.md");
    expect(findPlanningNote(app.asApp(), heir)?.path).toBe("Book/Book — Plan.md");

    const fm = (p: string) => parseNote(app.vault.raw(p) ?? "").data;
    expect(fm("Codex/Anna.md")["codex-project"]).toBe("[[Book — D2]]");
    expect(fm("Codex/Anna.md")["codex-pinned"]).toEqual(["[[Book — D2]]"]);
    expect(fm("Codex/Bram.md")["codex-project"]).toEqual(["[[Book — D2]]", "[[Other]]"]);
    expect(app.vault.raw("Codex/Cole.md")).toBe('---\ncodex: character\ncodex-project: "[[Other]]"\n---\nCole.\n');
  });

  it("deleting a draft that isn't the base hands nothing over", async () => {
    const app = seed();
    const store = await startStore(app);
    const before = app.vault.raw("Book/Book.md");
    const deleted = await deleteDraft(app.asApp(), store.getProject(D2)!, false, () => store.getProjects());
    await flushAsync();
    expect(deleted).toBe(true);
    expect(app.vault.raw(D2)).toBeUndefined();
    expect(app.vault.raw("Book/Book.md")).toBe(before);
    expect(vi.mocked(confirmDelete).mock.calls.at(-1)?.[1]).not.toContain("they move to");
  });
});

describe("New draft of an imported book", () => {
  it("leaves the importer's mark on the original only", async () => {
    const INDEX = "Book/Book.md";
    const mark = '  imported:\n    from: docx\n    source: Book.docx\n    started: "2026-12-23T13:59+00:00"\n    at: "2026-12-23T14:00+00:00"\n';
    const app = new FakeApp({
      [INDEX]: `---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n    - One\ninkswell:\n  form: serial\n${mark}---\n`,
      "Book/Scenes/One.md": "One prose.\n",
    });
    const store = await startStore(app);
    const source = store.getProject(INDEX)!;
    const copy = await createDraft(app.asApp(), source, source, "Second", "First");
    await flushAsync();
    const inkswellOf = (path: string) => store.getProject(path)?.inkswell;
    expect(inkswellOf(copy!.path)).toMatchObject({ form: "serial" });
    expect(inkswellOf(copy!.path)).not.toHaveProperty("imported");
    expect(inkswellOf(INDEX)?.imported).toMatchObject({ from: "docx", source: "Book.docx" });
  });
});
