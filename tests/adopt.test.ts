/**
 * Using a note the writer already has as a codex entry (Reddit, 2026-12: Codex
 * → New made a near-empty second "Anna" beside the writer's own). The rules
 * (adopt.ts) and the frontmatter-only write (adoptEntity).
 */
import { describe, expect, it } from "vitest";
import { AdoptContext, isAdoptable, pickAdoptable } from "../src/codex/adopt";
import { adoptEntity, getCodexEntities } from "../src/codex/codex-store";
import { buildClassifierIndex } from "../src/tracking/classify";
import { FakeApp } from "./fakes/fake-app";

function ctx(over: Partial<AdoptContext["index"]> = {}): AdoptContext {
  return {
    index: { ...buildClassifierIndex([]), ...over },
    templateFolder: "Writing/Templates",
  };
}

const note = (path: string, frontmatter?: Record<string, unknown>, extension = "md") => ({
  path,
  extension,
  frontmatter,
  basename: path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, ""),
});

describe("isAdoptable", () => {
  it("takes a plain note, with or without properties", () => {
    expect(isAdoptable(note("People/Anna.md"), ctx())).toBe(true);
    expect(isAdoptable(note("People/Anna.md", { tags: ["cast"] }), ctx())).toBe(true);
    expect(isAdoptable(note("Anna.md"), ctx())).toBe(true);
  });

  it("refuses a note that is already an entry, whatever its type", () => {
    expect(isAdoptable(note("People/Anna.md", { codex: "character" }), ctx())).toBe(false);
    expect(isAdoptable(note("People/Anna.md", { codex: "dragon" }), ctx())).toBe(false);
    // An unusable value isn't an entry (discovery skips it), so it may become one.
    expect(isAdoptable(note("People/Anna.md", { codex: "" }), ctx())).toBe(true);
  });

  it("refuses notes Inkswell owns or reads as something else", () => {
    expect(isAdoptable(note("Book/Book.md", { longform: { format: "scenes" } }), ctx())).toBe(false);
    expect(isAdoptable(note("Log/Desk.md", { "inkswell-log": "abc" }), ctx())).toBe(false);
    expect(isAdoptable(note("X/Character.md", { "codex-fields": ["role"] }), ctx())).toBe(false);
    expect(isAdoptable(note("X/Scene.md", { "scene-fields": ["mood"] }), ctx())).toBe(false);
    expect(isAdoptable(note("Writing/Templates/Character.md"), ctx())).toBe(false);
    expect(isAdoptable(note("Writing/Templates/Old/Character.md"), ctx())).toBe(false);
    expect(isAdoptable(note("People/Anna.pdf", undefined, "pdf"), ctx())).toBe(false);
  });

  it("refuses a book's scenes, index, planning note and compile output", () => {
    const c = ctx({
      scenePaths: new Set(["Book/Draft 1/Anna.md"]),
      indexPaths: new Set(["Book/Book.md"]),
      planningPaths: new Set(["Book/Book — Plan.md"]),
      compileOutputs: new Set(["Book/Manuscript.md"]),
    });
    expect(isAdoptable(note("Book/Draft 1/Anna.md"), c)).toBe(false);
    expect(isAdoptable(note("Book/Book.md"), c)).toBe(false);
    expect(isAdoptable(note("Book/Book — Plan.md"), c)).toBe(false);
    expect(isAdoptable(note("Book/Manuscript.md"), c)).toBe(false);
  });

  it("refuses an unindexed note sitting in a scene folder, but not one in a subfolder", () => {
    const c = ctx({ sceneFolders: ["Book/Draft 1"] });
    expect(isAdoptable(note("Book/Draft 1/Loose.md"), c)).toBe(false);
    expect(isAdoptable(note("Book/Draft 1/Notes/Anna.md"), c)).toBe(true);
    expect(isAdoptable(note("Book/Notes/Anna.md"), c)).toBe(true);
  });
});

describe("pickAdoptable", () => {
  const notes = [note("Archive/anna.md"), note("People/Anna.md"), note("Book/Draft 1/Anna.md")];

  it("matches the file name case-insensitively", () => {
    expect(pickAdoptable("ANNA", notes, ctx(), null)?.path).toBe("Archive/anna.md");
  });

  it("prefers the note [[name]] already opens", () => {
    expect(pickAdoptable("Anna", notes, ctx(), "People/Anna.md")?.path).toBe("People/Anna.md");
  });

  it("skips a match that may not be adopted, even if it is the link target", () => {
    const c = ctx({ scenePaths: new Set(["Book/Draft 1/Anna.md"]) });
    const only = [note("Book/Draft 1/Anna.md")];
    expect(pickAdoptable("Anna", only, c, "Book/Draft 1/Anna.md")).toBeNull();
    expect(pickAdoptable("Anna", notes, c, "Book/Draft 1/Anna.md")?.path).toBe("Archive/anna.md");
  });

  it("finds nothing for a blank name or no match", () => {
    expect(pickAdoptable("  ", notes, ctx(), null)).toBeNull();
    expect(pickAdoptable("Bram", notes, ctx(), null)).toBeNull();
  });
});

describe("adoptEntity", () => {
  const fmOf = (app: FakeApp, path: string) =>
    app.metadataCache.getFileCache(app.vault.getAbstractFileByPath(path) as never)?.frontmatter ?? {};

  it("adds the type and scope, and leaves the body and other properties alone", async () => {
    const app = new FakeApp();
    const file = app.vault.seed(
      "People/Anna.md",
      "---\ntags:\n  - cast\nborn: 1901\n---\n# Anna\n\nGrew up by the lighthouse.\n"
    );
    expect(await adoptEntity(app.asApp(), file, "character", { projects: ["Book A"] })).toBe(true);
    const fm = fmOf(app, "People/Anna.md");
    expect(fm["codex"]).toBe("character");
    expect(fm["codex-project"]).toBe("[[Book A]]");
    expect(fm["tags"]).toEqual(["cast"]);
    expect(fm["born"]).toBe(1901);
    expect(app.vault.raw("People/Anna.md")).toMatch(/---\n# Anna\n\nGrew up by the lighthouse\.\n$/);
    // Found where it lives: no copy anywhere else.
    expect(getCodexEntities(app.asApp()).map((e) => e.path)).toEqual(["People/Anna.md"]);
    expect(app.vault.getMarkdownFiles()).toHaveLength(1);
  });

  it("gives a note without properties its first ones; a global scope writes no scope key", async () => {
    const app = new FakeApp();
    const file = app.vault.seed("Places/Harbor.md", "The harbor at dawn.\n");
    expect(await adoptEntity(app.asApp(), file, "location", {})).toBe(true);
    const fm = fmOf(app, "Places/Harbor.md");
    expect(fm["codex"]).toBe("location");
    expect("codex-project" in fm || "codex-series" in fm).toBe(false);
    expect(app.vault.raw("Places/Harbor.md")).toContain("The harbor at dawn.");
  });

  it("never overwrites a type the note already has", async () => {
    const app = new FakeApp();
    const file = app.vault.seed("People/Anna.md", "---\ncodex: faction\n---\nBody\n");
    expect(await adoptEntity(app.asApp(), file, "character", { series: "Saga" })).toBe(false);
    const fm = fmOf(app, "People/Anna.md");
    expect(fm["codex"]).toBe("faction");
    expect("codex-series" in fm).toBe(false);
  });
});
