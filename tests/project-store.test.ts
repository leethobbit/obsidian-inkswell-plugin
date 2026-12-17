/**
 * ProjectStore over the in-memory vault: vault-wide discovery via frontmatter,
 * nested-scene re-parse, unknown/ignored file classification, event-driven
 * refresh, and the Tier-1 rename self-heal (index rewritten, bodies untouched).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { ProjectStore } from "../src/projects/project-store";
import { FakeApp, flushAsync } from "./fakes/fake-app";

const ALPHA_INDEX = `---
longform:
  format: scenes
  title: Alpha Book
  sceneFolder: Scenes
  scenes:
    - First
    - - Nested A
      - Nested B
  ignoredFiles:
    - Research
inkswell:
  overview:
    theme: Grief
---
Alpha planning body.
`;

function seededApp(): FakeApp {
  return new FakeApp({
    "Books/Alpha/Alpha.md": ALPHA_INDEX,
    "Books/Alpha/Scenes/First.md": "First prose.\n",
    "Books/Alpha/Scenes/Nested A.md": "Nested A prose.\n",
    "Books/Alpha/Scenes/Nested B.md": "Nested B prose.\n",
    "Books/Alpha/Scenes/Stray.md": "Not in the index.\n",
    "Books/Alpha/Scenes/Research.md": "Ignored by the index.\n",
    "Solo.md": "---\nlongform:\n  format: single\n  title: Zolo Single\n---\nBody.\n",
    "Diary.md": "No frontmatter, not a project.\n",
  });
}

describe("ProjectStore", () => {
  let app: FakeApp;
  let store: ProjectStore;

  beforeEach(async () => {
    app = seededApp();
    store = new ProjectStore(app.asApp());
    store.load(); // Component lifecycle → onload → subscribe + initial refresh
    await flushAsync();
  });

  it("discovers projects vault-wide by the longform key, sorted by title", () => {
    const projects = store.getProjects();
    expect(projects.map((p) => p.draft.title)).toEqual(["Alpha Book", "Zolo Single"]);
    expect(projects.map((p) => p.vaultPath)).toEqual(["Books/Alpha/Alpha.md", "Solo.md"]);
  });

  it("re-parses the nested scenes array with correct indents and resolved paths", () => {
    const alpha = store.getProject("Books/Alpha/Alpha.md");
    expect(alpha?.draft.format).toBe("scenes");
    expect(alpha?.scenes).toEqual([
      { title: "First", indent: 0, path: "Books/Alpha/Scenes/First.md" },
      { title: "Nested A", indent: 1, path: "Books/Alpha/Scenes/Nested A.md" },
      { title: "Nested B", indent: 1, path: "Books/Alpha/Scenes/Nested B.md" },
    ]);
    expect(alpha?.inkswell?.overview?.theme).toBe("Grief");
  });

  it("flags an archived scene, and clears the flag when it's unarchived (#83)", async () => {
    const first = app.file("Books/Alpha/Scenes/First.md") as never;
    const flagged = () =>
      store.getProject("Books/Alpha/Alpha.md")?.scenes.filter((s) => s.inactive).map((s) => s.title);
    expect(flagged()).toEqual([]);

    await app.fileManager.processFrontMatter(first, (fm) => {
      fm["inactive"] = true;
    });
    await flushAsync();
    expect(flagged()).toEqual(["First"]);

    await app.fileManager.processFrontMatter(first, (fm) => {
      delete fm["inactive"];
    });
    await flushAsync();
    expect(flagged()).toEqual([]);
  });

  it("classifies folder contents: unknown files listed, ignored files excluded", () => {
    const alpha = store.getProject("Books/Alpha/Alpha.md");
    expect(alpha?.unknownFiles).toEqual(["Stray"]);
  });

  it("findSceneByPath resolves a scene to its project", () => {
    const hit = store.findSceneByPath("Books/Alpha/Scenes/Nested B.md");
    expect(hit?.project.vaultPath).toBe("Books/Alpha/Alpha.md");
    expect(hit?.scene.title).toBe("Nested B");
  });

  it("refreshes when the index frontmatter changes (metadata event driven)", async () => {
    const index = app.file("Books/Alpha/Alpha.md");
    await app.fileManager.processFrontMatter(index as never, (fm) => {
      const lf = fm["longform"] as Record<string, unknown>;
      lf["scenes"] = ["First"];
    });
    await flushAsync();
    expect(store.getProject("Books/Alpha/Alpha.md")?.scenes.map((s) => s.title)).toEqual([
      "First",
    ]);
    // Dropped scenes become unknown files rather than silently vanishing.
    expect(store.getProject("Books/Alpha/Alpha.md")?.unknownFiles.sort()).toEqual([
      "Nested A",
      "Nested B",
      "Stray",
    ]);
  });

  it("trusts the index's own text when the metadata cache lags behind it", async () => {
    // A sync burst: the index lands without its `inkswell` block (another
    // device emptied it, e.g. Change form to novel), and a refresh started by
    // another note's `changed` reads it before Obsidian re-indexes it. The
    // cache's stale block must not win, nor stay pinned once the cache catches up.
    const path = "Books/Alpha/Alpha.md";
    const index = app.file(path);
    const mc = app.metadataCache;
    const live = mc.getFileCache.bind(mc);
    const stale = live(index as never);
    mc.getFileCache = (f) => (f.path === path ? stale : live(f));
    await app.vault.modify(index as never, ALPHA_INDEX.replace("inkswell:\n  overview:\n    theme: Grief\n", ""));
    await flushAsync();
    expect(store.getProject(path)?.draft.title).toBe("Alpha Book");
    expect(store.getProject(path)?.inkswell ?? null).toBeNull();

    mc.getFileCache = live;
    mc.trigger("changed", index);
    await flushAsync();
    expect(store.getProject(path)?.draft.title).toBe("Alpha Book");
    expect(store.getProject(path)?.inkswell ?? null).toBeNull();
  });

  it("reports which paths changed in each notify (self-write soft-refresh contract)", async () => {
    const batches: Array<ReadonlySet<string> | undefined> = [];
    const unsub = store.subscribe((_, changed) => batches.push(changed));
    expect(batches).toEqual([undefined]); // subscribe-time snapshot has no diff

    // A scene frontmatter edit names the SCENE file, not its project index.
    await app.fileManager.processFrontMatter(
      app.file("Books/Alpha/Scenes/First.md") as never,
      (fm) => {
        fm["status"] = "written";
      }
    );
    await flushAsync();
    expect(batches.length).toBe(2);
    expect([...(batches[1] ?? [])]).toEqual(["Books/Alpha/Scenes/First.md"]);

    // A codex note edit names the codex note.
    await app.fileManager.processFrontMatter(app.file("Diary.md") as never, (fm) => {
      fm["codex"] = "character";
    });
    await flushAsync();
    expect(batches.length).toBe(3);
    expect([...(batches[2] ?? [])]).toEqual(["Diary.md"]);

    // An index structure edit names the index (project entry + its own mtime),
    // plus the scene files it dropped from the resolved set.
    await app.fileManager.processFrontMatter(
      app.file("Books/Alpha/Alpha.md") as never,
      (fm) => {
        const lf = fm["longform"] as Record<string, unknown>;
        lf["scenes"] = ["First"];
      }
    );
    await flushAsync();
    expect(batches.length).toBe(4);
    expect(batches[3]?.has("Books/Alpha/Alpha.md")).toBe(true);
    unsub();
  });

  it("skips notify for edits to notes no panel renders, notifies for scene changes", async () => {
    let calls = 0;
    const unsub = store.subscribe(() => calls++);
    expect(calls).toBe(1); // fires immediately with the current snapshot

    // Unrelated note: refresh runs but the fingerprint is unchanged → no notify.
    await app.vault.modify(app.file("Diary.md") as never, "Edited diary.\n");
    await flushAsync();
    expect(calls).toBe(1);

    // Scene frontmatter drives badges → must notify.
    await app.fileManager.processFrontMatter(
      app.file("Books/Alpha/Scenes/First.md") as never,
      (fm) => {
        fm["status"] = "written";
      }
    );
    await flushAsync();
    expect(calls).toBe(2);

    // A note GAINING a codex key enters the watched set → notify.
    await app.fileManager.processFrontMatter(app.file("Diary.md") as never, (fm) => {
      fm["codex"] = "character";
    });
    await flushAsync();
    expect(calls).toBe(3);

    // …and editing that codex note keeps notifying (codex panel renders it).
    await app.vault.modify(
      app.file("Diary.md") as never,
      "---\ncodex: character\n---\nBio.\n"
    );
    await flushAsync();
    expect(calls).toBe(4);
    unsub();
  });

  describe("holdRefresh (bulk writes)", () => {
    const SCENES = ["First", "Nested A", "Nested B"].map((s) => `Books/Alpha/Scenes/${s}.md`);
    const stamp = (path: string) =>
      app.fileManager.processFrontMatter(app.file(path) as never, (fm) => {
        fm["posted"] = "2026-12-16";
      });

    it("N writes under a hold make exactly one notify, naming every path", async () => {
      const batches: Array<ReadonlySet<string> | undefined> = [];
      const unsub = store.subscribe((_, changed) => batches.push(changed));
      const release = store.holdRefresh();
      for (const p of SCENES) {
        await stamp(p);
        await flushAsync();
      }
      expect(batches.length).toBe(1); // only the subscribe-time call so far
      release();
      await flushAsync();
      expect(batches.length).toBe(2);
      expect([...(batches[1] ?? [])].sort()).toEqual([...SCENES].sort());
      unsub();
    });

    it("a hold with no events in it releases without a refresh", async () => {
      let calls = 0;
      const unsub = store.subscribe(() => calls++);
      store.holdRefresh()();
      await flushAsync();
      expect(calls).toBe(1);
      unsub();
    });

    it("nested holds: only the last release refreshes, and a release counts once", async () => {
      let calls = 0;
      const unsub = store.subscribe(() => calls++);
      const outer = store.holdRefresh();
      const inner = store.holdRefresh();
      await stamp(SCENES[0]);
      await flushAsync();
      inner();
      inner(); // a second call must not release the outer hold
      await flushAsync();
      expect(calls).toBe(1);
      await stamp(SCENES[1]);
      await flushAsync();
      expect(calls).toBe(1);
      outer();
      await flushAsync();
      expect(calls).toBe(2);
      unsub();
    });

    it("a throw inside the hold still releases it when released in finally", async () => {
      let calls = 0;
      const unsub = store.subscribe(() => calls++);
      const run = async () => {
        const release = store.holdRefresh();
        try {
          await stamp(SCENES[0]);
          throw new Error("disk full");
        } finally {
          release();
        }
      };
      await expect(run()).rejects.toThrow("disk full");
      await flushAsync();
      expect(calls).toBe(2);
      // …and the store is live again afterwards.
      await stamp(SCENES[1]);
      await flushAsync();
      expect(calls).toBe(3);
      unsub();
    });
  });

  describe("rename self-heal (Tier 1)", () => {
    it("rewrites the scene's title in the index after an external file rename", async () => {
      const sceneBodies = {
        first: app.vault.raw("Books/Alpha/Scenes/First.md"),
        a: app.vault.raw("Books/Alpha/Scenes/Nested A.md"),
        b: app.vault.raw("Books/Alpha/Scenes/Nested B.md"),
      };
      const file = app.file("Books/Alpha/Scenes/Nested A.md");
      await app.vault.rename(file as never, "Books/Alpha/Scenes/Renamed A.md");
      await flushAsync();

      const alpha = store.getProject("Books/Alpha/Alpha.md");
      expect(alpha?.scenes.map((s) => s.title)).toEqual(["First", "Renamed A", "Nested B"]);
      // Indent level survived the title rewrite (nested-array encoding intact).
      expect(alpha?.scenes.find((s) => s.title === "Renamed A")?.indent).toBe(1);
      expect(alpha?.scenes.find((s) => s.title === "Renamed A")?.path).toBe(
        "Books/Alpha/Scenes/Renamed A.md"
      );
      // Scene bodies were never touched by the heal.
      expect(app.vault.raw("Books/Alpha/Scenes/Renamed A.md")).toBe(sceneBodies.a);
      expect(app.vault.raw("Books/Alpha/Scenes/First.md")).toBe(sceneBodies.first);
      expect(app.vault.raw("Books/Alpha/Scenes/Nested B.md")).toBe(sceneBodies.b);
    });

    it("keeps the index untouched when a NON-scene file in the folder is renamed", async () => {
      const indexBefore = app.vault.raw("Books/Alpha/Alpha.md");
      const file = app.file("Books/Alpha/Scenes/Stray.md");
      await app.vault.rename(file as never, "Books/Alpha/Scenes/Stray Renamed.md");
      await flushAsync();
      // Stray isn't in the index — no heal, no index write at all.
      expect(app.vault.raw("Books/Alpha/Alpha.md")).toBe(indexBefore);
      expect(store.getProject("Books/Alpha/Alpha.md")?.unknownFiles).toEqual([
        "Stray Renamed",
      ]);
    });

    it("does not heal a move to a different folder (Tier 2 territory)", async () => {
      const file = app.file("Books/Alpha/Scenes/Nested B.md");
      await app.vault.rename(file as never, "Books/Alpha/Nested B.md");
      await flushAsync();

      const alpha = store.getProject("Books/Alpha/Alpha.md");
      expect(alpha?.scenes.map((s) => s.title)).toEqual(["First", "Nested A", "Nested B"]);
      // Title kept, but the path no longer resolves — reconcile UI's job now.
      expect(alpha?.scenes.find((s) => s.title === "Nested B")?.path).toBeNull();
    });
  });
});

describe("ProjectStore — index notes it can't read (#69)", () => {
  const BROKEN = [
    "---",
    "longform:",
    "  format: scenes",
    "  title: Broken Book",
    "  sceneFolder: Scenes",
    "  scenes:",
    "    - One",
    "   - Two",
    "---",
    "",
  ].join("\n");
  const FIXED = BROKEN.replace("   - Two", "    - Two");

  let app: FakeApp;
  let store: ProjectStore;

  beforeEach(async () => {
    app = new FakeApp({
      "Broken/Broken.md": BROKEN,
      "Broken/Scenes/One.md": "One prose.\n",
      "Broken/Scenes/Two.md": "Two prose.\n",
      "Notes/Messy.md": "---\ntags:\n  - a\n - b\n---\nNot a book.\n",
      "Notes/Other tool.md": "---\nlongform: true\n---\nSome other plugin's flag.\n",
      "Solo.md": "---\nlongform:\n  format: single\n  title: Solo\n---\nBody.\n",
    });
    store = new ProjectStore(app.asApp());
    store.load();
    await flushAsync();
  });

  it("lists a book whose index YAML won't parse instead of dropping it in silence", () => {
    expect(store.getProjects().map((p) => p.draft.title)).toEqual(["Solo"]);
    expect(store.getUnreadable()).toEqual([{ path: "Broken/Broken.md", reason: "yaml", line: 8 }]);
  });

  it("brings the book back, and notifies, once the note is fixed", async () => {
    const batches: Array<ReadonlySet<string> | undefined> = [];
    const unsub = store.subscribe((_, changed) => batches.push(changed));
    await app.vault.modify(app.file("Broken/Broken.md") as never, FIXED);
    await flushAsync();
    expect(store.getUnreadable()).toEqual([]);
    expect(store.getProject("Broken/Broken.md")?.scenes.map((s) => s.title)).toEqual(["One", "Two"]);
    expect(batches.at(-1)?.has("Broken/Broken.md")).toBe(true);
    unsub();
  });

  it("notifies when a readable index breaks, so Home re-renders", async () => {
    await app.vault.modify(app.file("Broken/Broken.md") as never, FIXED);
    await flushAsync();
    const batches: Array<ReadonlySet<string> | undefined> = [];
    const unsub = store.subscribe((_, changed) => batches.push(changed));
    await app.vault.modify(app.file("Broken/Broken.md") as never, BROKEN);
    await flushAsync();
    expect(store.getProject("Broken/Broken.md")).toBeUndefined();
    expect(store.getUnreadable().map((u) => u.path)).toEqual(["Broken/Broken.md"]);
    expect(batches.at(-1)?.has("Broken/Broken.md")).toBe(true);
    unsub();
  });

  it("reports a longform block with no format and no scenes", async () => {
    const index = app.file("Broken/Broken.md");
    await app.vault.modify(index as never, "---\nlongform:\n  title: Broken Book\n---\n");
    await flushAsync();
    expect(store.getUnreadable()).toEqual([{ path: "Broken/Broken.md", reason: "longform" }]);
  });

  it("reads a broken note once per change, not on every refresh", async () => {
    const reads: string[] = [];
    const vault = app.vault as unknown as { cachedRead: (f: { path: string }) => Promise<string> };
    const original = vault.cachedRead.bind(app.vault);
    vault.cachedRead = (f) => {
      reads.push(f.path);
      return original(f);
    };
    // An unrelated edit refreshes the store; the unchanged broken notes aren't re-read.
    let notified = 0;
    const unsub = store.subscribe(() => notified++);
    await app.vault.modify(
      app.file("Solo.md") as never,
      "---\nlongform:\n  format: single\n  title: Solo\n---\nBody, revised.\n"
    );
    await flushAsync();
    unsub();
    expect(notified).toBe(2); // the subscribe-time call, then the refresh
    expect(reads.filter((p) => p === "Broken/Broken.md" || p === "Notes/Messy.md")).toEqual([]);
    expect(store.getUnreadable().map((u) => u.path)).toEqual(["Broken/Broken.md"]);
  });
});
