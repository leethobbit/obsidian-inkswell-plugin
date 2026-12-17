/**
 * `inkswell.form` (plan D1): a preset that only gates rendering. Story-level:
 * written to every draft, read off the base draft (the `archived` rule), so a
 * byte-copied draft is born with the right form and a stale sibling never wins.
 * Novel is the absent key; switching back deletes it.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { parseForm, storyForm } from "../src/serial/form";
import { setStoryForm } from "../src/serial/story-actions";
import { writeForm } from "../src/projects/index-writer";
import { createProject } from "../src/projects/new-project-modal";
import type { Project } from "../src/projects/types";
import { FakeApp } from "./fakes/fake-app";

const index = (title: string, draftTitle: string, extra = "") =>
  `---\nlongform:\n  format: scenes\n  title: ${title}\n  draftTitle: ${draftTitle}\n  sceneFolder: Scenes\n  scenes:\n    - Alpha\n  ignoredFiles: []\n${extra}---\nBody of ${title} / ${draftTitle}.\n`;

const BASE = "Books/Novel/Novel.md";
const COPY = "Books/Novel/Drafts/Second/Novel — Second.md";
const OTHER = "Books/Other/Other.md";
const SCENE = "Books/Novel/Scenes/Alpha.md";
const SCENE_TEXT = "---\nstatus: draft\n---\nThe lamplighter came at dusk.\n";

function project(path: string, title: string, form?: unknown): Project {
  return {
    vaultPath: path,
    draft: {
      format: "scenes",
      title,
      titleInFrontmatter: true,
      draftTitle: null,
      workflow: null,
      sceneFolder: "Scenes",
      scenes: [{ title: "Alpha", indent: 0 }],
      ignoredFiles: [],
      sceneTemplate: null,
    },
    scenes: [],
    unknownFiles: [],
    inkswell: form === undefined ? null : ({ form } as Project["inkswell"]),
  };
}

function inkswellOf(app: FakeApp, path: string): Record<string, unknown> | undefined {
  const fm = app.metadataCache.getFileCache(app.vault.getAbstractFileByPath(path) as never)?.frontmatter;
  return fm?.["inkswell"] as Record<string, unknown> | undefined;
}

describe("parseForm", () => {
  it("only 'serial' is a serial; anything else renders as a novel", () => {
    expect(parseForm("serial")).toBe("serial");
    for (const raw of [undefined, null, "", "novel", "short", "Serial", 1, true, {}]) {
      expect(parseForm(raw)).toBe("novel");
    }
  });
});

describe("storyForm", () => {
  it("reads the base draft, whichever draft is asked about", () => {
    const projects = [project(BASE, "Novel", "serial"), project(COPY, "Novel")];
    expect(storyForm(projects, projects[0])).toBe("serial");
    expect(storyForm(projects, projects[1])).toBe("serial");
  });

  it("a stale sibling copy never wins over the base", () => {
    const projects = [project(BASE, "Novel"), project(COPY, "Novel", "serial")];
    expect(storyForm(projects, projects[1])).toBe("novel");
  });

  it("another story's form doesn't leak", () => {
    const projects = [project(BASE, "Novel", "serial"), project(OTHER, "Other")];
    expect(storyForm(projects, projects[1])).toBe("novel");
  });
});

describe("writeForm + setStoryForm", () => {
  let app: FakeApp;
  const PROJECTS = [project(BASE, "Novel"), project(COPY, "Novel"), project(OTHER, "Other")];

  beforeEach(() => {
    app = new FakeApp({
      [BASE]: index("Novel", "First", "inkswell:\n  nextUp: Keep me.\n"),
      [COPY]: index("Novel", "Second"),
      [OTHER]: index("Other", "First"),
      [SCENE]: SCENE_TEXT,
    });
  });

  it("writeForm sets 'serial', and novel deletes the key without touching siblings", async () => {
    const file = app.file(BASE);
    await writeForm(app.asApp(), file, "serial");
    expect(inkswellOf(app, BASE)).toEqual({ nextUp: "Keep me.", form: "serial" });
    await writeForm(app.asApp(), file, "novel");
    expect(inkswellOf(app, BASE)).toEqual({ nextUp: "Keep me." });
    expect(app.vault.raw(BASE)).toContain("Body of Novel / First.");
  });

  it("switching form writes every draft of the story, from any draft, and no other story", async () => {
    const marked: string[] = [];
    const ok = await setStoryForm(app.asApp(), PROJECTS, PROJECTS[1], "serial", (p) => marked.push(p));
    expect(ok).toBe(true);
    expect(inkswellOf(app, BASE)?.["form"]).toBe("serial");
    expect(inkswellOf(app, COPY)?.["form"]).toBe("serial");
    expect(inkswellOf(app, OTHER)).toBeUndefined();
    expect(marked.sort()).toEqual([BASE, COPY].sort());

    await setStoryForm(app.asApp(), PROJECTS, PROJECTS[0], "novel");
    expect(inkswellOf(app, BASE)).toEqual({ nextUp: "Keep me." });
    expect(inkswellOf(app, COPY)).toBeUndefined();
  });

  it("never writes a scene file", async () => {
    await setStoryForm(app.asApp(), PROJECTS, PROJECTS[0], "serial");
    expect(app.vault.raw(SCENE)).toBe(SCENE_TEXT);
  });
});

describe("New project with a form", () => {
  const folders = { baseFolder: "Writing", coLocateCodex: false, codexFolder: "Codex" } as never;

  it("a serial is born with inkswell.form: serial", async () => {
    const app = new FakeApp({});
    const file = await createProject(app.asApp(), {
      title: "Web Serial",
      baseFolder: "Writing",
      sceneFolder: "Chapters",
      folders,
      form: "serial",
    });
    expect(file).not.toBeNull();
    expect(inkswellOf(app, file!.path)).toEqual({ form: "serial" });
  });

  it("a novel writes no inkswell block at all (byte-compatible with before)", async () => {
    const app = new FakeApp({});
    const file = await createProject(app.asApp(), {
      title: "Plain Novel",
      baseFolder: "Writing",
      sceneFolder: "Draft 1",
      folders,
    });
    expect(inkswellOf(app, file!.path)).toBeUndefined();
  });
});
