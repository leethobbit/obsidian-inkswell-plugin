/**
 * A story's form (`inkswell.form`): how Inkswell presents it. Pure, no
 * Obsidian import.
 *
 * A form is a PRESET, not a second data model (serial-works plan, D1): it only
 * gates rendering and sets defaults. Switching form never touches data, and
 * switching back restores everything. Serial adds the release surfaces and
 * hides nothing. Novel is the absent key.
 *
 * Story-level, like `archived`: written to every draft, read off the base
 * draft, so a byte-copied draft is born with the right form and a stale
 * sibling can't change it.
 */

import { baseDraftFor } from "../projects/stories";
import type { Project } from "../projects/types";

export type StoryForm = "novel" | "serial";

/**
 * The stored value as a form. Only `"serial"` is recognized; anything else
 * (absent, a typo, a form a later version adds such as `"short"`) renders as a
 * novel. It is never rewritten unless the writer switches form.
 */
export function parseForm(raw: unknown): StoryForm {
  return raw === "serial" ? "serial" : "novel";
}

/** The value to store for a form: a novel stores nothing (the key is deleted). */
export function storedForm(form: StoryForm): "serial" | undefined {
  return form === "serial" ? "serial" : undefined;
}

/** This draft's own stored form. */
export function projectForm(project: Pick<Project, "inkswell">): StoryForm {
  return parseForm(project.inkswell?.form);
}

/** The form of the story containing `project`, read off its base draft. */
export function storyForm(projects: Project[], project: Project): StoryForm {
  return projectForm(baseDraftFor(projects, project));
}
