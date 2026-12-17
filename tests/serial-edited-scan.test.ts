/**
 * "Edited since posting" (plan D4): the body fingerprint cache and the scan
 * over posted scenes.
 */
import { describe, expect, it } from "vitest";
import { PostedBodyCache, ScanFile, scanEdited } from "../src/serial/edited-scan";
import { postedFingerprint } from "../src/serial/posted";

function setup(bodies: Record<string, string>) {
  const reads: string[] = [];
  const files = new Map<string, ScanFile>(
    Object.keys(bodies).map((p) => [p, { path: p, stat: { mtime: 1 } }])
  );
  const cache = new PostedBodyCache(async (f: ScanFile) => {
    reads.push(f.path);
    return bodies[f.path];
  });
  const touch = (p: string, body: string) => {
    bodies[p] = body;
    const f = files.get(p)!;
    f.stat.mtime += 1;
  };
  return { reads, files, cache, touch, file: (p: string) => files.get(p)! };
}

describe("PostedBodyCache", () => {
  it("reads a body once per mtime", async () => {
    const s = setup({ "a.md": "One." });
    const first = await s.cache.fingerprint(s.file("a.md"));
    expect(first).toBe(postedFingerprint("One."));
    await s.cache.fingerprint(s.file("a.md"));
    expect(s.reads).toEqual(["a.md"]);

    s.touch("a.md", "One, changed.");
    expect(await s.cache.fingerprint(s.file("a.md"))).toBe(postedFingerprint("One, changed."));
    expect(s.reads).toEqual(["a.md", "a.md"]);
  });

  it("retain drops the paths no longer asked about", async () => {
    const s = setup({ "a.md": "A.", "b.md": "B." });
    await s.cache.fingerprint(s.file("a.md"));
    await s.cache.fingerprint(s.file("b.md"));
    s.cache.retain(new Set(["b.md"]));
    await s.cache.fingerprint(s.file("a.md"));
    await s.cache.fingerprint(s.file("b.md"));
    expect(s.reads).toEqual(["a.md", "b.md", "a.md"]);
  });
});

describe("scanEdited", () => {
  it("flags only the posted scenes whose body changed; no hash = never edited", async () => {
    const s = setup({ "a.md": "Same.", "b.md": "Changed.", "c.md": "No hash." });
    const edited = await scanEdited(
      [
        { file: s.file("a.md"), postedHash: postedFingerprint("Same.") },
        { file: s.file("b.md"), postedHash: postedFingerprint("Original.") },
        { file: s.file("c.md"), postedHash: null },
      ],
      s.cache
    );
    expect(edited).toEqual(new Set(["b.md"]));
    // The scene with no hash isn't even read.
    expect(s.reads).toEqual(["a.md", "b.md"]);
  });

  it("edge whitespace isn't an edit (a linter's final newline)", async () => {
    const s = setup({ "a.md": "\nSame.\n\n" });
    const edited = await scanEdited([{ file: s.file("a.md"), postedHash: postedFingerprint("Same.") }], s.cache);
    expect(edited?.size).toBe(0);
  });

  it("stops and returns null once the result is no longer wanted", async () => {
    const s = setup({ "a.md": "A.", "b.md": "B.", "c.md": "C." });
    let wanted = true;
    const scenes = ["a.md", "b.md", "c.md"].map((p) => ({ file: s.file(p), postedHash: "x" }));
    const run = scanEdited(scenes, s.cache, () => wanted);
    wanted = false;
    expect(await run).toBeNull();
    expect(s.reads.length).toBeLessThan(3);
  });
});
