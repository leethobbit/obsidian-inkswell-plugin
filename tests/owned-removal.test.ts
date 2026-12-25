/**
 * planOwnedRemoval (pure): the one "take away only what we made" rule shared
 * by Remove this import, the unfinished-import cleanup and (later) the
 * sample project's Remove. Plus `inkswell.imported` parsing.
 */
import { describe, expect, it } from "vitest";
import { planOwnedRemoval } from "../src/lib/owned-removal";
import { formatImportedAt, parseImported, parseImportedAt } from "../src/import/imported";

const MIN = 60 * 1000;
const T0 = Date.UTC(2026, 11, 23, 14, 0);

describe("planOwnedRemoval", () => {
  const owned = new Set(["Book/Book.md", "Book/S/One.md", "Book/S/Two.md", "Book/Images/a.png"]);

  it("trashes untouched owned files, offers edited ones, keeps the writer's", () => {
    const plan = planOwnedRemoval({
      root: "Book",
      owned,
      files: [
        { path: "Book/Book.md", mtime: T0 + 60 * MIN }, // the index: always goes
        { path: "Book/S/One.md", mtime: T0 + MIN }, // inside the slack
        { path: "Book/S/Two.md", mtime: T0 + 5 * MIN }, // edited
        { path: "Book/Images/a.png", mtime: T0 },
        { path: "Book/S/Mine.md", mtime: T0 + 9 * MIN }, // the writer's own
      ],
      folders: ["Book/S", "Book/Images"],
      since: T0,
      always: new Set(["Book/Book.md"]),
    });
    expect(plan.files).toEqual(["Book/Book.md", "Book/Images/a.png", "Book/S/One.md"]);
    expect(plan.always).toEqual(["Book/Book.md"]);
    expect(plan.edited).toEqual(["Book/S/Two.md"]);
    expect(plan.keep).toEqual(["Book/S/Mine.md"]);
    // S holds a kept note: only Images may go (if empty at the end).
    expect(plan.folders).toEqual(["Book/Images"]);
    expect(plan.trashRoot).toBe(false);
  });

  it("a note made later at an owned path is offered as edited, never trashed unasked", () => {
    const plan = planOwnedRemoval({
      root: "Book",
      owned,
      files: [{ path: "Book/S/One.md", mtime: T0 + 30 * MIN }],
      folders: [],
      since: T0,
    });
    expect(plan.edited).toEqual(["Book/S/One.md"]);
    expect(plan.files).toEqual([]);
    expect(plan.keep).toEqual([]);
  });

  it("everything owned and untouched → the root can go in one move; folders deepest first", () => {
    const plan = planOwnedRemoval({
      root: "Book",
      owned,
      files: [...owned].map((path) => ({ path, mtime: T0 })),
      folders: ["Book/S", "Book/Images", "Book/S/Deep"],
      since: T0,
    });
    expect(plan.trashRoot).toBe(true);
    expect(plan.folders).toEqual(["Book/S/Deep", "Book/Images", "Book/S"]);
  });

  it("a file older than the run isn't ours, even at an owned path (slack on both ends)", () => {
    const at = (path: string, mtime: number) => ({ path, mtime });
    const files = [
      at("Book/Old.md", T0 - 3 * MIN),
      at("Book/Just before.md", T0 - 2 * MIN),
      at("Book/During.md", T0 + 5 * MIN),
      at("Book/Just after.md", T0 + 12 * MIN),
      at("Book/Later.md", T0 + 12 * MIN + 1),
    ];
    const plan = planOwnedRemoval({
      root: "Book",
      owned: new Set(files.map((f) => f.path)),
      files,
      folders: [],
      from: T0,
      since: T0 + 10 * MIN,
    });
    expect(plan.files).toEqual(["Book/During.md", "Book/Just after.md", "Book/Just before.md"]);
    expect(plan.edited).toEqual(["Book/Later.md", "Book/Old.md"]);
    expect(plan.trashRoot).toBe(false);
  });

  it("without `since` there is no edit check: the sample project's rule (R3)", () => {
    // Same answers as src/sample/removal.ts planRemoval on feature/sample-project.
    const generated = new Set(["S/Book/Book.md", "S/Book/Scenes/One.md", "S/Codex/Anna.md"]);
    const keepCase = planOwnedRemoval({
      root: "S",
      owned: generated,
      files: [...generated, "S/Book/Scenes/Mine.md"].map((path) => ({ path, mtime: T0 + 99 * MIN })),
      folders: ["S/Book", "S/Book/Scenes", "S/Codex"],
    });
    expect(keepCase).toMatchObject({
      trashRoot: false,
      files: ["S/Book/Book.md", "S/Book/Scenes/One.md", "S/Codex/Anna.md"],
      edited: [],
      keep: ["S/Book/Scenes/Mine.md"],
      folders: ["S/Codex"],
    });
    const clean = planOwnedRemoval({
      root: "S",
      owned: generated,
      files: [...generated].map((path) => ({ path, mtime: 0 })),
      folders: ["S/Book", "S/Book/Scenes", "S/Codex"],
    });
    expect(clean.trashRoot).toBe(true);
  });
});

describe("inkswell.imported", () => {
  it("formats local time with its UTC offset and parses back to the same instant", () => {
    const at = formatImportedAt(new Date(T0 + 37 * 1000));
    expect(at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    // Minute precision: the seconds are dropped.
    expect(parseImportedAt(at)).toBe(T0);
  });

  it("reads an offset, Z, or plain local time; rejects junk", () => {
    expect(parseImportedAt("2026-12-23T09:00-05:00")).toBe(T0);
    expect(parseImportedAt("2026-12-23T14:00Z")).toBe(T0);
    expect(parseImportedAt("2026-12-23T14:00")).toBe(new Date(2026, 11, 23, 14, 0).getTime());
    expect(parseImportedAt("yesterday")).toBeNull();
    expect(parseImportedAt("2026-13-01T00:00")).toBeNull();
  });

  it("parseImported needs from + a readable start and end; source is lenient", () => {
    const started = "2026-12-23T13:58+00:00";
    const at = "2026-12-23T14:00+00:00";
    expect(parseImported({ from: "docx", source: "Book.docx", started, at })).toEqual({
      from: "docx",
      source: "Book.docx",
      started,
      at,
    });
    expect(parseImported({ from: "md", started, at: "2026-12-23T14:00" })?.source).toBe("");
    expect(parseImported({ from: "rtf", started, at })).toBeNull();
    expect(parseImported({ from: "md", started, at: 5 })).toBeNull();
    expect(parseImported({ from: "md", at })).toBeNull(); // no start: an older note couldn't be told apart
    expect(parseImported(undefined)).toBeNull();
    expect(parseImported(["md"])).toBeNull();
  });
});
