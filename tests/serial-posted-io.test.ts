/**
 * writePosted (src/serial/posted-io.ts) against the FakeApp vault: frontmatter
 * only (bodies byte-identical), skips what needs no write, editors flushed
 * first, one store hold per run released even on failure, and the scene open
 * in Write keeps the writer's text (no conflict) when it's marked mid-typing.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PostedWriteDeps, writePosted } from "../src/serial/posted-io";
import { postedFingerprint } from "../src/serial/posted";
import { writeSceneMeta } from "../src/scenes/scene-meta";
import { SceneSession } from "../src/views/scene-session";
import { FakeApp } from "./fakes/fake-app";

const DIR = "Serial/Scenes";
const CH1 = `${DIR}/Ch 1.md`;
const CH2 = `${DIR}/Ch 2.md`;
const CH3 = `${DIR}/Ch 3.md`;

function seeded(): FakeApp {
  return new FakeApp({
    [CH1]: "---\nstatus: final\n---\nChapter one prose.\n",
    [CH2]: "Chapter two, no frontmatter.\r\nSecond line.\r\n",
    [CH3]: "---\nstatus: written\nposted: 2026-11-02\npostedHash: 5:old\n---\nChapter three.\n",
  });
}

function bodyOf(app: FakeApp, path: string): string {
  const raw = app.vault.raw(path) ?? "";
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? raw.slice(m[0].length) : raw;
}

function fmOf(app: FakeApp, path: string): Record<string, unknown> {
  return (app.metadataCache.getFileCache(app.file(path) as never)?.frontmatter ?? {}) as Record<string, unknown>;
}

interface Spy {
  deps: PostedWriteDeps;
  log: string[];
  marks: string[];
  holds: { open: number; taken: number };
}

function spy(app: FakeApp, flush: () => Promise<void> = async () => {}): Spy {
  const log: string[] = [];
  const marks: string[] = [];
  const holds = { open: 0, taken: 0 };
  return {
    log,
    marks,
    holds,
    deps: {
      app: app.asApp(),
      holdRefresh: () => {
        holds.open++;
        holds.taken++;
        log.push("hold");
        return () => {
          holds.open--;
          log.push("release");
        };
      },
      flushEditors: async () => {
        log.push("flush");
        await flush();
      },
      mark: (p) => {
        marks.push(p);
        log.push(`write ${p}`);
      },
    },
  };
}

describe("writePosted", () => {
  let app: FakeApp;

  beforeEach(() => {
    app = seeded();
  });

  it("posts: date + body hash in frontmatter, bodies byte-identical, other keys kept", async () => {
    const before = [CH1, CH2].map((p) => bodyOf(app, p));
    const s = spy(app);
    const res = await writePosted(s.deps, [app.file(CH1), app.file(CH2)] as never, "post", { date: "2026-12-16" });
    expect(res).toEqual({ changed: 2, done: 2, total: 2 });
    expect([CH1, CH2].map((p) => bodyOf(app, p))).toEqual(before);
    expect(fmOf(app, CH1)).toEqual({
      status: "final",
      posted: "2026-12-16",
      postedHash: postedFingerprint("Chapter one prose.\n"),
    });
    // CRLF body, no frontmatter before: the hash matches the LF text.
    expect(fmOf(app, CH2)["postedHash"]).toBe(postedFingerprint("Chapter two, no frontmatter.\nSecond line.\n"));
  });

  it("flushes editors first, holds the store once, marks each write, releases at the end", async () => {
    const s = spy(app);
    await writePosted(s.deps, [app.file(CH1), app.file(CH2)] as never, "post", { date: "2026-12-16" });
    expect(s.log).toEqual(["flush", "hold", `write ${CH1}`, `write ${CH2}`, "release"]);
    expect(s.holds).toEqual({ open: 0, taken: 1 });
  });

  it("an already-posted scene is skipped without a write (no sync churn)", async () => {
    const raw = app.vault.raw(CH3);
    const s = spy(app);
    const res = await writePosted(s.deps, [app.file(CH3)] as never, "post", { date: "2026-12-16" });
    expect(res.changed).toBe(0);
    expect(s.marks).toEqual([]);
    expect(app.vault.raw(CH3)).toBe(raw);
  });

  it("reports progress for every file, changed or skipped", async () => {
    const seen: string[] = [];
    const s = spy(app);
    await writePosted(s.deps, [app.file(CH1), app.file(CH3)] as never, "post", {
      date: "2026-12-16",
      onProgress: (done, total) => seen.push(`${done}/${total}`),
    });
    expect(seen).toEqual(["1/2", "2/2"]);
  });

  it("unpost removes the keys and skips scenes that never had them", async () => {
    const raw1 = app.vault.raw(CH1);
    const s = spy(app);
    const res = await writePosted(s.deps, [app.file(CH1), app.file(CH3)] as never, "unpost");
    expect(res.changed).toBe(1);
    expect(app.vault.raw(CH1)).toBe(raw1);
    expect(fmOf(app, CH3)).toEqual({ status: "written" });
    expect(bodyOf(app, CH3)).toBe("Chapter three.\n");
  });

  it("stores the hashes it's given (Copy for posting's copied bodies) instead of the files' current ones", async () => {
    const s = spy(app);
    const copied = new Map([
      [CH1, "copied:1"],
      [CH3, "copied:3"],
    ]);
    await writePosted(s.deps, [app.file(CH1), app.file(CH2)] as never, "post", { date: "2026-12-16", hashes: copied });
    expect(fmOf(app, CH1)["postedHash"]).toBe("copied:1");
    // No hash given for CH2: its own body's.
    expect(fmOf(app, CH2)["postedHash"]).toBe(postedFingerprint("Chapter two, no frontmatter.\nSecond line.\n"));
    await writePosted(s.deps, [app.file(CH3)] as never, "update", { hashes: copied });
    expect(fmOf(app, CH3)).toMatchObject({ posted: "2026-11-02", postedHash: "copied:3" });
  });

  it("update stores the current body's hash and keeps the date", async () => {
    const s = spy(app);
    const res = await writePosted(s.deps, [app.file(CH3), app.file(CH1)] as never, "update");
    expect(res.changed).toBe(1); // CH1 isn't posted: untouched
    expect(fmOf(app, CH3)).toMatchObject({ posted: "2026-11-02", postedHash: postedFingerprint("Chapter three.\n") });
    expect(fmOf(app, CH1)["posted"]).toBeUndefined();
  });

  it("a failure stops the run, keeps what's written, and still releases the hold", async () => {
    const s = spy(app);
    const fm = app.fileManager as unknown as { processFrontMatter: (...a: unknown[]) => Promise<void> };
    const original = fm.processFrontMatter.bind(app.fileManager);
    fm.processFrontMatter = (file, fn) =>
      (file as { path: string }).path === CH2 ? Promise.reject(new Error("disk full")) : original(file, fn);
    const res = await writePosted(s.deps, [app.file(CH1), app.file(CH2)] as never, "post", { date: "2026-12-16" });
    expect(res.changed).toBe(1);
    expect(res.done).toBe(1);
    expect((res.error as Error).message).toBe("disk full");
    expect(fmOf(app, CH1)["posted"]).toBe("2026-12-16");
    expect(s.holds.open).toBe(0);
  });

  it("decides from the file, not the metadata cache (it's empty while a just-saved note re-indexes)", async () => {
    // Measured live: right after Write's flush saved the scene, getFileCache
    // returned null. Skipping on that would report "not posted" / "updated"
    // without writing anything.
    const mc = app.metadataCache as unknown as { getFileCache: (f: unknown) => unknown };
    const original = mc.getFileCache.bind(app.metadataCache);
    mc.getFileCache = () => null;
    const s = spy(app);
    try {
      expect((await writePosted(s.deps, [app.file(CH3)] as never, "update")).changed).toBe(1);
      expect((await writePosted(s.deps, [app.file(CH3)] as never, "unpost")).changed).toBe(1);
      // And an already-posted scene is still skipped on a post, cache or not.
      await writePosted(s.deps, [app.file(CH1)] as never, "post", { date: "2026-12-16" });
      const raw = app.vault.raw(CH1);
      expect((await writePosted(s.deps, [app.file(CH1)] as never, "post", { date: "2026-12-20" })).changed).toBe(0);
      expect(app.vault.raw(CH1)).toBe(raw);
    } finally {
      mc.getFileCache = original;
    }
    expect(fmOf(app, CH3)).toEqual({ status: "written" });
  });

  it("two writes from the same pre-state: a status edit and a post both survive", async () => {
    const s = spy(app);
    await Promise.all([
      writeSceneMeta(app.asApp(), app.file(CH1) as never, { status: "revised" }),
      writePosted(s.deps, [app.file(CH1)] as never, "post", { date: "2026-12-16" }),
    ]);
    expect(fmOf(app, CH1)).toMatchObject({ status: "revised", posted: "2026-12-16" });
  });

  it("releases the hold only once the cache has indexed every note it wrote (the refresh must see them)", async () => {
    // The real cache re-indexes a moment after a write. The store's one refresh
    // at release decides by mtime, so a note indexed after it never triggers a
    // re-render: live, the last of 537 chapters showed as unposted.
    vi.stubGlobal("window", globalThis);
    const mc = app.metadataCache as unknown as { trigger: (name: string, ...args: unknown[]) => void };
    const trigger = mc.trigger.bind(mc);
    const late: string[] = [];
    mc.trigger = (name, ...args) => {
      if (name !== "changed") return trigger(name, ...args);
      setTimeout(() => {
        late.push((args[0] as { path: string }).path);
        trigger(name, ...args);
      }, 20);
    };
    const s = spy(app);
    const deps = { ...s.deps, holdRefresh: () => {
      const release = s.deps.holdRefresh();
      return () => {
        s.log.push(`indexed ${late.length}`);
        release();
      };
    } };
    try {
      const result = await writePosted(deps, [app.file(CH1), app.file(CH2)] as never, "post", { date: "2026-12-16" });
      expect(result.changed).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(s.log.slice(-2)).toEqual(["indexed 2", "release"]);
  });
});

describe("writePosted on the scene open in Write", () => {
  it("marked while typing: no conflict, the typed text saves, and the posted keys stay", async () => {
    const app = seeded();
    let doc: string | null = null;
    const states: string[] = [];
    const session = await SceneSession.load({
      app: app.asApp(),
      file: app.file(CH1) as never,
      getDoc: () => doc,
      onStateChange: (st) => states.push(st),
      onReloaded: (b) => (doc = b),
      autosaveMs: 60000,
    });
    doc = session.loadedBody;
    // Typing (unsaved), with the flush the plugin runs first saving it.
    doc = "Chapter one prose, revised before posting.\n";
    session.noteChange();
    const s = spy(app, async () => {
      await session.flush("editor-alive");
    });
    await writePosted(s.deps, [app.file(CH1)] as never, "post", { date: "2026-12-16" });
    // The hash is of what the writer had typed, not the older disk text.
    expect(fmOf(app, CH1)["postedHash"]).toBe(postedFingerprint("Chapter one prose, revised before posting.\n"));
    // The modify event for the frontmatter write: still no conflict.
    await session.handleExternalModify();
    expect(session.state).not.toBe("conflict");
    // Typing goes on; the next save keeps the posted keys.
    doc = "Chapter one prose, revised before posting. And after.\n";
    session.noteChange();
    expect(await session.save()).toBe("saved");
    expect(fmOf(app, CH1)).toMatchObject({ status: "final", posted: "2026-12-16" });
    expect(bodyOf(app, CH1)).toBe("Chapter one prose, revised before posting. And after.\n");
    expect(states).not.toContain("conflict");
  });

  it("marked mid-typing with nothing flushed: still no conflict, the editor keeps its words", async () => {
    const app = seeded();
    let doc: string | null = null;
    const session = await SceneSession.load({
      app: app.asApp(),
      file: app.file(CH1) as never,
      getDoc: () => doc,
      onStateChange: () => {},
      onReloaded: (b) => (doc = b),
      autosaveMs: 60000,
    });
    doc = "Typed but not saved.\n";
    session.noteChange();
    await writePosted(spy(app).deps, [app.file(CH1)] as never, "post", { date: "2026-12-16" });
    await session.handleExternalModify();
    expect(session.state).toBe("dirty");
    expect(doc).toBe("Typed but not saved.\n");
    expect(await session.save()).toBe("saved");
    expect(fmOf(app, CH1)["posted"]).toBe("2026-12-16");
  });
});
