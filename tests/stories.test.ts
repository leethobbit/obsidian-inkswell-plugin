import { describe, expect, it } from "vitest";
import {
  archivedStoryTitles,
  baseDraft,
  baseDraftFor,
  draftLabel,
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
