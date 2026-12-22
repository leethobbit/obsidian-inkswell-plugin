import { describe, expect, it } from "vitest";
import {
  PLAN_SECTIONS,
  SERIAL_PLAN_SECTIONS,
  replaceSection,
  shownPlanSections,
} from "../src/plan/planning-note";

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
