/**
 * Set scene word targets (bulk): the pure rules (src/scenes/word-target.ts)
 * and the write through writeFrontmatterBulk against the FakeApp vault:
 * frontmatter only (bodies byte-identical), existing targets kept unless the
 * writer says otherwise, and the edit re-checked on the CURRENT frontmatter.
 */
import { describe, expect, it } from "vitest";
import { writeFrontmatterBulk, BulkWriteDeps } from "../src/lib/bulk-frontmatter";
import {
  applyWordTarget,
  hasWordTarget,
  parseWordTarget,
  wordTargetChanges,
} from "../src/scenes/word-target";
import { FakeApp } from "./fakes/fake-app";

describe("hasWordTarget", () => {
  it("counts only a finite number above 0", () => {
    expect(hasWordTarget({ targetWords: 3000 })).toBe(true);
    expect(hasWordTarget({})).toBe(false);
    expect(hasWordTarget({ targetWords: 0 })).toBe(false);
    expect(hasWordTarget({ targetWords: -5 })).toBe(false);
    expect(hasWordTarget({ targetWords: "3000" })).toBe(false);
    expect(hasWordTarget({ targetWords: Number.NaN })).toBe(false);
  });
});

describe("applyWordTarget", () => {
  it("keeps an existing target when asked", () => {
    const fm: Record<string, unknown> = { targetWords: 1200 };
    expect(applyWordTarget(fm, 3000, true)).toBe(false);
    expect(fm.targetWords).toBe(1200);
  });

  it("overwrites an existing target when not keeping", () => {
    const fm: Record<string, unknown> = { targetWords: 1200 };
    expect(applyWordTarget(fm, 3000, false)).toBe(true);
    expect(fm.targetWords).toBe(3000);
  });

  it("replaces a non-target value even when keeping", () => {
    const fm: Record<string, unknown> = { targetWords: "lots", status: "draft" };
    expect(applyWordTarget(fm, 3000, true)).toBe(true);
    expect(fm).toEqual({ targetWords: 3000, status: "draft" });
  });

  it("reports no change when the target is already that number", () => {
    expect(wordTargetChanges({ targetWords: 3000 }, 3000, false)).toBe(false);
  });
});

describe("parseWordTarget", () => {
  it("reads whole numbers, with commas or spaces", () => {
    expect(parseWordTarget("3000")).toBe(3000);
    expect(parseWordTarget(" 3,000 ")).toBe(3000);
    expect(parseWordTarget("3 000")).toBe(3000);
  });

  it("refuses empty, zero, negative and decimal input", () => {
    for (const bad of ["", "0", "-100", "2.5", "abc", "1e4"]) expect(parseWordTarget(bad)).toBeNull();
  });
});

const A = "Book/Scenes/A.md";
const B = "Book/Scenes/B.md";
const C = "Book/Scenes/C.md";

function seeded(): FakeApp {
  return new FakeApp({
    [A]: "---\nstatus: draft\n---\nScene A prose.\n",
    [B]: "Scene B, no frontmatter.\r\nSecond line.\r\n",
    [C]: "---\nstatus: written\ntargetWords: 1200\n---\nScene C.\n",
  });
}

function deps(app: FakeApp, marks: string[] = []): BulkWriteDeps {
  return {
    app: app.asApp(),
    holdRefresh: () => () => {},
    flushEditors: async () => {},
    mark: (p) => marks.push(p),
  };
}

function bodyOf(app: FakeApp, path: string): string {
  const raw = app.vault.raw(path) ?? "";
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? raw.slice(m[0].length) : raw;
}

function targetOf(app: FakeApp, path: string): unknown {
  return (app.metadataCache.getFileCache(app.file(path) as never)?.frontmatter as Record<string, unknown> | undefined)
    ?.targetWords;
}

function decide(target: number, keep: boolean) {
  return (fm: Record<string, unknown>) =>
    wordTargetChanges(fm, target, keep)
      ? (current: Record<string, unknown>) => void applyWordTarget(current, target, keep)
      : null;
}

describe("bulk scene word targets", () => {
  const files = (app: FakeApp) => [app.file(A), app.file(B), app.file(C)] as never;

  it("sets the target on scenes without one and keeps existing ones", async () => {
    const app = seeded();
    const before = [A, B, C].map((p) => bodyOf(app, p));
    const marks: string[] = [];
    const res = await writeFrontmatterBulk(deps(app, marks), files(app), decide(3000, true));
    expect(res).toEqual({ changed: 2, done: 3, total: 3 });
    expect([A, B, C].map((p) => targetOf(app, p))).toEqual([3000, 3000, 1200]);
    expect(marks).toEqual([A, B]);
    expect([A, B, C].map((p) => bodyOf(app, p))).toEqual(before);
  });

  it("overwrites existing targets when not keeping", async () => {
    const app = seeded();
    const res = await writeFrontmatterBulk(deps(app), files(app), decide(3000, false));
    expect(res.changed).toBe(3);
    expect(targetOf(app, C)).toBe(3000);
  });

  it("a second run changes nothing", async () => {
    const app = seeded();
    await writeFrontmatterBulk(deps(app), files(app), decide(3000, false));
    const res = await writeFrontmatterBulk(deps(app), files(app), decide(3000, false));
    expect(res.changed).toBe(0);
  });

  it("re-checks the current frontmatter inside the write: a target set meanwhile is kept", () => {
    // Decided on "no target"; by the time the write runs the writer has set one in the Inspector.
    const edit = decide(3000, true)({});
    expect(edit).not.toBeNull();
    const current: Record<string, unknown> = { targetWords: 900 };
    edit?.(current);
    expect(current.targetWords).toBe(900);
  });

  it("stops at a failure and reports what it did", async () => {
    const app = seeded();
    const d = deps(app);
    let calls = 0;
    const failing: BulkWriteDeps = {
      ...d,
      app: {
        ...d.app,
        vault: d.app.vault,
        metadataCache: d.app.metadataCache,
        fileManager: {
          processFrontMatter: async (f: never, fn: (fm: Record<string, unknown>) => void) => {
            if (++calls === 2) throw new Error("disk full");
            return d.app.fileManager.processFrontMatter(f, fn);
          },
        },
      } as never,
    };
    const res = await writeFrontmatterBulk(failing, files(app), decide(3000, false));
    expect(res.changed).toBe(1);
    expect(res.done).toBe(1);
    expect(res.error).toBeInstanceOf(Error);
    expect(targetOf(app, A)).toBe(3000);
    expect(targetOf(app, B)).toBeUndefined();
  });
});
