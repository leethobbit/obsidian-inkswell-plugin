/**
 * The Revision log scans its whole book on every scene switch and save; the
 * cache (todo-scan-cache.ts) makes an unchanged scene cost nothing. It must
 * never hand back markers for a file that changed since, or for another
 * marker set.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_MARKERS, markerSet } from "../src/lib/placeholders";
import { TodoScanCache, fileStamp } from "../src/revisions/todo-scan-cache";
import { scanProjectTodos } from "../src/revisions/todos-scan";
import { FakeApp } from "./fakes/fake-app";

const SCENES = [
  { title: "One", path: "B/One.md" },
  { title: "Two", path: "B/Two.md" },
  { title: "Three", path: "B/Three.md" },
];

function seed(): { app: FakeApp; reads: string[] } {
  const app = new FakeApp({
    "B/One.md": "---\nstatus: draft\n---\nOne [TODO: a] here.\n",
    "B/Two.md": "Two has none.\n",
    "B/Three.md": "Three [NOTE: b].\n",
  });
  const reads: string[] = [];
  const read = app.vault.cachedRead.bind(app.vault);
  app.vault.cachedRead = async (file) => {
    reads.push(file.path);
    return read(file);
  };
  return { app, reads };
}

describe("TodoScanCache", () => {
  it("answers only for the stamp it was stored at", () => {
    const cache = new TodoScanCache();
    cache.begin(DEFAULT_MARKERS);
    cache.set("a.md", "5:10", []);
    expect(cache.get("a.md", "5:10")).toEqual([]);
    expect(cache.get("a.md", "6:10")).toBeUndefined();
    expect(cache.get("a.md", "5:11")).toBeUndefined();
  });

  it("forgets everything for another marker set", () => {
    const cache = new TodoScanCache();
    cache.begin(DEFAULT_MARKERS);
    cache.set("a.md", "1:1", []);
    cache.begin(DEFAULT_MARKERS);
    expect(cache.get("a.md", "1:1")).toEqual([]);
    cache.begin(markerSet({ hidden: ["todo"] }));
    expect(cache.get("a.md", "1:1")).toBeUndefined();
  });

  it("stamps a file by mtime and size", () => {
    expect(fileStamp({ mtime: 12, size: 34 })).toBe("12:34");
  });
});

describe("scanProjectTodos with a cache", () => {
  it("reads a scene again only after it changed", async () => {
    const { app, reads } = seed();
    const cache = new TodoScanCache();
    const first = await scanProjectTodos(app.asApp(), SCENES, DEFAULT_MARKERS, cache);
    expect(first.map((g) => g.title)).toEqual(["One", "Three"]);
    expect(reads).toHaveLength(3);

    reads.length = 0;
    const again = await scanProjectTodos(app.asApp(), SCENES, DEFAULT_MARKERS, cache);
    expect(reads).toEqual([]);
    expect(again).toEqual(first);

    // A save that adds a marker to Two: only Two is read, and its marker shows.
    await app.vault.modify(app.file("B/Two.md"), "Two has [TODO: c] now.\n");
    const after = await scanProjectTodos(app.asApp(), SCENES, DEFAULT_MARKERS, cache);
    expect(reads).toEqual(["B/Two.md"]);
    expect(after.map((g) => [g.title, g.todos.map((t) => t.token)])).toEqual([
      ["One", ["[TODO: a]"]],
      ["Two", ["[TODO: c]"]],
      ["Three", ["[NOTE: b]"]],
    ]);
  });

  it("a marker taken out of a scene is gone on the next scan", async () => {
    const { app } = seed();
    const cache = new TodoScanCache();
    await scanProjectTodos(app.asApp(), SCENES, DEFAULT_MARKERS, cache);
    await app.vault.modify(app.file("B/One.md"), "---\nstatus: draft\n---\nOne here.\n");
    const after = await scanProjectTodos(app.asApp(), SCENES, DEFAULT_MARKERS, cache);
    expect(after.map((g) => g.title)).toEqual(["Three"]);
  });

  it("drops scenes the book no longer lists", async () => {
    const { app } = seed();
    const cache = new TodoScanCache();
    await scanProjectTodos(app.asApp(), SCENES, DEFAULT_MARKERS, cache);
    expect(cache.size).toBe(3);
    await scanProjectTodos(app.asApp(), SCENES.slice(0, 1), DEFAULT_MARKERS, cache);
    expect(cache.size).toBe(1);
  });
});
