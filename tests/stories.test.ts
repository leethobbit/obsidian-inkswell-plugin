import { describe, expect, it } from "vitest";
import {
  archivedStoryTitles,
  baseDraft,
  baseDraftFor,
  draftLabel,
  draftsOldestFirst,
  groupIntoStories,
  projectArchived,
  representativeDrafts,
  storyArchived,
  storyDrafts,
  storyOf,
} from "../src/projects/stories";
import { Project } from "../src/projects/types";

function project(path: string, title: string, draftTitle: string | null = null): Project {
  return {
    vaultPath: path,
    draft: {
      format: "single",
      title,
      titleInFrontmatter: true,
      draftTitle,
      workflow: null,
    },
    scenes: [],
    unknownFiles: [],
    inkswell: null,
  };
}

describe("groupIntoStories", () => {
  it("groups drafts sharing a title and preserves order within a group", () => {
    const a1 = project("a/d1.md", "Novel A", "Draft 1");
    const a2 = project("a/d2.md", "Novel A", "Revision");
    const b = project("b/b.md", "Novel B");
    const stories = groupIntoStories([a1, a2, b]);
    expect(stories.map((s) => s.title)).toEqual(["Novel A", "Novel B"]);
    expect(stories[0].drafts.map((d) => d.vaultPath)).toEqual(["a/d1.md", "a/d2.md"]);
    expect(stories[1].drafts).toHaveLength(1);
  });

  it("treats a single-draft project as a one-draft story", () => {
    const stories = groupIntoStories([project("x.md", "Solo")]);
    expect(stories).toHaveLength(1);
    expect(stories[0].drafts).toHaveLength(1);
  });

  it("returns an empty list for no projects", () => {
    expect(groupIntoStories([])).toEqual([]);
  });
});

describe("draftLabel", () => {
  it("uses the authored draftTitle when present", () => {
    expect(draftLabel(project("a.md", "T", "Editor Pass"), 0)).toBe("Editor Pass");
  });

  it("falls back to a positional label when draftTitle is missing or blank", () => {
    expect(draftLabel(project("a.md", "T", null), 0)).toBe("Draft 1");
    expect(draftLabel(project("a.md", "T", "  "), 2)).toBe("Draft 3");
  });
});

describe("storyOf", () => {
  const a1 = project("a/d1.md", "Novel A", "Draft 1");
  const a2 = project("a/d2.md", "Novel A", "Revision");
  const stories = groupIntoStories([a1, a2]);

  it("finds the story owning the active draft", () => {
    expect(storyOf(stories, "a/d2.md")?.title).toBe("Novel A");
  });

  it("returns null for a null or unknown path", () => {
    expect(storyOf(stories, null)).toBeNull();
    expect(storyOf(stories, "gone.md")).toBeNull();
  });
});

describe("baseDraft", () => {
  it("picks the draft whose folder is an ancestor of the others (the copy origin)", () => {
    // New drafts are copied under <origin>/Drafts/<name>/, so the origin's
    // folder is an ancestor of every sibling.
    const origin = project("Book/Novel/Novel.md", "Novel", "Draft 1");
    const editor = project("Book/Novel/Drafts/Editor/Novel — Editor.md", "Novel", "Editor");
    const proof = project("Book/Novel/Drafts/Editor/Drafts/Proof/Novel — Proof.md", "Novel", "Proof");
    // Order shouldn't matter — the ancestor wins regardless of position.
    expect(baseDraft({ title: "Novel", drafts: [proof, editor, origin] }).vaultPath).toBe("Book/Novel/Novel.md");
  });

  it("returns the sole draft for a one-draft story", () => {
    const solo = project("x/Solo.md", "Solo");
    expect(baseDraft({ title: "Solo", drafts: [solo] })).toBe(solo);
  });

  it("falls back to the first by path when no folder is a common ancestor, whatever the listing order", () => {
    const a = project("one/A.md", "Novel", "A");
    const b = project("two/B.md", "Novel", "B");
    expect(baseDraft({ title: "Novel", drafts: [a, b] })).toBe(a);
    expect(baseDraft({ title: "Novel", drafts: [b, a] })).toBe(a);
    // Longform's sibling draft folders.
    const d1 = project("Book/Draft 1/Index.md", "Book", "Draft 1");
    const d2 = project("Book/Draft 2/Index.md", "Book", "Draft 2");
    expect(baseDraft({ title: "Book", drafts: [d2, d1] })).toBe(d1);
  });

  it("an index beats every copy named after it in its folder, in any listing order (#25 #31)", () => {
    const index = project("Book/Index.md", "Book");
    const copies = [
      "Book/Index (Conflicted copy Phone 202612221530).md",
      "Book/Index 2.md",
      "Book/Index (1).md",
      "Book/Index - Copy.md",
      "Book/Index.sync-conflict-20261222-153012-ABCDEFG.md",
      "Book/Index (Sam's conflicted copy 2026-12-22).md",
    ].map((p) => project(p, "Book"));
    for (const copy of copies) {
      expect(baseDraft({ title: "Book", drafts: [copy, index] })).toBe(index);
      expect(baseDraft({ title: "Book", drafts: [index, copy] })).toBe(index);
    }
    expect(baseDraft({ title: "Book", drafts: [...copies, index] })).toBe(index);
    // A copy of the base still loses to the base when real drafts sit below it.
    const d2 = project("Book/Drafts/D2/Book — D2.md", "Book", "D2");
    expect(baseDraft({ title: "Book", drafts: [d2, copies[0], index] })).toBe(index);
  });

  it("a copy sorts after its original folder by folder, too", () => {
    const draft = project("Book/Draft/Index.md", "Book");
    const copiedFolder = project("Book/Draft (1)/Index.md", "Book");
    expect(baseDraft({ title: "Book", drafts: [copiedFolder, draft] })).toBe(draft);
  });

  it("treats a vault-root draft as an ancestor of nested siblings", () => {
    const root = project("Novel.md", "Novel", "Draft 1");
    const nested = project("Drafts/Editor/Novel — Editor.md", "Novel", "Editor");
    expect(baseDraft({ title: "Novel", drafts: [nested, root] }).vaultPath).toBe("Novel.md");
  });
});

describe("draftsOldestFirst (#115)", () => {
  const dated = (path: string, draftTitle: string, draftCreated?: string): Project => ({
    ...project(path, "Story", draftTitle),
    inkswell: draftCreated ? { draftCreated } : null,
  });
  const order = (drafts: Project[]) =>
    draftsOldestFirst({ title: "Story", drafts }).map((d) => d.project.draft.draftTitle);

  // As 1.4.0 to 1.36.0 wrote them: the copy's stamp, then "now" on the original
  // once its scenes were copied.
  const dev = dated("S/Drafts/Dev Edits/Story — Dev Edits.md", "Dev Edits", "2026-11-20T10:00:00.000Z");
  const line = dated("S/Drafts/Line Edits/Story — Line Edits.md", "Line Edits", "2026-12-15T10:00:00.000Z");
  const STAMPED_LATE = "2026-11-20T10:00:09.000Z";

  it("a first draft stamped just after its own copy is still the first draft", () => {
    const first = dated("S/Story.md", "Draft 1", STAMPED_LATE);
    expect(order([dev, line, first])).toEqual(["Draft 1", "Dev Edits", "Line Edits"]);
    expect(order([first, line, dev])).toEqual(["Draft 1", "Dev Edits", "Line Edits"]);
  });

  it("wherever that first draft was moved, and whatever it's called now", () => {
    const moved = dated("S/Drafts/Draft 1/Story.md", "Draft 1", STAMPED_LATE);
    expect(order([dev, line, moved])).toEqual(["Draft 1", "Dev Edits", "Line Edits"]);
    const renamed = { ...moved, draft: { ...moved.draft, draftTitle: "Zero" } };
    expect(order([dev, line, renamed])).toEqual(["Zero", "Dev Edits", "Line Edits"]);
  });

  it("the false stamp is no age; real ones are kept", () => {
    const first = dated("S/Story.md", "Draft 1", STAMPED_LATE);
    const got = draftsOldestFirst({ title: "Story", drafts: [dev, line, first] });
    expect(got.map((d) => d.created)).toEqual([
      null,
      Date.parse("2026-11-20T10:00:00.000Z"),
      Date.parse("2026-12-15T10:00:00.000Z"),
    ]);
    // The index in the story's own order survives: unnamed drafts are labelled by it.
    expect(got.map((d) => d.storyIndex)).toEqual([2, 0, 1]);
  });

  it("two copies made minutes apart keep their order and their ages", () => {
    const first = dated("S/Story.md", "Draft 1", "2026-11-20T09:00:00.000Z");
    const soon = dated("S/Drafts/Alt/Story — Alt.md", "Alt", "2026-11-20T10:01:00.000Z");
    const got = draftsOldestFirst({ title: "Story", drafts: [soon, dev, first] });
    expect(got.map((d) => d.project.draft.draftTitle)).toEqual(["Draft 1", "Dev Edits", "Alt"]);
    expect(got.every((d) => d.created !== null)).toBe(true);
  });

  it("a later date the writer or another tool set is believed", () => {
    const first = dated("S/Story.md", "Current", "2026-12-01T10:00:00.000Z");
    expect(order([first, dev])).toEqual(["Dev Edits", "Current"]);
  });

  it("drafts without a stamp come first: the base draft, then by path, in any listing order", () => {
    const novel = dated("S/Story.md", "Draft 1");
    const a = dated("S/Drafts/A/Story — A.md", "A");
    const b = dated("S/Drafts/B/Story — B.md", "B");
    const broken = dated("S/Drafts/C/Story — C.md", "C", "not a date");
    for (const drafts of [[novel, a, b, broken, line], [line, broken, b, a, novel], [b, line, novel, broken, a]]) {
      expect(order(drafts)).toEqual(["Draft 1", "A", "B", "C", "Line Edits"]);
    }
  });
});

describe("baseDraftFor", () => {
  const origin = project("Book/Novel/Novel.md", "Novel", "Draft 1");
  const editor = project("Book/Novel/Drafts/Editor/Novel — Editor.md", "Novel", "Editor");
  const other = project("z/Other.md", "Other");

  it("resolves the base draft of the story containing the given draft", () => {
    expect(baseDraftFor([origin, editor, other], editor).vaultPath).toBe("Book/Novel/Novel.md");
  });

  it("returns the project itself when it isn't in the list", () => {
    const stray = project("gone/G.md", "Ghost");
    expect(baseDraftFor([origin, editor], stray)).toBe(stray);
  });
});

describe("representativeDrafts", () => {
  const origin = project("Book/Novel/Novel.md", "Novel", "Draft 1");
  const editor = project("Book/Novel/Drafts/Editor/Novel — Editor.md", "Novel", "Editor");
  const other = project("z/Other.md", "Other");
  const all = [origin, editor, other];

  it("picks the ACTIVE draft for its own story, the base for the rest", () => {
    const reps = representativeDrafts(all, editor.vaultPath);
    expect(reps.map((p) => p.vaultPath)).toEqual([editor.vaultPath, other.vaultPath]);
  });

  it("picks the base draft everywhere when nothing is active", () => {
    const reps = representativeDrafts(all, null);
    expect(reps.map((p) => p.vaultPath)).toEqual([origin.vaultPath, other.vaultPath]);
  });

  it("an ungrouped project represents itself", () => {
    expect(representativeDrafts([other], null)).toEqual([other]);
  });
});

describe("archive state (story-level, base-draft-wins)", () => {
  const withArchived = (p: Project, archived: boolean): Project => ({
    ...p,
    inkswell: archived ? { archived: true } : null,
  });
  const base = project("Books/A/A.md", "Novel A", "First");
  const copy = project("Books/A/Drafts/Second/A — Second.md", "Novel A", "Second");
  const other = project("Books/B/B.md", "Novel B");

  it("reads the base draft, never a byte-copied sibling", () => {
    expect(storyArchived([withArchived(base, true), copy, other], copy)).toBe(true);
    // A stale sibling flag doesn't archive the story.
    expect(storyArchived([base, withArchived(copy, true), other], base)).toBe(false);
    expect(storyArchived([base, copy, other], other)).toBe(false);
  });

  it("only a strict `true` counts", () => {
    const odd: Project = { ...base, inkswell: { archived: "yes" as unknown as boolean } };
    expect(projectArchived(odd)).toBe(false);
  });

  it("archivedStoryTitles lists every archived story once", () => {
    const projects = [withArchived(base, true), withArchived(copy, true), other];
    expect([...archivedStoryTitles(projects)]).toEqual(["Novel A"]);
  });

  it("storyDrafts returns every draft of the story (or the project alone)", () => {
    expect(storyDrafts(copy, [base, copy, other]).map((d) => d.vaultPath)).toEqual([base.vaultPath, copy.vaultPath]);
    expect(storyDrafts(other, [base, copy])).toEqual([other]);
  });
});
