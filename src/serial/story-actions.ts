/**
 * Story-level serial writes: the form and the serial settings go to EVERY
 * draft of the story and are read off the base draft (the `archived` rule,
 * SCHEMA.md), so a byte-copied draft is born right and a stale sibling can't
 * win if the base draft is deleted. Each write is a delta writer on one index
 * (gotcha 10); scene files are never touched.
 */

import { App, TFile } from "obsidian";
import { t } from "../i18n";
import { tryFileOp } from "../lib/notify";
import { updateSerial, writeForm } from "../projects/index-writer";
import { storyDrafts } from "../projects/stories";
import type { Project } from "../projects/types";
import type { StoryForm } from "./form";
import type { SerialPatch, SerialSettings } from "./settings";

async function writeEveryDraft(
  app: App,
  projects: Project[],
  project: Project,
  write: (file: TFile) => Promise<void>,
  mark: (path: string) => void,
  failure: string
): Promise<boolean> {
  const paths = storyDrafts(project, projects).map((d) => d.vaultPath);
  for (const p of paths) mark(p);
  const ok = await tryFileOp(async () => {
    for (const p of paths) {
      const f = app.vault.getAbstractFileByPath(p);
      if (f instanceof TFile) await write(f);
    }
    return true;
  }, failure);
  return ok === true;
}

/** Switch the story containing `project` to `form` (every draft). */
export function setStoryForm(
  app: App,
  projects: Project[],
  project: Project,
  form: StoryForm,
  mark: (path: string) => void = () => {}
): Promise<boolean> {
  return writeEveryDraft(
    app,
    projects,
    project,
    (f) => writeForm(app, f, form),
    mark,
    t("serial.form.saveFailed", { title: project.draft.title })
  );
}

/**
 * Patch the serial settings of the story containing `project` (every draft).
 * A function patch runs against each draft's CURRENT settings.
 */
export function updateStorySerial(
  app: App,
  projects: Project[],
  project: Project,
  patch: SerialPatch | ((current: SerialSettings) => SerialPatch),
  mark: (path: string) => void = () => {}
): Promise<boolean> {
  return writeEveryDraft(
    app,
    projects,
    project,
    (f) => updateSerial(app, f, patch),
    mark,
    t("serial.settings.saveFailed", { title: project.draft.title })
  );
}
