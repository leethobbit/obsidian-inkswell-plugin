/**
 * splitFrontmatter is THE definition of "peel the frontmatter off a note" for
 * the Write editor, word counts, compile, todos, and search — so its rule must
 * match Obsidian's: a leading fenced block is frontmatter ONLY when it parses
 * as a YAML mapping. The H2 bug: a novelist's body-leading `---` scene divider
 * matched the old regex, making the opening passage invisible in the editor
 * and silently dropping it from compiled output.
 */
import { describe, expect, it } from "vitest";
import { applyFrontmatterEdit, splitFrontmatter, stripFrontmatter, writeFrontmatter } from "../src/lib/frontmatter";
import { FakeApp } from "./fakes/fake-app";
import { countWords } from "../src/lib/wordcount";

describe("splitFrontmatter", () => {
  it("splits a real YAML mapping and reattaches byte-identically", () => {
    const text = "---\nstatus: draft\npov: Mara\n---\nThe lamplighter came at dusk.\n";
    const { frontmatter, body } = splitFrontmatter(text);
    expect(frontmatter).toBe("---\nstatus: draft\npov: Mara\n---\n");
    expect(body).toBe("The lamplighter came at dusk.\n");
    expect(frontmatter + body).toBe(text);
  });

  it("a body-leading `---` scene divider is PROSE, not frontmatter (the H2 bug)", () => {
    const text = "---\n\nShe closed the door for the last time.\n\n---\n\nThe next morning…\n";
    const { frontmatter, body } = splitFrontmatter(text);
    expect(frontmatter).toBe("");
    expect(body).toBe(text); // the opening passage stays visible and compilable
  });

  it("invalid YAML between fences falls through to all-body (matches Obsidian)", () => {
    const text = "---\nstatus draft: [unclosed\n---\nBody.\n";
    expect(splitFrontmatter(text)).toEqual({ frontmatter: "", body: text });
  });

  it("a YAML scalar or array between fences is not frontmatter", () => {
    expect(splitFrontmatter("---\njust a sentence\n---\nBody.\n").frontmatter).toBe("");
    expect(splitFrontmatter("---\n- a\n- b\n---\nBody.\n").frontmatter).toBe("");
  });

  it("handles CRLF fences", () => {
    const text = "---\r\nstatus: draft\r\n---\r\nCRLF body.\r\n";
    const { frontmatter, body } = splitFrontmatter(text);
    expect(frontmatter).toBe("---\r\nstatus: draft\r\n---\r\n");
    expect(body).toBe("CRLF body.\r\n");
  });

  it("no frontmatter / empty file → all body", () => {
    expect(splitFrontmatter("Plain prose.")).toEqual({ frontmatter: "", body: "Plain prose." });
    expect(splitFrontmatter("")).toEqual({ frontmatter: "", body: "" });
  });

  it("frontmatter closed at EOF (no trailing newline after the fence)", () => {
    const text = "---\nstatus: draft\n---";
    const { frontmatter, body } = splitFrontmatter(text);
    expect(frontmatter).toBe("---\nstatus: draft\n---");
    expect(body).toBe("");
  });

  it("divider-led prose COUNTS as words now (goals/compile consistency)", () => {
    const divided = "---\n\nFive words of opening prose.\n\n---\n\nMore.\n";
    expect(stripFrontmatter(divided)).toBe(divided);
    expect(countWords(divided)).toBe(6);
    // …while a real frontmatter block still doesn't count.
    expect(countWords("---\nstatus: draft\n---\nOnly these three.\n")).toBe(3);
  });

  it("only a block at offset 0 is frontmatter: a mid-scene `---` pair stays prose", () => {
    // A mapping-looking line between two scene dividers, NOT at the top.
    const text = "Opening.\n---\nShe said: it was over\n---\nThe rest.";
    expect(splitFrontmatter(text)).toEqual({ frontmatter: "", body: text });
  });

  it("an empty fence pair is (empty) frontmatter, as in Obsidian", () => {
    expect(splitFrontmatter("---\n---\n---\n\nPassage.\n")).toEqual({
      frontmatter: "---\n---\n",
      body: "---\n\nPassage.\n",
    });
    expect(splitFrontmatter("---\n\n---\nBody.").frontmatter).toBe("---\n\n---\n");
  });
});

/** Every Inkswell frontmatter write goes through this (lint bans processFrontMatter). */
describe("applyFrontmatterEdit", () => {
  const DIVIDED = "---\n\nShe closed the door for the last time.\n\n---\n\nThe next morning.\n";
  const set = (k: string, v: unknown) => (fm: Record<string, unknown>) => {
    fm[k] = v;
  };

  it("a divider-led scene gets a NEW block; the opening passage stays", () => {
    const out = applyFrontmatterEdit(DIVIDED, set("status", "draft"));
    expect(out).toBe("---\nstatus: draft\n---\n" + DIVIDED);
    expect(splitFrontmatter(out).body).toBe(DIVIDED);
  });

  it("a divider-led scene with nothing to write comes back byte-identical", () => {
    expect(applyFrontmatterEdit(DIVIDED, (fm) => delete fm["color"])).toBe(DIVIDED);
  });

  it("the callback never sees the passage as properties", () => {
    let seen: Record<string, unknown> | null = null;
    applyFrontmatterEdit(DIVIDED, (fm) => {
      seen = { ...fm };
    });
    expect(seen).toEqual({});
  });

  it("splices between the existing fences: fence bytes and body kept", () => {
    const text = "---\r\nstatus: draft\r\n---\r\nCRLF body.\r\n";
    expect(applyFrontmatterEdit(text, set("pov", "Mara"))).toBe(
      "---\r\nstatus: draft\npov: Mara\n---\r\nCRLF body.\r\n"
    );
  });

  it("unchanged keys → byte-identical (comments and formatting kept)", () => {
    const text = "---\n# keep me\nstatus:   draft\n---\nBody.\n";
    expect(applyFrontmatterEdit(text, (fm) => (fm["status"] = "draft"))).toBe(text);
  });

  it("removing the last key drops the block…", () => {
    expect(applyFrontmatterEdit("---\nstatus: draft\n---\nBody.\n", (fm) => delete fm["status"])).toBe("Body.\n");
  });

  it("…but keeps an empty one when the body opens with `---`, so no tool reads the passage as properties", () => {
    const text = "---\nstatus: draft\n---\n" + DIVIDED;
    const out = applyFrontmatterEdit(text, (fm) => delete fm["status"]);
    expect(out).toBe("---\n---\n" + DIVIDED);
    expect(splitFrontmatter(out).body).toBe(DIVIDED);
    // The next write fills that empty block instead of eating the passage.
    expect(applyFrontmatterEdit(out, set("pov", "Mara"))).toBe("---\npov: Mara\n---\n" + DIVIDED);
  });

  it("a block that isn't valid YAML throws and nothing is written (as Obsidian does)", () => {
    expect(() => applyFrontmatterEdit("---\nstatus draft: [unclosed\n---\nBody.\n", set("a", 1))).toThrow();
  });

  it("matches Obsidian's own writer on ordinary notes", async () => {
    const notes = [
      "Plain prose.\n",
      "",
      "---\nstatus: draft\npov: Mara\n---\nThe lamplighter came at dusk.\n",
      "---\nstatus: draft\n---",
      "---\ntags:\n  - a\n  - b\n---\n\nBody with --- inside.\n",
      "---\n---\nEmpty block.\n",
    ];
    const edits: ((fm: Record<string, unknown>) => void)[] = [
      set("status", "written"),
      set("characters", ["[[Mara]]", "[[Bo]]"]),
      set("note", null),
      (fm) => delete fm["status"],
      (fm) => {
        for (const k of Object.keys(fm)) delete fm[k];
      },
    ];
    const app = new FakeApp();
    for (const [i, text] of notes.entries()) {
      for (const [j, edit] of edits.entries()) {
        const path = `n${i}-${j}.md`;
        app.vault.seed(path, text);
        await app.fileManager.processFrontMatter(app.file(path) as never, edit);
        const obsidian = app.vault.raw(path);
        const ours = applyFrontmatterEdit(text, edit);
        // Ours skips a rewrite when nothing changed; Obsidian re-serializes.
        if (ours === text && obsidian !== text) continue;
        expect([i, j, ours]).toEqual([i, j, obsidian]);
      }
    }
  });
});

describe("writeFrontmatter", () => {
  it("writes through one vault.process and leaves non-markdown files alone", async () => {
    const app = new FakeApp();
    app.vault.seed("Scene.md", "---\n\nOpening.\n\n---\n\nRest.\n");
    await writeFrontmatter(app.asApp(), app.file("Scene.md") as never, (fm) => (fm["status"] = "idea"));
    expect(app.vault.raw("Scene.md")).toBe("---\nstatus: idea\n---\n---\n\nOpening.\n\n---\n\nRest.\n");
    app.vault.seed("cover.png", "binary");
    await writeFrontmatter(app.asApp(), app.file("cover.png") as never, (fm) => (fm["x"] = 1));
    expect(app.vault.raw("cover.png")).toBe("binary");
  });
});
