/**
 * The base draft (where story-level details live) over a real ProjectStore:
 * a sync copy of the index never takes over, and the choice doesn't follow the
 * vault's listing order (data-safety review 2026-12, #25 #31).
 */
import { describe, expect, it } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { baseDraftFor } from "../src/projects/stories";
import { Project } from "../src/projects/types";
import { FakeApp, flushAsync } from "./fakes/fake-app";

async function startStore(app: FakeApp): Promise<ProjectStore> {
  const store = new ProjectStore(app.asApp());
  store.load();
  await flushAsync();
  return store;
}

/** Seeded in sorted path order: what an alphabetical (NTFS) listing yields at startup. */
function sortedSeed(seed: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(seed).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function book(logline: string): string {
  return `---\nlongform:\n  format: scenes\n  title: Book\n  sceneFolder: Scenes\n  scenes:\n    - One\ninkswell:\n  overview:\n    logline: ${logline}\n---\n# Book\n`;
}

describe("base draft over the store", () => {
  it("a sync conflict copy of the index never becomes the story's base draft (#25)", async () => {
    const INDEX = "Books/Novel/Index.md";
    const CONFLICT = "Books/Novel/Index (Conflicted copy Phone 202612221530).md";
    const text =
      "---\nlongform:\n  format: scenes\n  title: Novel\n  sceneFolder: Scenes\n  scenes:\n    - One\ninkswell:\n  goals:\n    target: 90000\n---\n";
    // " (" sorts before ".md", so the copy is listed first.
    const app = new FakeApp(sortedSeed({ [CONFLICT]: text, [INDEX]: text, "Books/Novel/Scenes/One.md": "One.\n" }));
    const store = await startStore(app);
    const projects = store.getProjects();
    expect(projects.map((p) => p.vaultPath)).toEqual([CONFLICT, INDEX]);

    const original = store.getProject(INDEX) as Project;
    expect(baseDraftFor(projects, original).vaultPath).toBe(INDEX);
    expect(baseDraftFor(projects, store.getProject(CONFLICT) as Project).vaultPath).toBe(INDEX);
  });

  it("the base draft doesn't depend on the vault's listing order (#31)", async () => {
    const BOOK = book("Current");
    const DUP = book("Stale copy");

    // Session 1: the sync duplicate arrives mid-session (appended to the listing).
    const live = new FakeApp({ "Book/Book.md": BOOK, "Book/Scenes/One.md": "Prose.\n" });
    const liveStore = await startStore(live);
    await live.vault.create("Book/Book 2.md", DUP);
    await flushAsync();
    expect(liveStore.getProjects()).toHaveLength(2);
    const liveBase = baseDraftFor(liveStore.getProjects(), liveStore.getProject("Book/Book.md")!);

    // Session 2 (restart, or the other device): same files, sorted listing
    // ("Book 2.md" sorts before "Book.md": ' ' < '.').
    const restarted = new FakeApp(
      sortedSeed({ "Book/Book 2.md": DUP, "Book/Book.md": BOOK, "Book/Scenes/One.md": "Prose.\n" })
    );
    const restartedStore = await startStore(restarted);
    expect(restartedStore.getProjects().map((p) => p.vaultPath)).toEqual(["Book/Book 2.md", "Book/Book.md"]);
    const restartedBase = baseDraftFor(restartedStore.getProjects(), restartedStore.getProject("Book/Book.md")!);

    expect(liveBase.vaultPath).toBe("Book/Book.md");
    expect(restartedBase.vaultPath).toBe("Book/Book.md");
    expect(restartedBase.inkswell?.overview?.logline).toBe("Current");
  });
});
