import { describe, expect, it } from "vitest";
import {
  PLAN_SECTIONS,
  SERIAL_PLAN_SECTIONS,
  applySectionEdit,
  readSection,
  replaceSection,
  shownPlanSections,
  writeSection,
} from "../src/plan/planning-note";
import { ProjectStore } from "../src/projects/project-store";
import { FakeApp, flushAsync } from "./fakes/fake-app";

/** A serial planned before serials had their own sections: acts with text. */
const OLD_SERIAL_NOTE = [
  "## Synopsis",
  "",
  "A courier crosses the border.",
  "",
  "## Plot groundwork",
  "",
  "## Act I",
  "",
  "The job goes wrong.",
  "",
  "## Act II",
  "",
  "## Act III",
  "",
  "She keeps the locket.",
  "",
].join("\n");

describe("shownPlanSections", () => {
  it("shows a form's own sections when the note has nothing else", () => {
    expect(shownPlanSections("serial", null)).toEqual([...SERIAL_PLAN_SECTIONS]);
    expect(shownPlanSections("novel", "")).toEqual([...PLAN_SECTIONS]);
  });

  it("keeps a serial's act text in view: acts holding text follow the serial sections", () => {
    expect(shownPlanSections("serial", OLD_SERIAL_NOTE)).toEqual([
      ...SERIAL_PLAN_SECTIONS,
      "Act I",
      "Act III",
    ]);
  });

  it("an empty act heading stays hidden", () => {
    expect(shownPlanSections("serial", OLD_SERIAL_NOTE)).not.toContain("Act II");
  });

  it("a novel that was a serial keeps its Endgame and Arc ideas in view", () => {
    const note = replaceSection(OLD_SERIAL_NOTE, "Endgame", "She opens it.");
    expect(shownPlanSections("novel", note)).toEqual([...PLAN_SECTIONS, "Endgame"]);
  });

  it("saving a serial section leaves the act text in the note", () => {
    const next = replaceSection(OLD_SERIAL_NOTE, "Endgame", "She opens it.");
    expect(next).toContain("The job goes wrong.");
    expect(next).toContain("She keeps the locket.");
    expect(next).toContain("## Endgame\n\nShe opens it.");
  });
});

describe("applySectionEdit (a section edit against the note's current text)", () => {
  const NOTE = "## Synopsis\n\nMara leaves the city.\n\n## Act I\n\nThe gate.\n";

  it("replaces the section while the note still holds the edit's base", () => {
    const { source, result } = applySectionEdit(NOTE, "Synopsis", "Mara flees the city.", "Mara leaves the city.");
    expect(source).toBe("## Synopsis\n\nMara flees the city.\n\n## Act I\n\nThe gate.\n");
    expect(result).toEqual({ text: "Mara flees the city.", conflict: false });
  });

  it("leaves the note as it is when the section already holds the text", () => {
    const { source, result } = applySectionEdit(NOTE, "Synopsis", "Mara leaves the city.\n", "Old base.");
    expect(source).toBe(NOTE);
    expect(result).toEqual({ text: "Mara leaves the city.", conflict: false });
  });

  it("appends a section the note doesn't have, and writes nothing for an empty one", () => {
    expect(applySectionEdit(NOTE, "Endgame", "She opens it.", "").source).toBe(`${NOTE}\n## Endgame\n\nShe opens it.\n`);
    expect(applySectionEdit(NOTE, "Endgame", "  ", "").source).toBe(NOTE);
  });

  it("only rewrites its own section", () => {
    const { source } = applySectionEdit(NOTE, "Act I", "The gate opens.", "The gate.");
    expect(readSection(source, "Synopsis")).toBe("Mara leaves the city.");
    expect(readSection(source, "Act I")).toBe("The gate opens.");
  });
});

// From the data-safety review (#36 overview-planning-note-stale-overwrite):
// the Overview box holds the text loaded at render, and the note changes on
// another device before the writer edits the box.
describe("writeSection merges with a section changed since the edit began", () => {
  const INDEX = "Books/Novel/Novel.md";
  const PLAN = "Books/Novel/Novel — Plan.md";

  it("a Synopsis edit made on the render-time text keeps the paragraphs another device added since", async () => {
    const app = new FakeApp({
      [INDEX]:
        "---\nlongform:\n  format: scenes\n  title: Novel\n  sceneFolder: Scenes\n  scenes:\n    - One\ninkswell:\n  overview:\n    planningNote: Books/Novel/Novel — Plan.md\n---\n",
      "Books/Novel/Scenes/One.md": "Scene one.\n",
      [PLAN]: "## Synopsis\n\nMara leaves the city.\n\n## Act I\n\nThe gate.\n",
    });
    const store = new ProjectStore(app.asApp());
    store.load();
    await flushAsync();
    let notifies = 0;
    const unsub = store.subscribe(() => notifies++);
    notifies = 0; // ignore the subscribe-time call

    // 1. Overview renders: the box is filled from the note once.
    const atRender = readSection(await app.vault.read(app.file(PLAN) as never), "Synopsis");
    expect(atRender).toBe("Mara leaves the city.");

    // 2. Sync delivers the phone's edit to the planning note (only that file changes),
    //    and nothing re-renders the Overview: the store fingerprints no planning note.
    await app.vault.modify(
      app.file(PLAN) as never,
      "## Synopsis\n\nMara leaves the city.\n\nPHONE PARAGRAPH ONE: the storm.\n\nPHONE PARAGRAPH TWO: the ferry.\n\n## Act I\n\nThe gate.\n"
    );
    await flushAsync();
    expect(notifies).toBe(0);
    unsub();

    // 3. The writer fixes a typo in the still-stale box and leaves it.
    const saved = await writeSection(app.asApp(), app.file(PLAN) as never, "Synopsis", "Mara leaves the city..", atRender);

    const synopsis = readSection(app.vault.raw(PLAN) ?? "", "Synopsis");
    expect(synopsis).toBe(
      "Mara leaves the city..\n\nPHONE PARAGRAPH ONE: the storm.\n\nPHONE PARAGRAPH TWO: the ferry."
    );
    expect(saved).toEqual({ text: synopsis, conflict: false });
    expect(readSection(app.vault.raw(PLAN) ?? "", "Act I")).toBe("The gate.");
  });
});
